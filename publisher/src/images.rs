use super::*;
use std::collections::BTreeSet;

const MAX: usize = 64 * 1024 * 1024;
const CACHE_BINDING: &str = "RunbookStudio annotation objects";
const REAPPLY: &str = "Riapplicare gli oggetti immagine: livello annotazioni precedente, non associato o non coerente";
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ImageRect {
    pub x: u32,
    pub y: u32,
    pub width: u32,
    pub height: u32,
}
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ImageObjectKind {
    Arrow,
    Rectangle,
    Text,
    Badge,
}
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum ImageArrowDirection {
    Up,
    Down,
    Left,
    Right,
    UpLeft,
    UpRight,
    DownLeft,
    DownRight,
}
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ImagePoint {
    pub x: u32,
    pub y: u32,
}
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ImageObject {
    pub id: String,
    pub kind: ImageObjectKind,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub direction: Option<ImageArrowDirection>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub from: Option<ImagePoint>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub to: Option<ImagePoint>,
    pub x: u32,
    pub y: u32,
    pub width: u32,
    pub height: u32,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub text: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub number: Option<u32>,
}
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ImageEdit {
    pub version: u32,
    pub objects: Vec<ImageObject>,
    pub layer: Option<String>,
    pub crop: Option<ImageRect>,
    pub masks: Vec<ImageRect>,
}
impl ImagePoint {
    fn fits(&self, width: u32, height: u32) -> bool {
        self.x <= width && self.y <= height
    }
}
impl ImageRect {
    fn fits(&self, width: u32, height: u32) -> bool {
        self.width > 0
            && self.height > 0
            && self.x.checked_add(self.width).is_some_and(|x| x <= width)
            && self.y.checked_add(self.height).is_some_and(|y| y <= height)
    }
}
impl ImageEdit {
    pub(super) fn safe(&self) -> bool {
        self.version == 1
            && self.layer.as_ref().is_none_or(|p| valid_asset(p, ".png"))
            && (self.objects.is_empty() || self.layer.is_some())
            && objects_safe(&self.objects, 16384, 16384)
            && self.rects().all(|r| r.fits(16384, 16384))
    }
    pub(super) fn has_modifications(&self) -> bool {
        !self.objects.is_empty()
            || self.layer.is_some()
            || self.crop.is_some()
            || !self.masks.is_empty()
    }
    fn rects(&self) -> impl Iterator<Item = ImageRect> + '_ {
        self.objects
            .iter()
            .map(|o| ImageRect {
                x: o.x,
                y: o.y,
                width: o.width,
                height: o.height,
            })
            .chain(self.crop.iter().cloned())
            .chain(self.masks.iter().cloned())
    }
}

fn objects_safe(objects: &[ImageObject], width: u32, height: u32) -> bool {
    let mut ids = HashSet::new();
    objects.iter().all(|o| {
        identity(&o.id)
            && ids.insert(&o.id)
            && ImageRect {
                x: o.x,
                y: o.y,
                width: o.width,
                height: o.height,
            }
            .fits(width, height)
            && (o.direction.is_none() || o.kind == ImageObjectKind::Arrow)
            && match (&o.from, &o.to) {
                (Some(from), Some(to)) => {
                    o.kind == ImageObjectKind::Arrow
                        && o.direction.is_none()
                        && from != to
                        && from.fits(width, height)
                        && to.fits(width, height)
                }
                (None, None) => true,
                _ => false,
            }
            && match o.kind {
                ImageObjectKind::Text => o
                    .text
                    .as_ref()
                    .is_some_and(|t| nonempty(t) && t.len() <= 4096)
                    && o.number.is_none(),
                ImageObjectKind::Badge => {
                    o.text.is_none() && o.number.is_some_and(|n| n > 0)
                }
                _ => o.text.is_none() && o.number.is_none(),
            }
    })
}

fn binding(objects: &[ImageObject]) -> Result<String, String> {
    serde_json::to_string(&(1u32, objects)).map_err(|e| e.to_string())
}

pub(super) fn annotation_layer(bytes: &[u8], objects: &[ImageObject]) -> Result<Vec<u8>, String> {
    let (width, height, rgba, _) = decode(bytes)?;
    if !objects_safe(objects, width, height) || objects.is_empty() {
        return Err("Oggetti annotazione non validi".into());
    }
    let mut result = Vec::new();
    {
        let mut encoder = png::Encoder::new(&mut result, width, height);
        encoder.set_color(png::ColorType::Rgba);
        encoder
            .add_itxt_chunk(CACHE_BINDING.into(), binding(objects)?)
            .map_err(|e| e.to_string())?;
        let mut writer = encoder.write_header().map_err(|e| e.to_string())?;
        writer.write_image_data(&rgba).map_err(|e| e.to_string())?;
    }
    Ok(result)
}

