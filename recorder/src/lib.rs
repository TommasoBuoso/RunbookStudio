use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};

#[cfg(windows)]
mod native;
#[cfg(windows)]
mod audio_encoder;
#[cfg(windows)]
mod video_sink;
mod timeline;

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Monitor {
    pub id: usize,
    pub name: String,
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
}
#[derive(Clone, Copy, Debug, Serialize, Deserialize)]
pub struct Area {
    pub x: u32,
    pub y: u32,
    pub width: u32,
    pub height: u32,
}
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct StartOptions {
    pub monitor_id: usize,
    pub area: Option<Area>,
    pub microphone: bool,
}
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum RecordingState {
    Idle,
    Recording,
    Paused,
    Completed,
    Failed,
}
#[derive(Clone, Debug, Serialize)]
pub struct Status {
    pub state: RecordingState,
    pub error: Option<String>,
    pub elapsed_ms: u64,
}
#[derive(Clone, Debug, Serialize)]
pub struct VideoInfo {
    pub duration_ms: u64,
    pub width: u32,
    pub height: u32,
    pub has_audio: bool,
    pub video_codec: String,
    pub audio_codec: Option<String>,
}

pub struct Recorder {
    status: Status,
    #[cfg(windows)]
    session: Option<native::Session>,
    #[cfg(windows)]
    screenshot: Option<std::thread::JoinHandle<()>>,
}
impl Default for Recorder {
    fn default() -> Self {
        Self {
            status: Status {
                state: RecordingState::Idle,
                error: None,
                elapsed_ms: 0,
            },
            #[cfg(windows)]
            session: None,
            #[cfg(windows)]
            screenshot: None,
        }
    }
}
impl Recorder {
    /// Failed capture sessions still need an explicit finalization attempt before restart.
    pub fn needs_finalization(&self) -> bool {
        #[cfg(windows)]
        {
            self.session.is_some() || self.screenshot.as_ref().is_some_and(|thread| !thread.is_finished())
        }
        #[cfg(not(windows))]
        {
            false
        }
    }
    pub fn monitors(&self) -> Result<Vec<Monitor>, String> {
        #[cfg(windows)]
        {
            native::monitors()
        }
        #[cfg(not(windows))]
        {
            Err("Recording requires Windows 11".into())
        }
    }
    /// One PNG frame, using physical monitor-relative pixels; recording state is untouched.
    pub fn capture_image(&mut self, monitor_id: usize, area: Option<Area>) -> Result<Vec<u8>, String> {
        if self.needs_finalization() {
            return Err("Stop the previous recording before taking a screenshot".into());
        }
        #[cfg(windows)]
        {
            let (sender, receiver) = std::sync::mpsc::sync_channel(1);
            self.screenshot = Some(std::thread::spawn(move || {
                let _ = sender.send(native::capture_image(monitor_id, area));
            }));
            // Bound native startup and shutdown too; an unfinished worker continues to exclude new sessions.
            match receiver.recv_timeout(std::time::Duration::from_secs(10)) {
                Ok(result) => {
                    self.screenshot.take().unwrap().join().map_err(|_| "Screenshot worker interrupted")?;
                    result
                }
                Err(_) => Err("No screenshot available within 10 seconds; native cleanup may still be in progress".into()),
            }
        }
        #[cfg(not(windows))]
        { let _ = (monitor_id, area); Err("Screen capture requires Windows 11".into()) }
    }

    pub fn start(&mut self, options: StartOptions, output: PathBuf) -> Result<(), String> {
        if matches!(
            self.status().state,
            RecordingState::Recording | RecordingState::Paused
        ) {
            return Err("A recording is already active".into());
        }
        if self.needs_finalization() {
            return Err("Stop the previous recording before restarting".into());
        }
        if output.exists() {
            return Err("Output already exists; it will not be overwritten".into());
        }
        #[cfg(windows)]
        {
            match native::Session::start(options, output) {
                Ok(session) => {
                    self.session = Some(session);
                    self.status = Status {
                        state: RecordingState::Recording,
                        error: None,
                        elapsed_ms: 0,
                    };
                    Ok(())
                }
                Err(error) => {
                    self.status = Status {
                        state: RecordingState::Failed,
                        error: Some(error.clone()),
                        elapsed_ms: 0,
                    };
                    Err(error)
                }
            }
        }
        #[cfg(not(windows))]
        {
            let _ = options;
            Err("Recording requires Windows 11".into())
        }
    }
    pub fn pause(&mut self) -> Result<(), String> {
        #[cfg(windows)]
        {
            self.session.as_mut().ok_or("No active recording")?.pause()
        }
        #[cfg(not(windows))]
        {
            Err("No active recording".into())
        }
    }
    pub fn resume(&mut self) -> Result<(), String> {
        #[cfg(windows)]
        {
            self.session.as_mut().ok_or("No active recording")?.resume()
        }
        #[cfg(not(windows))]
        {
            Err("No active recording".into())
        }
    }
    pub fn stop(&mut self) -> Result<(), String> {
        #[cfg(windows)]
        {
            let mut session = self.session.take().ok_or("No active recording")?;
            let result = session.stop();
            self.status = session.status();
            self.status.state = if result.is_ok() {
                RecordingState::Completed
            } else {
                RecordingState::Failed
            };
            self.status.error = result.as_ref().err().cloned();
            result
        }
        #[cfg(not(windows))]
        {
            Err("No active recording".into())
        }
    }
    pub fn status(&self) -> Status {
        #[cfg(windows)]
        if let Some(session) = &self.session {
            return session.status();
        }
        self.status.clone()
    }
}
impl Drop for Recorder {
    fn drop(&mut self) {
        #[cfg(windows)]
        if let Some(mut session) = self.session.take() {
            let _ = session.stop();
        }
    }
}

/// Decode metadata through the Windows media stack; playback remains a hardware check.
pub fn inspect(input: &Path) -> Result<VideoInfo, String> {
    #[cfg(windows)]
    {
        native::inspect(input)
    }
    #[cfg(not(windows))]
    {
        let _ = input;
        Err("Video inspection requires Windows 11".into())
    }
}

/// Never overwrites input or destination. Failed intermediates remain beside output.
pub fn trim(input: &Path, start_ms: u64, end_ms: u64, output: &Path) -> Result<(), String> {
    trim_inner(input, start_ms, end_ms, output, None)
}

pub fn trim_bounded(input: &Path, start_ms: u64, end_ms: u64, output: &Path, max_bytes: u64) -> Result<(), String> {
    trim_inner(input, start_ms, end_ms, output, Some(max_bytes))
}

fn trim_inner(input: &Path, start_ms: u64, end_ms: u64, output: &Path, max_bytes: Option<u64>) -> Result<(), String> {
    if start_ms >= end_ms {
        return Err("Trim start must precede end".into());
    }
    if input == output || output.exists() {
        return Err("Trim requires a new output path".into());
    }
    #[cfg(windows)]
    {
        native::trim(input, start_ms, end_ms, output, max_bytes)
    }
    #[cfg(not(windows))]
    {
        Err("Video trimming requires Windows 11".into())
    }
}
