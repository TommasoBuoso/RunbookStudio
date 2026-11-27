use base64::Engine;
use runbook_publisher::{Archive, Block, ImageRect};
use std::fs;

fn png(width: u32, height: u32, pixels: &[u8]) -> Vec<u8> {
    let mut bytes = Vec::new();
    {
        let mut encoder = png::Encoder::new(&mut bytes, width, height);
        encoder.set_color(png::ColorType::Rgba);
        let mut writer = encoder.write_header().unwrap();
        writer.write_image_data(pixels).unwrap();
    }
    bytes
}

fn decoded(bytes: &[u8]) -> (u32, u32, Vec<u8>) {
    let mut reader = png::Decoder::new(std::io::Cursor::new(bytes))
        .read_info()
        .unwrap();
    let mut pixels = vec![0; reader.output_buffer_size().unwrap()];
    let info = reader.next_frame(&mut pixels).unwrap();
    pixels.truncate(info.buffer_size());
    (info.width, info.height, pixels)
}

fn extract_data_uri(html: &str, prefix: &str) -> String {
    let start = html.find(prefix).expect("missing data URI in preview HTML");
    let rest = &html[start..];
    let end = rest.find('"').expect("unterminated data URI attribute");
    rest[..end].to_string()
}

fn decode_png_uri(uri: &str) -> (u32, u32, Vec<u8>) {
    let b64 = uri
        .strip_prefix("data:image/png;base64,")
        .expect("expected PNG data URI");
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(b64)
        .unwrap();
    decoded(&bytes)
}

#[test]
fn text_only_edits_reuse_cached_images_and_share_cache_with_preview_image() {
    let root = tempfile::tempdir().unwrap();
    let archive = Archive::open(root.path()).unwrap();
    let mut opened = archive.create().unwrap();

    let red_blue = png(2, 1, &[255, 0, 0, 255, 0, 0, 255, 255]);
    let path = opened.import_image(&red_blue).unwrap();

    let objects = vec![runbook_publisher::ImageObject {
        id: "box-1".into(),
        kind: runbook_publisher::ImageObjectKind::Rectangle,
        direction: None,
        x: 0,
        y: 0,
        width: 1,
        height: 1,
        text: None,
    }];
    let green_layer = opened
        .create_annotation_layer(&objects, &png(2, 1, &[0, 255, 0, 255, 0, 0, 0, 0]))
        .unwrap();
    let edit = runbook_publisher::ImageEdit {
        version: 1,
        objects,
        layer: Some(green_layer),
        crop: None,
        masks: vec![],
    };

    let mut project = opened.project().clone();
    project.title = "Prima versione".into();
    project.steps[0].title = "Passaggio 1".into();
    project.steps[0].blocks.push(Block::Editedimage {
        path: path.clone(),
        alt: "Schermata".into(),
        edit: edit.clone(),
    });
    opened.save(project).unwrap();
    let opened = archive.open_project(&opened.project().id).unwrap();

    // First preview_image composes and populates cache.
    let inline_uri = opened.preview_image(&path, Some(&edit)).unwrap();
    assert_eq!(decode_png_uri(&inline_uri).2, [0, 255, 0, 0, 0, 255]);
    let stats = opened.preview_cache_stats();
    assert_eq!(stats.image_misses, 1);
    assert_eq!(stats.image_hits, 0);

    // Full preview reuses the cached composed PNG without recomposing.
    let html_first = opened.preview(opened.project()).unwrap();
    assert_eq!(
        extract_data_uri(&html_first, "data:image/png;base64,"),
        inline_uri
    );
    let stats = opened.preview_cache_stats();
    assert_eq!(stats.image_misses, 1);
    assert_eq!(stats.image_hits, 1);

    // Text-only edit reuses the cached composed PNG and renders updated text.
    let mut text_edited = opened.project().clone();
    text_edited.title = "Seconda versione testuale".into();
    text_edited.steps[0].title = "Titolo aggiornato".into();
    let html_second = opened.preview(&text_edited).unwrap();
    assert!(html_second.contains("Seconda versione testuale"));
    assert!(html_second.contains("Titolo aggiornato"));
    assert_eq!(
        extract_data_uri(&html_second, "data:image/png;base64,"),
        inline_uri
    );
    let stats = opened.preview_cache_stats();
    assert_eq!(stats.image_misses, 1);
    assert_eq!(stats.image_hits, 2);

    // Reopening the project starts a clean session cache.
    let reopened = archive.open_project(&opened.project().id).unwrap();
    let fresh_stats = reopened.preview_cache_stats();
    assert_eq!(fresh_stats.image_hits, 0);
    assert_eq!(fresh_stats.image_misses, 0);
    assert_eq!(
        reopened.preview_image(&path, Some(&edit)).unwrap(),
        inline_uri
    );
    assert_eq!(reopened.preview_cache_stats().image_misses, 1);
}

