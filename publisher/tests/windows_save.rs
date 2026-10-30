#![cfg(windows)]
use runbook_publisher::Archive;
use std::{fs, os::windows::fs::OpenOptionsExt};

#[test]
fn repeated_public_saves_reopen_each_exact_revision() {
    let root = tempfile::tempdir().unwrap();
    let archive = Archive::open(root.path()).unwrap();
    let mut opened = archive.create().unwrap();
    for sequence in 0..100 {
        let mut changed = opened.project().clone();
        changed.title = format!("Save {sequence}");
        if let Err(error) = opened.save(changed) {
            let path = root.keep();
            panic!("public save {sequence}: {error}; retained evidence: {}", path.display());
        }
        assert_eq!(archive.open_project(&opened.project().id).unwrap().project(), opened.project());
    }
}

#[test]
fn a_share_delete_reader_retains_old_bytes_while_the_public_save_replaces_the_name() {
    use std::io::Read;
    let root = tempfile::tempdir().unwrap();
    let archive = Archive::open(root.path()).unwrap();
    let mut opened = archive.create().unwrap();
    let source = root.path().join("progetti").join(&opened.project().id).join("progetto.json");
    let old = fs::read(&source).unwrap();
    let mut reader = fs::OpenOptions::new().read(true).share_mode(7).open(&source).unwrap();
    let mut changed = opened.project().clone(); changed.title = "New name, old reader".into();
    opened.save(changed).unwrap();
    let mut retained = Vec::new(); reader.read_to_end(&mut retained).unwrap();
    assert_eq!(retained, old);
    assert_eq!(archive.open_project(&opened.project().id).unwrap().project().title, "New name, old reader");
}

#[test]
fn real_windows_delete_lock_preserves_source_durable_local_work_and_allows_explicit_retry() {
    let root = tempfile::tempdir().unwrap();
    let archive = Archive::open(root.path()).unwrap();
    let mut opened = archive.create().unwrap();
    let source = root.path().join("progetti").join(&opened.project().id).join("progetto.json");
    let old = fs::read(&source).unwrap();
    let lock = fs::OpenOptions::new().read(true).share_mode(3).open(&source).unwrap(); // No FILE_SHARE_DELETE.
    let mut changed = opened.project().clone(); changed.title = "Durable work under a real lock".into();
    let error = opened.save(changed.clone()).unwrap_err();
    assert!(!error.is_empty());
    assert_eq!(fs::read(&source).unwrap(), old);
    assert_eq!(archive.open_project(&changed.id).unwrap().recovery_project().unwrap().title, changed.title);
    drop(lock);
    opened.save(changed).unwrap();
    assert_eq!(archive.open_project(&opened.project().id).unwrap().project().title, "Durable work under a real lock");
}
