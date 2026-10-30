mod support;
use runbook_publisher::Archive;
use std::{
    fs,
    io::{Read, Write},
    path::Path,
};

#[test]
fn conflict_versions_survive_restart_and_explicit_choice() {
    let root = tempfile::tempdir().unwrap();
    let archive = Archive::open(root.path()).unwrap();
    let mut local = archive.create().unwrap();
    let id = local.project().id.clone();
    let mut external = archive.open_project(&id).unwrap();
    let mut theirs = external.project().clone();
    theirs.title = "Archivio".into();
    external.save(theirs).unwrap();
    let mut ours = local.project().clone();
    ours.title = "Locale".into();
    assert!(local.save(ours).is_err());
    drop(local);
    let mut reopened = Archive::open(root.path())
        .unwrap()
        .open_project(&id)
        .unwrap();
    assert!(reopened.recovery_available().unwrap());
    assert_eq!(reopened.recovery_project().unwrap().title, "Locale");
    reopened.resolve_recovery(false).unwrap();
    assert_eq!(reopened.project().title, "Archivio");
    reopened.resolve_recovery(true).unwrap();
    assert_eq!(reopened.project().title, "Locale");
    assert_eq!(reopened.project().revision, 3);
    assert_eq!(reopened.project().id, id);
    assert!(reopened.project().verification.is_none());
    // Both choices remain reachable after another restart.
    let mut reopened = Archive::open(root.path())
        .unwrap()
        .open_project(&id)
        .unwrap();
    reopened.resolve_recovery(false).unwrap();
    assert_eq!(reopened.project().title, "Archivio");
}

#[test]
fn incomplete_media_remains_a_persistible_and_recoverable_draft() {
    let root = tempfile::tempdir().unwrap();
    let archive = Archive::open(root.path()).unwrap();
    let mut opened = archive.create().unwrap();
    let mut draft = opened.project().clone();
    draft.steps[0].blocks.push(runbook_publisher::Block::Image {
        path: "risorse/mancante.png".into(),
        alt: "".into(),
    });
    opened.save(draft).unwrap();
    let mut external = archive.open_project(&opened.project().id).unwrap();
    let mut theirs = external.project().clone();
    theirs.title = "Esterno".into();
    external.save(theirs).unwrap();
    let mut ours = opened.project().clone();
    ours.title = "Locale incompleto".into();
    assert!(opened.save(ours).is_err());
    opened.resolve_recovery(true).unwrap();
    assert_eq!(opened.project().title, "Locale incompleto");
    assert!(opened.readiness("collega", "2026-06-01").len() > 0);
    assert_eq!(
        archive
            .open_project(&opened.project().id)
            .unwrap()
            .project(),
        opened.project()
    );
}

