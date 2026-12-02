use crate::synthetic_video;
use runbook_publisher::{Archive, Block};
use std::fs;

#[test]
fn synthetic_aac_survives_import_trim_reopen_and_publication() {
    let root = tempfile::tempdir().unwrap();
    let external = root.path().join("input.mp4");
    synthetic_video::synthesize(&external).unwrap();
    let source_info = runbook_recorder::inspect(&external).unwrap();
    eprintln!("synthetic source: {source_info:?}");
    assert_eq!(source_info.video_codec, "H264");
    assert_eq!(source_info.audio_codec.as_deref(), Some("AAC"));
    let archive = Archive::open(root.path()).unwrap();
    let mut opened = archive.create().unwrap();
    let step = opened.project().steps[0].id.clone();
    let origin = opened.begin_video_import(&step, 0).unwrap();
    opened.complete_video_import_file(origin, &external).unwrap();
    fs::remove_file(external).unwrap();
    let mut p = opened.project().clone();
    p.title = "Audio".into(); p.authors = vec!["autore".into()]; p.maintainer = "autore".into();
    p.steps[0].title = "Guarda".into(); p.steps[0].expected = "Visibile".into(); p.steps[0].blocks.truncate(1);
    if let Block::Editedvideo { alt, .. } = &mut p.steps[0].blocks[0] { *alt = "Video con audio".into(); }
    opened.save(p).unwrap();
    opened.trim_video(&step, 0, 500, 1500).unwrap();
    let mut reopened = archive.open_project(&opened.project().id).unwrap();
    let Block::Editedvideo { path, .. } = &reopened.project().steps[0].blocks[0] else { panic!() };
    let path = path.clone();
    let info = runbook_recorder::inspect(&root.path().join("progetti").join(&opened.project().id).join(&path)).unwrap();
    assert_eq!(info.audio_codec.as_deref(), Some("AAC"));
    assert!(info.duration_ms.abs_diff(1000) <= 100);
    let status = reopened.confirm_and_publish("collega", "2026-06-01", true).unwrap();
    assert!(status.published, "{:?}", status.error);
    let version = root.path().join("pubblicato/catalogo/guides").join(&opened.project().id)
        .join(format!("versions/r{}-v1", reopened.project().revision));
    let published = runbook_recorder::inspect(&version.join(path)).unwrap();
    assert_eq!(published.audio_codec.as_deref(), Some("AAC"));
    assert!(published.duration_ms.abs_diff(1000) <= 100);
}

#[test]
fn live_microphone_profile_accepts_mono_and_stereo_device_formats_without_capture() {
    for (rate, channels) in [(44_100, 1), (48_000, 1), (48_000, 2)] {
        let root = tempfile::tempdir().unwrap();
        let external = root.path().join("input.mp4");
        synthetic_video::synthesize_format(&external, rate, channels).unwrap();
        let info = runbook_recorder::inspect(&external).unwrap();
        assert_eq!(info.video_codec, "H264");
        assert_eq!(info.audio_codec.as_deref(), Some("AAC"));
        let archive = Archive::open(root.path()).unwrap();
        let mut opened = archive.create().unwrap();
        let step = opened.project().steps[0].id.clone();
        let origin = opened.begin_video_import(&step, 0).unwrap();
        opened.complete_video_import_file(origin, &external).unwrap();
        let reopened = archive.open_project(&opened.project().id).unwrap();
        let Block::Editedvideo { path, .. } = &reopened.project().steps[0].blocks[0] else { panic!("Missing imported video") };
        assert!(reopened.video_info(path).unwrap().has_audio);
    }
}

