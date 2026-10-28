use runbook_recorder::{Area, Recorder, RecordingState, StartOptions, trim};

#[test]
fn controls_reject_invalid_transitions() {
    let mut recorder = Recorder::default();
    assert_eq!(recorder.status().state, RecordingState::Idle);
    assert!(!recorder.needs_finalization());
    assert!(recorder.pause().is_err());
    assert!(recorder.resume().is_err());
    assert!(recorder.stop().is_err());
}

#[test]
fn rejected_start_preserves_existing_video() {
    let path = std::env::temp_dir().join(format!("runbook-existing-{}.mp4", std::process::id()));
    std::fs::write(&path, b"original").unwrap();
    let mut recorder = Recorder::default();
    let result = recorder.start(
        StartOptions {
            monitor_id: usize::MAX,
            area: Some(Area {
                x: 0,
                y: 0,
                width: 0,
                height: 0,
            }),
            microphone: false,
        },
        path.clone(),
    );
    assert!(result.is_err());
    assert_eq!(std::fs::read(&path).unwrap(), b"original");
    std::fs::remove_file(path).unwrap();
}

#[test]
fn invalid_trim_never_changes_original_or_destination() {
    let path = std::env::temp_dir().join(format!("runbook-trim-{}.mp4", std::process::id()));
    std::fs::write(&path, b"original").unwrap();
    assert!(trim(&path, 200, 100, &path).is_err());
    assert!(trim(&path, 0, 1, &path).is_err());
    assert_eq!(std::fs::read(&path).unwrap(), b"original");
    std::fs::remove_file(path).unwrap();
}

#[test]
fn corrupt_input_is_not_published_by_trim() {
    let root = std::env::temp_dir().join(format!("runbook-corrupt-{}", std::process::id()));
    std::fs::create_dir(&root).unwrap();
    let input = root.join("input.mp4");
    let output = root.join("output.mp4");
    std::fs::write(&input, b"not an mp4").unwrap();
    assert!(trim(&input, 0, 100, &output).is_err());
    assert_eq!(std::fs::read(&input).unwrap(), b"not an mp4");
    assert!(!output.exists());
    std::fs::remove_dir_all(root).unwrap();
}

#[cfg(windows)]
#[test]
fn windows_trims_real_fixture_without_changing_original() {
    let fixture = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../fixtures/sample/risorse/esempio.mp4");
    let original = std::fs::read(&fixture).unwrap();
    let info = runbook_recorder::inspect(&fixture).unwrap();
    assert!(
        info.duration_ms > 0 && info.width > 0 && info.height > 0,
        "{info:?}"
    );
    let root = std::env::temp_dir().join(format!("runbook-fixture-trim-{}", std::process::id()));
    std::fs::create_dir(&root).unwrap();
    let output = root.join("trimmed.mp4");
    let start = info.duration_ms / 4;
    let end = info.duration_ms * 3 / 4;
    trim(&fixture, start, end, &output).unwrap();
    let trimmed = runbook_recorder::inspect(&output).unwrap();
    assert!(
        trimmed.duration_ms > 0 && trimmed.duration_ms < info.duration_ms,
        "{trimmed:?}"
    );
    assert_eq!(
        (trimmed.width, trimmed.height, trimmed.has_audio),
        (info.width, info.height, info.has_audio)
    );
    assert_eq!(std::fs::read(&fixture).unwrap(), original);
    let complete = std::fs::read(&output).unwrap();
    assert!(trim(&fixture, start, end, &output).is_err());
    assert_eq!(std::fs::read(&output).unwrap(), complete);
    eprintln!("Synthetic fixture: {info:?}; trimmed: {trimmed:?}");
    std::fs::remove_dir_all(root).unwrap();
}

// Run explicitly on the interactive Windows desktop; this is not a mock encoder test.
#[cfg(windows)]
#[test]
#[ignore = "captures the real desktop; requires an interactive Windows session"]
fn recording_produces_decodable_video_and_trim() {
    let directory = std::env::temp_dir().join(format!("runbook-hardware-{}", std::process::id()));
    std::fs::create_dir(&directory).unwrap();
    for microphone in [false, true] {
        let mut recorder = Recorder::default();
        let monitor = recorder.monitors().unwrap().remove(0);
        let output = directory.join(format!("recording-{microphone}.mp4"));
        recorder
            .start(
                StartOptions {
                    monitor_id: monitor.id,
                    area: Some(Area {
                        x: 0,
                        y: 0,
                        width: 640.min(monitor.width) & !1,
                        height: 480.min(monitor.height) & !1,
                    }),
                    microphone,
                },
                output.clone(),
            )
            .unwrap();
        std::thread::park_timeout(std::time::Duration::from_secs(2));
        assert!(recorder.needs_finalization());
        recorder.pause().unwrap();
        std::thread::park_timeout(std::time::Duration::from_secs(1));
        recorder.resume().unwrap();
        std::thread::park_timeout(std::time::Duration::from_secs(2));
        recorder.stop().unwrap();
        assert!(!recorder.needs_finalization());
        let info = runbook_recorder::inspect(&output).unwrap();
        assert!(
            info.duration_ms >= 3000 && info.duration_ms < 5000,
            "{info:?}"
        );
        assert_eq!(info.has_audio, microphone);
        let trimmed = directory.join(format!("trimmed-{microphone}.mp4"));
        trim(&output, 500, 2500, &trimmed).unwrap();
        assert!(runbook_recorder::inspect(&trimmed).unwrap().duration_ms <= 2500);
        assert!(output.exists());
    }
    // Preserve videos for playback / A/V synchronization inspection.
    eprintln!("Hardware artifacts: {}", directory.display());
}
