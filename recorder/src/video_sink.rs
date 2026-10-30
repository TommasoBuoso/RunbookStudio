//! Video-only H.264: windows-capture 2.0.1's disabled-audio encoder never finishes.
use std::{os::windows::ffi::OsStrExt, path::Path};
use windows::{core::PCWSTR, Win32::Media::MediaFoundation::*};

pub struct VideoSink {
    writer: Option<IMFSinkWriter>,
    stream: u32,
    bytes_per_frame: usize,
    first_tick: Option<i64>,
}
// Sink Writer is free-threaded; the recorder serializes every call with its encoding mutex.
unsafe impl Send for VideoSink {}

impl VideoSink {
    pub fn new(path: &Path, width: u32, height: u32) -> windows::core::Result<Self> {
        unsafe {
            MFStartup(MF_VERSION, MFSTARTUP_FULL)?;
        }
        let result = (|| unsafe {
            let path: Vec<u16> = path.as_os_str().encode_wide().chain(Some(0)).collect();
            let writer = MFCreateSinkWriterFromURL(PCWSTR(path.as_ptr()), None, None)?;
            let output = MFCreateMediaType()?;
            output.SetGUID(&MF_MT_MAJOR_TYPE, &MFMediaType_Video)?;
            output.SetGUID(&MF_MT_SUBTYPE, &MFVideoFormat_H264)?;
            output.SetUINT32(&MF_MT_AVG_BITRATE, 4_000_000)?;
            output.SetUINT32(&MF_MT_INTERLACE_MODE, MFVideoInterlace_Progressive.0 as u32)?;
            output.SetUINT64(
                &MF_MT_FRAME_SIZE,
                (u64::from(width) << 32) | u64::from(height),
            )?;
            output.SetUINT64(&MF_MT_FRAME_RATE, (30u64 << 32) | 1)?;
            output.SetUINT64(&MF_MT_PIXEL_ASPECT_RATIO, (1u64 << 32) | 1)?;
            let stream = writer.AddStream(&output)?;
            let input = MFCreateMediaType()?;
            output.CopyAllItems(&input)?;
            input.SetGUID(&MF_MT_SUBTYPE, &MFVideoFormat_RGB32)?;
            writer.SetInputMediaType(stream, &input, None)?;
            writer.BeginWriting()?;
            Ok(Self {
                writer: Some(writer),
                stream,
                bytes_per_frame: width as usize * height as usize * 4,
                first_tick: None,
            })
        })();
        if result.is_err() {
            unsafe {
                let _ = MFShutdown();
            }
        }
        result
    }

    pub fn send_frame_buffer(&mut self, bytes: &[u8], tick: i64) -> Result<(), String> {
        if bytes.len() != self.bytes_per_frame {
            return Err("Unexpected video frame dimensions".into());
        }
        let length =
            u32::try_from(bytes.len()).map_err(|_| "Frame exceeds Media Foundation buffer size")?;
        let tick = tick - *self.first_tick.get_or_insert(tick);
        (|| unsafe {
            let buffer = MFCreateMemoryBuffer(length)?;
            let mut destination = std::ptr::null_mut();
            buffer.Lock(&mut destination, None, None)?;
            std::ptr::copy_nonoverlapping(bytes.as_ptr(), destination, bytes.len());
            buffer.Unlock()?;
            buffer.SetCurrentLength(length)?;
            let sample = MFCreateSample()?;
            sample.AddBuffer(&buffer)?;
            sample.SetSampleTime(tick)?;
            sample.SetSampleDuration(10_000_000 / 30)?;
            self.writer
                .as_ref()
                .unwrap()
                .WriteSample(self.stream, &sample)
        })()
        .map_err(|e: windows::core::Error| e.to_string())
    }

    pub fn finish(self) -> Result<(), String> {
        unsafe { self.writer.as_ref().unwrap().Finalize() }.map_err(|e| e.to_string())
    }
}

impl Drop for VideoSink {
    fn drop(&mut self) {
        drop(self.writer.take());
        unsafe {
            let _ = MFShutdown();
        }
    }
}