#[test]
fn invalid_video_intervals_corruption_and_stale_targets_preserve_all_materials() {
    let root = tempfile::tempdir().unwrap();
    let archive = Archive::open(root.path()).unwrap();
    let mut opened = archive.create().unwrap();
    let step = opened.project().steps[0].id.clone();
    let origin = opened.begin_video_import(&step, 0).unwrap();
    opened.complete_video_import(origin, &fixture()).unwrap();
    let source = root.path().join("progetti").join(&opened.project().id);
    let before = opened.project().clone();
    let source_json = fs::read(source.join("progetto.json")).unwrap();
    let Block::Editedvideo {
        path,
        original,
        end_ms: duration,
        ..
    } = &before.steps[0].blocks[0]
    else {
        panic!()
    };
    let selected = fs::read(source.join(path)).unwrap();
    let count = fs::read_dir(source.join("risorse")).unwrap().count();
    for (start, end) in [
        (0, 0),
        (200, 100),
        (0, duration + 1),
        (u64::MAX - 1, u64::MAX),
    ] {
        assert!(opened.trim_video(&step, 0, start, end).is_err());
    }
    let mut unknown_codec = fixture();
    let avc = unknown_codec
        .windows(4)
        .position(|bytes| bytes == b"avc1")
        .unwrap();
    for i in (avc..unknown_codec.len() - 3).rev() {
        if &unknown_codec[i..i + 4] == b"avc1" {
            unknown_codec[i..i + 4].copy_from_slice(b"zzzz");
        }
    }
    let valid = fixture();
    for bytes in [
        b"RIFF arbitrary AVI".as_slice(),
        b"not video",
        &valid[..16],
        &valid[..valid.len() / 2],
        &unknown_codec,
    ] {
        let origin = opened.begin_video_import(&step, 0).unwrap();
        assert!(opened.complete_video_import(origin, bytes).is_err());
    }
    fs::write(source.join(original), b"corrupt original").unwrap();
    assert!(opened.trim_video(&step, 0, 0, *duration).is_err());
    assert_eq!(
        fs::read(source.join(original)).unwrap(),
        b"corrupt original"
    );
    assert_eq!(fs::read(source.join(path)).unwrap(), selected);
    fs::write(source.join(original), fixture()).unwrap();
    assert_eq!(opened.project(), &before);
    assert_eq!(fs::read(source.join("progetto.json")).unwrap(), source_json);
    assert_eq!(fs::read(source.join(path)).unwrap(), selected);
    assert_eq!(fs::read(source.join(original)).unwrap(), fixture());
    assert_eq!(fs::read_dir(source.join("risorse")).unwrap().count(), count);
    let origin = opened.begin_video_import(&step, 0).unwrap();
    let mut changed = opened.project().clone();
    changed.steps.clear();
    opened.save(changed).unwrap();
    assert!(opened.complete_video_import(origin, &fixture()).is_err());
    assert!(opened.trim_video(&step, 0, 0, 1).is_err());
    let mut other = archive.create().unwrap();
    let origin = other
        .begin_video_import(&other.project().steps[0].id, 0)
        .unwrap();
    assert!(opened.complete_video_import(origin, &fixture()).is_err());
    let origin = other
        .begin_video_import(&other.project().steps[0].id, 0)
        .unwrap();
    assert!(
        other
            .complete_video_import_file(origin, root.path())
            .is_err()
    );
    assert!(other.video_source("../external.mp4").is_err());
}

#[test]
fn video_import_and_playback_reject_junctions_and_traversal_without_external_writes() {
    let root = tempfile::tempdir().unwrap();
    let outside = tempfile::tempdir().unwrap();
    fs::write(outside.path().join("external.mp4"), fixture()).unwrap();
    let archive = Archive::open(root.path()).unwrap();
    let mut opened = archive.create().unwrap();
    let step = opened.project().steps[0].id.clone();
    let source = root.path().join("progetti").join(&opened.project().id);
    let resources = source.join("risorse");
    let output = std::process::Command::new("cmd")
        .args(["/C", "mklink", "/J"])
        .arg(&resources)
        .arg(outside.path())
        .output()
        .unwrap();
    assert!(output.status.success());
    let origin = opened.begin_video_import(&step, 0).unwrap();
    assert!(
        opened
            .complete_video_import_file(origin, &resources.join("external.mp4"))
            .is_err()
    );
    let origin = opened.begin_video_import(&step, 0).unwrap();
    assert!(opened.complete_video_import(origin, &fixture()).is_err());
    let origin = opened.begin_video_import(&step, 0).unwrap();
    assert!(
        opened
            .complete_video_import_file(origin, &source.join("../../external.mp4"))
            .is_err()
    );
    let mut p = opened.project().clone();
    let external_block = Block::Video {
        path: "risorse/external.mp4".into(),
        alt: "Video".into(),
    };
    p.steps[0].blocks = vec![external_block.clone()];
    assert!(opened.preview_video(&external_block).is_err());
    p.steps[0].blocks = vec![Block::Video {
        path: "risorse/../../external.mp4".into(),
        alt: "Video".into(),
    }];
    assert!(opened.save(p).is_err());
    assert_eq!(fs::read_dir(outside.path()).unwrap().count(), 1);
    assert_eq!(
        fs::read(outside.path().join("external.mp4")).unwrap(),
        fixture()
    );
    fs::remove_dir(resources).unwrap();
}

