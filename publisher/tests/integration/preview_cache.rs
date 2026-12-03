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

fn collect_paths(root: &std::path::Path) -> std::collections::BTreeSet<std::path::PathBuf> {
    fn walk(
        base: &std::path::Path,
        current: &std::path::Path,
        out: &mut std::collections::BTreeSet<std::path::PathBuf>,
    ) {
        for entry in fs::read_dir(current).unwrap() {
            let entry = entry.unwrap();
            let path = entry.path();
            out.insert(path.strip_prefix(base).unwrap().to_path_buf());
            if path.is_dir() {
                walk(base, &path, out);
            }
        }
    }
    let mut paths = std::collections::BTreeSet::new();
    walk(root, root, &mut paths);
    paths
}

fn minimal_mp4_with_brand(brand: &[u8; 4]) -> Vec<u8> {
    let mut bytes = Vec::new();
    bytes.extend_from_slice(&16u32.to_be_bytes());
    bytes.extend_from_slice(b"ftyp");
    bytes.extend_from_slice(brand);
    bytes.extend_from_slice(&0u32.to_be_bytes());
    bytes.extend_from_slice(&8u32.to_be_bytes());
    bytes.extend_from_slice(b"moov");
    bytes.extend_from_slice(&8u32.to_be_bytes());
    bytes.extend_from_slice(b"mdat");
    bytes
}

#[test]
fn session_cache_reuses_media_across_project_switches_without_creating_disk_cache_files() {
    let root = tempfile::tempdir().unwrap();
    let archive = Archive::open(root.path()).unwrap();

    let shared_image = "risorse/immagine-condivisa.png".to_string();
    let shared_video = "risorse/video-condiviso.mp4".to_string();

    let mut opened_a = archive.create().unwrap();
    let dir_a = root.path().join("progetti").join(&opened_a.project().id);
    fs::create_dir_all(dir_a.join("risorse")).unwrap();
    let pixels_a = png(2, 1, &[255, 0, 0, 255, 0, 0, 255, 255]);
    let video_a = minimal_mp4_with_brand(b"isom");
    fs::write(dir_a.join(&shared_image), &pixels_a).unwrap();
    fs::write(dir_a.join(&shared_video), &video_a).unwrap();
    let objects_a = vec![runbook_publisher::ImageObject {
        id: "box-a".into(),
        kind: runbook_publisher::ImageObjectKind::Rectangle,
        direction: None,
        x: 0,
        y: 0,
        width: 1,
        height: 1,
        text: None,
    }];
    let layer_a = opened_a
        .create_annotation_layer(&objects_a, &png(2, 1, &[0, 255, 0, 255, 0, 0, 0, 0]))
        .unwrap();
    let edit_a = runbook_publisher::ImageEdit {
        version: 1,
        objects: objects_a,
        layer: Some(layer_a),
        crop: None,
        masks: vec![],
    };
    let video_block_a = Block::Video {
        path: shared_video.clone(),
        alt: "Video A".into(),
    };
    let mut project_a = opened_a.project().clone();
    project_a.steps[0].blocks.push(Block::Editedimage {
        path: shared_image.clone(),
        alt: "Immagine A".into(),
        edit: edit_a.clone(),
    });
    project_a.steps[0].blocks.push(video_block_a.clone());
    opened_a.save(project_a).unwrap();
    let id_a = opened_a.project().id.clone();

    let mut opened_b = archive.create().unwrap();
    let dir_b = root.path().join("progetti").join(&opened_b.project().id);
    fs::create_dir_all(dir_b.join("risorse")).unwrap();
    let pixels_b = png(2, 1, &[10, 20, 30, 255, 40, 50, 60, 255]);
    let video_b = minimal_mp4_with_brand(b"mp42");
    fs::write(dir_b.join(&shared_image), &pixels_b).unwrap();
    fs::write(dir_b.join(&shared_video), &video_b).unwrap();
    let edit_b = runbook_publisher::ImageEdit {
        version: 1,
        objects: vec![],
        layer: None,
        crop: None,
        masks: vec![ImageRect {
            x: 1,
            y: 0,
            width: 1,
            height: 1,
        }],
    };
    let video_block_b = Block::Video {
        path: shared_video.clone(),
        alt: "Video B".into(),
    };
    let mut project_b = opened_b.project().clone();
    project_b.steps[0].blocks.push(Block::Editedimage {
        path: shared_image.clone(),
        alt: "Immagine B".into(),
        edit: edit_b.clone(),
    });
    project_b.steps[0].blocks.push(video_block_b.clone());
    opened_b.save(project_b).unwrap();
    let id_b = opened_b.project().id.clone();

    let before_paths = collect_paths(root.path());

    let opened_a = archive.open_project(&id_a).unwrap();
    assert!(opened_a.preview(opened_a.project()).is_ok());
    let composed_a = opened_a.preview_image(&shared_image, Some(&edit_a)).unwrap();
    assert_eq!(decoded(&composed_a).2, [0, 255, 0, 0, 0, 255]);
    assert_eq!(opened_a.preview_video(&video_block_a).unwrap(), video_a);

    let opened_b = archive.open_project(&id_b).unwrap();
    assert!(opened_b.preview(opened_b.project()).is_ok());
    let composed_b = opened_b.preview_image(&shared_image, Some(&edit_b)).unwrap();
    assert_eq!(decoded(&composed_b).2, [10, 20, 30, 0, 0, 0]);
    assert_eq!(opened_b.preview_video(&video_block_b).unwrap(), video_b);

    let reopened_a = archive.open_project(&id_a).unwrap();
    assert_eq!(
        reopened_a.preview_image(&shared_image, Some(&edit_a)).unwrap(),
        composed_a
    );
    assert_eq!(reopened_a.preview_video(&video_block_a).unwrap(), video_a);

    let reopened_b = archive.open_project(&id_b).unwrap();
    assert_eq!(
        reopened_b.preview_image(&shared_image, Some(&edit_b)).unwrap(),
        composed_b
    );
    assert_eq!(reopened_b.preview_video(&video_block_b).unwrap(), video_b);

    assert_eq!(collect_paths(root.path()), before_paths);
}

