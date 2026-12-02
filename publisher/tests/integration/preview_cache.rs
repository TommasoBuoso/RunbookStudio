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

    let inline_bytes: Vec<u8> = opened.preview_image(&path, Some(&edit)).unwrap();
    assert_eq!(decoded(&inline_bytes).2, [0, 255, 0, 0, 0, 255]);

    let html_first = opened.preview(opened.project()).unwrap();
    assert!(!html_first.contains("data:image/png"));
    assert!(html_first.contains("img-src blob:"));
    assert!(html_first.contains("data-preview-media=\"image\""));

    let mut text_edited = opened.project().clone();
    text_edited.title = "Seconda versione testuale".into();
    text_edited.steps[0].title = "Titolo aggiornato".into();
    let html_second = opened.preview(&text_edited).unwrap();
    assert!(html_second.contains("Seconda versione testuale"));
    assert!(html_second.contains("Titolo aggiornato"));
    assert!(!html_second.contains("data:image/png"));

    let reopened = archive.open_project(&opened.project().id).unwrap();
    assert_eq!(
        reopened.preview_image(&path, Some(&edit)).unwrap(),
        inline_bytes
    );
}

#[test]
fn unmodified_image_preview_uses_fast_png_passthrough_while_publication_reencodes_clean_rgb() {
    let root = tempfile::tempdir().unwrap();
    let archive = Archive::open(root.path()).unwrap();
    let mut opened = archive.create().unwrap();

    let mut rgba_png = png(2, 1, &[255, 0, 0, 128, 0, 0, 255, 255]);
    rgba_png.extend_from_slice(b"ORIGINAL_TRAILING_BYTES");
    let path = opened.import_image(&rgba_png).unwrap();

    let mut project = opened.project().clone();
    project.title = "Pass-through PNG".into();
    project.authors = vec!["autore".into()];
    project.maintainer = "autore".into();
    project.steps[0].title = "Passaggio".into();
    project.steps[0].expected = "Visibile".into();
    project.steps[0].blocks = vec![Block::Image {
        path: path.clone(),
        alt: "Originale RGBA".into(),
    }];
    opened.save(project).unwrap();
    let mut opened = archive.open_project(&opened.project().id).unwrap();

    let preview_bytes = opened.preview_image(&path, None).unwrap();
    assert_eq!(preview_bytes, rgba_png);

    let status = opened
        .confirm_and_publish("collega", "2026-06-01", true)
        .unwrap();
    assert!(status.published, "{:?}", status.error);
    let published_png = fs::read(
        root.path()
            .join("pubblicato/catalogo/guides")
            .join(&opened.project().id)
            .join("versions/r2-v1/risorse/immagine-0-0.png"),
    )
    .unwrap();
    assert_ne!(published_png, rgba_png);
    let mut reader = png::Decoder::new(std::io::Cursor::new(&published_png))
        .read_info()
        .unwrap();
    assert_eq!(reader.info().color_type, png::ColorType::Rgb);

    let source_file = root
        .path()
        .join("progetti")
        .join(&opened.project().id)
        .join(&path);
    let mut corrupt_idat = png(2, 1, &[255, 0, 0, 255, 0, 0, 255, 255]);
    let idat = corrupt_idat.windows(4).position(|w| w == b"IDAT").unwrap();
    corrupt_idat[idat + 4] ^= 0xFF;
    fs::write(&source_file, &corrupt_idat).unwrap();

    assert_eq!(opened.preview_image(&path, None).unwrap(), corrupt_idat);
    assert!(!opened.readiness("collega", "2026-06-01").is_empty());
    assert!(opened
        .confirm_and_publish("collega", "2026-06-01", true)
        .is_err());

    fs::write(&source_file, b"not a png").unwrap();
    assert!(opened.preview(opened.project()).is_ok());
    assert!(opened.preview_image(&path, None).is_err());

    fs::remove_file(&source_file).unwrap();
    assert!(opened.preview(opened.project()).is_ok());
    assert!(opened.preview_image(&path, None).is_err());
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

    let first_bytes = opened.preview_image(&path, None).unwrap();
    assert_eq!(first_bytes, original_pixels);

    let source_file = root
        .path()
        .join("progetti")
        .join(&opened.project().id)
        .join(&path);
    let updated_pixels = png(2, 1, &[10, 20, 30, 255, 40, 50, 60, 255]);
    fs::write(&source_file, &updated_pixels).unwrap();

    let second_bytes = opened.preview_image(&path, None).unwrap();
    assert_ne!(second_bytes, first_bytes);
    assert_eq!(second_bytes, updated_pixels);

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
    let masked_bytes = opened.preview_image(&path, Some(&masked_edit)).unwrap();
    assert_eq!(decoded(&masked_bytes).2, [0, 0, 0, 40, 50, 60]);

    let mut edited_project = opened.project().clone();
    edited_project.steps[0].blocks[1] = Block::Editedimage {
        path: path.clone(),
        alt: "Mascherata".into(),
        edit: masked_edit,
    };
    let third_html = opened.preview(&edited_project).unwrap();
    assert!(!third_html.contains("data:image/png"));
    assert!(third_html.contains("data-preview-media=\"image\""));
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

    let first_html = opened.preview(opened.project()).unwrap();
    assert!(!first_html.contains("data:video/mp4"));
    assert!(first_html.contains("media-src blob:"));
    assert!(first_html.contains("data-preview-media=\"video\""));
    let first_block = opened.project().steps[0].blocks[0].clone();
    let first_bytes = opened.preview_video(&first_block).unwrap();

    let mut text_edited = opened.project().clone();
    text_edited.title = "Solo testo modificato".into();
    let second_html = opened.preview(&text_edited).unwrap();
    assert!(second_html.contains("Solo testo modificato"));
    assert!(!second_html.contains("data:video/mp4"));
    assert_eq!(opened.preview_video(&first_block).unwrap(), first_bytes);

    opened.trim_video(&step, 0, 200, 800).unwrap();
    let trimmed_html = opened.preview(opened.project()).unwrap();
    assert!(!trimmed_html.contains("data:video/mp4"));
    assert!(trimmed_html.contains("data-preview-media=\"video\""));
    let trimmed_block = opened.project().steps[0].blocks[0].clone();
    let trimmed_bytes = opened.preview_video(&trimmed_block).unwrap();
    assert_ne!(trimmed_bytes, first_bytes);

    let Block::Editedvideo { path, .. } = &trimmed_block else {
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
    assert!(opened.preview(opened.project()).is_ok());
    assert!(opened.preview_video(&trimmed_block).is_err());
    fs::write(&video_file, &saved_bytes).unwrap();
    assert_eq!(opened.preview_video(&trimmed_block).unwrap(), saved_bytes);
}

fn minimal_structural_mp4() -> Vec<u8> {
    let mut bytes = Vec::new();
    bytes.extend_from_slice(&16u32.to_be_bytes());
    bytes.extend_from_slice(b"ftyp");
    bytes.extend_from_slice(b"isom");
    bytes.extend_from_slice(&0u32.to_be_bytes());
    bytes.extend_from_slice(&8u32.to_be_bytes());
    bytes.extend_from_slice(b"moov");
    bytes.extend_from_slice(&8u32.to_be_bytes());
    bytes.extend_from_slice(b"mdat");
    bytes
}

#[test]
fn video_preview_uses_structural_mp4_without_transcoding_while_verification_and_publication_reject_undecodable_mp4() {
    let root = tempfile::tempdir().unwrap();
    let archive = Archive::open(root.path()).unwrap();
    let mut opened = archive.create().unwrap();

    let project_dir = root.path().join("progetti").join(&opened.project().id);
    let resources_dir = project_dir.join("risorse");
    fs::create_dir_all(&resources_dir).unwrap();
    let structural_mp4 = minimal_structural_mp4();
    let video_path = "risorse/video-strutturale.mp4".to_string();
    fs::write(project_dir.join(&video_path), &structural_mp4).unwrap();

    let mut project = opened.project().clone();
    project.title = "Confine validazione video".into();
    project.authors = vec!["autore".into()];
    project.maintainer = "autore".into();
    project.steps[0].title = "Passaggio video".into();
    project.steps[0].expected = "Video controllato".into();
    let video_block = Block::Video {
        path: video_path.clone(),
        alt: "Clip strutturale".into(),
    };
    project.steps[0].blocks = vec![video_block.clone()];
    opened.save(project).unwrap();
    let mut opened = archive.open_project(&opened.project().id).unwrap();

    let html = opened.preview(opened.project()).unwrap();
    assert!(!html.contains("data:video/mp4"));
    assert!(html.contains("media-src blob:"));
    assert!(html.contains("data-preview-media=\"video\""));
    assert!(html.contains("Caricamento video…"));

    let preview_bytes = opened.preview_video(&video_block).unwrap();
    assert_eq!(preview_bytes, structural_mp4);

    assert!(!opened.readiness("collega", "2026-06-01").is_empty());
    assert!(opened
        .confirm_and_publish("collega", "2026-06-01", true)
        .is_err());

    let stale_edited = Block::Editedvideo {
        path: video_path.clone(),
        original: video_path.clone(),
        alt: "Clip tagliata".into(),
        start_ms: 0,
        end_ms: 500,
        binding: None,
    };
    assert!(opened
        .preview_video(&stale_edited)
        .unwrap_err()
        .contains("Riapplicare il taglio video"));

    let traversal = Block::Video {
        path: "risorse/../../external.mp4".into(),
        alt: "Esterno".into(),
    };
    assert!(opened.preview_video(&traversal).is_err());

    fs::write(project_dir.join(&video_path), b"not an mp4").unwrap();
    assert!(opened.preview(opened.project()).is_ok());
    assert!(opened.preview_video(&video_block).is_err());

    fs::remove_file(project_dir.join(&video_path)).unwrap();
    assert!(opened.preview(opened.project()).is_ok());
    assert!(opened.preview_video(&video_block).is_err());
}