#[test]
fn failed_video_publication_retains_exact_verification_and_retries_after_reopen() {
    let root = tempfile::tempdir().unwrap();
    let archive = Archive::open(root.path()).unwrap();
    let mut opened = archive.create().unwrap();
    let step = opened.project().steps[0].id.clone();
    let origin = opened.begin_video_import(&step, 0).unwrap();
    opened.complete_video_import(origin, &fixture()).unwrap();
    let mut p = opened.project().clone();
    p.title = "Riprova video".into();
    p.authors = vec!["autore".into()];
    p.maintainer = "autore".into();
    p.steps[0].title = "Guarda".into();
    p.steps[0].expected = "Visibile".into();
    p.steps[0].blocks.truncate(1);
    if let Block::Editedvideo { alt, .. } = &mut p.steps[0].blocks[0] {
        *alt = "Dimostrazione".into();
    }
    opened.save(p).unwrap();
    opened.trim_video(&step, 0, 500, 1500).unwrap();
    let catalog = root.path().join("pubblicato/catalogo");
    fs::write(&catalog, b"destination blocked").unwrap();
    let status = opened
        .confirm_and_publish("collega", "2026-06-01", true)
        .unwrap();
    assert!(status.verified && !status.published && status.error.is_some());
    assert_eq!(fs::read(&catalog).unwrap(), b"destination blocked");
    let mut reopened = archive.open_project(&opened.project().id).unwrap();
    assert!(reopened.publication_status().unwrap().verified);
    let source = root.path().join("progetti").join(&opened.project().id);
    let Block::Editedvideo { path, original, .. } = reopened.project().steps[0].blocks[0].clone()
    else {
        panic!()
    };
    let selected = fs::read(source.join(&path)).unwrap();
    fs::write(source.join(&path), b"changed after verification").unwrap();
    assert!(reopened.retry_publication().is_err());
    fs::write(source.join(&path), &selected).unwrap();
    fs::remove_file(&catalog).unwrap();
    let status = reopened.retry_publication().unwrap();
    assert!(status.verified && status.published, "{:?}", status.error);
    assert_eq!(fs::read(source.join(original)).unwrap(), fixture());
    assert_eq!(fs::read(source.join(path)).unwrap(), selected);
}

#[cfg(debug_assertions)]
#[test]
fn pending_video_preview_does_not_block_durable_author_save() {
    use std::io::{Read, Write};
    use std::time::{Duration, Instant};
    const NAME: &str = "videos::pending_video_preview_does_not_block_durable_author_save";
    if std::env::var_os("RUNBOOK_PREVIEW_GATE_CHILD").is_none() {
        let output = std::process::Command::new(std::env::current_exe().unwrap())
            .args(["--exact", NAME, "--nocapture"])
            .env("RUNBOOK_PREVIEW_GATE_CHILD", "1")
            .output().unwrap();
        eprint!("{}{}", String::from_utf8_lossy(&output.stdout), String::from_utf8_lossy(&output.stderr));
        assert!(output.status.success(), "preview/save child failed");
        return;
    }
    let root = tempfile::tempdir().unwrap();
    let archive = Archive::open(root.path()).unwrap();
    let mut author = archive.create().unwrap();
    let step = author.project().steps[0].id.clone();
    let origin = author.begin_video_import(&step, 0).unwrap();
    author.complete_video_import(origin, &fixture()).unwrap();
    let reader = archive.open_project(&author.project().id).unwrap();
    let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    std::env::set_var("RUNBOOK_PREVIEW_TEST_GATE", listener.local_addr().unwrap().to_string());
    let (accepted_tx, accepted_rx) = std::sync::mpsc::channel();
    std::thread::spawn(move || { accepted_tx.send(listener.accept()).unwrap(); });
    let preview_block = reader.project().steps[0].blocks[0].clone();
    let preview = std::thread::spawn(move || reader.preview_video(&preview_block));
    let (mut gate, _) = accepted_rx.recv_timeout(Duration::from_secs(20))
        .expect("preview did not reach video validation").unwrap();
    gate.set_read_timeout(Some(Duration::from_secs(20))).unwrap();
    gate.read_exact(&mut [0; 5]).unwrap();
    let mut changed = author.project().clone();
    changed.title = "Testo salvato durante anteprima video".into();
    let started = Instant::now();
    let saved = author.save(changed);
    let elapsed = started.elapsed();
    eprintln!("preview pending; author save: {saved:?}; elapsed: {elapsed:?}");
    gate.write_all(b"x").unwrap();
    let bytes = preview.join().unwrap().unwrap();
    std::env::remove_var("RUNBOOK_PREVIEW_TEST_GATE");
    assert!(!bytes.is_empty());
    assert!(saved.is_ok(), "pending read-only video preview blocked durable author save: {saved:?}");
    assert!(elapsed < Duration::from_secs(1), "save waited for video preview: {elapsed:?}");
    let reopened = archive.open_project(&author.project().id).unwrap();
    assert_eq!(reopened.project().title, "Testo salvato durante anteprima video");
}

