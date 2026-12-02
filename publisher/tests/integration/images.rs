use runbook_publisher::{Archive, Block};
use std::fs;

fn image() -> Vec<u8> {
    vec![
        137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 0, 1, 0, 0, 0, 1, 8, 4,
        0, 0, 0, 181, 28, 12, 2, 0, 0, 0, 11, 73, 68, 65, 84, 120, 218, 99, 100, 248, 15, 0, 1, 5,
        1, 1, 39, 24, 227, 102, 0, 0, 0, 0, 73, 69, 78, 68, 174, 66, 96, 130,
    ]
}

#[test]
fn author_captures_at_an_insertion_point_and_reopens_the_owned_image() {
    let root = tempfile::tempdir().unwrap();
    let archive = Archive::open(root.path()).unwrap();
    let mut opened = archive.create().unwrap();
    let origin = opened.begin_image_capture(&opened.project().steps[0].id, 1, false).unwrap();
    opened.complete_image_capture(origin, &image()).unwrap();
    let reopened = archive.open_project(&opened.project().id).unwrap();
    assert_eq!(reopened.project().steps[0].blocks.len(), 2);
    let Block::Image { path, .. } = &reopened.project().steps[0].blocks[1] else { panic!("missing capture") };
    assert_eq!(fs::read(root.path().join("progetti").join(&reopened.project().id).join(path)).unwrap(), image());
    let html = reopened.preview(reopened.project()).unwrap();
    assert!(!html.contains("data:image/png"));
    assert!(html.contains("data-preview-media=\"image\""));
    assert_eq!(reopened.preview_image(path, None).unwrap(), image());
}

#[test]
fn stale_capture_never_enters_another_project_or_changed_deleted_destination() {
    let root = tempfile::tempdir().unwrap();
    let archive = Archive::open(root.path()).unwrap();
    let mut opened = archive.create().unwrap();
    let mut other = archive.create().unwrap();
    let step = opened.project().steps[0].id.clone();
    let origin = opened.begin_image_capture(&step, 0, false).unwrap();
    assert!(other.complete_image_capture(origin, &image()).is_err());
    assert_eq!(other.project().steps[0].blocks.len(), 1);
    for delete in [false, true] {
        let origin = opened.begin_image_capture(&step, 0, false).unwrap();
        let mut changed = opened.project().clone();
        if delete { changed.steps.clear(); } else { changed.title = "Nuova revisione".into(); }
        opened.save(changed).unwrap();
        let before = opened.project().clone();
        assert!(opened.complete_image_capture(origin, &image()).is_err());
        assert_eq!(opened.project(), &before);
    }
    assert!(!root.path().join("progetti").join(&other.project().id).join("risorse").exists());
}

#[test]
fn capture_replaces_only_the_chosen_image_and_publishes_through_the_import_flow() {
    let root = tempfile::tempdir().unwrap();
    let archive = Archive::open(root.path()).unwrap();
    let mut opened = archive.create().unwrap();
    let path = opened.import_image(&image()).unwrap();
    let mut p = opened.project().clone();
    p.title = "Cattura".into(); p.authors = vec!["autore".into()]; p.maintainer = "autore".into();
    p.steps[0].title = "Osserva".into(); p.steps[0].expected = "Visibile".into();
    p.steps[0].blocks = vec![Block::Image { path: path.clone(), alt: "Descrizione conservata".into() }];
    opened.save(p).unwrap();
    let step = opened.project().steps[0].id.clone();
    assert!(opened.begin_image_capture(&step, 1, true).is_err());
    let origin = opened.begin_image_capture(&step, 0, true).unwrap();
    assert!(opened.complete_image_capture(origin, b"not a PNG").is_err());
    assert_eq!(opened.project().steps[0].blocks[0], Block::Image { path: path.clone(), alt: "Descrizione conservata".into() });
    let origin = opened.begin_image_capture(&step, 0, true).unwrap();
    opened.complete_image_capture(origin, &image()).unwrap();
    let Block::Image { path: captured, alt } = &opened.project().steps[0].blocks[0] else { panic!("missing image") };
    assert_ne!(captured, &path);
    assert_eq!(alt, "Descrizione conservata");
    let captured = captured.clone();
    let status = opened.confirm_and_publish("collega", "2026-06-01", true).unwrap();
    assert!(status.published, "{:?}", status.error);
    let published = root.path().join("pubblicato/catalogo/guides").join(&opened.project().id).join("versions/r3-v1");
    assert!(!published.join(captured).exists());
    let output = fs::read(published.join("risorse/immagine-0-0.png")).unwrap();
    assert_eq!(png::Decoder::new(std::io::Cursor::new(output)).read_info().unwrap().info().color_type, png::ColorType::Rgb);
    assert!(!published.join(path).exists());
}