pub(super) fn validate_png_structure(bytes: &[u8]) -> Result<(u32, u32), String> {
    if bytes.len() > MAX || !bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
        return Err("Formato immagine non supportato: usare PNG statico (massimo 64 MiB)".into());
    }
    let read = || -> Result<(u32, u32), Box<dyn std::error::Error>> {
        let mut offset = 8usize;
        let mut dimensions = None;
        let mut has_idat = false;
        loop {
            let header = bytes.get(offset..offset + 8).ok_or("PNG troncato")?;
            let length = u32::from_be_bytes(header[..4].try_into()?) as usize;
            let kind = &header[4..8];
            if matches!(kind, b"acTL" | b"fcTL" | b"fdAT") {
                return Err("PNG animato non supportato".into());
            }
            let data_start = offset + 8;
            let data_end = data_start
                .checked_add(length)
                .ok_or("Chunk PNG troncato")?;
            let next_offset = data_end
                .checked_add(4)
                .filter(|end| *end <= bytes.len())
                .ok_or("Chunk PNG troncato")?;
            if dimensions.is_none() {
                if kind != b"IHDR" || length != 13 {
                    return Err("Intestazione IHDR mancante o non valida".into());
                }
                let ihdr = &bytes[data_start..data_end];
                let width = u32::from_be_bytes(ihdr[0..4].try_into()?);
                let height = u32::from_be_bytes(ihdr[4..8].try_into()?);
                if width == 0 || height == 0 || width > 16384 || height > 16384 {
                    return Err("Dimensioni PNG non valide o oltre 16384 pixel".into());
                }
                (width as usize)
                    .checked_mul(height as usize)
                    .and_then(|s| s.checked_mul(4))
                    .filter(|s| *s <= MAX)
                    .ok_or("PNG decodificato oltre 64 MiB")?;
                dimensions = Some((width, height));
            } else if kind == b"IDAT" {
                has_idat = true;
            }
            offset = next_offset;
            if kind == b"IEND" {
                break;
            }
        }
        let dims = dimensions.ok_or("Intestazione IHDR mancante")?;
        if !has_idat {
            return Err("Dati immagine IDAT mancanti".into());
        }
        Ok(dims)
    };
    read().map_err(|e| format!("PNG non valido o non supportato: {e}"))
}

fn decode(bytes: &[u8]) -> Result<(u32, u32, Vec<u8>, Vec<png::text_metadata::ITXtChunk>), String> {
    validate_png_structure(bytes)?;
    let read = || -> Result<_, Box<dyn std::error::Error>> {
        let mut decoder = png::Decoder::new(std::io::Cursor::new(bytes));
        decoder.set_limits(png::Limits { bytes: MAX });
        decoder.set_transformations(png::Transformations::EXPAND | png::Transformations::STRIP_16);
        let mut reader = decoder.read_info()?;
        let info = reader.info();
        if info.animation_control.is_some() || info.width > 16384 || info.height > 16384 {
            return Err("PNG animato o dimensioni oltre 16384 pixel non supportati".into());
        }
        let (width, height) = (info.width, info.height);
        let rgba_size = (width as usize)
            .checked_mul(height as usize)
            .and_then(|s| s.checked_mul(4))
            .filter(|s| *s <= MAX)
            .ok_or("PNG decodificato oltre 64 MiB")?;
        let size = reader
            .output_buffer_size()
            .filter(|s| *s <= MAX)
            .ok_or("PNG decodificato oltre 64 MiB")?;
        let mut data = vec![0; size];
        let frame = reader.next_frame(&mut data)?;
        reader.finish()?;
        let channels = frame.color_type.samples();
        let mut rgba = Vec::with_capacity(rgba_size);
        for pixel in data[..frame.buffer_size()].chunks_exact(channels) {
            match frame.color_type {
                png::ColorType::Rgb => rgba.extend_from_slice(&[pixel[0], pixel[1], pixel[2], 255]),
                png::ColorType::Rgba => rgba.extend_from_slice(pixel),
                png::ColorType::Grayscale => {
                    rgba.extend_from_slice(&[pixel[0], pixel[0], pixel[0], 255])
                }
                png::ColorType::GrayscaleAlpha => {
                    rgba.extend_from_slice(&[pixel[0], pixel[0], pixel[0], pixel[1]])
                }
                _ => return Err("PNG non espanso".into()),
            }
        }
        Ok((width, height, rgba, reader.info().utf8_text.clone()))
    };
    read().map_err(|e| format!("PNG non valido o non supportato: {e}"))
}
pub(super) fn validate_image(bytes: &[u8]) -> Result<(), String> {
    decode(bytes).map(|_| ())
}