#[test]
fn changed_video_range_cannot_reuse_full_length_selection() {
    let root = tempfile::tempdir().unwrap();
    let archive = Archive::open(root.path()).unwrap();
    let mut opened = archive.create().unwrap();
    let step = opened.project().steps[0].id.clone();
    let origin = opened.begin_video_import(&step, 0).unwrap();
    opened.complete_video_import(origin, &fixture()).unwrap();
    let mut changed = opened.project().clone();
    changed.title = "Video".into();
    changed.authors = vec!["autore".into()];
    changed.maintainer = "autore".into();
    changed.steps[0].title = "Guarda".into();
    changed.steps[0].expected = "Visibile".into();
    changed.steps[0].blocks.truncate(1);
    if let Block::Editedvideo { start_ms, end_ms, alt, .. } = &mut changed.steps[0].blocks[0] {
        *alt = "Video".into();
        *start_ms = 500;
        *end_ms = 1500;
    } else { panic!("missing video"); }
    if opened.save(changed.clone()).is_ok() {
        changed = opened.project().clone();
    }
    assert!(opened.preview(&changed).is_ok());
    assert!(opened.preview_video(&changed.steps[0].blocks[0]).is_err(), "stale full-length selection was previewed as a trim");
    assert!(opened.confirm_and_publish("collega", "2026-06-01", true).is_err());
    opened.trim_video(&step, 0, 500, 1500).unwrap();
    let mut reopened = archive.open_project(&opened.project().id).unwrap();
    assert!(reopened.preview(reopened.project()).is_ok());
    assert!(reopened.preview_video(&reopened.project().steps[0].blocks[0]).is_ok());
    assert!(reopened.confirm_and_publish("collega", "2026-06-01", true).unwrap().published);
    let source = root.path().join("progetti").join(&reopened.project().id);
    let Block::Editedvideo { path, original, .. } = &reopened.project().steps[0].blocks[0] else { panic!() };
    let mut legacy = reopened.project().clone();
    if let Block::Editedvideo { binding, .. } = &mut legacy.steps[0].blocks[0] { *binding = None; }
    assert!(reopened.preview(&legacy).is_ok());
    assert!(reopened.preview_video(&legacy.steps[0].blocks[0]).unwrap_err().contains("Riapplicare il taglio video"));
    for name in [path, original] {
        let file = source.join(name);
        let bytes = fs::read(&file).unwrap();
        let mut tampered = bytes.clone();
        let last = tampered.len() - 1;
        tampered[last] ^= 1;
        fs::write(&file, &tampered).unwrap();
        assert!(reopened.preview(reopened.project()).is_ok());
        assert!(reopened.preview_video(&reopened.project().steps[0].blocks[0]).is_err());
        fs::write(file, bytes).unwrap();
    }
    reopened.save(legacy).unwrap();
    let mut legacy = archive.open_project(&opened.project().id).unwrap();
    let Block::Editedvideo { path, original, .. } = &legacy.project().steps[0].blocks[0] else { panic!() };
    let (old_path, old_original) = (path.clone(), original.clone());
    let selected_before = fs::read(source.join(&old_path)).unwrap();
    let original_before = fs::read(source.join(&old_original)).unwrap();
    assert!(legacy.video_source(&old_path).is_err());
    assert!(legacy.video_info(&old_path).is_ok());
    legacy.trim_video(&step, 0, 500, 1500).unwrap();
    let Block::Editedvideo { path, original, .. } = &legacy.project().steps[0].blocks[0] else { panic!() };
    assert_ne!(path, &old_path);
    assert_eq!(original, &old_original);
    assert_eq!(fs::read(source.join(&old_path)).unwrap(), selected_before);
    assert_eq!(fs::read(source.join(original)).unwrap(), original_before);
    assert!(legacy.video_source(path).is_ok());
}