#[test]
fn external_revision_or_deleted_project_refuses_capture_without_insertion() {
    let root = tempfile::tempdir().unwrap();
    let archive = Archive::open(root.path()).unwrap();
    let mut opened = archive.create().unwrap();
    let step = opened.project().steps[0].id.clone();
    let origin = opened.begin_image_capture(&step, 0, false).unwrap();
    let mut external = archive.open_project(&opened.project().id).unwrap();
    let mut p = external.project().clone(); p.steps.clear(); external.save(p).unwrap();
    assert!(opened.complete_image_capture(origin, &image()).is_err());
    assert!(archive.open_project(&opened.project().id).unwrap().project().steps.is_empty());
    let mut opened = archive.create().unwrap();
    let origin = opened.begin_image_capture(&opened.project().steps[0].id, 0, false).unwrap();
    let directory = root.path().join("progetti").join(&opened.project().id);
    fs::remove_dir_all(&directory).unwrap();
    assert!(opened.complete_image_capture(origin, &image()).is_err());
    assert!(!directory.exists());
}

#[test]
fn invalid_media_and_unsafe_sources_never_damage_the_draft() {
    let root = tempfile::tempdir().unwrap();
    let archive = Archive::open(root.path()).unwrap();
    let opened = archive.create().unwrap();
    let source = root.path().join("progetti").join(&opened.project().id);
    let original = fs::read(source.join("progetto.json")).unwrap();
    let valid = image();
    let mut corrupt = valid.clone();
    corrupt[45] ^= 1;
    for bytes in [
        b"\xff\xd8\xffJPEG".as_slice(),
        b"<svg/>",
        &corrupt,
        &valid[..8],
        &valid[..40],
        &valid[..valid.len() - 1],
    ] {
        assert!(opened.import_image(bytes).is_err());
    }
    let mut huge = Vec::new();
    {
        let encoder = png::Encoder::new(&mut huge, 16385, 1);
        let mut writer = encoder.write_header().unwrap();
        writer.write_image_data(&vec![0; 16385]).unwrap();
    }
    assert!(opened.import_image(&huge).is_err());
    let mut animated = Vec::new();
    {
        let mut encoder = png::Encoder::new(&mut animated, 1, 1);
        encoder.set_animated(1, 0).unwrap();
        let mut writer = encoder.write_header().unwrap();
        writer.write_image_data(&[0]).unwrap();
    }
    assert!(opened
        .import_image(&animated)
        .unwrap_err()
        .contains("animato"));
    let mut bomb = Vec::new();
    {
        let mut writer = png::Encoder::new(&mut bomb, 8192, 8193)
            .write_header()
            .unwrap();
        writer.write_image_data(&vec![0; 8192 * 8193]).unwrap();
    }
    assert!(bomb.len() < 1024 * 1024);
    assert!(opened.import_image(&bomb).unwrap_err().contains("64 MiB"));
    assert!(opened.import_image(&vec![0; 64 * 1024 * 1024 + 1]).is_err());
    assert!(opened.import_image_file(root.path()).is_err());
    fs::write(root.path().join("outside.png"), valid).unwrap();
    assert!(opened
        .import_image_file(&source.join("../../outside.png"))
        .is_err());
    assert_eq!(fs::read(source.join("progetto.json")).unwrap(), original);
    assert!(!source.join("risorse").exists());
}

#[cfg(windows)]
#[test]
fn image_import_and_publication_refuse_junctions() {
    let root = tempfile::tempdir().unwrap();
    let outside = tempfile::tempdir().unwrap();
    fs::write(outside.path().join("external.png"), image()).unwrap();
    let archive = Archive::open(root.path()).unwrap();
    let mut opened = archive.create().unwrap();
    let source = root.path().join("progetti").join(&opened.project().id);
    let resources = source.join("risorse");
    let mut p = opened.project().clone();
    p.title = "Guida".into();
    p.authors = vec!["autore".into()];
    p.maintainer = "autore".into();
    p.steps[0].title = "Osserva".into();
    p.steps[0].expected = "Visibile".into();
    p.steps[0].blocks = vec![Block::Image {
        path: "risorse/external.png".into(),
        alt: "Descrizione".into(),
    }];
    opened.save(p).unwrap();
    let result = std::process::Command::new("cmd")
        .args(["/C", "mklink", "/J"])
        .arg(&resources)
        .arg(outside.path())
        .output()
        .unwrap();
    assert!(result.status.success());
    assert!(opened.import_image(&image()).is_err());
    assert!(opened
        .import_image_file(&resources.join("external.png"))
        .is_err());
    assert!(opened
        .confirm_and_publish("collega", "2026-06-01", true)
        .is_err());
    assert!(opened.preview_image("risorse/external.png", None).is_err());
    assert!(!opened.readiness("collega", "2026-06-01").is_empty());
    assert_eq!(fs::read_dir(outside.path()).unwrap().count(), 1);
    assert_eq!(
        fs::read(outside.path().join("external.png")).unwrap(),
        image()
    );
    fs::remove_dir(resources).unwrap();
}

