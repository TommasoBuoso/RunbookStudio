use crate::{Area, Monitor, RecordingState, StartOptions, Status, VideoInfo, timeline::Timeline};
use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
use std::{
    fs,
    path::{Path, PathBuf},
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};
use windows::{
    Media::{
        Editing::MediaClip,
        MediaProperties::{MediaEncodingProfile, VideoEncodingQuality},
        Transcoding::MediaTranscoder,
    },
    Storage::{CreationCollisionOption, StorageFile, StorageFolder},
    Win32::Graphics::Gdi::{GetMonitorInfoW, HMONITOR, MONITORINFO},
    core::HSTRING,
};
use windows_capture::{
    capture::{CaptureControl, Context, GraphicsCaptureApiHandler},
    encoder::VideoEncoder,
    frame::Frame,
    graphics_capture_api::InternalCaptureControl,
    monitor::Monitor as NativeMonitor,
    settings::*,
};

type Failure = Box<dyn std::error::Error + Send + Sync>;
type Shared = Arc<Mutex<Encoding>>;

pub fn monitors() -> Result<Vec<Monitor>, String> {
    NativeMonitor::enumerate()
        .map_err(err)?
        .into_iter()
        .map(|m| {
            let mut info = MONITORINFO {
                cbSize: std::mem::size_of::<MONITORINFO>() as u32,
                ..Default::default()
            };
            if !unsafe { GetMonitorInfoW(HMONITOR(m.as_raw_hmonitor()), &mut info) }.as_bool() {
                return Err("Cannot read monitor geometry".into());
            }
            Ok(Monitor {
                id: m.index().map_err(err)?,
                name: m.name().map_err(err)?,
                x: info.rcMonitor.left,
                y: info.rcMonitor.top,
                width: m.width().map_err(err)?,
                height: m.height().map_err(err)?,
            })
        })
        .collect()
}
fn err(e: impl std::fmt::Display) -> String {
    e.to_string()
}
fn ns(duration: Duration) -> u64 {
    duration.as_nanos().min(u64::MAX as u128) as u64
}
fn clock_tick() -> Result<i64, String> {
    use windows::Win32::System::Performance::{QueryPerformanceCounter, QueryPerformanceFrequency};
    let (mut value, mut frequency) = (0, 0);
    unsafe {
        QueryPerformanceCounter(&mut value).map_err(err)?;
        QueryPerformanceFrequency(&mut frequency).map_err(err)?;
    }
    Ok((i128::from(value) * 10_000_000 / i128::from(frequency)) as i64)
}

enum Encoder {
    Video(crate::video_sink::VideoSink),
    Audio(VideoEncoder),
}
impl Encoder {
    fn send_frame_buffer(&mut self, bytes: &[u8], tick: i64) -> Result<(), String> {
        match self {
            Self::Video(encoder) => encoder.send_frame_buffer(bytes, tick),
            Self::Audio(encoder) => encoder.send_frame_buffer(bytes, tick).map_err(err),
        }
    }
    fn send_audio_buffer(&mut self, bytes: &[u8], tick: i64) -> Result<(), String> {
        match self {
            Self::Audio(encoder) => encoder.send_audio_buffer(bytes, tick).map_err(err),
            Self::Video(_) => Err("Audio disabled".into()),
        }
    }
    fn finish(self) -> Result<(), String> {
        match self {
            Self::Video(encoder) => encoder.finish(),
            Self::Audio(encoder) => encoder.finish().map_err(err),
        }
    }
}