fn fixture() -> Vec<u8> {
    fs::read(
        std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../fixtures/sample/risorse/esempio.mp4"),
    )
    .unwrap()
}

#[test]
fn author_imports_video_at_chosen_position_and_reopens_without_external_file() {
    let root = tempfile::tempdir().unwrap();
    let archive = Archive::open(root.path()).unwrap();
    let mut opened = archive.create().unwrap();
    let external = root.path().join("external.mp4");
    fs::write(&external, fixture()).unwrap();
    let step = opened.project().steps[0].id.clone();
    let origin = opened.begin_video_import(&step, 1).unwrap();
    opened
        .complete_video_import_file(origin, &external)
        .unwrap();
    fs::remove_file(external).unwrap();
    let reopened = archive.open_project(&opened.project().id).unwrap();
    assert_eq!(reopened.project().steps[0].blocks.len(), 2);
    let Block::Editedvideo {
        path,
        original,
        start_ms,
        end_ms,
        ..
    } = &reopened.project().steps[0].blocks[1]
    else {
        panic!("missing video")
    };
    let source = root.path().join("progetti").join(&reopened.project().id);
    assert_eq!(fs::read(source.join(original)).unwrap(), fixture());
    let info = runbook_recorder::inspect(&source.join(path)).unwrap();
    assert_eq!(*start_ms, 0);
    assert!(*end_ms > 0 && info.duration_ms > 0 && info.width > 0);
    assert!(
        reopened
            .video_source(path)
            .unwrap()
            .starts_with("data:video/mp4;base64,")
    );
    let html = reopened.preview(reopened.project()).unwrap();
    assert!(!html.contains("data:video/mp4;base64,"));
    assert!(html.contains("data-preview-media=\"video\""));
    assert_eq!(
        reopened
            .preview_video(&reopened.project().steps[0].blocks[1])
            .unwrap(),
        fs::read(source.join(path)).unwrap()
    );
}