#[test]
fn hostile_recovery_and_unsupported_external_sources_are_never_overwritten() {
    let root = tempfile::tempdir().unwrap();
    let archive = Archive::open(root.path()).unwrap();
    let mut local = archive.create().unwrap();
    let source = root.path().join("progetti").join(&local.project().id);
    let mut draft = local.project().clone();
    draft.title = "Bozza preziosa".into();
    fs::write(source.join("progetto.json"), br#"{"schema_version":999}"#).unwrap();
    assert!(local.save(draft).is_err());
    let unsupported = fs::read(source.join("progetto.json")).unwrap();
    assert!(local.resolve_recovery(true).is_err());
    assert!(local.resolve_recovery(false).is_err());
    assert_eq!(fs::read(source.join("progetto.json")).unwrap(), unsupported);
    // A malformed source must not hide its recoverable local work after restart.
    let recovered = Archive::open(root.path())
        .unwrap()
        .open_recovery(&local.project().id)
        .unwrap();
    assert_eq!(
        recovered.recovery_project().unwrap().title,
        "Bozza preziosa"
    );
    let metadata = source.join(".recupero.json");
    let good = fs::read(&metadata).unwrap();
    for hostile in [
        "../outside",
        ".recupero-../outside",
        "C:\\outside",
        ".verifica-safe",
    ] {
        let mut record: serde_json::Value = serde_json::from_slice(&good).unwrap();
        record["local"] = hostile.into();
        let bytes = serde_json::to_vec(&record).unwrap();
        fs::write(&metadata, &bytes).unwrap();
        assert!(local.recovery_project().is_err());
        assert!(local.resolve_recovery(true).is_err());
        assert_eq!(fs::read(&metadata).unwrap(), bytes);
        assert_eq!(fs::read(source.join("progetto.json")).unwrap(), unsupported);
    }
}

#[cfg(windows)]
#[test]
fn failed_real_replacement_and_version_choice_preserve_resources_and_previous_publication() {
    let root = tempfile::tempdir().unwrap();
    let archive = Archive::open(root.path()).unwrap();
    let source = root.path().join("progetti/offline-sample");
    fs::create_dir_all(source.join("risorse")).unwrap();
    for name in [
        "progetto.json",
        "risorse/schermata.png",
        "risorse/esempio.mp4",
    ] {
        fs::copy(
            Path::new(env!("CARGO_MANIFEST_DIR"))
                .join("../fixtures/sample")
                .join(name),
            source.join(name),
        )
        .unwrap();
    }
    let mut opened = archive.open_project("offline-sample").unwrap();
    let mut draft = opened.project().clone();
    draft.title = "Da conservare".into();
    opened.save(draft).unwrap();
    opened
        .confirm_and_publish("indipendente", "2026-06-01", true)
        .unwrap();
    let publication = root
        .path()
        .join("pubblicato/catalogo/guides/offline-sample/versions/r2-v1");
    let published = fs::read(publication.join("index.html")).unwrap();
    let image = fs::read(source.join("risorse/schermata.png")).unwrap();
    let video = fs::read(source.join("risorse/esempio.mp4")).unwrap();
    let path = source.join("progetto.json");
    let original = fs::read(&path).unwrap();
    let mut permissions = fs::metadata(&path).unwrap().permissions();
    permissions.set_readonly(true);
    fs::set_permissions(&path, permissions).unwrap();
    let mut draft = opened.project().clone();
    draft.title = "Recupera dopo errore reale".into();
    let result = opened.save(draft);
    let mut permissions = fs::metadata(&path).unwrap().permissions();
    permissions.set_readonly(false);
    fs::set_permissions(&path, permissions).unwrap();
    assert!(result.is_err());
    assert_eq!(fs::read(&path).unwrap(), original);
    let mut reopened = archive.open_project("offline-sample").unwrap();
    assert_eq!(reopened.project().title, "Da conservare");
    assert_eq!(
        reopened.recovery_project().unwrap().title,
        "Recupera dopo errore reale"
    );
    reopened.resolve_recovery(true).unwrap();
    assert_eq!(reopened.project().title, "Recupera dopo errore reale");
    assert!(reopened.project().verification.is_none());
    assert!(!reopened.publication_status().unwrap().verified);
    assert_eq!(
        fs::read(source.join("risorse/schermata.png")).unwrap(),
        image
    );
    assert_eq!(fs::read(source.join("risorse/esempio.mp4")).unwrap(), video);
    assert_eq!(fs::read(publication.join("index.html")).unwrap(), published);
    support::assert_sample_pixels(&fs::read(publication.join("risorse/immagine-0-1.png")).unwrap());
    assert_eq!(
        fs::read(publication.join("risorse/esempio.mp4")).unwrap(),
        video
    );
    // Snapshot media is untrusted too: a junction must never redirect a recovery write.
    let record: serde_json::Value =
        serde_json::from_slice(&fs::read(source.join(".recupero.json")).unwrap()).unwrap();
    let snapshot = source.join(record["local"].as_str().unwrap());
    let safe = snapshot.join("saved-resources");
    fs::rename(snapshot.join("risorse"), &safe).unwrap();
    let output = std::process::Command::new("cmd")
        .args(["/C", "mklink", "/J"])
        .arg(fs::canonicalize(&snapshot).unwrap().join("risorse"))
        .arg(fs::canonicalize(&safe).unwrap())
        .output()
        .unwrap();
    assert!(
        output.status.success(),
        "{} {}",
        String::from_utf8_lossy(&output.stdout),
        String::from_utf8_lossy(&output.stderr)
    );
    let current = fs::read(&path).unwrap();
    assert!(reopened.resolve_recovery(true).is_err());
    assert_eq!(fs::read(&path).unwrap(), current);
    assert_eq!(fs::read(safe.join("schermata.png")).unwrap(), image);
    fs::remove_dir(snapshot.join("risorse")).unwrap();
}

#[cfg(debug_assertions)]
#[test]
fn production_staging_survives_abort_failure_and_late_conflict() {
    if let Some(root) = std::env::var_os("RUNBOOK_SAVE_CHILD") {
        let archive = Archive::open(Path::new(&root)).unwrap();
        let mut opened = archive.open_project("offline-sample").unwrap();
        let mut local = opened.project().clone();
        local.title = "Lavoro prima della interruzione".into();
        let error = opened.save(local).unwrap_err();
        if std::env::var("RUNBOOK_SAVE_ACTION").unwrap() == "conflict-metadata" {
            assert!(error.contains("Conflitto durante il salvataggio"), "{error}");
            assert!(error.contains("Stato recupero non salvato"), "{error}");
        }
        return;
    }
    for action in ["abort", "error", "conflict", "conflict-metadata"] {
        if action == "conflict-metadata" && !cfg!(windows) { continue; }
        let root = tempfile::tempdir().unwrap();
        let archive = Archive::open(root.path()).unwrap();
        let source = root.path().join("progetti/offline-sample");
        fs::create_dir_all(source.join("risorse")).unwrap();
        for name in [
            "progetto.json",
            "risorse/schermata.png",
            "risorse/esempio.mp4",
        ] {
            fs::copy(
                Path::new(env!("CARGO_MANIFEST_DIR"))
                    .join("../fixtures/sample")
                    .join(name),
                source.join(name),
            )
            .unwrap();
        }
        let original = fs::read(source.join("progetto.json")).unwrap();
        let image = fs::read(source.join("risorse/schermata.png")).unwrap();
        let video = fs::read(source.join("risorse/esempio.mp4")).unwrap();
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let mut child = std::process::Command::new(std::env::current_exe().unwrap())
            .args([
                "--exact",
                "production_staging_survives_abort_failure_and_late_conflict",
                "--nocapture",
            ])
            .env("RUNBOOK_SAVE_CHILD", root.path())
            .env("RUNBOOK_SAVE_ACTION", action)
            .env(
                "RUNBOOK_SAVE_TEST_GATE",
                listener.local_addr().unwrap().to_string(),
            )
            .stdout(std::process::Stdio::piped())
            .stderr(std::process::Stdio::piped())
            .spawn()
            .unwrap();
        let (ready, accepted) = std::sync::mpsc::channel();
        std::thread::spawn(move || ready.send(listener.accept()).unwrap());
        let (mut gate, _) = match accepted.recv_timeout(std::time::Duration::from_secs(20)) {
            Ok(connection) => connection.unwrap(),
            Err(error) => {
                let _ = child.kill();
                let _ = child.wait();
                panic!("Production staging gate not reached: {error}");
            }
        };
        gate.set_read_timeout(Some(std::time::Duration::from_secs(20)))
            .unwrap();
        gate.read_exact(&mut [0; 5]).unwrap();
        if action == "conflict-metadata" {
            let metadata = source.join(".recupero.json");
            let mut permissions = fs::metadata(&metadata).unwrap().permissions();
            permissions.set_readonly(true);
            fs::set_permissions(metadata, permissions).unwrap();
        }
        let expected = if action.starts_with("conflict") {
            fs::write(
                source.join("risorse/schermata.png"),
                b"external image bytes",
            )
            .unwrap();
            let mut external: serde_json::Value = serde_json::from_slice(&original).unwrap();
            external["title"] = "Modifica esterna tardiva".into();
            let bytes = serde_json::to_vec(&external).unwrap();
            fs::write(source.join("progetto.json"), &bytes).unwrap();
            bytes
        } else {
            original
        };
        if action == "abort" {
            child.kill().unwrap();
        }
        if action.starts_with("conflict") {
            gate.write_all(b"x").unwrap();
        }
        drop(gate); // A real staging error, not a fabricated temporary file.
        let output = child.wait_with_output().unwrap();
        assert_eq!(
            output.status.success(),
            action != "abort",
            "{}",
            String::from_utf8_lossy(&output.stderr)
        );
        if action == "conflict-metadata" {
            let metadata = source.join(".recupero.json");
            let mut permissions = fs::metadata(&metadata).unwrap().permissions();
            permissions.set_readonly(false);
            fs::set_permissions(metadata, permissions).unwrap();
        }
        assert_eq!(fs::read(source.join("progetto.json")).unwrap(), expected);
        let archive_image = if action.starts_with("conflict") {
            b"external image bytes".as_slice()
        } else {
            image.as_slice()
        };
        assert_eq!(
            fs::read(source.join("risorse/schermata.png")).unwrap(),
            archive_image
        );
        assert_eq!(fs::read(source.join("risorse/esempio.mp4")).unwrap(), video);
        let mut reopened = archive.open_project("offline-sample").unwrap();
        assert_eq!(
            reopened.recovery_project().unwrap().title,
            "Lavoro prima della interruzione"
        );
        // The frontend may checkpoint newer text after the save failed; retain captured local media.
        let mut latest = reopened.recovery_project().unwrap();
        latest.title = "Testo più recente".into();
        reopened.preserve_local(latest).unwrap();
        reopened.resolve_recovery(true).unwrap();
        assert_eq!(reopened.project().title, "Testo più recente");
        assert_eq!(reopened.project().schema_version, 3);
        assert!(reopened.project().verification.is_none());
        assert!(reopened.project().revision > 1);
        let local_image = reopened
            .project()
            .steps
            .iter()
            .flat_map(|s| &s.blocks)
            .find_map(|b| match b {
                runbook_publisher::Block::Image { path, .. } => Some(path),
                _ => None,
            })
            .unwrap();
        assert_eq!(fs::read(source.join(local_image)).unwrap(), image);
        assert_eq!(
            fs::read(source.join("risorse/schermata.png")).unwrap(),
            archive_image
        );
        assert_eq!(fs::read(source.join("risorse/esempio.mp4")).unwrap(), video);
        reopened.resolve_recovery(false).unwrap();
        assert_eq!(reopened.project().schema_version, 3);
        assert!(reopened.project().verification.is_none());
        assert_eq!(reopened.project().title, if action.starts_with("conflict") { "Modifica esterna tardiva" } else { "Consultare una guida offline" });
    }
}
