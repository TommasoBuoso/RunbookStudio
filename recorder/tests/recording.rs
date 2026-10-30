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
fn screenshot_rejects_an_unavailable_monitor_without_changing_recorder_state() {
    let mut recorder = Recorder::default();
    assert!(recorder.capture_image(usize::MAX, None).is_err());
    assert_eq!(recorder.status().state, RecordingState::Idle);
    assert!(!recorder.needs_finalization());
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
fn bounded_trim_refuses_oversized_output_without_changing_original() {
    let fixture = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../fixtures/sample/risorse/esempio.mp4");
    let before = std::fs::read(&fixture).unwrap();
    let root = std::env::temp_dir().join(format!("runbook-bounded-trim-{}", std::process::id()));
    std::fs::create_dir(&root).unwrap();
    let output = root.join("trimmed.mp4");
    assert!(runbook_recorder::trim_bounded(&fixture, 0, 1000, &output, 1024).is_err());
    assert!(!output.exists());
    assert_eq!(std::fs::read(fixture).unwrap(), before);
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

// Autonomous controlled desktop check; ignored in unattended/locked-session regressions.
#[cfg(windows)]
#[test]
#[ignore = "requires an unlocked Windows desktop; creates its own black/white test window"]
fn screenshot_captures_controlled_physical_pixels_and_odd_crop() {
    use windows::{core::w, Win32::{Foundation::RECT, Graphics::Gdi::*, UI::{HiDpi::*, WindowsAndMessaging::*}}};
    use windows::{Graphics::Imaging::BitmapDecoder, Storage::Streams::{DataWriter, InMemoryRandomAccessStream}};
    unsafe {
        let dpi = SetThreadDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
        let mut recorder = Recorder::default();
        let monitor = recorder.monitors().unwrap().remove(0);
        let window = CreateWindowExW(WS_EX_TOPMOST, w!("STATIC"), w!("Runbook screenshot test"),
            WS_POPUP | WS_VISIBLE | WINDOW_STYLE(6), monitor.x + 40, monitor.y + 40,
            200, 200, None, None, None, None).unwrap(); // SS_WHITERECT
        assert!(UpdateWindow(window).as_bool());
        let dc = GetDC(Some(window));
        assert_ne!(FillRect(dc, &RECT { left: 20, top: 20, right: 51, bottom: 30 }, HBRUSH(GetStockObject(BLACK_BRUSH).0)), 0);
        ReleaseDC(Some(window), dc);
        assert!(GdiFlush().as_bool());
        let capture = recorder.capture_image(monitor.id, Some(Area { x: 60, y: 60, width: 31, height: 23 }));
        DestroyWindow(window).unwrap();
        SetThreadDpiAwarenessContext(dpi);
        let bytes = capture.unwrap();
        assert_eq!(&bytes[..8], b"\x89PNG\r\n\x1a\n");
        let stream = InMemoryRandomAccessStream::new().unwrap();
        let writer = DataWriter::CreateDataWriter(&stream).unwrap();
        writer.WriteBytes(&bytes).unwrap();
        writer.StoreAsync().unwrap().join().unwrap();
        stream.Seek(0).unwrap();
        let decoder = BitmapDecoder::CreateAsync(&stream).unwrap().join().unwrap();
        assert_eq!((decoder.PixelWidth().unwrap(), decoder.PixelHeight().unwrap()), (31, 23));
        let pixels = decoder.GetPixelDataAsync().unwrap().join().unwrap().DetachPixelData().unwrap();
        assert_eq!(pixels.len(), 31 * 23 * 4);
        for (index, pixel) in pixels.chunks_exact(4).enumerate() {
            assert_eq!(pixel[..3], if index / 31 < 10 { [0, 0, 0] } else { [255, 255, 255] },
                "physical crop and top-down PNG rows at pixel {index}");
        }
        let root = std::env::temp_dir().join(format!("runbook-native-screenshot-{}", std::process::id()));
        std::fs::create_dir(&root).unwrap();
        let archive = runbook_publisher::Archive::open(&root).unwrap();
        let mut opened = archive.create().unwrap();
        let mut p = opened.project().clone();
        p.title = "Cattura nativa".into(); p.authors = vec!["autore".into()]; p.maintainer = "autore".into();
        p.steps[0].title = "Osserva".into(); p.steps[0].expected = "Nero sopra, bianco sotto".into(); p.steps[0].blocks.clear();
        opened.save(p).unwrap();
        let origin = opened.begin_image_capture(&opened.project().steps[0].id, 0, false).unwrap();
        opened.complete_image_capture(origin, &bytes).unwrap();
        let mut p = opened.project().clone();
        let runbook_publisher::Block::Image { path, alt } = &mut p.steps[0].blocks[0] else { panic!("missing capture") };
        *alt = "Rettangolo nero e bianco".into();
        let captured_path = path.clone();
        opened.save(p).unwrap();
        let mut reopened = archive.open_project(&opened.project().id).unwrap();
        assert!(reopened.preview(reopened.project()).unwrap().contains("data:image/png;base64,"));
        let status = reopened.confirm_and_publish("collega", "2026-06-01", true).unwrap();
        assert!(status.published, "{:?}", status.error);
        let published = root.join("pubblicato/catalogo/guides").join(&opened.project().id)
            .join(format!("versions/r{}-v1", reopened.project().revision));
        assert!(!published.join(captured_path).exists(), "private original must not be published");
        assert_eq!(std::fs::read_dir(published.join("risorse")).unwrap().count(), 1);
        let composed = std::fs::read(published.join("risorse/immagine-0-0.png")).unwrap();
        assert_eq!(composed[25], 2, "fresh opaque RGB, not a reversible layer");
        let mut offset = 8;
        while offset < composed.len() {
            let length = u32::from_be_bytes(composed[offset..offset + 4].try_into().unwrap()) as usize;
            assert!(!matches!(&composed[offset + 4..offset + 8], b"iTXt" | b"tEXt" | b"zTXt" | b"eXIf"));
            offset += length + 12;
        }
        let stream = InMemoryRandomAccessStream::new().unwrap();
        let writer = DataWriter::CreateDataWriter(&stream).unwrap();
        writer.WriteBytes(&composed).unwrap(); writer.StoreAsync().unwrap().join().unwrap(); stream.Seek(0).unwrap();
        let decoder = BitmapDecoder::CreateAsync(&stream).unwrap().join().unwrap();
        assert_eq!((decoder.PixelWidth().unwrap(), decoder.PixelHeight().unwrap()), (31, 23));
        let published_pixels = decoder.GetPixelDataAsync().unwrap().join().unwrap().DetachPixelData().unwrap();
        for (index, pixel) in published_pixels.chunks_exact(4).enumerate() {
            assert_eq!(pixel[..3], if index / 31 < 10 { [0, 0, 0] } else { [255, 255, 255] });
        }
        let recoverable = root.join("cattura.png");
        std::fs::write(&recoverable, &bytes).unwrap();
        let stale = reopened.begin_image_capture(&reopened.project().steps[0].id, 0, true).unwrap();
        let mut deleted = reopened.project().clone(); deleted.steps.clear(); reopened.save(deleted).unwrap();
        assert!(reopened.complete_image_capture(stale, &bytes).is_err());
        assert_eq!(std::fs::read(&recoverable).unwrap(), bytes);
        let other = archive.create().unwrap();
        assert!(other.import_image_file(&recoverable).is_ok());
        std::fs::remove_dir_all(root).unwrap();
        assert_eq!(recorder.status().state, RecordingState::Idle);
        assert!(!recorder.needs_finalization());
    }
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
