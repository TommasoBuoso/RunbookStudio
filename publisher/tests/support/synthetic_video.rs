#![cfg(windows)]
use std::path::Path;
#[path = "../../../recorder/src/audio_encoder.rs"]
mod audio_encoder;

pub fn synthesize(path: &Path) -> Result<(), String> {
    synthesize_format(path, 48_000, 2)
}

pub fn synthesize_format(path: &Path, rate: u32, channels: u16) -> Result<(), String> {
    let mut encoder =
        audio_encoder::new(path, 640, 480, rate, channels).map_err(|e| e.to_string())?;
    for i in 0..61 {
        // BGRA, bottom-up: constant colours make orientation irrelevant to interval checks.
        let pixel = if i < 15 {
            [0, 0, 255, 255]
        } else if i < 45 {
            [0, 255, 0, 255]
        } else {
            [255, 0, 0, 255]
        };
        let frame = pixel.repeat(640 * 480);
        encoder
            .send_frame_buffer(&frame, i * 10_000_000 / 30)
            .map_err(|e| e.to_string())?;
        let frequency = if i < 15 {
            440.0
        } else if i < 45 {
            880.0
        } else {
            1320.0
        };
        let frames = i64::from(rate / 30);
        let audio: Vec<u8> = (0..frames)
            .flat_map(|n| {
                let sample = ((2.0 * std::f32::consts::PI * frequency * (i * frames + n) as f32
                    / rate as f32)
                    .sin()
                    * 8000.0) as i16;
                sample.to_le_bytes().repeat(usize::from(channels))
            })
            .collect();
        encoder
            .send_audio_buffer(&audio, 0)
            .map_err(|e| e.to_string())?;
    }
    encoder.finish().map_err(|e| e.to_string())
}