struct Encoding {
    encoder: Option<Encoder>,
    origin: Instant,
    origin_tick: i64,
    timeline: Timeline,
    first_video: Option<u64>,
    last_video: Vec<u8>,
    last_tick: i64,
    audio_frames: u64,
    rate: u32,
    channels: u16,
    error: Option<String>,
}
impl Encoding {
    fn elapsed(&self) -> u64 {
        ns(self.origin.elapsed())
    }
    fn video(&mut self, bytes: &[u8], time: u64) -> Result<(), String> {
        let tick = (time / 100) as i64;
        if !self.last_video.is_empty() && tick <= self.last_tick {
            return Ok(());
        }
        self.encoder
            .as_mut()
            .ok_or("Encoder unavailable")?
            .send_frame_buffer(bytes, tick)
            .map_err(err)?;
        self.last_tick = tick;
        Ok(())
    }
    fn boundary(&mut self) -> Result<(), String> {
        if self.first_video.is_some() {
            let time = self.timeline.map(self.elapsed()).0;
            let bytes = std::mem::take(&mut self.last_video);
            let result = self.video(&bytes, time);
            self.last_video = bytes;
            result?;
        }
        Ok(())
    }
    fn send_audio(&mut self, bytes: &[u8]) -> Result<(), String> {
        self.encoder
            .as_mut()
            .ok_or("Encoder unavailable")?
            .send_audio_buffer(bytes, 0)
            .map_err(err)?;
        self.audio_frames += bytes.len() as u64 / (u64::from(self.channels) * 2);
        Ok(())
    }
    fn silence_until(&mut self, frame: u64) -> Result<(), String> {
        while frame > self.audio_frames {
            let count = (frame - self.audio_frames).min(u64::from(self.rate));
            self.send_audio(&vec![0; count as usize * self.channels as usize * 2])?;
        }
        Ok(())
    }
    fn audio<T: cpal::SizedSample + cpal::Sample>(&mut self, samples: &[T], start: Instant)
    where
        i16: cpal::FromSample<T>,
    {
        let Some(first) = self.first_video else {
            return;
        };
        let channels = self.channels as usize;
        let mut bytes = Vec::with_capacity(samples.len() * 2);
        for (index, frame) in samples.chunks_exact(channels).enumerate() {
            let time =
                start + Duration::from_nanos(index as u64 * 1_000_000_000 / u64::from(self.rate));
            let Some(wall) = time.checked_duration_since(self.origin) else {
                continue;
            };
            let (mapped, active) = self.timeline.map(ns(wall));
            if !active || mapped < first {
                continue;
            }
            let position =
                ((mapped - first) as u128 * u128::from(self.rate) / 1_000_000_000) as u64;
            let pending = bytes.len() as u64 / (channels as u64 * 2);
            if position < self.audio_frames + pending {
                continue;
            }
            if position > self.audio_frames + pending {
                if let Err(e) = self
                    .send_audio(&bytes)
                    .and_then(|_| self.silence_until(position))
                {
                    self.error = Some(e);
                    return;
                }
                bytes.clear();
            }
            for &sample in frame {
                bytes.extend_from_slice(
                    &<i16 as cpal::FromSample<T>>::from_sample_(sample).to_le_bytes(),
                );
            }
        }
        if !bytes.is_empty() {
            if let Err(e) = self.send_audio(&bytes) {
                self.error = Some(e);
            }
        }
    }
}

// The raw-buffer encoder expects bottom-up BGRA, unlike the top-down capture texture.
fn bottom_up_bgra(bytes: &[u8], width: u32) -> Vec<u8> {
    bytes
        .chunks_exact(width as usize * 4)
        .rev()
        .flatten()
        .copied()
        .collect()
}

#[cfg(test)]
mod tests {
    use super::bottom_up_bgra;

    #[test]
    fn encoder_rows_are_bottom_up_without_mirroring_pixels() {
        let top = [1, 2, 3, 255, 4, 5, 6, 255];
        let middle = [7, 8, 9, 255, 10, 11, 12, 255];
        let bottom = [13, 14, 15, 255, 16, 17, 18, 255];
        assert_eq!(
            bottom_up_bgra(&[top, middle, bottom].concat(), 2),
            [bottom, middle, top].concat()
        );
        assert_eq!(bottom_up_bgra(&top, 2), top);
    }
}

