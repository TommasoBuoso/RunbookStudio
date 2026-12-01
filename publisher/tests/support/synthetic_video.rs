#![cfg(windows)]
use std::collections::HashMap;
use std::path::Path;
use std::sync::{Arc, Mutex, OnceLock};
#[path = "../../../recorder/src/audio_encoder.rs"]
mod audio_encoder;

pub fn synthesize(path: &Path) -> Result<(), String> {
    synthesize_format(path, 48_000, 2)
}

pub fn synthesize_format(path: &Path, rate: u32, channels: u16) -> Result<(), String> {
    let bytes = cached_bytes(rate, channels)?;
    std::fs::write(path, bytes.as_ref()).map_err(|e| e.to_string())
}

fn cached_bytes(rate: u32, channels: u16) -> Result<Arc<[u8]>, String> {
    static CACHE: OnceLock<Mutex<HashMap<(u32, u16), Arc<[u8]>>>> = OnceLock::new();
    let mut cache = CACHE
        .get_or_init(|| Mutex::new(HashMap::new()))
        .lock()
        .map_err(|_| "synthetic video cache poisoned".to_string())?;
    if let Some(bytes) = cache.get(&(rate, channels)) {
        return Ok(Arc::clone(bytes));
    }
    let bytes: Arc<[u8]> = encode_format(rate, channels)?.into();
    cache.insert((rate, channels), Arc::clone(&bytes));
    Ok(bytes)
}

fn encode_format(rate: u32, channels: u16) -> Result<Vec<u8>, String> {
    let temp = tempfile::tempdir().map_err(|e| e.to_string())?;
    let path = temp.path().join("synthetic.mp4");
    let mut encoder =
        audio_encoder::new(&path, 640, 480, rate, channels).map_err(|e| e.to_string())?;
    for i in 0..61 {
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
    encoder.finish().map_err(|e| e.to_string())?;
    std::fs::read(&path).map_err(|e| e.to_string())
}
