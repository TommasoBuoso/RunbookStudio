#![cfg(windows)]
use runbook_publisher::{Archive, Block, ProjectRecording};
use std::fs;
#[path = "support/synthetic_video.rs"]
mod synthetic_video;

#[test]
fn recorded_video_returns_to_immutable_origin_then_reopens_trims_and_publishes() {
    let root = tempfile::tempdir().unwrap();
    let recordings = tempfile::tempdir().unwrap();
    let archive = Archive::open(root.path()).unwrap();
    let author = archive.create().unwrap();
    let id = author.project().id.clone();
    let step = author.project().steps[0].id.clone();
    let pending = author.begin_recording(&step, 1, recordings.path()).unwrap();
    synthetic_video::synthesize(&pending.output()).unwrap();
    let captured = fs::read(pending.output()).unwrap();
    pending.finalized().unwrap();
    let other = archive.create().unwrap();
    let other_before = other.project().clone();
    // Reopening recovery uses only the persisted native-owned origin and output.
    let pending = ProjectRecording::load(pending.directory()).unwrap();
    let copied_root = tempfile::tempdir().unwrap();
    let copied_archive = Archive::open(copied_root.path()).unwrap();
    let copied_path = copied_root.path().join("progetti").join(&id);
    fs::create_dir(&copied_path).unwrap();
    let copied_json = serde_json::to_vec(author.project()).unwrap();
    fs::write(copied_path.join("progetto.json"), &copied_json).unwrap();
    let copied = copied_archive.open_project(&id).unwrap();
    assert!(pending.owns(&author));
    assert!(!pending.owns(&copied));
    let completed = pending.complete().unwrap();
    assert_eq!(fs::read(copied_path.join("progetto.json")).unwrap(), copied_json);
    assert_eq!(completed.id, id);
    assert_eq!(archive.open_project(&other_before.id).unwrap().project(), &other_before);
    let mut reopened = archive.open_project(&id).unwrap();
    assert!(matches!(reopened.project().steps[0].blocks[0], Block::Text { .. }));
    let Block::Editedvideo { path, original, .. } = &reopened.project().steps[0].blocks[1] else { panic!() };
    assert!(reopened.video_source(path).unwrap().starts_with("data:video/mp4;base64,"));
    let source = root.path().join("progetti").join(&id);
    assert_eq!(fs::read(source.join(original)).unwrap(), captured);
    let mut p = reopened.project().clone();
    p.title = "Registrazione".into(); p.authors = vec!["autore".into()]; p.maintainer = "autore".into();
    p.steps[0].title = "Guarda".into(); p.steps[0].expected = "Visibile".into();
    p.steps[0].blocks.remove(0);
    if let Block::Editedvideo { alt, .. } = &mut p.steps[0].blocks[0] { *alt = "Dimostrazione".into(); }
    reopened.save(p).unwrap();
    reopened.trim_video(&step, 0, 500, 1500).unwrap();
    assert!(reopened.confirm_and_publish("collega", "2026-06-01", true).unwrap().published);
    let Block::Editedvideo { path, original, .. } = &reopened.project().steps[0].blocks[0] else { panic!() };
    let publication = root.path().join("pubblicato/catalogo/guides").join(&id)
        .join(format!("versions/r{}-v1", reopened.project().revision));
    assert_eq!(fs::read(publication.join(path)).unwrap(), fs::read(source.join(path)).unwrap());
    assert!(!publication.join(original).exists());
    assert_eq!(fs::read_dir(publication.join("risorse")).unwrap().count(), 1);
    let published = runbook_recorder::inspect(&publication.join(path)).unwrap();
    assert_eq!(published.audio_codec.as_deref(), Some("AAC"));
    assert!(published.duration_ms.abs_diff(1000) <= 100);
    assert_eq!(fs::read(pending.output()).unwrap(), captured);
    assert!(pending.complete().is_err()); // Never duplicate insertion on a repeated completion.
}

#[test]
fn stale_project_step_block_and_unfinalized_or_corrupt_recordings_preserve_files_and_publication() {
    let root = tempfile::tempdir().unwrap();
    let recordings = tempfile::tempdir().unwrap();
    let archive = Archive::open(root.path()).unwrap();
    let mut author = archive.create().unwrap();
    let mut p = author.project().clone();
    p.title = "Prima".into(); p.authors = vec!["autore".into()]; p.maintainer = "autore".into();
    p.steps[0].title = "Osserva".into(); p.steps[0].expected = "Visibile".into();
    p.steps[0].blocks = vec![Block::Warning { text: "Prima".into() }];
    author.save(p).unwrap();
    assert!(author.confirm_and_publish("collega", "2026-06-01", true).unwrap().published);
    let id = author.project().id.clone();
    let step = author.project().steps[0].id.clone();
    let publication = root.path().join("pubblicato/catalogo/guides").join(&id)
        .join(format!("versions/r{}-v1/index.html", author.project().revision));
    let published = fs::read(&publication).unwrap();
    for change in 0..4 {
        let pending = author.begin_recording(&step, 1, recordings.path()).unwrap();
        synthetic_video::synthesize(&pending.output()).unwrap();
        let captured = fs::read(pending.output()).unwrap();
        // Cancel/close before finalization cannot silently promote a decodable partial MP4.
        assert!(pending.complete().unwrap_err().contains("Finalizzazione"));
        assert!(pending.complete_trim(0, 1000).unwrap_err().contains("Finalizzazione"));
        pending.finalized().unwrap();
        let mut changed = author.project().clone();
        match change {
            0 => { changed.title = "Altra revisione".into(); },
            1 => { changed.steps[0].blocks.clear(); },
            2 => { changed.steps.clear(); },
            _ => {},
        }
        if change < 3 { author.save(changed).unwrap(); }
        else { fs::write(pending.output(), b"encoder output corrupted").unwrap(); }
        let source = root.path().join("progetti").join(&id).join("progetto.json");
        let source_before = fs::read(&source).unwrap();
        let reopened = ProjectRecording::load(pending.directory()).unwrap();
        assert!(reopened.complete().is_err());
        assert_eq!(fs::read(&source).unwrap(), source_before);
        assert_eq!(fs::read(&publication).unwrap(), published);
        assert_eq!(fs::read(pending.output()).unwrap(), if change == 3 { b"encoder output corrupted".to_vec() } else { captured });
        let mut restored = author.project().clone();
        restored.steps = vec![runbook_publisher::Step { id: step.clone(), title: "Osserva".into(), expected: "Visibile".into(), alternative: None, error_path: None, blocks: vec![Block::Warning { text: "Prima".into() }] }];
        author.save(restored).unwrap();
    }
    let pending = author.begin_recording(&step, 1, recordings.path()).unwrap();
    synthetic_video::synthesize(&pending.output()).unwrap();
    pending.finalized().unwrap();
    let source = root.path().join("progetti").join(&id);
    fs::rename(&source, source.with_file_name("removed-project")).unwrap();
    assert!(ProjectRecording::load(pending.directory()).unwrap().complete().is_err());
    assert!(pending.output().is_file());
    assert_eq!(fs::read(publication).unwrap(), published);
}

