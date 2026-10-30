use super::*;

const MAX: u64 = 64 * 1024 * 1024;

// Container structure is only an early rejection; Windows must decode/transcode captured bytes.
fn mp4(bytes: &[u8]) -> Result<(), String> {
    if bytes.len() as u64 > MAX {
        return Err("Video oltre 64 MiB".into());
    }
    let mut offset = 0usize;
    let mut kinds = HashSet::new();
    while offset < bytes.len() {
        let header = bytes
            .get(offset..offset + 8)
            .ok_or("Contenitore MP4 troncato")?;
        let size = u32::from_be_bytes(header[..4].try_into().unwrap()) as usize;
        let kind = &header[4..8];
        let (size, minimum) = if size == 1 {
            let extended = bytes.get(offset + 8..offset + 16).ok_or("MP4 troncato")?;
            (
                usize::try_from(u64::from_be_bytes(extended.try_into().unwrap()))
                    .map_err(|_| "MP4 troppo grande")?,
                16,
            )
        } else if size == 0 {
            (bytes.len() - offset, 8)
        } else {
            (size, 8)
        };
        if size < minimum || offset.checked_add(size).is_none_or(|end| end > bytes.len()) {
            return Err("Contenitore MP4 non valido".into());
        }
        if offset == 0
            && (kind != b"ftyp"
                || size < 16
                || !matches!(
                    &bytes[8..12],
                    b"isom" | b"iso2" | b"mp41" | b"mp42" | b"avc1"
                ))
        {
            return Err("Formato non supportato: MP4 H.264 con audio AAC opzionale".into());
        }
        kinds.insert(kind);
        offset += size;
    }
    if ![b"ftyp".as_slice(), b"moov", b"mdat"]
        .iter()
        .all(|kind| kinds.contains(kind))
    {
        return Err("MP4 senza video completo".into());
    }
    Ok(())
}

fn supported(path: &Path) -> Result<runbook_recorder::VideoInfo, String> {
    let info = runbook_recorder::inspect(path)?;
    if info.duration_ms == 0
        || info.width == 0
        || info.height == 0
        || info.video_codec != "H264"
        || info
            .audio_codec
            .as_ref()
            .is_some_and(|codec| codec != "AAC")
    {
        return Err(
            "Video non supportato: MP4 H.264 con audio AAC opzionale, durata e dimensioni valide"
                .into(),
        );
    }
    Ok(info)
}

/// Own an immutable captured file before consulting the Windows stack; never inspect the live source.
pub(super) fn normalize(
    bytes: &[u8],
    start_ms: u64,
    end_ms: Option<u64>,
) -> Result<(Vec<u8>, u64), String> {
    mp4(bytes)?;
    let directory = tempfile::tempdir().map_err(|e| e.to_string())?;
    let input = directory.path().join("input.mp4");
    fs::write(&input, bytes).map_err(|e| e.to_string())?;
    let info = supported(&input)?;
    let end = end_ms.unwrap_or(info.duration_ms);
    if start_ms >= end || end > info.duration_ms {
        return Err("Intervallo video non valido".into());
    }
    let output = directory.path().join("output.mp4");
    runbook_recorder::trim_bounded(&input, start_ms, end, &output, MAX)?;
    let normalized = read_source(&output, MAX).map_err(|e| e.to_string())?;
    mp4(&normalized)?;
    supported(&output)?;
    Ok((normalized, info.duration_ms))
}

pub(super) fn info(bytes: &[u8]) -> Result<runbook_recorder::VideoInfo, String> {
    mp4(bytes)?;
    let directory = tempfile::tempdir().map_err(|e| e.to_string())?;
    let input = directory.path().join("input.mp4");
    fs::write(&input, bytes).map_err(|e| e.to_string())?;
    supported(&input)
}

pub(super) fn binding(original: &[u8], start: u64, end: u64, selected: &[u8]) -> String {
    use sha2::{Digest, Sha256};
    let mut hash = Sha256::new();
    hash.update(b"RunbookStudio video binding 1");
    hash.update((original.len() as u64).to_be_bytes());
    hash.update(original);
    hash.update(start.to_be_bytes());
    hash.update(end.to_be_bytes());
    hash.update(selected);
    format!("{:x}", hash.finalize())
}

pub(super) fn selected(block: &Block, root: &Path) -> Result<Vec<u8>, String> {
    let path = match block { Block::Video { path, .. } | Block::Editedvideo { path, .. } => path, _ => return Err("Blocco non video".into()) };
    let bytes = read_source(&root.join(path), MAX).map_err(|e| e.to_string())?;
    if let Block::Editedvideo { original, start_ms, end_ms, binding: stored, .. } = block {
        let source = read_source(&root.join(original), MAX).map_err(|e| e.to_string())?;
        if stored.as_deref() != Some(binding(&source, *start_ms, *end_ms, &bytes).as_str()) {
            return Err("Riapplicare il taglio video".into());
        }
    }
    validate(&bytes)?;
    Ok(bytes)
}

pub(super) fn validate(bytes: &[u8]) -> Result<(), String> {
    use sha2::{Digest, Sha256};
    static VALIDATED: std::sync::Mutex<Vec<[u8; 32]>> = std::sync::Mutex::new(Vec::new());
    let key: [u8; 32] = Sha256::digest(bytes).into();
    if VALIDATED.lock().map_err(|e| e.to_string())?.contains(&key) { return Ok(()); }
    normalize(bytes, 0, None)?;
    let mut cache = VALIDATED.lock().map_err(|e| e.to_string())?;
    if cache.len() == 16 { cache.remove(0); }
    cache.push(key);
    Ok(())
}