pub(super) fn compose(
    original: &[u8],
    edit: Option<&ImageEdit>,
    layer: Option<&[u8]>,
) -> Result<Vec<u8>, String> {
    let (width, height, mut pixels, _) = decode(original)?;
    if let Some(edit) = edit {
        if !edit.safe()
            || !objects_safe(&edit.objects, width, height)
            || !edit.rects().all(|r| r.fits(width, height))
        {
            return Err("Oggetti, ritaglio o oscuramenti non validi".into());
        }
        if let Some(layer) = layer {
            let (w, h, rgba, metadata) = decode(layer)?;
            let bindings: Vec<_> = metadata
                .iter()
                .filter(|chunk| chunk.keyword == CACHE_BINDING)
                .collect();
            if edit.objects.is_empty()
                || bindings.len() != 1
                || bindings[0].compressed
                || bindings[0].get_text().map_err(|e| e.to_string())? != binding(&edit.objects)?
            {
                return Err(REAPPLY.into());
            }
            if (w, h) != (width, height) {
                return Err("Dimensioni livello diverse dall’originale".into());
            }
            for (base, over) in pixels.chunks_exact_mut(4).zip(rgba.chunks_exact(4)) {
                for c in 0..3 {
                    base[c] =
                        ((base[c] as u32 * base[3] as u32 + 255 * (255 - base[3] as u32) + 127)
                            / 255) as u8;
                }
                base[3] = 255;
                for c in 0..3 {
                    base[c] = ((over[c] as u32 * over[3] as u32
                        + base[c] as u32 * (255 - over[3] as u32)
                        + 127)
                        / 255) as u8;
                }
            }
        } else if edit.layer.is_some() {
            return Err("Livello annotazioni mancante".into());
        }
        for mask in &edit.masks {
            for y in mask.y..mask.y + mask.height {
                for x in mask.x..mask.x + mask.width {
                    let i = ((y * width + x) * 4) as usize;
                    pixels[i..i + 4].copy_from_slice(&[0, 0, 0, 255]);
                }
            }
        }
    }
    let full = ImageRect {
        x: 0,
        y: 0,
        width,
        height,
    };
    let crop = edit.and_then(|e| e.crop.as_ref()).unwrap_or(&full);
    let mut rgb = Vec::with_capacity((crop.width * crop.height * 3) as usize);
    for y in crop.y..crop.y + crop.height {
        for x in crop.x..crop.x + crop.width {
            let i = ((y * width + x) * 4) as usize;
            for c in 0..3 {
                rgb.push(
                    ((pixels[i + c] as u32 * pixels[i + 3] as u32
                        + 255 * (255 - pixels[i + 3] as u32)
                        + 127)
                        / 255) as u8,
                );
            }
        }
    }
    let mut result = Vec::new();
    {
        let mut encoder = png::Encoder::new(&mut result, crop.width, crop.height);
        encoder.set_color(png::ColorType::Rgb);
        let mut writer = encoder.write_header().map_err(|e| e.to_string())?;
        writer.write_image_data(&rgb).map_err(|e| e.to_string())?;
    }
    Ok(result)
}
pub(super) fn output_name(step: usize, block: usize) -> String {
    format!("risorse/immagine-{step}-{block}.png")
}

pub(super) fn input_paths(project: &Project) -> BTreeSet<String> {
    let mut paths = BTreeSet::new();
    for step in &project.steps {
        for block in &step.blocks {
            match block {
                Block::Image { path, .. } | Block::Video { path, .. } => {
                    paths.insert(path.clone());
                }
                Block::Editedvideo { path, original, .. } => {
                    paths.insert(path.clone());
                    paths.insert(original.clone());
                }
                Block::Editedimage { path, edit, .. } => {
                    paths.insert(path.clone());
                    if let Some(layer) = &edit.layer {
                        paths.insert(layer.clone());
                    }
                }
                _ => {}
            }
        }
    }
    paths
}
pub(super) fn remap_inputs(project: &mut Project, mapping: &BTreeMap<String, String>) {
    for step in &mut project.steps {
        for block in &mut step.blocks {
            match block {
                Block::Image { path, .. } | Block::Video { path, .. } => {
                    if let Some(new) = mapping.get(path) {
                        *path = new.clone();
                    }
                }
                Block::Editedvideo { path, original, .. } => {
                    if let Some(new) = mapping.get(path) {
                        *path = new.clone();
                    }
                    if let Some(new) = mapping.get(original) {
                        *original = new.clone();
                    }
                }
                Block::Editedimage { path, edit, .. } => {
                    if let Some(new) = mapping.get(path) {
                        *path = new.clone();
                    }
                    if let Some(layer) = &mut edit.layer {
                        if let Some(new) = mapping.get(layer) {
                            *layer = new.clone();
                        }
                    }
                }
                _ => {}
            }
        }
    }
}
pub(super) fn compose_block(block: &Block, root: &Path) -> Result<Vec<u8>, String> {
    let (path, edit) = match block {
        Block::Image { path, .. } => (path, None),
        Block::Editedimage { path, edit, .. } => (path, Some(edit)),
        _ => return Err("Blocco non immagine".into()),
    };
    let original = read_source(&root.join(path), MAX as u64).map_err(|e| e.to_string())?;
    let layer = edit
        .and_then(|e| e.layer.as_ref())
        .map(|p| read_source(&root.join(p), MAX as u64).map_err(|e| e.to_string()))
        .transpose()?;
    compose(&original, edit, layer.as_deref())
}