#[test]
fn oversized_recording_can_select_a_bounded_trim_before_automatic_association() {
    use std::io::{Read, Seek, SeekFrom, Write};
    use sha2::{Digest, Sha256};
    let hash = |path: &std::path::Path| {
        let mut file = fs::File::open(path).unwrap();
        let mut digest = Sha256::new();
        let mut buffer = [0; 64 * 1024];
        loop {
            let count = file.read(&mut buffer).unwrap();
            if count == 0 { break; }
            digest.update(&buffer[..count]);
        }
        digest.finalize()
    };
    let root = tempfile::tempdir().unwrap();
    let recordings = tempfile::tempdir().unwrap();
    let archive = Archive::open(root.path()).unwrap();
    let author = archive.create().unwrap();
    let pending = author.begin_recording(&author.project().steps[0].id, 1, recordings.path()).unwrap();
    synthetic_video::synthesize(&pending.output()).unwrap();
    // A legal trailing free box makes a real decodable MP4 larger than the import boundary.
    let mut file = fs::OpenOptions::new().append(true).open(pending.output()).unwrap();
    file.write_all(&(65u32 * 1024 * 1024).to_be_bytes()).unwrap();
    file.write_all(b"free").unwrap();
    drop(file);
    let mut file = fs::OpenOptions::new().write(true).open(pending.output()).unwrap();
    file.seek(SeekFrom::End(65 * 1024 * 1024 - 9)).unwrap(); file.write_all(&[0]).unwrap(); drop(file);
    let length = fs::metadata(pending.output()).unwrap().len();
    let original_hash = hash(&pending.output());
    assert!(length > 64 * 1024 * 1024);
    assert!(pending.info().unwrap().duration_ms >= 1900);
    pending.finalized().unwrap();
    assert!(pending.complete().is_err());
    let pending = ProjectRecording::load(pending.directory()).unwrap();
    let completed = pending.complete_trim(500, 1500).unwrap();
    assert_eq!(completed.id, author.project().id);
    assert_eq!(fs::metadata(pending.output()).unwrap().len(), length);
    assert_eq!(hash(&pending.output()), original_hash);
    let reopened = archive.open_project(&completed.id).unwrap();
    let Block::Editedvideo { original, path, .. } = &reopened.project().steps[0].blocks[1] else { panic!() };
    let source = root.path().join("progetti").join(&completed.id);
    assert!(runbook_recorder::inspect(&source.join(original)).unwrap().duration_ms.abs_diff(1000) < 100);
    assert!(runbook_recorder::inspect(&source.join(path)).unwrap().duration_ms.abs_diff(1000) < 100);
    assert!(pending.output().is_file());
}

#[test]
fn failed_association_can_retry_after_reopen_without_recapturing_or_deleting_the_file() {
    let root = tempfile::tempdir().unwrap();
    let recordings = tempfile::tempdir().unwrap();
    let archive = Archive::open(root.path()).unwrap();
    let author = archive.create().unwrap();
    let pending = author.begin_recording(&author.project().steps[0].id, 1, recordings.path()).unwrap();
    synthetic_video::synthesize(&pending.output()).unwrap();
    pending.finalized().unwrap();
    let captured = fs::read(pending.output()).unwrap();
    let source = root.path().join("progetti").join(&author.project().id);
    let before = fs::read(source.join("progetto.json")).unwrap();
    fs::write(source.join("risorse"), b"blocked destination").unwrap();
    assert!(pending.complete().is_err());
    assert_eq!(fs::read(source.join("progetto.json")).unwrap(), before);
    assert_eq!(fs::read(pending.output()).unwrap(), captured);
    fs::remove_file(source.join("risorse")).unwrap();
    let reopened = ProjectRecording::load(pending.directory()).unwrap();
    reopened.complete().unwrap();
    assert_eq!(archive.open_project(&author.project().id).unwrap().project().steps[0].blocks.len(), 2);
    assert_eq!(fs::read(pending.output()).unwrap(), captured);
    let manifest = pending.directory().join("destinazione.json");
    let mut hostile: serde_json::Value = serde_json::from_slice(&fs::read(&manifest).unwrap()).unwrap();
    hostile["origin"]["index"] = serde_json::json!(99999);
    fs::write(manifest, serde_json::to_vec(&hostile).unwrap()).unwrap();
    assert!(ProjectRecording::load(pending.directory()).is_err());
}