#[test]
fn session_cache_invalidates_immediately_on_image_layer_crop_mask_and_video_changes() {
    let root = tempfile::tempdir().unwrap();
    let archive = Archive::open(root.path()).unwrap();
    let mut opened = archive.create().unwrap();

    let project_dir = root.path().join("progetti").join(&opened.project().id);
    fs::create_dir_all(project_dir.join("risorse")).unwrap();

    let image_path = opened
        .import_image(&png(2, 1, &[255, 0, 0, 255, 0, 0, 255, 255]))
        .unwrap();
    let objects = vec![runbook_publisher::ImageObject {
        id: "rect-1".into(),
        kind: runbook_publisher::ImageObjectKind::Rectangle,
        direction: None,
        x: 0,
        y: 0,
        width: 1,
        height: 1,
        text: None,
    }];
    let layer_path = opened
        .create_annotation_layer(&objects, &png(2, 1, &[0, 255, 0, 255, 0, 0, 0, 0]))
        .unwrap();
    let edit = runbook_publisher::ImageEdit {
        version: 1,
        objects: objects.clone(),
        layer: Some(layer_path.clone()),
        crop: None,
        masks: vec![],
    };

    let video_path = "risorse/video-sessione.mp4".to_string();
    let video_v1 = minimal_mp4_with_brand(b"isom");
    fs::write(project_dir.join(&video_path), &video_v1).unwrap();
    let video_block = Block::Video {
        path: video_path.clone(),
        alt: "Clip".into(),
    };

    let mut project = opened.project().clone();
    project.steps[0].blocks.push(Block::Editedimage {
        path: image_path.clone(),
        alt: "Annotata".into(),
        edit: edit.clone(),
    });
    project.steps[0].blocks.push(video_block.clone());
    opened.save(project).unwrap();
    let id = opened.project().id.clone();

    let opened = archive.open_project(&id).unwrap();
    let initial = opened.preview_image(&image_path, Some(&edit)).unwrap();
    assert_eq!(decoded(&initial).2, [0, 255, 0, 0, 0, 255]);
    assert_eq!(opened.preview_video(&video_block).unwrap(), video_v1);

    let reopened = archive.open_project(&id).unwrap();
    assert_eq!(
        reopened.preview_image(&image_path, Some(&edit)).unwrap(),
        initial
    );

    let updated_source = png(2, 1, &[255, 0, 0, 255, 100, 110, 120, 255]);
    fs::write(project_dir.join(&image_path), &updated_source).unwrap();
    let after_source_change = reopened.preview_image(&image_path, Some(&edit)).unwrap();
    assert_eq!(decoded(&after_source_change).2, [0, 255, 0, 100, 110, 120]);

    let updated_layer_path = reopened
        .create_annotation_layer(&objects, &png(2, 1, &[255, 255, 0, 255, 0, 0, 0, 0]))
        .unwrap();
    let updated_layer_bytes = fs::read(project_dir.join(&updated_layer_path)).unwrap();
    fs::remove_file(project_dir.join(&updated_layer_path)).unwrap();
    fs::write(project_dir.join(&layer_path), &updated_layer_bytes).unwrap();
    let after_layer_change = reopened.preview_image(&image_path, Some(&edit)).unwrap();
    assert_eq!(
        decoded(&after_layer_change).2,
        [255, 255, 0, 100, 110, 120]
    );

    let cropped_and_masked = runbook_publisher::ImageEdit {
        version: 1,
        objects: vec![],
        layer: None,
        crop: Some(ImageRect {
            x: 1,
            y: 0,
            width: 1,
            height: 1,
        }),
        masks: vec![],
    };
    let cropped = reopened
        .preview_image(&image_path, Some(&cropped_and_masked))
        .unwrap();
    assert_eq!(decoded(&cropped), (1, 1, vec![100, 110, 120]));

    let masked = runbook_publisher::ImageEdit {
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
    let masked_bytes = reopened.preview_image(&image_path, Some(&masked)).unwrap();
    assert_eq!(decoded(&masked_bytes).2, [0, 0, 0, 100, 110, 120]);

    fs::write(
        project_dir.join(&layer_path),
        png(2, 1, &[0, 0, 0, 0, 0, 0, 0, 0]),
    )
    .unwrap();
    assert!(reopened.preview_image(&image_path, Some(&edit)).is_err());

    let before_video_update = collect_paths(root.path());
    let video_v2 = minimal_mp4_with_brand(b"iso2");
    fs::write(project_dir.join(&video_path), &video_v2).unwrap();
    assert_eq!(reopened.preview_video(&video_block).unwrap(), video_v2);

    fs::write(project_dir.join(&video_path), b"corrotto").unwrap();
    assert!(reopened.preview_video(&video_block).is_err());

    assert_eq!(collect_paths(root.path()), before_video_update);
}

#[test]
fn preview_only_css_stays_out_of_published_reader_stylesheet() {
    let root = tempfile::tempdir().unwrap();
    let archive = Archive::open(root.path()).unwrap();
    let project = archive.create().unwrap();
    let html = project.preview(project.project()).unwrap();
    assert!(html.contains(".preview-media-slot"));
    assert!(html.contains(".preview-media-error"));

    let published_css = include_str!("../../src/reader.css");
    assert!(!published_css.contains(".preview-media-slot"));
    assert!(!published_css.contains(".preview-media-error"));
}