#[test]
fn modifying_source_image_or_annotations_invalidates_cache_immediately() {
    let root = tempfile::tempdir().unwrap();
    let archive = Archive::open(root.path()).unwrap();
    let mut opened = archive.create().unwrap();

    let original_pixels = png(2, 1, &[255, 0, 0, 255, 0, 0, 255, 255]);
    let path = opened.import_image(&original_pixels).unwrap();

    let mut project = opened.project().clone();
    project.steps[0].blocks.push(Block::Image {
        path: path.clone(),
        alt: "Originale".into(),
    });
    opened.save(project).unwrap();
    let opened = archive.open_project(&opened.project().id).unwrap();

    let first_html = opened.preview(opened.project()).unwrap();
    let first_uri = extract_data_uri(&first_html, "data:image/png;base64,");
    assert_eq!(decode_png_uri(&first_uri).2, [255, 0, 0, 0, 0, 255]);
    assert_eq!(opened.preview_cache_stats().image_misses, 1);

    // Overwriting the source image on disk with same-size bytes invalidates cache immediately.
    let source_file = root
        .path()
        .join("progetti")
        .join(&opened.project().id)
        .join(&path);
    let updated_pixels = png(2, 1, &[10, 20, 30, 255, 40, 50, 60, 255]);
    fs::write(&source_file, &updated_pixels).unwrap();

    let second_html = opened.preview(opened.project()).unwrap();
    let second_uri = extract_data_uri(&second_html, "data:image/png;base64,");
    assert_ne!(second_uri, first_uri);
    assert_eq!(decode_png_uri(&second_uri).2, [10, 20, 30, 40, 50, 60]);
    assert_eq!(opened.preview_cache_stats().image_misses, 2);

    // Adding a mask/crop annotation invalidates cache and reflects the edit immediately.
    let masked_edit = runbook_publisher::ImageEdit {
        version: 1,
        objects: vec![],
        layer: None,
        crop: None,
        masks: vec![ImageRect {
            x: 0,
            y: 0,
            width: 1,
            height: 1,
        }],
    };
    let masked_uri = opened.preview_image(&path, Some(&masked_edit)).unwrap();
    assert_eq!(decode_png_uri(&masked_uri).2, [0, 0, 0, 40, 50, 60]);
    assert_eq!(opened.preview_cache_stats().image_misses, 3);

    // Putting the masked edit in the project preview reuses the just-computed cache entry.
    let mut edited_project = opened.project().clone();
    edited_project.steps[0].blocks[1] = Block::Editedimage {
        path: path.clone(),
        alt: "Mascherata".into(),
        edit: masked_edit,
    };
    let third_html = opened.preview(&edited_project).unwrap();
    assert_eq!(
        extract_data_uri(&third_html, "data:image/png;base64,"),
        masked_uri
    );
    assert_eq!(opened.preview_cache_stats().image_misses, 3);
    assert_eq!(opened.preview_cache_stats().image_hits, 1);
}

#[cfg(windows)]
#[test]
fn video_preview_reuses_cache_on_text_edits_and_invalidates_on_trim_or_file_change() {
    let root = tempfile::tempdir().unwrap();
    let archive = Archive::open(root.path()).unwrap();
    let mut opened = archive.create().unwrap();
    let fixture = fs::read(
        std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../fixtures/sample/risorse/esempio.mp4"),
    )
    .unwrap();
    let step = opened.project().steps[0].id.clone();
    let origin = opened.begin_video_import(&step, 0).unwrap();
    opened.complete_video_import(origin, &fixture).unwrap();

    // First preview encodes video into cache.
    let first_html = opened.preview(opened.project()).unwrap();
    let first_uri = extract_data_uri(&first_html, "data:video/mp4;base64,");
    assert_eq!(opened.preview_cache_stats().video_misses, 1);
    assert_eq!(opened.preview_cache_stats().video_hits, 0);

    // Text-only edit reuses cached encoded video.
    let mut text_edited = opened.project().clone();
    text_edited.title = "Solo testo modificato".into();
    let second_html = opened.preview(&text_edited).unwrap();
    assert!(second_html.contains("Solo testo modificato"));
    assert_eq!(
        extract_data_uri(&second_html, "data:video/mp4;base64,"),
        first_uri
    );
    assert_eq!(opened.preview_cache_stats().video_misses, 1);
    assert_eq!(opened.preview_cache_stats().video_hits, 1);

    // Trimming the video produces a new asset/range and invalidates cache.
    opened.trim_video(&step, 0, 200, 800).unwrap();
    let trimmed_html = opened.preview(opened.project()).unwrap();
    let trimmed_uri = extract_data_uri(&trimmed_html, "data:video/mp4;base64,");
    assert_ne!(trimmed_uri, first_uri);
    assert_eq!(opened.preview_cache_stats().video_misses, 2);

    // Tampering with the selected video file on disk invalidates cache immediately.
    let Block::Editedvideo { path, .. } = &opened.project().steps[0].blocks[0] else {
        panic!("expected edited video");
    };
    let video_file = root
        .path()
        .join("progetti")
        .join(&opened.project().id)
        .join(path);
    let saved_bytes = fs::read(&video_file).unwrap();
    let mut tampered = saved_bytes.clone();
    let last = tampered.len() - 1;
    tampered[last] ^= 1;
    fs::write(&video_file, &tampered).unwrap();
    assert!(opened.preview(opened.project()).is_err());
    fs::write(&video_file, &saved_bytes).unwrap();
}