struct Screenshot {
    area: Area,
    sender: std::sync::mpsc::SyncSender<Result<Vec<u8>, String>>,
}
impl GraphicsCaptureApiHandler for Screenshot {
    type Flags = (Area, std::sync::mpsc::SyncSender<Result<Vec<u8>, String>>);
    type Error = Failure;
    fn new(context: Context<Self::Flags>) -> Result<Self, Failure> {
        Ok(Self { area: context.flags.0, sender: context.flags.1 })
    }
    fn on_frame_arrived(&mut self, frame: &mut Frame, control: InternalCaptureControl) -> Result<(), Failure> {
        let result = (|| {
            let a = self.area;
            if a.x + a.width > frame.width() || a.y + a.height > frame.height() {
                return Err("Monitor dimensions changed during screenshot".into());
            }
            let buffer = frame.buffer_crop(a.x, a.y, a.x + a.width, a.y + a.height).map_err(err)?;
            let mut packed = Vec::new();
            use windows_capture::encoder::{ImageEncoder, ImageEncoderPixelFormat, ImageFormat};
            ImageEncoder::new(ImageFormat::Png, ImageEncoderPixelFormat::Bgra8).map_err(err)?
                .encode(buffer.as_nopadding_buffer(&mut packed), a.width, a.height).map_err(err)
        })();
        let _ = self.sender.try_send(result);
        control.stop();
        Ok(())
    }
    fn on_closed(&mut self) -> Result<(), Failure> {
        let _ = self.sender.try_send(Err("Screenshot source closed".into()));
        Ok(())
    }
}

pub fn capture_image(monitor_id: usize, area: Option<Area>) -> Result<Vec<u8>, String> {
    let monitor = NativeMonitor::enumerate().map_err(err)?.into_iter()
        .find(|m| m.index().ok() == Some(monitor_id)).ok_or("Selected monitor is no longer available")?;
    let width = monitor.width().map_err(err)?;
    let height = monitor.height().map_err(err)?;
    let area = screenshot_area(area, width, height)?;
    let (sender, receiver) = std::sync::mpsc::sync_channel(1);
    let settings = Settings::new(monitor, CursorCaptureSettings::WithoutCursor,
        DrawBorderSettings::WithoutBorder, SecondaryWindowSettings::Default,
        MinimumUpdateIntervalSettings::Default, DirtyRegionSettings::Default, ColorFormat::Bgra8,
        (area, sender));
    let capture = Screenshot::start_free_threaded(settings).map_err(err)?;
    let result = receiver.recv_timeout(Duration::from_secs(5))
        .map_err(|_| "No screenshot available within 5 seconds".to_string()).and_then(|value| value);
    let stopped = capture.stop().map_err(err);
    result.and_then(|bytes| stopped.map(|()| bytes))
}

fn screenshot_area(area: Option<Area>, width: u32, height: u32) -> Result<Area, String> {
    let area = area.unwrap_or(Area { x: 0, y: 0, width, height });
    if area.width == 0 || area.height == 0
        || area.x.checked_add(area.width).is_none_or(|right| right > width)
        || area.y.checked_add(area.height).is_none_or(|bottom| bottom > height) {
        return Err("Screenshot area must fit the monitor and be nonempty".into());
    }
    Ok(area)
}

struct Capture {
    shared: Shared,
    area: Area,
}
struct Flags {
    shared: Shared,
    area: Area,
    staging: PathBuf,
    microphone: bool,
}
impl GraphicsCaptureApiHandler for Capture {
    type Flags = Flags;
    type Error = Failure;
    fn new(context: Context<Flags>) -> Result<Self, Failure> {
        let f = context.flags;
        let mut state = f.shared.lock().unwrap();
        state.encoder = Some(if f.microphone {
            Encoder::Audio(crate::audio_encoder::new(
                &f.staging, f.area.width, f.area.height, state.rate, state.channels,
            )?)
        } else {
            Encoder::Video(crate::video_sink::VideoSink::new(&f.staging, f.area.width, f.area.height)?)
        });
        drop(state);
        Ok(Self {
            shared: f.shared,
            area: f.area,
        })
    }
    fn on_frame_arrived(
        &mut self,
        frame: &mut Frame,
        control: InternalCaptureControl,
    ) -> Result<(), Failure> {
        let result = (|| -> Result<(), String> {
            let mut state = self.shared.lock().unwrap();
            if let Some(e) = &state.error {
                return Err(e.clone());
            }
            // WGC timestamps and QPC share a clock; callback delays must not move frames across a pause.
            let captured = frame.timestamp().map_err(err)?.Duration;
            if captured < state.origin_tick {
                return Ok(());
            }
            let (time, active) = state
                .timeline
                .map((captured - state.origin_tick) as u64 * 100);
            if !active {
                return Ok(());
            }
            let a = self.area;
            if a.x + a.width > frame.width() || a.y + a.height > frame.height() {
                return Err("Monitor dimensions changed during capture".into());
            }
            let buffer = frame
                .buffer_crop(a.x, a.y, a.x + a.width, a.y + a.height)
                .map_err(err)?;
            let mut packed = Vec::new();
            let bytes = bottom_up_bgra(buffer.as_nopadding_buffer(&mut packed), a.width);
            state.video(&bytes, time)?;
            state.first_video.get_or_insert(time);
            state.last_video = bytes;
            Ok(())
        })();
        if let Err(e) = result {
            self.shared.lock().unwrap().error = Some(e.clone());
            control.stop();
            return Err(e.into());
        }
        Ok(())
    }
    fn on_closed(&mut self) -> Result<(), Failure> {
        self.shared.lock().unwrap().error = Some("Capture source closed unexpectedly".into());
        Ok(())
    }
}