#[test]
fn author_trims_from_retained_original_publishes_only_selection_and_can_undo_and_recover() {
    let root = tempfile::tempdir().unwrap();
    let archive = Archive::open(root.path()).unwrap();
    let mut opened = archive.create().unwrap();
    let step = opened.project().steps[0].id.clone();
    let origin = opened.begin_video_import(&step, 0).unwrap();
    opened.complete_video_import(origin, &fixture()).unwrap();
    let mut p = opened.project().clone();
    p.title = "Video".into();
    p.authors = vec!["autore".into()];
    p.maintainer = "autore".into();
    p.steps[0].title = "Osserva".into();
    p.steps[0].expected = "Dimostrazione visibile".into();
    p.steps[0].blocks.truncate(1);
    let Block::Editedvideo { alt, .. } = &mut p.steps[0].blocks[0] else {
        panic!()
    };
    *alt = "Dimostrazione accessibile".into();
    opened.save(p).unwrap();
    let before = opened.project().steps.clone();
    let source = root.path().join("progetti").join(&opened.project().id);
    let Block::Editedvideo {
        path: full,
        original,
        end_ms: duration,
        ..
    } = &before[0].blocks[0]
    else {
        panic!()
    };
    let full_bytes = fs::read(source.join(full)).unwrap();
    let original_bytes = fs::read(source.join(original)).unwrap();
    let status = opened
        .confirm_and_publish("collega", "2026-06-01", true)
        .unwrap();
    assert!(status.published, "{:?}", status.error);
    let start = duration / 4;
    let end = duration * 3 / 4;
    opened.trim_video(&step, 0, start, end).unwrap();
    assert!(!opened.publication_status().unwrap().verified);
    let mut reopened = archive.open_project(&opened.project().id).unwrap();
    let trimmed = reopened.project().steps.clone();
    let Block::Editedvideo {
        path,
        original: retained,
        start_ms,
        end_ms,
        alt,
        ..
    } = &trimmed[0].blocks[0]
    else {
        panic!()
    };
    assert_eq!(retained, original);
    assert_eq!((*start_ms, *end_ms), (start, end));
    assert_eq!(alt, "Dimostrazione accessibile");
    let info = runbook_recorder::inspect(&source.join(path)).unwrap();
    assert!(info.duration_ms > 0 && info.duration_ms < *duration);
    assert!(info.duration_ms.abs_diff(end - start) <= 100);
    assert_eq!(fs::read(source.join(original)).unwrap(), original_bytes);
    assert_eq!(fs::read(source.join(full)).unwrap(), full_bytes);
    assert!(reopened.video_source(path).is_ok());
    assert!(reopened.video_source(original).is_err());
    let status = reopened
        .confirm_and_publish("collega", "2026-06-01", true)
        .unwrap();
    assert!(status.published, "{:?}", status.error);
    let publication = root
        .path()
        .join("pubblicato/catalogo/guides")
        .join(&opened.project().id)
        .join(format!("versions/r{}-v2", reopened.project().revision));
    let published = fs::read(publication.join(path)).unwrap();
    assert_eq!(published, fs::read(source.join(path)).unwrap());
    assert!(!publication.join(original).exists());
    assert!(!publication.join(full).exists());
    assert_eq!(
        fs::read_dir(publication.join("risorse")).unwrap().count(),
        1
    );
    assert!(
        fs::read_to_string(publication.join("index.html"))
            .unwrap()
            .contains("aria-label=\"Dimostrazione accessibile\"")
    );
    let mut invalid = reopened.project().clone();
    if let Block::Editedvideo { end_ms, .. } = &mut invalid.steps[0].blocks[0] {
        *end_ms = duration + 1;
    }
    reopened.save(invalid).unwrap();
    assert!(!reopened.readiness("collega", "2026-06-01").is_empty());
    let mut restore = reopened.project().clone();
    restore.steps = trimmed.clone();
    reopened.save(restore).unwrap();
    assert!(
        reopened
            .confirm_and_publish("collega", "2026-06-01", true)
            .unwrap()
            .published
    );
    fs::write(
        source.join(original),
        b"externally modified private original",
    )
    .unwrap();
    assert!(!reopened.publication_status().unwrap().verified);
    assert!(reopened.retry_publication().is_err());
    fs::write(source.join(original), &original_bytes).unwrap();
    assert!(reopened.publication_status().unwrap().verified);
    for steps in [before.clone(), trimmed.clone()] {
        let mut p = reopened.project().clone();
        p.steps = steps;
        reopened.save(p).unwrap();
        let html = reopened.preview(reopened.project()).unwrap();
        assert!(!html.contains("data:video/mp4;base64,"));
        assert!(html.contains("data-preview-media=\"video\""));
        assert!(
            reopened
                .preview_video(&reopened.project().steps[0].blocks[0])
                .is_ok()
        );
        assert!(!reopened.publication_status().unwrap().verified);
    }
    reopened.preserve_local(reopened.project().clone()).unwrap();
    fs::remove_file(source.join(path)).unwrap();
    fs::remove_file(source.join(original)).unwrap();
    reopened.resolve_recovery(true).unwrap();
    let mut reopened = archive.open_project(&opened.project().id).unwrap();
    let Block::Editedvideo {
        path: restored,
        original: restored_original,
        ..
    } = &reopened.project().steps[0].blocks[0]
    else {
        panic!()
    };
    assert_ne!(restored, path);
    assert_ne!(restored_original, original);
    assert_eq!(
        fs::read(source.join(restored_original)).unwrap(),
        original_bytes
    );
    assert!(reopened.video_source(restored).is_ok());
    reopened.trim_video(&step, 0, 0, *duration).unwrap();
    assert_eq!(fs::read(publication.join(path)).unwrap(), published);
}