#[test]
fn author_imports_owned_image_removes_external_source_and_publishes_offline() {
    let root = tempfile::tempdir().unwrap();
    let archive = Archive::open(root.path()).unwrap();
    let mut opened = archive.create().unwrap();
    let external = root.path().join("external.not-png");
    fs::write(&external, image()).unwrap();
    let path = opened.import_image_file(&external).unwrap();
    let unused = opened.import_image(&image()).unwrap();
    fs::remove_file(external).unwrap();
    let mut p = opened.project().clone();
    p.title = "Immagini".into();
    p.authors = vec!["autore".into()];
    p.maintainer = "autore".into();
    p.steps[0].title = "Osserva".into();
    p.steps[0].expected = "Immagine visibile".into();
    p.steps[0].blocks.clear();
    p.steps[0].blocks.insert(
        0,
        Block::Image {
            path: path.clone(),
            alt: String::new(),
        },
    );
    opened.save(p).unwrap();
    assert!(!opened.readiness("collega", "2026-06-01").is_empty());
    let mut p = opened.project().clone();
    if let Block::Image { alt, .. } = &mut p.steps[0].blocks[0] {
        *alt = "Punto di controllo".into();
    }
    opened.save(p).unwrap();
    let mut reopened = archive.open_project(&opened.project().id).unwrap();
    let html = reopened.preview(reopened.project()).unwrap();
    assert!(!html.contains("data:image/png"));
    assert!(html.contains("data-preview-media=\"image\""));
    assert_eq!(reopened.preview_image(&path, None).unwrap(), image());
    let status = reopened
        .confirm_and_publish("collega", "2026-06-01", true)
        .unwrap();
    assert!(status.published, "{:?}", status.error);
    assert!(
        archive
            .open_project(&opened.project().id)
            .unwrap()
            .publication_status()
            .unwrap()
            .verified
    );
    let source = root.path().join("progetti").join(&opened.project().id);
    let mut replacement = Vec::new();
    {
        let mut writer = png::Encoder::new(&mut replacement, 2, 1)
            .write_header()
            .unwrap();
        writer.write_image_data(&[0, 255]).unwrap();
    }
    fs::write(source.join(&path), replacement).unwrap();
    assert!(!reopened.publication_status().unwrap().verified);
    assert!(reopened.retry_publication().is_err());
    fs::write(source.join(&path), image()).unwrap();
    assert!(reopened.publication_status().unwrap().verified);
    let publication = root
        .path()
        .join("pubblicato/catalogo/guides")
        .join(&opened.project().id)
        .join("versions/r3-v1");
    assert!(!publication.join(&path).exists());
    let published_bytes = fs::read(publication.join("risorse/immagine-0-0.png")).unwrap();
    assert!(!publication.join(unused).exists());
    assert_eq!(
        fs::read_dir(publication.join("risorse")).unwrap().count(),
        1
    );
    let bytes = published_bytes.clone();
    let mut decoder = png::Decoder::new(std::io::Cursor::new(bytes))
        .read_info()
        .unwrap();
    let mut pixels = vec![0; decoder.output_buffer_size().unwrap()];
    let frame = decoder.next_frame(&mut pixels).unwrap();
    assert_eq!((frame.width, frame.height), (1, 1));
    assert_eq!(frame.color_type, png::ColorType::Rgb);
    assert_eq!(&pixels[..frame.buffer_size()], &[0, 0, 0]);
    assert!(fs::read_to_string(publication.join("index.html"))
        .unwrap()
        .contains("alt=\"Punto di controllo\""));
    let restored = reopened.project().clone();
    let mut deleted = restored.clone();
    deleted.steps[0].blocks.remove(0);
    reopened.save(deleted).unwrap();
    assert!(!reopened.publication_status().unwrap().verified);
    let mut undo = reopened.project().clone();
    undo.steps = restored.steps;
    reopened.save(undo).unwrap();
    let html = reopened.preview(reopened.project()).unwrap();
    assert!(!html.contains("data:image/png"));
    assert!(html.contains("data-preview-media=\"image\""));
    assert_eq!(reopened.preview_image(&path, None).unwrap(), image());
    assert_eq!(fs::read(publication.join("risorse/immagine-0-0.png")).unwrap(), published_bytes);
    reopened.preserve_local(reopened.project().clone()).unwrap();
    let source = root.path().join("progetti").join(&opened.project().id);
    fs::remove_file(source.join(&path)).unwrap();
    reopened.resolve_recovery(true).unwrap();
    let reopened = archive.open_project(&opened.project().id).unwrap();
    let Block::Image { path: recovered_path, .. } = &reopened.project().steps[0].blocks[0] else {
        panic!("missing recovered image");
    };
    let html = reopened.preview(reopened.project()).unwrap();
    assert!(!html.contains("data:image/png"));
    assert!(html.contains("data-preview-media=\"image\""));
    assert_eq!(reopened.preview_image(recovered_path, None).unwrap(), image());
}