pub(crate) struct Session {
    shared: Shared,
    capture: Option<CaptureControl<Capture, Failure>>,
    audio: Option<cpal::Stream>,
    output: PathBuf,
    staging: PathBuf,
    microphone: bool,
}
impl Session {
    pub fn start(options: StartOptions, output: PathBuf) -> Result<Self, String> {
        // index() is the DISPLAYn device number, whereas from_index() uses enumeration order.
        let monitor = NativeMonitor::enumerate()
            .map_err(err)?
            .into_iter()
            .find(|m| m.index().ok() == Some(options.monitor_id))
            .ok_or("Selected monitor is no longer available")?;
        let width = monitor.width().map_err(err)?;
        let height = monitor.height().map_err(err)?;
        let area = options.area.unwrap_or(Area {
            x: 0,
            y: 0,
            width,
            height,
        });
        if area.width == 0
            || area.height == 0
            || area.width % 2 != 0
            || area.height % 2 != 0
            || area.x.checked_add(area.width).is_none_or(|v| v > width)
            || area.y.checked_add(area.height).is_none_or(|v| v > height)
        {
            return Err(
                "Area must fit the monitor and have positive even width and height (H.264)".into(),
            );
        }
        let device_config = if options.microphone {
            let device = cpal::default_host()
                .default_input_device()
                .ok_or("No microphone input device is available")?;
            let config = device.default_input_config().map_err(err)?;
            if !matches!(
                config.sample_format(),
                cpal::SampleFormat::I16 | cpal::SampleFormat::U16 | cpal::SampleFormat::F32
            ) {
                return Err("Microphone sample format is unsupported".into());
            }
            if config.channels() > 2 {
                return Err("Microphone must provide mono or stereo input".into());
            }
            Some((device, config))
        } else {
            None
        };
        let (rate, channels) = device_config
            .as_ref()
            .map_or((48_000, 1), |(_, c)| (c.sample_rate().0, c.channels()));
        let staging = output.with_extension("incomplete.mp4");
        fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&staging)
            .map_err(|e| format!("Cannot reserve {}: {e}", staging.display()))?;
        let origin_tick = clock_tick()?;
        let shared = Arc::new(Mutex::new(Encoding {
            encoder: None,
            origin: Instant::now(),
            origin_tick,
            timeline: Timeline::default(),
            first_video: None,
            last_video: Vec::new(),
            last_tick: -1,
            audio_frames: 0,
            rate,
            channels,
            error: None,
        }));
        let settings = Settings::new(
            monitor,
            CursorCaptureSettings::WithCursor,
            DrawBorderSettings::Default,
            SecondaryWindowSettings::Default,
            MinimumUpdateIntervalSettings::Default,
            DirtyRegionSettings::Default,
            ColorFormat::Bgra8,
            Flags {
                shared: shared.clone(),
                area,
                staging: staging.clone(),
                microphone: options.microphone,
            },
        );
        let capture = Capture::start_free_threaded(settings).map_err(|e| {
            format!(
                "Capture failed: {e}; incomplete data: {}",
                staging.display()
            )
        })?;
        let mut session = Self {
            shared,
            capture: Some(capture),
            audio: None,
            output,
            staging,
            microphone: options.microphone,
        };
        if let Some((device, config)) = device_config {
            let result = match config.sample_format() {
                cpal::SampleFormat::I16 => {
                    microphone::<i16>(&device, &config.into(), session.shared.clone())
                }
                cpal::SampleFormat::U16 => {
                    microphone::<u16>(&device, &config.into(), session.shared.clone())
                }
                cpal::SampleFormat::F32 => {
                    microphone::<f32>(&device, &config.into(), session.shared.clone())
                }
                _ => unreachable!(),
            };
            match result.and_then(|stream| {
                stream.play().map_err(err)?;
                Ok(stream)
            }) {
                Ok(stream) => session.audio = Some(stream),
                Err(e) => {
                    session.shared.lock().unwrap().error = Some(e.clone());
                    let _ = session.stop();
                    return Err(format!(
                        "Microphone failed: {e}; incomplete data: {}",
                        session.staging.display()
                    ));
                }
            }
        }
        Ok(session)
    }
    pub fn pause(&mut self) -> Result<(), String> {
        let mut s = self.shared.lock().unwrap();
        if let Some(e) = &s.error {
            return Err(e.clone());
        }
        if s.timeline.paused() {
            return Err("Recording is already paused".into());
        }
        s.boundary()?;
        let now = s.elapsed();
        s.timeline.pause(now)
    }
    pub fn resume(&mut self) -> Result<(), String> {
        let mut s = self.shared.lock().unwrap();
        if let Some(e) = &s.error {
            return Err(e.clone());
        }
        let now = s.elapsed();
        s.timeline.resume(now)
    }
    pub fn status(&self) -> Status {
        let s = self.shared.lock().unwrap();
        let error = s.error.clone().or_else(|| {
            self.capture
                .as_ref()
                .filter(|c| c.is_finished())
                .map(|_| "Capture stopped unexpectedly".into())
        });
        Status {
            state: if error.is_some() {
                RecordingState::Failed
            } else if s.timeline.paused() {
                RecordingState::Paused
            } else {
                RecordingState::Recording
            },
            error,
            elapsed_ms: s.first_video.map_or(0, |first| {
                s.timeline.map(s.elapsed()).0.saturating_sub(first) / 1_000_000
            }),
        }
    }
    pub fn stop(&mut self) -> Result<(), String> {
        let Some(capture) = self.capture.take() else {
            return Err("Recording already stopped".into());
        };
        {
            let mut s = self.shared.lock().unwrap();
            if let Err(e) = s.boundary() {
                s.error = Some(e);
            }
            let now = s.elapsed();
            s.timeline.stop(now);
        }
        // Stop delivery before finalization, but always attempt to finalize useful data on errors.
        self.audio.take();
        let capture_error = capture.stop().err().map(err);
        let (encoder, mut failure, frames) = {
            let mut s = self.shared.lock().unwrap();
            let (end, _) = s.timeline.map(s.elapsed());
            if self.microphone {
                let frames = ((end.saturating_sub(s.first_video.unwrap_or(end))) as u128
                    * u128::from(s.rate)
                    / 1_000_000_000) as u64;
                if let Err(e) = s.silence_until(frames) {
                    s.error = Some(e);
                }
            }
            (
                s.encoder.take(),
                s.error.clone().or(capture_error),
                s.first_video.is_some(),
            )
        };
        if let Some(encoder) = encoder {
            match std::thread::spawn(move || encoder.finish().map_err(err)).join() {
                Ok(Err(e)) => failure = Some(format!("Encoder finalization failed: {e}")),
                Err(_) => failure = Some("Encoder finalization panicked".into()),
                _ => {}
            }
        } else {
            failure = Some("Encoder unavailable".into());
        }
        if !frames {
            failure = Some("No video frames were captured".into());
        }
        if let Some(e) = failure {
            return Err(format!(
                "{e}; incomplete data preserved: {}",
                self.staging.display()
            ));
        }
        let info = inspect(&self.staging).map_err(|e| {
            format!(
                "Video validation failed: {e}; preserved: {}",
                self.staging.display()
            )
        })?;
        if info.duration_ms == 0
            || info.width == 0
            || info.height == 0
            || info.has_audio != self.microphone
        {
            return Err(format!(
                "Incomplete video; preserved: {}",
                self.staging.display()
            ));
        }
        promote(&self.staging, &self.output)
    }
}
impl Drop for Session {
    fn drop(&mut self) {
        if self.capture.is_some() {
            let _ = self.stop();
        }
    }
}

fn microphone<T: cpal::SizedSample + cpal::Sample>(
    device: &cpal::Device,
    config: &cpal::StreamConfig,
    shared: Shared,
) -> Result<cpal::Stream, String>
where
    i16: cpal::FromSample<T>,
{
    let errors = shared.clone();
    device
        .build_input_stream(
            config,
            move |samples: &[T], info: &cpal::InputCallbackInfo| {
                let now = Instant::now();
                let timestamp = info.timestamp();
                let delay = timestamp
                    .callback
                    .duration_since(&timestamp.capture)
                    .unwrap_or_default();
                if let Some(start) = now.checked_sub(delay) {
                    shared.lock().unwrap().audio(samples, start);
                }
            },
            move |e| errors.lock().unwrap().error = Some(format!("Microphone capture failed: {e}")),
            None,
        )
        .map_err(err)
}

fn promote(staging: &Path, output: &Path) -> Result<(), String> {
    // Hard-link creates a new name without ever replacing a concurrent destination.
    fs::hard_link(staging, output).map_err(|e| {
        format!(
            "Cannot publish video: {e}; preserved: {}",
            staging.display()
        )
    })?;
    let _ = fs::remove_file(staging);
    Ok(())
}
fn mta<T: Send + 'static>(
    work: impl FnOnce() -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    std::thread::spawn(move || {
        unsafe {
            windows::Win32::System::WinRT::RoInitialize(
                windows::Win32::System::WinRT::RO_INIT_MULTITHREADED,
            )
        }
        .map_err(err)?;
        let result = work();
        unsafe { windows::Win32::System::WinRT::RoUninitialize() };
        result
    })
    .join()
    .map_err(|_| "Windows media operation panicked".to_string())?
}
fn winrt_path(path: &Path) -> Result<HSTRING, String> {
    use std::os::windows::ffi::OsStrExt;
    let path = fs::canonicalize(path).map_err(err)?;
    let wide: Vec<u16> = path.as_os_str().encode_wide().collect();
    // StorageFile rejects Rust's canonical verbatim prefix, including for ordinary local files.
    let unc = HSTRING::from(r"\\?\UNC\");
    let verbatim = HSTRING::from(r"\\?\");
    let plain = if wide.starts_with(&unc) {
        [&HSTRING::from(r"\\")[..], &wide[unc.len()..]].concat()
    } else if wide.starts_with(&verbatim) {
        wide[verbatim.len()..].to_vec()
    } else {
        wide
    };
    Ok(HSTRING::from_wide(&plain))
}
fn storage_file(path: &Path) -> Result<StorageFile, String> {
    StorageFile::GetFileFromPathAsync(&winrt_path(path)?)
        .map_err(err)?
        .join()
        .map_err(err)
}
fn inspect_file(file: &StorageFile) -> Result<VideoInfo, String> {
    let clip = MediaClip::CreateFromFileAsync(file)
        .map_err(err)?
        .join()
        .map_err(err)?;
    let video = clip.GetVideoEncodingProperties().map_err(err)?;
    let has_audio = clip
        .EmbeddedAudioTracks()
        .map_err(err)?
        .Size()
        .map_err(err)?
        > 0;
    Ok(VideoInfo {
        duration_ms: (clip.OriginalDuration().map_err(err)?.Duration.max(0) / 10_000) as u64,
        width: video.Width().map_err(err)?,
        height: video.Height().map_err(err)?,
        has_audio,
        video_codec: video.Subtype().map_err(err)?.to_string(),
        audio_codec: if has_audio {
            Some(MediaEncodingProfile::CreateFromFileAsync(file).map_err(err)?.join().map_err(err)?
                .Audio().map_err(err)?.Subtype().map_err(err)?.to_string())
        } else { None },
    })
}
pub fn inspect(input: &Path) -> Result<VideoInfo, String> {
    let input = input.to_owned();
    mta(move || inspect_file(&storage_file(&input)?))
}
pub fn trim(input: &Path, start_ms: u64, end_ms: u64, output: &Path, max_bytes: Option<u64>) -> Result<(), String> {
    let input = input.to_owned();
    let output = output.to_owned();
    mta(move || {
        let input_file = storage_file(&input)?;
        let source = inspect_file(&input_file)?;
        if end_ms > source.duration_ms || end_ms > i64::MAX as u64 / 10_000 {
            return Err("Trim interval exceeds video duration".into());
        }
        let parent = fs::canonicalize(output.parent().unwrap_or(Path::new("."))).map_err(err)?;
        let staging = output.with_extension("trim-incomplete.mp4");
        fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&staging)
            .map_err(err)?;
        let result = (|| -> Result<(), String> {
            let folder = StorageFolder::GetFolderFromPathAsync(&winrt_path(&parent)?)
                .map_err(err)?
                .join()
                .map_err(err)?;
            let file = folder
                .CreateFileAsync(
                    &HSTRING::from(staging.file_name().ok_or("Invalid output filename")?),
                    CreationCollisionOption::OpenIfExists,
                )
                .map_err(err)?
                .join()
                .map_err(err)?;
            let profile =
                MediaEncodingProfile::CreateMp4(VideoEncodingQuality::Auto).map_err(err)?;
            if !source.has_audio {
                profile.SetAudio(None).map_err(err)?;
            }
            let transcoder = MediaTranscoder::new().map_err(err)?;
            transcoder.SetAlwaysReencode(true).map_err(err)?;
            transcoder
                .SetTrimStartTime(windows::Foundation::TimeSpan {
                    Duration: (start_ms * 10_000) as i64,
                })
                .map_err(err)?;
            transcoder
                .SetTrimStopTime(windows::Foundation::TimeSpan {
                    Duration: (end_ms * 10_000) as i64,
                })
                .map_err(err)?;
            let prepared = transcoder
                .PrepareFileTranscodeAsync(&input_file, &file, &profile)
                .map_err(err)?
                .join()
                .map_err(err)?;
            if !prepared.CanTranscode().map_err(err)? {
                return Err(format!(
                    "Windows cannot trim this video: {:?}",
                    prepared.FailureReason().map_err(err)?
                ));
            }
            let operation = prepared.TranscodeAsync().map_err(err)?;
            let exceeded = Arc::new(std::sync::atomic::AtomicBool::new(false));
            if let Some(max) = max_bytes {
                let staging = staging.clone();
                let exceeded = exceeded.clone();
                // shortcut: progress callbacks can overshoot the limit; use a bounded output stream for a hard cap.
                operation.SetProgress(&windows_future::AsyncActionProgressHandler::new(move |action, _| {
                    if fs::metadata(&staging).map_or(true, |metadata| metadata.len() > max) {
                        if !exceeded.swap(true, std::sync::atomic::Ordering::Relaxed) {
                            if let Some(action) = action.as_ref().cloned() {
                                std::thread::spawn(move || { let _ = action.Cancel(); });
                            }
                        }
                    }
                    Ok(())
                })).map_err(err)?;
            }
            let result = operation.join();
            if exceeded.load(std::sync::atomic::Ordering::Relaxed)
                || max_bytes.is_some_and(|max| fs::metadata(&staging).map_or(true, |metadata| metadata.len() > max)) {
                return Err("Video oltre il limite di dimensione".into());
            }
            result.map_err(err)?;
            let info = inspect_file(&file)?;
            if info.duration_ms == 0
                || info.width == 0
                || info.height == 0
                || info.has_audio != source.has_audio
            {
                return Err("Trim produced an incomplete video".into());
            }
            promote(&staging, &output)
        })();
        result.map_err(|e| {
            format!(
                "{e}; original unchanged; partial output: {}",
                staging.display()
            )
        })
    })
}
