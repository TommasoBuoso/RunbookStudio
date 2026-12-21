use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    collections::{BTreeMap, HashMap, HashSet},
    fs,
    io::{Read, Write},
    path::{Component, Path, PathBuf},
};

mod projects;
mod images;
mod videos;
use images::validate_image;
pub use images::{ImageArrowDirection, ImageEdit, ImageObject, ImageObjectKind, ImagePoint, ImageRect};
pub use projects::{Archive, GuideOption, ImageCaptureOrigin, VideoImportOrigin, OpenProject, ProjectRecording, ProjectSummary, PublicationStatus};

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Project {
    pub schema_version: u32,
    pub id: String,
    pub revision: u32,
    pub title: String,
    pub tags: Vec<String>,
    pub authors: Vec<String>,
    pub maintainer: String,
    #[serde(default, skip_serializing, rename = "verification")]
    _legacy_verification: LegacyVerification,
    pub steps: Vec<Step>,
}

#[derive(Clone, Debug, Default)]
struct LegacyVerification;

impl PartialEq for LegacyVerification {
    fn eq(&self, _other: &Self) -> bool {
        true
    }
}

impl<'de> Deserialize<'de> for LegacyVerification {
    fn deserialize<D: serde::Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        let _ = serde::de::IgnoredAny::deserialize(deserializer)?;
        Ok(Self)
    }
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Step {
    pub id: String,
    pub title: String,
    pub blocks: Vec<Block>,
    pub expected: String,
    pub alternative: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub error_path: Option<Target>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "lowercase", deny_unknown_fields)]
pub enum Target {
    Step { id: String },
    Guide { id: String },
}
impl Target {
    fn safe(&self) -> bool {
        let (Self::Step { id } | Self::Guide { id }) = self;
        id.is_empty() || identity(id)
    }
    fn complete(&self, p: &Project) -> bool {
        match self {
            Self::Step { id } => p.steps.iter().any(|step| &step.id == id),
            Self::Guide { id } => identity(id),
        }
    }
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Alternative {
    pub label: String,
    pub target: Option<Target>,
}

fn guide_references(p: &Project) -> Vec<String> {
    let mut references = Vec::new();
    for step in &p.steps {
        for block in &step.blocks {
            match block {
                Block::Guideref { guide, .. } => references.push(guide.clone()),
                Block::Choice { alternatives } => {
                    for alternative in alternatives {
                        if let Some(Target::Guide { id }) = &alternative.target {
                            references.push(id.clone());
                        }
                    }
                }
                _ => {}
            }
        }
        if let Some(Target::Guide { id }) = &step.error_path { references.push(id.clone()); }
    }
    references
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "lowercase", deny_unknown_fields)]
pub enum Block {
    Text {
        #[serde(default, skip_serializing_if = "Option::is_none")]
        id: Option<String>,
        document: Document,
    },
    Image { path: String, alt: String },
    Editedimage { path: String, alt: String, edit: ImageEdit },
    Video { path: String, alt: String },
    Editedvideo { path: String, original: String, alt: String, start_ms: u64, end_ms: u64, #[serde(default)] binding: Option<String> },
    Command { text: String, label: String },
    Warning { text: String },
    Stepref { step: String, label: String },
    Guideref { guide: String, label: String },
    Choice { alternatives: Vec<Alternative> },
    Errorpath {},
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "lowercase", deny_unknown_fields)]
pub enum Document {
    Doc { content: Vec<Paragraph> },
}
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "lowercase", deny_unknown_fields)]
pub enum Paragraph {
    Paragraph { #[serde(default)] content: Vec<Text> },
    Heading { attrs: HeadingAttrs, #[serde(default)] content: Vec<Text> },
    #[serde(rename = "bulletList")]
    BulletList { content: Vec<Paragraph> },
    #[serde(rename = "orderedList")]
    OrderedList { attrs: OrderedListAttrs, content: Vec<Paragraph> },
    #[serde(rename = "listItem")]
    ListItem { content: Vec<Paragraph> },
    Table { content: Vec<Paragraph> },
    #[serde(rename = "tableRow")]
    TableRow { content: Vec<Paragraph> },
    #[serde(rename = "tableCell")]
    TableCell { #[serde(default, skip_serializing_if = "Option::is_none")] attrs: Option<CellAttrs>, content: Vec<Paragraph> },
    #[serde(rename = "tableHeader")]
    TableHeader { #[serde(default, skip_serializing_if = "Option::is_none")] attrs: Option<CellAttrs>, content: Vec<Paragraph> },
}
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct OrderedListAttrs { pub start: u32 }
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct CellAttrs {
    pub colspan: u8,
    pub rowspan: u8,
    pub colwidth: Option<Vec<u32>>,
    pub align: Option<String>,
}
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct HeadingAttrs {
    pub level: u8,
}
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "lowercase", deny_unknown_fields)]
pub enum Text {
    Text {
        text: String,
        #[serde(default)]
        marks: Vec<Mark>,
    },
}
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "lowercase", deny_unknown_fields)]
pub enum Mark {
    Bold,
    Italic,
    Code,
    Link { attrs: LinkAttrs },
}
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct LinkAttrs { pub href: String }

fn safe_link(href: &str) -> bool {
    !href.chars().any(|c| c.is_whitespace() || c.is_control() || matches!(c, '\\' | '<' | '>'))
        && ((href.starts_with("https://") && href.len() > 8)
            || (href.starts_with("http://") && href.len() > 7)
            || (href.starts_with("mailto:") && href.len() > 7))
}

fn safe_text(text: &str) -> bool {
    !text
        .chars()
        .any(|c| c.is_control() && !matches!(c, '\n' | '\r' | '\t'))
}

fn nonempty(text: &str) -> bool {
    !text.trim().is_empty() && safe_text(text)
}

fn trimmed_alt(alt: &str) -> &str {
    if alt.trim().is_empty() { "" } else { alt }
}

fn identity(value: &str) -> bool {
    !["con", "prn", "aux", "nul", "com1", "com2", "com3", "com4", "com5", "com6", "com7", "com8", "com9", "lpt1", "lpt2", "lpt3", "lpt4", "lpt5", "lpt6", "lpt7", "lpt8", "lpt9"].contains(&value)
        && !value.is_empty()
        && value.len() <= 64
        && value
            .bytes()
            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == b'-')
}

fn person_name(value: &str) -> bool {
    !value.trim().is_empty()
        && value.chars().count() <= 64
        && !value.chars().any(char::is_control)
}

fn normalized_person_name(value: &str) -> String {
    value.split_whitespace().collect::<Vec<_>>().join(" ").to_lowercase()
}

fn now_unix_secs() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

fn civil_from_days(days: i64) -> (i64, u64, u64) {
    let z = days + 719_468;
    let era = if z >= 0 { z } else { z - 146_096 } / 146_097;
    let doe = (z - era * 146_097) as u64;
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146_096) / 365;
    let y = yoe as i64 + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let y = y + i64::from(m <= 2);
    (y, m, d)
}

fn days_from_civil(y: i64, m: u64, d: u64) -> i64 {
    let y = y - i64::from(m <= 2);
    let era = if y >= 0 { y } else { y - 399 } / 400;
    let yoe = (y - era * 400) as u64;
    let mp = if m > 2 { m - 3 } else { m + 9 };
    let doy = (153 * mp + 2) / 5 + d - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146_097 + doe as i64 - 719_468
}

fn format_utc_rfc3339(secs: u64) -> String {
    let days = (secs / 86_400) as i64;
    let rem = secs % 86_400;
    let hour = rem / 3600;
    let min = (rem % 3600) / 60;
    let sec = rem % 60;
    let (y, m, d) = civil_from_days(days);
    format!("{y:04}-{m:02}-{d:02}T{hour:02}:{min:02}:{sec:02}Z")
}

fn parse_utc_rfc3339(value: &str) -> Option<u64> {
    let bytes = value.as_bytes();
    if bytes.len() != 20
        || bytes[4] != b'-'
        || bytes[7] != b'-'
        || bytes[10] != b'T'
        || bytes[13] != b':'
        || bytes[16] != b':'
        || bytes[19] != b'Z'
    {
        return None;
    }
    let y: i64 = value[0..4].parse().ok()?;
    let m: u64 = value[5..7].parse().ok()?;
    let d: u64 = value[8..10].parse().ok()?;
    let hour: u64 = value[11..13].parse().ok()?;
    let min: u64 = value[14..16].parse().ok()?;
    let sec: u64 = value[17..19].parse().ok()?;
    if !(1..=12).contains(&m) || d == 0 || hour > 23 || min > 59 || sec > 59 {
        return None;
    }
    let days = days_from_civil(y, m, d);
    if days < 0 || civil_from_days(days) != (y, m, d) {
        return None;
    }
    u64::try_from(days)
        .ok()?
        .checked_mul(86_400)?
        .checked_add(hour * 3600 + min * 60 + sec)
}

fn sha256_hex(bytes: &[u8]) -> String {
    let digest = Sha256::digest(bytes);
    let mut out = String::with_capacity(64);
    for byte in digest {
        use std::fmt::Write;
        let _ = write!(&mut out, "{byte:02x}");
    }
    out
}

fn pool_media_hash(name: &str) -> Option<&str> {
    let stem = name.strip_suffix(".png").or_else(|| name.strip_suffix(".mp4"))?;
    (stem.len() == 64 && stem.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'))).then_some(stem)
}

fn valid_pool_media_name(name: &str) -> bool {
    pool_media_hash(name).is_some()
}

fn document_has_text(document: &Document) -> bool {
    let Document::Doc { content } = document;
    fn has_text(node: &Paragraph) -> bool {
        match node {
            Paragraph::Paragraph { content } | Paragraph::Heading { content, .. } =>
                content.iter().any(|Text::Text { text, .. }| nonempty(text)),
            Paragraph::BulletList { content } | Paragraph::OrderedList { content, .. }
            | Paragraph::ListItem { content } | Paragraph::Table { content }
            | Paragraph::TableRow { content } | Paragraph::TableCell { content, .. }
            | Paragraph::TableHeader { content, .. } => content.iter().any(has_text),
        }
    }
    content.iter().any(has_text)
}

fn safe_document(document: &Document) -> bool {
    let Document::Doc { content } = document;
    fn inline(content: &[Text]) -> bool {
        content.iter().all(|Text::Text { text, marks }| {
            let mut seen = HashSet::new();
            !text.is_empty() && !text.chars().any(|c| c.is_control() && !matches!(c, '\n' | '\r' | '\t'))
                && marks.len() <= 4 && marks.iter().all(|mark| {
                    let name = match mark {
                        Mark::Bold => "bold", Mark::Italic => "italic", Mark::Code => "code",
                        Mark::Link { attrs } => { if !safe_link(&attrs.href) { return false; } "link" }
                    };
                    seen.insert(name)
                })
        })
    }
    fn blocks(nodes: &[Paragraph], depth: usize, table: bool) -> bool {
        depth <= 32 && nodes.iter().all(|node| match node {
            Paragraph::Paragraph { content } => inline(content),
            Paragraph::Heading { attrs, content } => matches!(attrs.level, 2 | 3) && inline(content),
            Paragraph::BulletList { content } | Paragraph::OrderedList { content, .. } => {
                if let Paragraph::OrderedList { attrs, .. } = node { if attrs.start == 0 { return false; } }
                !content.is_empty() && content.iter().all(|item| match item {
                    Paragraph::ListItem { content } => matches!(content.first(), Some(Paragraph::Paragraph { .. })) && blocks(content, depth + 1, false),
                    _ => false,
                })
            }
            Paragraph::Table { content } if table => {
                let mut width = None;
                !content.is_empty() && content.iter().all(|row| match row {
                    Paragraph::TableRow { content } => {
                        let columns = content.len();
                        let rectangular = *width.get_or_insert(columns) == columns;
                        rectangular && columns > 0 && content.iter().all(|cell| match cell {
                            Paragraph::TableCell { attrs, content } | Paragraph::TableHeader { attrs, content } =>
                                attrs.as_ref().is_none_or(|a| a.colspan == 1 && a.rowspan == 1 && a.colwidth.is_none() && a.align.is_none())
                                    && !content.is_empty() && blocks(content, depth + 1, false),
                            _ => false,
                        })
                    }
                    _ => false,
                })
            }
            _ => false,
        })
    }
    blocks(content, 0, true)
}

fn valid_asset(path: &str, extension: &str) -> bool {
    let Some(name) = path.strip_prefix("risorse/") else {
        return false;
    };
    let stem = name.split('.').next().unwrap_or("").to_ascii_lowercase();
    !stem.is_empty()
        && name.len() <= 128
        && name.ends_with(extension)
        && name
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, b'-' | b'_' | b'.'))
        && ![
            "con", "prn", "aux", "nul", "com1", "com2", "com3", "com4", "com5", "com6", "com7",
            "com8", "com9", "lpt1", "lpt2", "lpt3", "lpt4", "lpt5", "lpt6", "lpt7", "lpt8", "lpt9",
        ]
        .contains(&stem.as_str())
}

pub fn publication_warnings(p: &Project) -> Vec<String> {
    let mut ids = HashSet::new();
    p.steps.iter().enumerate().filter_map(|(index, step)| {
        let unique = ids.insert(&step.id);
        (!identity(&step.id) || !unique).then(|| format!(
            "Passaggio {}: ID non valido o duplicato ({}). La pubblicazione è comunque consentita; i collegamenti potrebbero non funzionare.",
            index + 1, step.id
        ))
    }).collect()
}

fn step_location(step_index: usize, step: &Step) -> String {
    let title = step.title.trim();
    if title.is_empty() {
        format!("Passaggio {}", step_index + 1)
    } else {
        format!("Passaggio {} ({title})", step_index + 1)
    }
}

fn validate_media(
    errors: &mut Vec<String>,
    location: &str,
    block_num: usize,
    kind: &str,
    path: &str,
    extension: &str,
    alt: &str,
) {
    if !valid_asset(path, extension) {
        errors.push(format!("{location}, Blocco {block_num} ({kind}): risorsa locale non valida"));
    }
    if !safe_text(alt) {
        errors.push(format!("{location}, Blocco {block_num} ({kind}): descrizione con caratteri non consentiti"));
    }
}

fn validate_all(p: &Project) -> Vec<String> {
    if let Err(error) = projects::validate_draft(p) {
        return vec![error];
    }
    let mut errors = Vec::new();
    if !nonempty(&p.title)
        || p.authors.is_empty()
        || !p.authors.iter().all(|a| person_name(a))
        || p.authors
            .iter()
            .map(|a| normalized_person_name(a))
            .collect::<std::collections::HashSet<_>>()
            .len()
            != p.authors.len()
        || !person_name(&p.maintainer)
        || !p.tags.iter().all(|tag| nonempty(tag))
    {
        errors.push("Dati della guida incompleti o formato non supportato".into());
    }
    let ids: std::collections::HashSet<_> = p.steps.iter().map(|s| &s.id).collect();
    if p.steps.is_empty() {
        errors.push("Passaggi mancanti".into());
    }
    for (step_index, step) in p.steps.iter().enumerate() {
        let location = step_location(step_index, step);
        if step.error_path.as_ref().is_some_and(|target| !target.complete(p)) {
            errors.push(format!("{location}: percorso di errore con destinazione mancante"));
        }
        for (block_index, block) in step.blocks.iter().enumerate() {
            let block_num = block_index + 1;
            match block {
                Block::Text { .. } => {}
                Block::Command { text, label } => {
                    if !nonempty(text) {
                        errors.push(format!("{location}, Blocco {block_num} (Comando): testo del comando mancante o non valido"));
                    }
                    if !safe_text(label) {
                        errors.push(format!("{location}, Blocco {block_num} (Comando): etichetta con caratteri non consentiti"));
                    }
                }
                Block::Warning { text } => {
                    if !nonempty(text) {
                        errors.push(format!("{location}, Blocco {block_num} (Avviso): testo dell’avviso mancante o non valido"));
                    }
                }
                Block::Errorpath {} => {
                    if !(step.error_path.as_ref().is_some_and(|target| target.complete(p)) || step.alternative.is_some()) {
                        errors.push(format!("{location}, Blocco {block_num} (Percorso di errore): destinazione mancante"));
                    }
                }
                Block::Image { path, alt } | Block::Editedimage { path, alt, .. } => {
                    validate_media(&mut errors, &location, block_num, "Immagine", path, ".png", alt);
                }
                Block::Video { path, alt } | Block::Editedvideo { path, alt, .. } => {
                    validate_media(&mut errors, &location, block_num, "Video", path, ".mp4", alt);
                }
                Block::Stepref { step, label } => {
                    if !(ids.contains(step) && nonempty(label)) {
                        errors.push(format!("{location}, Blocco {block_num} (Collegamento a passaggio): destinazione o etichetta mancante"));
                    }
                }
                Block::Guideref { guide, label } => {
                    if !(identity(guide) && nonempty(label)) {
                        errors.push(format!("{location}, Blocco {block_num} (Collegamento a guida): destinazione o etichetta mancante"));
                    }
                }
                Block::Choice { alternatives } => {
                    if alternatives.is_empty()
                        || !alternatives
                            .iter()
                            .all(|a| nonempty(&a.label) && a.target.as_ref().is_some_and(|target| target.complete(p)))
                    {
                        errors.push(format!("{location}, Blocco {block_num} (Scelta condizionale): alternative mancanti o incomplete"));
                    }
                }
            }
        }
    }
    errors
}

fn validate(p: &Project) -> Result<(), String> {
    let errors = validate_all(p);
    if errors.is_empty() {
        Ok(())
    } else {
        Err(errors.join("\n"))
    }
}

fn escape(text: &str) -> String {
    text.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
        .replace('\'', "&#39;")
}

fn document_html(document: &Document, preview_block_index: Option<usize>) -> String {
    let Document::Doc { content } = document;
    fn inline(content: &[Text]) -> String {
        content.iter().map(|Text::Text { text, marks }| {
            let mut text = escape(text);
            for mark in marks {
                text = match mark {
                    Mark::Link { attrs } => format!("<a href=\"{}\" rel=\"noopener noreferrer\">{text}</a>", escape(&attrs.href)),
                    _ => {
                        let tag = match mark { Mark::Bold => "strong", Mark::Italic => "em", _ => "code" };
                        format!("<{tag}>{text}</{tag}>")
                    }
                };
            }
            text
        }).collect()
    }
    fn nodes(content: &[Paragraph], block_index: Option<usize>, prefix: &str) -> String {
        content.iter().enumerate().map(|(index, node)| {
            let path = if block_index.is_some() {
                if prefix.is_empty() { index.to_string() } else { format!("{prefix}.{index}") }
            } else {
                String::new()
            };
            let attrs = block_index.map(|block| format!(" data-block-index=\"{block}\" data-node-path=\"{path}\"")).unwrap_or_default();
            let (tag, body) = match node {
                Paragraph::Paragraph { content } => ("p", inline(content)),
                Paragraph::Heading { attrs, content } => (if attrs.level == 2 { "h2" } else { "h3" }, inline(content)),
                Paragraph::BulletList { content } => ("ul", nodes(content, block_index, &path)),
                Paragraph::OrderedList { attrs: list_attrs, content } => {
                    return format!("<ol start=\"{}\"{attrs}>{}</ol>", list_attrs.start, nodes(content, block_index, &path));
                }
                Paragraph::ListItem { content } => ("li", nodes(content, block_index, &path)),
                Paragraph::Table { content } => ("table", format!("<tbody>{}</tbody>", nodes(content, block_index, &path))),
                Paragraph::TableRow { content } => ("tr", nodes(content, block_index, &path)),
                Paragraph::TableCell { content, .. } => ("td", nodes(content, block_index, &path)),
                Paragraph::TableHeader { content, .. } => ("th", nodes(content, block_index, &path)),
            };
            format!("<{tag}{attrs}>{body}</{tag}>")
        }).collect()
    }
    nodes(content, preview_block_index, "")
}

fn absolute(path: &Path) -> Result<PathBuf, Box<dyn std::error::Error>> {
    if path.components().any(|c| matches!(c, Component::ParentDir)) {
        return Err("Percorso con traversal non consentito".into());
    }
    let path = if path.is_absolute() {
        path.to_owned()
    } else {
        std::env::current_dir()?.join(path)
    };
    if !path.is_absolute() {
        return Err("Percorso relativo a unità non consentito".into());
    }
    Ok(path)
}

fn checked_existing(path: &Path) -> Result<PathBuf, Box<dyn std::error::Error>> {
    let path = absolute(path)?;
    let mut current = PathBuf::new();
    for component in path.components() {
        current.push(component.as_os_str());
        if matches!(component, Component::Prefix(_)) {
            continue;
        }
        let metadata = fs::symlink_metadata(&current)?;
        let link = metadata.file_type().is_symlink();
        #[cfg(windows)]
        let link = {
            use std::os::windows::fs::MetadataExt;
            if metadata.file_attributes() & 0x400 != 0 {
                use std::os::windows::{fs::OpenOptionsExt, io::AsRawHandle};
                use windows_sys::Win32::Storage::FileSystem::*;
                let file = fs::OpenOptions::new().access_mode(0)
                    .custom_flags(FILE_FLAG_OPEN_REPARSE_POINT | FILE_FLAG_BACKUP_SEMANTICS).open(&current)?;
                let mut info: FILE_ATTRIBUTE_TAG_INFO = unsafe { std::mem::zeroed() };
                if unsafe { GetFileInformationByHandleEx(file.as_raw_handle(), FileAttributeTagInfo,
                    &mut info as *mut _ as *mut _, std::mem::size_of_val(&info) as u32) } == 0 {
                    return Err(std::io::Error::last_os_error().into());
                }
                !ready_cloud_path(info.FileAttributes, info.ReparseTag, metadata.is_dir())
            } else { link }
        };
        if link {
            return Err("Collegamenti filesystem non consentiti".into());
        }
    }
    Ok(fs::canonicalize(path)?)
}

#[cfg(windows)]
fn ready_cloud_path(attributes: u32, tag: u32, directory: bool) -> bool {
    use windows_sys::Win32::Storage::CloudFilters::*;
    if tag & !0x0000_f000 != 0x9000_001a { return false; }
    let state = unsafe { CfGetPlaceholderStateFromAttributeTag(attributes, tag) };
    state != CF_PLACEHOLDER_STATE_INVALID && state & CF_PLACEHOLDER_STATE_PLACEHOLDER != 0
        && (directory || state & (CF_PLACEHOLDER_STATE_PARTIAL | CF_PLACEHOLDER_STATE_PARTIALLY_ON_DISK) == 0)
}

#[cfg(all(test, windows))]
#[test]
fn cloud_tag_boundary_rejects_unknown_tags_surrogates_and_unready_files() {
    use windows_sys::Win32::Storage::FileSystem::*;
    for suffix in 0..=15 {
        let tag = 0x9000_001a | (suffix << 12);
        assert_eq!(ready_cloud_path(FILE_ATTRIBUTE_REPARSE_POINT, tag, false), [2, 3, 6, 7, 10, 11, 14, 15].contains(&suffix));
        assert!(!ready_cloud_path(FILE_ATTRIBUTE_REPARSE_POINT | FILE_ATTRIBUTE_RECALL_ON_DATA_ACCESS, tag, false));
        assert!(ready_cloud_path(FILE_ATTRIBUTE_REPARSE_POINT | FILE_ATTRIBUTE_RECALL_ON_DATA_ACCESS | FILE_ATTRIBUTE_DIRECTORY, tag, true));
    }
    for tag in [0xa000_000c, 0xa000_0003, 0x9000_001b, 0xb000_001a, 0] {
        assert!(!ready_cloud_path(FILE_ATTRIBUTE_REPARSE_POINT, tag, true));
    }
}

fn read_source(path: &Path, limit: u64) -> Result<Vec<u8>, Box<dyn std::error::Error>> {
    let path = checked_existing(path)?;
    if !fs::metadata(&path)?.is_file() {
        return Err("Risorsa non regolare".into());
    }
    let mut bytes = Vec::new();
    fs::File::open(path)?
        .take(limit + 1)
        .read_to_end(&mut bytes)?;
    if bytes.len() as u64 > limit {
        return Err("File oltre il limite consentito (JSON 1 MiB, allegato 64 MiB)".into());
    }
    Ok(bytes)
}

pub fn publish(project: &Path, destination: &Path) -> Result<PathBuf, String> {
    publish_inner(project, destination).map_err(|error| error.to_string())
}

fn publish_inner(
    project: &Path,
    destination: &Path,
) -> Result<PathBuf, Box<dyn std::error::Error>> {
    let project = checked_existing(project)?;
    let destination = absolute(destination)?;
    match fs::symlink_metadata(&destination) {
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
        _ => {
            return Err("La destinazione deve essere nuova; nessun file viene sovrascritto".into())
        }
    }
    let parent = checked_existing(
        destination
            .parent()
            .ok_or("Destinazione senza cartella padre")?,
    )?;
    let destination = parent.join(destination.file_name().ok_or("Destinazione non valida")?);
    if destination.starts_with(&project) || project.starts_with(&destination) {
        return Err("Sorgenti e pubblicazione devono essere separati".into());
    }
    let (_, prepared) = prepare(&project, false)?;
    fs::create_dir(&destination)?;
    copy_artifacts(&destination, &prepared.artifacts, true)?;
    Ok(destination.join("index.html"))
}

struct PreparedPublication {
    artifacts: BTreeMap<String, Vec<u8>>,
    media: BTreeMap<String, Vec<u8>>,
}

fn prepare(project: &Path, catalog: bool) -> Result<(Project, PreparedPublication), Box<dyn std::error::Error>> {
    let p: Project = serde_json::from_slice(&read_source(&project.join("progetto.json"), 1024 * 1024)?)?;
    prepare_project(p, project, catalog)
}

fn prepare_project(p: Project, project: &Path, catalog: bool) -> Result<(Project, PreparedPublication), Box<dyn std::error::Error>> {
    validate(&p)?;
    if !catalog && !guide_references(&p).is_empty() {
        return Err("Riferimenti tra guide richiedono un catalogo".into());
    }
    let mut artifacts = BTreeMap::new();
    let mut media = BTreeMap::new();
    let mut media_urls = HashMap::new();
    for (s, step) in p.steps.iter().enumerate() {
        for (b, block) in step.blocks.iter().enumerate() {
            match block {
                Block::Image { .. } | Block::Editedimage { .. } => {
                    let bytes = images::compose_block(block, project)?;
                    if catalog {
                        let pool_name = format!("{}.png", sha256_hex(&bytes));
                        media_urls.insert((s, b), format!("../../media/{pool_name}"));
                        media.entry(pool_name).or_insert(bytes);
                    } else {
                        artifacts.insert(images::output_name(s, b), bytes);
                    }
                }
                Block::Video { path, .. } | Block::Editedvideo { path, .. } => {
                    let bytes = videos::selected(block, project)?;
                    if catalog {
                        let pool_name = format!("{}.mp4", sha256_hex(&bytes));
                        media_urls.insert((s, b), format!("../../media/{pool_name}"));
                        media.entry(pool_name).or_insert(bytes);
                    } else {
                        artifacts.insert(path.clone(), bytes);
                    }
                }
                _ => {}
            }
        }
    }
    let now_secs = now_unix_secs();
    let (y, m, d) = civil_from_days((now_secs / 86_400) as i64);
    let published_date = format!("{y:04}-{m:02}-{d:02}");
    let mut html = format!("<!doctype html><html lang=\"it\"><head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width, initial-scale=1\"><meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; img-src 'self'; media-src 'self'; style-src 'self'; script-src 'self'; connect-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'\"><link rel=\"icon\" type=\"image/svg+xml\" href=\"favicon.svg\"><link rel=\"stylesheet\" href=\"reader.css\"><title>{}</title></head><body><h1>{}</h1><p>Revisione {} · Autori: {} · Responsabile manutenzione: {} · Pubblicata: {}</p><p>Attribuzioni dichiarative. Tag: {}</p>", escape(&p.title), escape(&p.title), p.revision, escape(&p.authors.join(", ")), escape(&p.maintainer), escape(&published_date), escape(&p.tags.join(", ")));
    let url_map = catalog.then_some(&media_urls);
    html.push_str(&content_html(&p, false, url_map));
    html.push_str("<script src=\"reader.js\" defer></script></body></html>");
    artifacts.insert("favicon.svg".into(), include_bytes!("../../public/favicon.svg").to_vec());
    artifacts.insert("reader.js".into(), include_bytes!("reader.js").to_vec());
    artifacts.insert("reader.css".into(), include_bytes!("reader.css").to_vec());
    artifacts.insert("index.html".into(), html.into_bytes());
    let references = guide_references(&p);
    let manifest = if catalog {
        serde_json::json!({
            "schema_version": 2,
            "guide_id": p.id,
            "revision": p.revision,
            "published_at": format_utc_rfc3339(now_secs),
            "references": references,
            "files": artifacts.keys().collect::<Vec<_>>(),
            "media": media.keys().collect::<Vec<_>>()
        })
    } else {
        serde_json::json!({"schema_version": 1, "guide_id": p.id, "revision": p.revision,
            "references": references, "files": artifacts.keys().collect::<Vec<_>>()})
    };
    artifacts.insert(
        "manifest.json".into(),
        serde_json::to_vec_pretty(&manifest)?,
    );
    Ok((p, PreparedPublication { artifacts, media }))
}

const PREVIEW_MEDIA_CSS: &str = "\n.preview-media-slot { min-height: 4rem; display: flex; align-items: center; justify-content: center; border: 1px dashed #889; background: #f5f7fa; color: #334; padding: 1rem; }\n.preview-media-error { border: 2px solid #900; background: #fff0f0; color: #600; padding: .75rem 1rem; }\nhtml[data-theme=\"dark\"] .preview-media-slot { border-color: #777; background: #181818; color: #ccc; }\nhtml[data-theme=\"dark\"] .preview-media-error { border-color: #ff8a8a; background: #260000; color: #ffd4d4; }\n";

pub fn render_preview(project: &Project) -> Result<String, String> {
    projects::validate_draft(project)?;
    Ok(format!("<!doctype html><html lang=\"it\"><head><meta charset=\"utf-8\"><meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'\"><style>{}{}</style><title>Anteprima</title></head><body><h1>{}</h1>{}</body></html>", include_str!("reader.css"), PREVIEW_MEDIA_CSS, escape(&project.title), content_html(project, true, None)))
}

fn target_html(target: Option<&Target>, label: &str, p: &Project, preview_block_index: Option<usize>) -> String {
    let label = if nonempty(label) { escape(label) } else { "Etichetta mancante".into() };
    let attr = preview_block_index.map(|i| format!(" data-block-index=\"{i}\"")).unwrap_or_default();
    match target {
        Some(Target::Step { id }) if p.steps.iter().any(|s| &s.id == id) => format!("<a{attr} href=\"#{}\">{label}</a>", escape(id)),
        Some(Target::Guide { id }) if identity(id) => format!("<a{attr} href=\"../../../{}/index.html\">{label}</a>", escape(id)),
        _ => format!("<span{attr} role=\"alert\">{label} — Destinazione mancante</span>"),
    }
}

fn content_html(p: &Project, preview_placeholders: bool, media_urls: Option<&HashMap<(usize, usize), String>>) -> String {
    let mut html = String::from("<nav aria-label=\"Indice\"><ul>");
    for step in &p.steps {
        html.push_str(&format!(
            "<li><a href=\"#{}\">{}</a></li>",
            escape(&step.id),
            escape(&step.title)
        ));
    }
    html.push_str("</ul></nav><main>");
    for (step_index, step) in p.steps.iter().enumerate() {
        html.push_str(&format!("<section id=\"{}\"><h2>{}</h2>", escape(&step.id), escape(&step.title)));
        for (index, block) in step.blocks.iter().enumerate() {
            let block_index = preview_placeholders.then_some(index);
            let block_attr = block_index.map(|i| format!(" data-block-index=\"{i}\"")).unwrap_or_default();
            match block {
                Block::Text { document, .. } => {
                    if preview_placeholders || document_has_text(document) {
                        html.push_str(&document_html(document, block_index));
                    }
                }
                Block::Errorpath {} => html.push_str(&error_path_html(step, p, block_index)),
                Block::Warning { text } => html.push_str(&format!("<aside{block_attr} class=\"warning\" role=\"note\" aria-label=\"Avviso\"><strong>Avviso</strong><p>{}</p></aside>", escape(text))),
                Block::Command { text, label } => {
                    let label_html = if label.trim().is_empty() {
                        String::new()
                    } else {
                        format!("<p>{}</p>", escape(label))
                    };
                    html.push_str(&format!(
                        "<div{block_attr}>{label_html}<pre><code id=\"cmd_{}_{}\" tabindex=\"0\">{}</code></pre><button type=\"button\" data-copy=\"cmd_{}_{}\">Copia comando</button><p role=\"status\"></p></div>",
                        escape(&step.id), index, escape(text), escape(&step.id), index
                    ));
                }
                Block::Image { path, alt } | Block::Editedimage { path, alt, .. } => {
                    let alt_text = trimmed_alt(alt);
                    let caption = if alt_text.is_empty() {
                        "Apri per ingrandire".to_string()
                    } else {
                        format!("{} — apri per ingrandire", escape(alt_text))
                    };
                    if preview_placeholders {
                        html.push_str(&format!(
                            "<figure data-preview-media=\"image\" data-step-index=\"{step_index}\" data-block-index=\"{index}\" data-media-path=\"{}\" data-media-alt=\"{}\" data-media-state=\"loading\"><div class=\"preview-media-slot\" role=\"status\">Caricamento immagine…</div><figcaption>{caption}</figcaption></figure>",
                            escape(path),
                            escape(alt_text),
                        ));
                    } else {
                        let output = media_urls
                            .and_then(|urls| urls.get(&(step_index, index)).cloned())
                            .unwrap_or_else(|| images::output_name(step_index, index));
                        html.push_str(&format!(
                            "<figure><a href=\"{output}\"><img src=\"{output}\" alt=\"{}\"></a><figcaption>{caption}</figcaption></figure>",
                            escape(alt_text),
                        ));
                    }
                }
                Block::Video { path, alt } | Block::Editedvideo { path, alt, .. } => {
                    let alt_text = trimmed_alt(alt);
                    if preview_placeholders {
                        let caption = if alt_text.is_empty() {
                            String::new()
                        } else {
                            format!("<figcaption>{}</figcaption>", escape(alt_text))
                        };
                        html.push_str(&format!(
                            "<figure data-preview-media=\"video\" data-step-index=\"{step_index}\" data-block-index=\"{index}\" data-media-path=\"{}\" data-media-alt=\"{}\" data-media-state=\"loading\"><div class=\"preview-media-slot\" role=\"status\">Caricamento video…</div>{caption}</figure>",
                            escape(path),
                            escape(alt_text),
                        ));
                    } else {
                        let video_src = media_urls
                            .and_then(|urls| urls.get(&(step_index, index)).map(String::as_str))
                            .unwrap_or(path.as_str());
                        if alt_text.is_empty() {
                            html.push_str(&format!(
                                "<figure><video controls preload=\"metadata\" src=\"{}\"></video></figure>",
                                escape(video_src),
                            ));
                        } else {
                            let escaped_alt = escape(alt_text);
                            html.push_str(&format!(
                                "<figure><video controls preload=\"metadata\" src=\"{}\" aria-label=\"{escaped_alt}\">{escaped_alt}</video><figcaption>{escaped_alt}</figcaption></figure>",
                                escape(video_src),
                            ));
                        }
                    }
                }
                Block::Stepref { step, label } => html.push_str(&target_html(Some(&Target::Step { id: step.clone() }), label, p, block_index)),
                Block::Guideref { guide, label } => html.push_str(&target_html(Some(&Target::Guide { id: guide.clone() }), label, p, block_index)),
                Block::Choice { alternatives } => {
                    html.push_str(&format!("<aside{block_attr} aria-label=\"Scelta condizionale\"><h3>Scelta condizionale</h3><p>Decide il lettore; nessuna condizione eseguita automaticamente.</p><ul>"));
                    if alternatives.is_empty() { html.push_str("<li role=\"alert\">Alternative mancanti</li>"); }
                    for alternative in alternatives {
                        html.push_str(&format!("<li>{}</li>", target_html(alternative.target.as_ref(), &alternative.label, p, None)));
                    }
                    html.push_str("</ul></aside>");
                }
            }
        }
        if (step.error_path.is_some() || step.alternative.is_some()) && !step.blocks.iter().any(|block| matches!(block, Block::Errorpath {})) {
            html.push_str(&error_path_html(step, p, None));
        }
        html.push_str("</section>");
    }
    html.push_str("</main>");
    html
}

fn error_path_html(step: &Step, p: &Project, preview_block_index: Option<usize>) -> String {
    let mut html = String::new();
    if step.error_path.is_none() && step.alternative.is_none() {
        html.push_str(&target_html(None, "In caso di errore: percorso alternativo", p, preview_block_index));
    }
    if let Some(target) = &step.error_path {
        html.push_str(&target_html(Some(target), "In caso di errore: percorso alternativo", p, preview_block_index));
    }
    if let Some(alternative) = &step.alternative {
        html.push_str(&target_html(Some(&Target::Step { id: alternative.clone() }), "In caso di errore: percorso alternativo (legacy)", p, preview_block_index));
    }
    html
}

fn copy_artifacts(destination: &Path, artifacts: &BTreeMap<String, Vec<u8>>, has_risorse: bool) -> Result<(), Box<dyn std::error::Error>> {
    let staging = tempfile::tempdir()?;
    if has_risorse {
        fs::create_dir(staging.path().join("risorse"))?;
    }
    for (name, bytes) in artifacts {
        fs::write(staging.path().join(name), bytes)?;
    }
    if has_risorse {
        fs::create_dir(destination.join("risorse"))?;
    }
    for (name, expected) in artifacts
        .iter()
        .filter(|(name, _)| name.as_str() != "index.html")
        .chain(
            artifacts
                .iter()
                .filter(|(name, _)| name.as_str() == "index.html"),
        )
    {
        let bytes = fs::read(staging.path().join(name))?;
        if &bytes != expected {
            return Err("Staging incoerente".into());
        }
        let path = destination.join(name);
        let mut file = fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&path)?;
        #[cfg(debug_assertions)]
        if std::env::var_os("RUNBOOK_PUBLISHER_TEST_ABORT").as_deref() == Some(std::ffi::OsStr::new("truncated-copy"))
            && destination.components().any(|part| part.as_os_str() == "versions") {
            file.write_all(&bytes[..bytes.len() / 2])?;
            file.sync_all()?;
            std::process::exit(134);
        }
        file.write_all(&bytes)?;
        file.sync_all()?;
        if fs::read(&path)? != bytes {
            return Err("Copia finale non valida".into());
        }
        #[cfg(debug_assertions)]
        if std::env::var_os("RUNBOOK_PUBLISHER_TEST_FAIL").as_deref() == Some(std::ffi::OsStr::new("copy"))
            && destination.components().any(|part| part.as_os_str() == "versions") {
            return Err("Errore di copia simulato".into());
        }
        #[cfg(debug_assertions)]
        if std::env::var_os("RUNBOOK_PUBLISHER_TEST_ABORT").as_deref() == Some(std::ffi::OsStr::new("copy"))
            && destination.components().any(|part| part.as_os_str() == "versions") {
            std::process::exit(134);
        }
    }
    Ok(())
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct CatalogState {
    schema_version: u32,
    guides: BTreeMap<String, CatalogGuide>,
}

#[derive(Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct CatalogGuide {
    title: String,
    tags: Vec<String>,
    current: String,
    versions: Vec<String>,
    references: Vec<String>,
    #[serde(default, skip_serializing_if = "is_false")]
    withdrawn: bool,
}

fn is_false(value: &bool) -> bool { !value }

fn guide_pointer(guide: &CatalogGuide) -> String {
    if guide.withdrawn {
        "<!doctype html><html lang=\"it\"><head><meta charset=\"utf-8\"><title>Guida ritirata</title></head><body><h1>Guida ritirata</h1><p>Questa guida non è più disponibile nel catalogo operativo. Non usare le versioni precedenti o le copie offline per eseguire la procedura; contattare il responsabile della manutenzione.</p></body></html>".into()
    } else { pointer(&guide.current) }
}

fn fold_title_char(ch: char) -> char {
    match ch {
        'à' | 'á' | 'â' | 'ã' | 'ä' | 'å' => 'a',
        'ç' => 'c',
        'è' | 'é' | 'ê' | 'ë' => 'e',
        'ì' | 'í' | 'î' | 'ï' => 'i',
        'ñ' => 'n',
        'ò' | 'ó' | 'ô' | 'õ' | 'ö' => 'o',
        'ù' | 'ú' | 'û' | 'ü' => 'u',
        'ý' | 'ÿ' => 'y',
        other => other,
    }
}

fn title_sort_key(title: &str) -> String {
    title
        .chars()
        .flat_map(char::to_lowercase)
        .filter(|ch| !('\u{0300}'..='\u{036f}').contains(ch))
        .map(fold_title_char)
        .collect()
}

pub(crate) fn guide_sort_key(title: &str, id: &str) -> (String, String, String) {
    (title_sort_key(title), title.to_owned(), id.to_owned())
}

fn active_guides(state: &CatalogState) -> impl Iterator<Item = (&str, &CatalogGuide)> {
    state
        .guides
        .iter()
        .filter(|(_, guide)| !guide.withdrawn)
        .map(|(id, guide)| (id.as_str(), guide))
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum CatalogHtmlVariant {
    LegacyUnthemed,
    LegacyThemed,
    Branded,
}

const CATALOG_BRAND_SVG: &str = "<svg class=\"brand-mark\" viewBox=\"0 0 64 64\" width=\"32\" height=\"32\" aria-hidden=\"true\"><path class=\"bg\" d=\"M6 6 H38 L50 18 V58 H6 Z\" stroke=\"var(--brand-fg)\" stroke-width=\"4\" stroke-linejoin=\"miter\"/><line class=\"stroke-fg\" x1=\"14\" y1=\"18\" x2=\"34\" y2=\"18\" stroke-width=\"4\" stroke-linecap=\"square\"/><line class=\"stroke-fg\" x1=\"14\" y1=\"26\" x2=\"26\" y2=\"26\" stroke-width=\"4\" stroke-linecap=\"square\"/><rect class=\"bg\" x=\"22\" y=\"34\" width=\"36\" height=\"18\" stroke=\"var(--brand-fg)\" stroke-width=\"4\"/><rect class=\"fg\" x=\"29\" y=\"41\" width=\"22\" height=\"4\"/></svg>";

fn render_catalog_html<'a>(guides: impl IntoIterator<Item = (&'a str, &'a CatalogGuide)>, variant: CatalogHtmlVariant) -> String {
    let (csp, head_links, heading) = match variant {
        CatalogHtmlVariant::LegacyUnthemed => (
            "default-src 'none'; script-src 'self'; style-src 'self'; base-uri 'none'; connect-src 'none'",
            "",
            "<h1>Catalogo</h1>".to_owned(),
        ),
        CatalogHtmlVariant::LegacyThemed => (
            "default-src 'none'; script-src 'self'; style-src 'self'; base-uri 'none'; connect-src 'none'",
            "<link rel=\"stylesheet\" href=\"catalog.css\">",
            "<h1>Catalogo</h1>".to_owned(),
        ),
        CatalogHtmlVariant::Branded => (
            "default-src 'none'; img-src 'self'; script-src 'self'; style-src 'self'; base-uri 'none'; connect-src 'none'",
            "<link rel=\"icon\" type=\"image/svg+xml\" href=\"favicon.svg\"><link rel=\"stylesheet\" href=\"catalog.css\">",
            format!("<h1 class=\"brand-heading\">{CATALOG_BRAND_SVG}<span>Catalogo</span></h1>"),
        ),
    };
    let mut html = format!("<!doctype html><html lang=\"it\"><head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width, initial-scale=1\"><meta http-equiv=\"Content-Security-Policy\" content=\"{csp}\">{head_links}<title>Catalogo</title></head><body>{heading}<label>Cerca per titolo o tag <input type=\"search\" id=\"search\"></label><ul id=\"guides\">");
    for (id, guide) in guides {
        html.push_str(&format!("<li data-title=\"{}\" data-tags=\"{}\"><a href=\"guides/{}/index.html\">{}</a></li>", escape(&guide.title), escape(&guide.tags.join(" ")), id, escape(&guide.title)));
    }
    html.push_str("</ul><script src=\"catalog.js\" defer></script></body></html>");
    html
}

fn sorted_catalog_html(state: &CatalogState, variant: CatalogHtmlVariant) -> String {
    let mut guides: Vec<_> = active_guides(state).collect();
    guides.sort_by_cached_key(|(id, guide)| guide_sort_key(&guide.title, id));
    render_catalog_html(guides, variant)
}

fn catalog_html(state: &CatalogState) -> String {
    sorted_catalog_html(state, CatalogHtmlVariant::Branded)
}

fn legacy_unthemed_catalog_html_matches(actual: &[u8], state: &CatalogState) -> bool {
    actual == sorted_catalog_html(state, CatalogHtmlVariant::LegacyUnthemed).as_bytes()
        || actual == render_catalog_html(active_guides(state), CatalogHtmlVariant::LegacyUnthemed).as_bytes()
}

fn legacy_themed_catalog_html_matches(actual: &[u8], state: &CatalogState) -> bool {
    actual == sorted_catalog_html(state, CatalogHtmlVariant::LegacyThemed).as_bytes()
}

fn catalog_html_matches(actual: &[u8], state: &CatalogState) -> bool {
    actual == catalog_html(state).as_bytes()
        || legacy_themed_catalog_html_matches(actual, state)
        || legacy_unthemed_catalog_html_matches(actual, state)
}

fn pointer(version: &str) -> String {
    let url = format!("versions/{version}/index.html");
    format!("<!doctype html><html lang=\"it\"><head><meta charset=\"utf-8\"><meta http-equiv=\"refresh\" content=\"0; url={url}\"><title>Guida</title></head><body><a href=\"{url}\">Apri la guida</a></body></html>")
}

fn generated_text_matches(actual: &[u8], expected: &[u8]) -> bool {
    let Ok(actual) = std::str::from_utf8(actual) else { return false; };
    let Ok(expected) = std::str::from_utf8(expected) else { return false; };
    actual.replace("\r\n", "\n") == expected.replace("\r\n", "\n")
}

fn generated_text_prefix_matches(actual: &[u8], expected: &[u8]) -> bool {
    let Ok(expected) = std::str::from_utf8(expected) else { return false; };
    let lf = expected.replace("\r\n", "\n");
    lf.as_bytes().starts_with(actual) || lf.replace('\n', "\r\n").as_bytes().starts_with(actual)
}

fn only_entries(path: &Path, expected: &[&str]) -> Result<(), Box<dyn std::error::Error>> {
    let actual: HashSet<_> = fs::read_dir(path)?.map(|entry| entry.map(|e| e.file_name().to_string_lossy().into_owned())).collect::<Result<_, _>>()?;
    if actual != expected.iter().map(|s| s.to_string()).collect::<HashSet<_>>() {
        return Err("File estranei o mancanti nella pubblicazione".into());
    }
    for name in expected {
        checked_existing(&path.join(name))?;
    }
    Ok(())
}

fn known_entries(path: &Path, allowed: &[&str]) -> Result<(), Box<dyn std::error::Error>> {
    checked_existing(path)?;
    for entry in fs::read_dir(path)? {
        let entry = entry?;
        if !allowed.iter().any(|name| entry.file_name() == *name) {
            return Err("File estraneo nella pubblicazione".into());
        }
        checked_existing(&entry.path())?;
    }
    Ok(())
}

pub fn publish_to_catalog(project: &Path, catalog: &Path) -> Result<PathBuf, String> {
    catalog_inner(project, catalog).map_err(|error| error.to_string())
}

pub(crate) struct CatalogPublishOutcome {
    pub(crate) published_path: PathBuf,
    pub(crate) cleanup_warning: Option<String>,
}

struct GuideCatalogPaths<'a> {
    catalog: &'a Path,
    guide_id: &'a str,
    guide_dir: PathBuf,
    versions_dir: PathBuf,
    media_dir: PathBuf,
}

impl<'a> GuideCatalogPaths<'a> {
    fn new(catalog: &'a Path, guide_id: &'a str) -> Self {
        let guide_dir = catalog.join("guides").join(guide_id);
        let versions_dir = guide_dir.join("versions");
        let media_dir = guide_dir.join("media");
        Self {
            catalog,
            guide_id,
            guide_dir,
            versions_dir,
            media_dir,
        }
    }
}

fn has_media_dir(guide_dir: &Path) -> Result<bool, Box<dyn std::error::Error>> {
    match fs::symlink_metadata(guide_dir.join("media")) {
        Ok(_) => Ok(true),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(false),
        Err(error) => Err(error.into()),
    }
}

fn remove_created_pool_media(
    media_dir: &Path,
    created_media: &[String],
) -> Result<(), Box<dyn std::error::Error>> {
    if !created_media.is_empty() && fs::symlink_metadata(media_dir).is_ok() {
        checked_existing(media_dir)?;
        for name in created_media {
            let path = media_dir.join(name);
            if fs::symlink_metadata(&path).is_ok() {
                checked_existing(&path)?;
                fs::remove_file(path)?;
            }
        }
        if fs::read_dir(media_dir)?.next().is_none() {
            fs::remove_dir(media_dir)?;
        }
    }
    Ok(())
}

fn catalog_inner(project: &Path, catalog: &Path) -> Result<PathBuf, Box<dyn std::error::Error>> {
    let project = checked_existing(project)?;
    let catalog = absolute(catalog)?;
    let parent = checked_existing(catalog.parent().ok_or("Catalogo senza cartella padre")?)?;
    let catalog = parent.join(catalog.file_name().ok_or("Catalogo non valido")?);
    if project.starts_with(&catalog) || catalog.starts_with(&project) {
        return Err("Sorgenti e catalogo devono essere separati".into());
    }
    recover_inner(&catalog)?;
    let (p, artifacts) = prepare(&project, true)?;
    Ok(catalog_artifacts(&catalog, p, artifacts)?.published_path)
}

fn catalog_artifacts(catalog: &Path, p: Project, prepared: PreparedPublication) -> Result<CatalogPublishOutcome, Box<dyn std::error::Error>> {
    let catalog = absolute(catalog)?;
    checked_existing(catalog.parent().ok_or("Catalogo senza cartella padre")?)?;
    recover_inner(&catalog)?;
    let references = guide_references(&p);
    let existing = match fs::symlink_metadata(&catalog) {
        Ok(_) => true,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => false,
        Err(error) => return Err(error.into()),
    };
    let mut state = if existing { read_catalog(&catalog)? } else {
        CatalogState { schema_version: 1, guides: BTreeMap::new() }
    };
    publish_catalog_state(&catalog, p, prepared, references, existing, &mut state)
}

struct ParsedManifest<'a> {
    schema_version: u64,
    files: Vec<&'a str>,
    media: Vec<&'a str>,
    published_at: Option<u64>,
}

fn parse_manifest<'a>(
    manifest: &'a serde_json::Value,
    expected_guide: &str,
    expected_references: Option<&[String]>,
) -> Result<ParsedManifest<'a>, Box<dyn std::error::Error>> {
    if manifest["guide_id"] != expected_guide || !manifest["revision"].is_u64() {
        return Err("Manifest non valido".into());
    }
    if let Some(references) = expected_references {
        if manifest["references"] != serde_json::json!(references) {
            return Err("Riferimenti incoerenti".into());
        }
    }
    let schema_version = manifest["schema_version"].as_u64().ok_or("Manifest non valido")?;
    let files = manifest["files"].as_array().ok_or("Manifest incompleto")?;
    let names: Vec<&str> = files
        .iter()
        .map(|f| f.as_str().ok_or("Nome file non valido"))
        .collect::<Result<_, _>>()?;
    if !names.contains(&"index.html") || !names.contains(&"reader.js") || !names.contains(&"reader.css") {
        return Err("File del manifest non validi".into());
    }
    match schema_version {
        1 => {
            if names.iter().any(|name| !["index.html", "reader.css", "reader.js", "favicon.svg"].contains(name) && !valid_asset(name, ".png") && !valid_asset(name, ".mp4")) {
                return Err("File del manifest non validi".into());
            }
            Ok(ParsedManifest { schema_version, files: names, media: Vec::new(), published_at: None })
        }
        2 => {
            let published_at = manifest["published_at"].as_str().ok_or("Manifest incompleto")?;
            let Some(published_at_secs) = parse_utc_rfc3339(published_at) else {
                return Err("Manifest non valido".into());
            };
            let expected_count = if names.contains(&"favicon.svg") { 4 } else { 3 };
            if names.len() != expected_count
                || names.iter().any(|name| !["index.html", "reader.css", "reader.js", "favicon.svg"].contains(name))
                || names.iter().collect::<HashSet<_>>().len() != names.len()
            {
                return Err("File del manifest non validi".into());
            }
            let media_array = manifest["media"].as_array().ok_or("Manifest incompleto")?;
            let media: Vec<&str> = media_array
                .iter()
                .map(|m| m.as_str().ok_or("Nome file non valido"))
                .collect::<Result<_, _>>()?;
            if media.iter().any(|name| !valid_pool_media_name(name))
                || media.iter().collect::<HashSet<_>>().len() != media.len()
            {
                return Err("Media del manifest non validi".into());
            }
            Ok(ParsedManifest { schema_version, files: names, media, published_at: Some(published_at_secs) })
        }
        _ => Err("Manifest non valido".into()),
    }
}

fn validate_media_directory(media_dir: &Path) -> Result<(), Box<dyn std::error::Error>> {
    checked_existing(media_dir)?;
    if !fs::metadata(media_dir)?.is_dir() {
        return Err("Cartella media non regolare".into());
    }
    for entry in fs::read_dir(media_dir)? {
        let entry = entry?;
        let name = entry.file_name();
        let Some(name) = name.to_str() else {
            return Err("File estraneo nel pool media".into());
        };
        if !valid_pool_media_name(name) {
            return Err("File estraneo nel pool media".into());
        }
        let path = entry.path();
        checked_existing(&path)?;
        if !fs::metadata(&path)?.is_file() {
            return Err("Artefatto media non regolare".into());
        }
    }
    Ok(())
}

fn validate_pool_media_file(media_dir: &Path, name: &str) -> Result<(), Box<dyn std::error::Error>> {
    let Some(expected_hash) = pool_media_hash(name) else {
        return Err("Nome media non valido".into());
    };
    let actual = read_source(&media_dir.join(name), 64 * 1024 * 1024)?;
    if sha256_hex(&actual) != expected_hash {
        return Err("File media nel pool corrotto o incoerente".into());
    }
    if name.ends_with(".png") {
        validate_image(&actual)?;
    } else {
        videos::validate(&actual)?;
    }
    Ok(())
}

fn validate_version_artifacts(
    revision: &Path,
    media_dir: &Path,
    parsed: &ParsedManifest<'_>,
) -> Result<(), Box<dyn std::error::Error>> {
    let has_favicon = parsed.files.contains(&"favicon.svg");
    if parsed.schema_version == 1 {
        let media: Vec<_> = parsed
            .files
            .iter()
            .filter_map(|name| name.strip_prefix("risorse/"))
            .collect();
        let expected: &[&str] = if has_favicon {
            &["index.html", "reader.css", "reader.js", "favicon.svg", "manifest.json", "risorse"]
        } else {
            &["index.html", "reader.css", "reader.js", "manifest.json", "risorse"]
        };
        only_entries(revision, expected)?;
        only_entries(&revision.join("risorse"), &media)?;
        validate_current_artifacts(revision, &parsed.files)?;
    } else {
        let expected: &[&str] = if has_favicon {
            &["index.html", "reader.css", "reader.js", "favicon.svg", "manifest.json"]
        } else {
            &["index.html", "reader.css", "reader.js", "manifest.json"]
        };
        only_entries(revision, expected)?;
        validate_current_artifacts(revision, &parsed.files)?;
        if !parsed.media.is_empty() {
            checked_existing(media_dir)?;
            for pool_name in &parsed.media {
                validate_pool_media_file(media_dir, pool_name)?;
            }
        }
    }
    for name in &parsed.files {
        let path = revision.join(name);
        checked_existing(&path)?;
        if !fs::File::open(path)?.metadata()?.is_file() {
            return Err("Artefatto pubblicato non regolare".into());
        }
    }
    Ok(())
}

fn write_pool_media(
    media_dir: &Path,
    media: &BTreeMap<String, Vec<u8>>,
    created_media: &[String],
) -> Result<(), Box<dyn std::error::Error>> {
    if created_media.is_empty() {
        return Ok(());
    }
    match fs::symlink_metadata(media_dir) {
        Ok(_) => {
            checked_existing(media_dir)?;
            if !fs::metadata(media_dir)?.is_dir() {
                return Err("Cartella media non regolare".into());
            }
        }
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
            fs::create_dir(media_dir)?;
        }
        Err(error) => return Err(error.into()),
    }
    for name in created_media {
        let bytes = media.get(name).ok_or("Media mancante")?;
        let target = media_dir.join(name);
        let mut file = fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&target)?;
        file.write_all(bytes)?;
        file.sync_all()?;
        if fs::read(&target)? != *bytes {
            return Err("Copia media nel pool non valida".into());
        }
    }
    Ok(())
}

fn read_catalog(catalog: &Path) -> Result<CatalogState, Box<dyn std::error::Error>> {
    let state: CatalogState = serde_json::from_slice(&read_source(&catalog.join("catalog-state.json"), 1024 * 1024)?)?;
    if state.schema_version != 1 { return Err("Stato del catalogo incoerente".into()); }
    validate_catalog_files(catalog, &state, None, false)?;
    Ok(state)
}

fn validate_catalog_files(catalog: &Path, state: &CatalogState, transitioning: Option<&str>, migrating_assets: bool) -> Result<(), Box<dyn std::error::Error>> {
        checked_existing(&catalog)?;
        if !fs::metadata(&catalog)?.is_dir() { return Err("Catalogo non regolare".into()); }
        let has_style = match fs::symlink_metadata(catalog.join("catalog.css")) {
            Ok(_) => true,
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => false,
            Err(error) => return Err(error.into()),
        };
        let has_favicon = match fs::symlink_metadata(catalog.join("favicon.svg")) {
            Ok(_) => true,
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => false,
            Err(error) => return Err(error.into()),
        };
        if has_favicon && !has_style {
            return Err("Catalogo non riconosciuto".into());
        }
        let index_html = read_source(&catalog.join("index.html"), 8 * 1024 * 1024)?;
        let expected_entries: &[&str] = if has_style && has_favicon {
            &["catalog-state.json", "catalog.css", "catalog.js", "favicon.svg", "index.html", "guides"]
        } else if has_style {
            &["catalog-state.json", "catalog.css", "catalog.js", "index.html", "guides"]
        } else {
            &["catalog-state.json", "catalog.js", "index.html", "guides"]
        };
        only_entries(&catalog, expected_entries)?;
        let script = read_source(&catalog.join("catalog.js"), 1024 * 1024)?;
        let assets_ok = if has_style {
            let style = read_source(&catalog.join("catalog.css"), 1024 * 1024)?;
            let script_ok = generated_text_matches(&script, include_bytes!("catalog.js"))
                || (migrating_assets && generated_text_matches(&script, include_bytes!("catalog.legacy.js")));
            let style_ok = if has_favicon {
                generated_text_matches(&style, include_bytes!("reader.css"))
                    || (migrating_assets && generated_text_matches(&style, include_bytes!("reader.prebrand.css")))
            } else {
                generated_text_matches(&style, include_bytes!("reader.prebrand.css"))
                    || generated_text_matches(&style, include_bytes!("reader.css"))
            };
            let favicon_ok = if has_favicon {
                let favicon = read_source(&catalog.join("favicon.svg"), 1024 * 1024)?;
                generated_text_matches(&favicon, include_bytes!("../../public/favicon.svg"))
            } else {
                true
            };
            script_ok && style_ok && favicon_ok
        } else {
            generated_text_matches(&script, include_bytes!("catalog.legacy.js"))
                || (migrating_assets && generated_text_matches(&script, include_bytes!("catalog.js")))
        };
        if !assets_ok { return Err("Catalogo non riconosciuto".into()); }
        if transitioning.is_none() {
            let html_ok = if has_style && has_favicon {
                index_html == catalog_html(state).as_bytes()
            } else if has_style {
                legacy_themed_catalog_html_matches(&index_html, state)
            } else {
                legacy_unthemed_catalog_html_matches(&index_html, state)
            };
            if !html_ok { return Err("Stato del catalogo incoerente".into()); }
        }
        if state.guides.values().filter(|guide| !guide.withdrawn).flat_map(|guide| &guide.references).any(|id| !state.guides.get(id).is_some_and(|target| !target.withdrawn)) {
            return Err("Destinazione pubblicata mancante".into());
        }
        let ids: Vec<_> = state.guides.keys().map(String::as_str).collect();
        only_entries(&catalog.join("guides"), &ids)?;
        for (id, guide) in &state.guides {
            if !identity(id) || guide.versions.is_empty() || !guide.versions.contains(&guide.current) || !nonempty(&guide.title) || !guide.tags.iter().all(|tag| nonempty(tag)) || guide.references.iter().any(|r| !identity(r)) { return Err("Stato della guida non valido".into()); }
            let paths = GuideCatalogPaths::new(catalog, id);
            if has_media_dir(&paths.guide_dir)? {
                only_entries(&paths.guide_dir, &["index.html", "versions", "media"])?;
                validate_media_directory(&paths.media_dir)?;
            } else {
                only_entries(&paths.guide_dir, &["index.html", "versions"])?;
            }
            if transitioning != Some(id.as_str()) && read_source(&paths.guide_dir.join("index.html"), 4096)? != guide_pointer(guide).as_bytes() { return Err("Destinazione stabile incoerente".into()); }
            let versions: Vec<_> = guide.versions.iter().map(String::as_str).collect();
            if versions.iter().any(|v| !identity(v)) || versions.iter().collect::<HashSet<_>>().len() != versions.len() { return Err("Versioni non valide".into()); }
            known_entries(&paths.versions_dir, &versions)?;
            for version in &guide.versions {
                let revision = paths.versions_dir.join(version);
                if version != &guide.current {
                    match fs::symlink_metadata(&revision) {
                        Err(error) if error.kind() == std::io::ErrorKind::NotFound => continue,
                        Err(error) => return Err(error.into()),
                        Ok(_) => {}
                    }
                    checked_existing(&revision)?;
                    if fs::symlink_metadata(revision.join("manifest.json")).is_err_and(|e| e.kind() == std::io::ErrorKind::NotFound)
                        && fs::read_dir(&revision)?.next().is_none() { continue; }
                }
                let manifest: serde_json::Value = serde_json::from_slice(&read_source(&revision.join("manifest.json"), 1024 * 1024)?)?;
                let expected_refs = (version == &guide.current).then_some(guide.references.as_slice());
                let parsed = parse_manifest(&manifest, id, expected_refs)?;
                if version == &guide.current {
                    validate_version_artifacts(&revision, &paths.media_dir, &parsed)?;
                } else {
                    for name in &parsed.files {
                        let path = revision.join(name);
                        if fs::symlink_metadata(&path).is_err_and(|e| e.kind() == std::io::ErrorKind::NotFound) { continue; }
                        checked_existing(&path)?;
                        if !fs::File::open(path)?.metadata()?.is_file() {
                            return Err("Artefatto pubblicato non regolare".into());
                        }
                    }
                }
            }
        }
        Ok(())
}

fn publish_catalog_state(catalog: &Path, p: Project, prepared: PreparedPublication, references: Vec<String>, existing: bool, state: &mut CatalogState) -> Result<CatalogPublishOutcome, Box<dyn std::error::Error>> {
    for target in &references {
        if !state.guides.get(target).is_some_and(|guide| !guide.withdrawn) { return Err(format!("Guida destinazione non pubblicata: {target}").into()); }
    }
    let mut versions = state.guides.get(&p.id).map(|g| g.versions.clone()).unwrap_or_default();
    let next = versions.iter().filter_map(|v| v.rsplit_once("-v")?.1.parse::<usize>().ok()).max().unwrap_or(0).checked_add(1).ok_or("Numero versione oltre limite")?;
    let version = format!("r{}-v{}", p.revision, next);
    versions.push(version.clone());
    state.guides.insert(p.id.clone(), CatalogGuide { title: p.title.clone(), tags: p.tags.clone(), current: version.clone(), versions, references, withdrawn: false });
    let html = catalog_html(&state);
    let state_bytes = serde_json::to_vec_pretty(&state)?;
    if state_bytes.len() > 1024 * 1024 || html.len() > 8 * 1024 * 1024 {
        return Err("Catalogo oltre i limiti di lettura supportati".into());
    }
    let staging = tempfile::tempdir()?;
    fs::write(staging.path().join("index.html"), &html)?;
    fs::write(staging.path().join("catalog-state.json"), &state_bytes)?;
    let guide = catalog.join("guides").join(&p.id);
    let new_guide = !guide.exists();
    let media_dir = guide.join("media");
    let mut created_media = Vec::new();
    for (pool_name, bytes) in &prepared.media {
        let target = media_dir.join(pool_name);
        match fs::symlink_metadata(&target) {
            Ok(_) => {
                let actual = read_source(&target, 64 * 1024 * 1024)?;
                if actual != *bytes {
                    return Err("File media nel pool corrotto o incoerente".into());
                }
            }
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
                created_media.push(pool_name.clone());
            }
            Err(error) => return Err(error.into()),
        }
    }
    let stable = guide.join("index.html");
    let previous_pointer = if new_guide { None } else { Some(fs::read(&stable)?) };
    let previous_index = if existing { Some(fs::read(catalog.join("index.html"))?) } else { None };
    let previous_state = if existing { Some(fs::read(catalog.join("catalog-state.json"))?) } else { None };
    let revision_dir = guide.join("versions").join(&version);
    let mut updates = vec![
        (stable, pointer(&version).into_bytes(), previous_pointer),
        (catalog.join("index.html"), html.into_bytes(), previous_index),
        (catalog.join("catalog-state.json"), state_bytes, previous_state),
    ];
    if existing {
        append_catalog_asset_migration(&catalog, &mut updates)?;
    }
    let record = Operation {
        catalog: catalog.to_path_buf(), guide: p.id.clone(), version: version.clone(),
        old: updates.iter().map(|(_, _, old)| old.clone()).collect(),
        new: updates.iter().map(|(_, new, _)| new.clone()).collect(),
        artifacts: prepared.artifacts.clone(),
        withdrawal: false,
        media: prepared.media.keys().cloned().collect(),
        created_media: created_media.clone(),
    };
    let journal = write_operation(&record)?;
    if !existing {
        fs::create_dir(&catalog)?;
        fs::create_dir(catalog.join("guides"))?;
        let mut script = fs::OpenOptions::new().write(true).create_new(true).open(catalog.join("catalog.js"))?;
        #[cfg(debug_assertions)]
        if std::env::var_os("RUNBOOK_PUBLISHER_TEST_ABORT").as_deref() == Some(std::ffi::OsStr::new("script")) {
            script.write_all(&include_bytes!("catalog.js")[..include_bytes!("catalog.js").len() / 2])?;
            script.sync_all()?;
            std::process::exit(134);
        }
        script.write_all(include_bytes!("catalog.js"))?;
        script.sync_all()?;
        let mut style = fs::OpenOptions::new().write(true).create_new(true).open(catalog.join("catalog.css"))?;
        style.write_all(include_bytes!("reader.css"))?;
        style.sync_all()?;
        let mut favicon = fs::OpenOptions::new().write(true).create_new(true).open(catalog.join("favicon.svg"))?;
        favicon.write_all(include_bytes!("../../public/favicon.svg"))?;
        favicon.sync_all()?;
    }
    if new_guide {
        fs::create_dir(&guide)?;
        fs::create_dir(guide.join("versions"))?;
    }
    if let Err(error) = write_pool_media(&media_dir, &prepared.media, &created_media) {
        discard_revision(&revision_dir, &guide, new_guide, &created_media)?;
        recover_inner(&catalog)?;
        return Err(error);
    }
    fs::create_dir(&revision_dir)?;
    if let Err(error) = copy_artifacts(&revision_dir, &prepared.artifacts, false) {
        discard_revision(&revision_dir, &guide, new_guide, &created_media)?;
        recover_inner(&catalog)?;
        return Err(error);
    }
    let mut applied = 0;
    let result = apply_controls(&updates, &mut applied);
    if let Err(error) = result {
        rollback_controls(&updates, applied)?;
        discard_revision(&revision_dir, &guide, new_guide, &created_media)?;
        recover_inner(&catalog)?;
        return Err(error);
    }
    fs::remove_file(&journal)?;
    let cleanup_warning = auto_cleanup_after_publish(catalog, &p.id, state);
    Ok(CatalogPublishOutcome {
        published_path: catalog.join("index.html"),
        cleanup_warning,
    })
}

fn auto_cleanup_after_publish(catalog: &Path, guide_id: &str, state: &mut CatalogState) -> Option<String> {
    let guide = state.guides.get(guide_id)?;
    let current = guide.current.clone();
    let previous: Vec<String> = guide.versions.iter().filter(|v| *v != &current).cloned().collect();
    let paths = GuideCatalogPaths::new(catalog, guide_id);
    let mut warnings = Vec::new();
    let now = now_unix_secs();
    let candidates = &previous[..previous.len().saturating_sub(1)];
    for version in candidates {
        if let Err(error) = auto_cleanup_version(&paths, version, now, state) {
            warnings.push(format!("Versione {version}: {error}"));
        }
    }
    match fs::symlink_metadata(&paths.media_dir) {
        Ok(_) => {
            if let Some(guide) = state.guides.get(guide_id) {
                auto_cleanup_media_pool(&paths, &guide.versions, &mut warnings);
            }
        }
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
        Err(error) => warnings.push(format!("Pool media: {error}")),
    }
    (!warnings.is_empty()).then(|| warnings.join("; "))
}

fn auto_cleanup_version(
    paths: &GuideCatalogPaths<'_>,
    version: &str,
    now: u64,
    state: &mut CatalogState,
) -> Result<(), Box<dyn std::error::Error>> {
    let revision = paths.versions_dir.join(version);
    if fs::symlink_metadata(&revision).is_err_and(|e| e.kind() == std::io::ErrorKind::NotFound) {
        return Ok(());
    }
    checked_existing(&revision)?;
    let manifest_path = revision.join("manifest.json");
    if fs::symlink_metadata(&manifest_path).is_err_and(|e| e.kind() == std::io::ErrorKind::NotFound) {
        return Ok(());
    }
    let manifest: serde_json::Value = serde_json::from_slice(&read_source(&manifest_path, 1024 * 1024)?)?;
    let parsed = parse_manifest(&manifest, paths.guide_id, None)?;
    if parsed.schema_version != 2 {
        return Ok(());
    }
    let Some(published_at) = parsed.published_at else {
        return Ok(());
    };
    if now.saturating_sub(published_at) <= 86_400 {
        return Ok(());
    }
    let allowed = ["index.html", "reader.css", "reader.js", "favicon.svg", "manifest.json"];
    for entry in fs::read_dir(&revision)? {
        let entry = entry?;
        if !allowed.iter().any(|name| entry.file_name() == *name) {
            return Err("File estraneo nella versione".into());
        }
        checked_existing(&entry.path())?;
    }
    for name in &parsed.files {
        let path = revision.join(name);
        if fs::symlink_metadata(&path).is_ok() {
            checked_existing(&path)?;
            remove_publication_file(&path)?;
        }
    }
    remove_publication_file(&manifest_path)?;
    remove_publication_directory(&revision)?;
    state.guides.get_mut(paths.guide_id).unwrap().versions.retain(|v| v != version);
    replace_file(&paths.catalog.join("catalog-state.json"), &serde_json::to_vec_pretty(&state)?)?;
    Ok(())
}

fn auto_cleanup_media_pool(
    paths: &GuideCatalogPaths<'_>,
    remaining_versions: &[String],
    warnings: &mut Vec<String>,
) {
    let mut referenced = HashSet::new();
    for version in remaining_versions {
        let revision = paths.versions_dir.join(version);
        if fs::symlink_metadata(&revision).is_err_and(|e| e.kind() == std::io::ErrorKind::NotFound) {
            continue;
        }
        let manifest_path = revision.join("manifest.json");
        if fs::symlink_metadata(&manifest_path).is_err_and(|e| e.kind() == std::io::ErrorKind::NotFound) {
            match fs::read_dir(&revision) {
                Ok(mut entries) => {
                    if entries.next().is_none() {
                        continue;
                    }
                    warnings.push(format!("Manifest mancante nella versione {version}"));
                    return;
                }
                Err(error) => {
                    warnings.push(format!("Versione {version}: {error}"));
                    return;
                }
            }
        }
        let bytes = match read_source(&manifest_path, 1024 * 1024) {
            Ok(bytes) => bytes,
            Err(error) => {
                warnings.push(format!("Manifest non leggibile nella versione {version}: {error}"));
                return;
            }
        };
        let manifest: serde_json::Value = match serde_json::from_slice(&bytes) {
            Ok(value) => value,
            Err(error) => {
                warnings.push(format!("Manifest non valido nella versione {version}: {error}"));
                return;
            }
        };
        let parsed = match parse_manifest(&manifest, paths.guide_id, None) {
            Ok(parsed) => parsed,
            Err(error) => {
                warnings.push(format!("Manifest non valido nella versione {version}: {error}"));
                return;
            }
        };
        if parsed.schema_version == 2 {
            for name in parsed.media {
                referenced.insert(name.to_owned());
            }
        }
    }
    if let Err(error) = checked_existing(&paths.media_dir).and_then(|_| {
        if fs::metadata(&paths.media_dir)?.is_dir() {
            Ok(())
        } else {
            Err("Cartella media non regolare".into())
        }
    }) {
        warnings.push(format!("Pool media: {error}"));
        return;
    }
    let entries = match fs::read_dir(&paths.media_dir) {
        Ok(entries) => entries,
        Err(error) => {
            warnings.push(format!("Pool media: {error}"));
            return;
        }
    };
    for entry in entries {
        let entry = match entry {
            Ok(entry) => entry,
            Err(error) => {
                warnings.push(format!("Pool media: {error}"));
                continue;
            }
        };
        let file_name = entry.file_name();
        let Some(name) = file_name.to_str() else {
            warnings.push("File estraneo nel pool media".into());
            continue;
        };
        if !valid_pool_media_name(name) {
            warnings.push(format!("File estraneo nel pool media: {name}"));
            continue;
        }
        let path = entry.path();
        if let Err(error) = checked_existing(&path) {
            warnings.push(format!("Media {name}: {error}"));
            continue;
        }
        if !referenced.contains(name) {
            if let Err(error) = remove_publication_file(&path) {
                warnings.push(format!("Media {name}: {error}"));
            }
        }
    }
    if let Ok(mut remaining) = fs::read_dir(&paths.media_dir) {
        if remaining.next().is_none() {
            if let Err(error) = remove_publication_directory(&paths.media_dir) {
                warnings.push(format!("Pool media: {error}"));
            }
        }
    }
}

type ControlUpdate = (PathBuf, Vec<u8>, Option<Vec<u8>>);

fn write_operation(record: &Operation) -> Result<PathBuf, Box<dyn std::error::Error>> {
    let journal = journal_path(&record.catalog)?;
    let record_bytes = serde_json::to_vec(record)?;
    if record_bytes.len() > 1024 * 1024 * 1024 { return Err("Operazione locale oltre il limite supportato (1 GiB)".into()); }
    let mut file = tempfile::NamedTempFile::new_in(journal.parent().ok_or("Cartella locale mancante")?)?;
    file.write_all(&record_bytes)?;
    file.as_file().sync_all()?;
    file.persist_noclobber(&journal)?;
    Ok(journal)
}

fn apply_controls(updates: &[ControlUpdate], applied: &mut usize) -> Result<(), Box<dyn std::error::Error>> {
    for (path, bytes, _) in updates {
        replace_file(path, bytes)?;
        *applied += 1;
        #[cfg(debug_assertions)]
        if (*applied == 1 && std::env::var_os("RUNBOOK_PUBLISHER_TEST_FAIL").as_deref() == Some(std::ffi::OsStr::new("controls")))
            || (*applied == updates.len() && std::env::var_os("RUNBOOK_PUBLISHER_TEST_FAIL").as_deref() == Some(std::ffi::OsStr::new("complete-controls"))) { return Err("Errore operativo simulato".into()); }
        #[cfg(debug_assertions)]
        if (*applied == 1 && std::env::var_os("RUNBOOK_PUBLISHER_TEST_ABORT").as_deref() == Some(std::ffi::OsStr::new("controls")))
            || (*applied == updates.len() && std::env::var_os("RUNBOOK_PUBLISHER_TEST_ABORT").as_deref() == Some(std::ffi::OsStr::new("complete-controls"))) { std::process::exit(134); }
    }
    Ok(())
}

fn rollback_controls(updates: &[ControlUpdate], applied: usize) -> Result<(), Box<dyn std::error::Error>> {
    for (path, _, previous) in updates[..applied].iter().rev() {
        if let Some(bytes) = previous {
            replace_file(path, bytes)?;
        } else if let Err(error) = fs::remove_file(path) {
            if error.kind() != std::io::ErrorKind::NotFound { return Err(error.into()); }
        }
    }
    Ok(())
}

fn append_catalog_asset_migration(catalog: &Path, updates: &mut Vec<ControlUpdate>) -> Result<(), Box<dyn std::error::Error>> {
    if fs::symlink_metadata(catalog.join("catalog.css")).is_err_and(|e| e.kind() == std::io::ErrorKind::NotFound) {
        let previous_script = read_source(&catalog.join("catalog.js"), 1024 * 1024)?;
        updates.push((catalog.join("catalog.js"), include_bytes!("catalog.js").to_vec(), Some(previous_script)));
        updates.push((catalog.join("catalog.css"), include_bytes!("reader.css").to_vec(), None));
        updates.push((catalog.join("favicon.svg"), include_bytes!("../../public/favicon.svg").to_vec(), None));
    } else if fs::symlink_metadata(catalog.join("favicon.svg")).is_err_and(|e| e.kind() == std::io::ErrorKind::NotFound) {
        let previous_style = read_source(&catalog.join("catalog.css"), 1024 * 1024)?;
        updates.push((catalog.join("catalog.css"), include_bytes!("reader.css").to_vec(), Some(previous_style)));
        updates.push((catalog.join("favicon.svg"), include_bytes!("../../public/favicon.svg").to_vec(), None));
    }
    Ok(())
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum CatalogMigration {
    None,
    LegacyUnthemedToThemed,
    PrebrandToBranded,
    UnthemedToBranded,
}

fn catalog_migration(operation: &Operation) -> Option<CatalogMigration> {
    if operation.old.len() != operation.new.len() {
        return None;
    }
    match operation.new.len() {
        3 => Some(CatalogMigration::None),
        5 => {
            if operation.old[3].as_deref().is_some_and(|js| generated_text_matches(js, include_bytes!("catalog.legacy.js")))
                && operation.old[4].is_none()
                && generated_text_matches(&operation.new[3], include_bytes!("catalog.js"))
                && (generated_text_matches(&operation.new[4], include_bytes!("reader.prebrand.css"))
                    || generated_text_matches(&operation.new[4], include_bytes!("reader.css")))
            {
                Some(CatalogMigration::LegacyUnthemedToThemed)
            } else if operation.old[3].as_deref().is_some_and(|css| {
                generated_text_matches(css, include_bytes!("reader.prebrand.css"))
                    || generated_text_matches(css, include_bytes!("reader.css"))
            }) && operation.old[4].is_none()
                && generated_text_matches(&operation.new[3], include_bytes!("reader.css"))
                && generated_text_matches(&operation.new[4], include_bytes!("../../public/favicon.svg"))
            {
                Some(CatalogMigration::PrebrandToBranded)
            } else {
                None
            }
        }
        6 => {
            if operation.old[3].as_deref().is_some_and(|js| generated_text_matches(js, include_bytes!("catalog.legacy.js")))
                && operation.old[4].is_none()
                && operation.old[5].is_none()
                && generated_text_matches(&operation.new[3], include_bytes!("catalog.js"))
                && generated_text_matches(&operation.new[4], include_bytes!("reader.css"))
                && generated_text_matches(&operation.new[5], include_bytes!("../../public/favicon.svg"))
            {
                Some(CatalogMigration::UnthemedToBranded)
            } else {
                None
            }
        }
        _ => None,
    }
}

fn catalog_control_paths(catalog: &Path, guide: &str, migration: CatalogMigration) -> Vec<PathBuf> {
    let mut paths = vec![catalog.join("guides").join(guide).join("index.html"), catalog.join("index.html"), catalog.join("catalog-state.json")];
    match migration {
        CatalogMigration::None => {}
        CatalogMigration::LegacyUnthemedToThemed => {
            paths.push(catalog.join("catalog.js"));
            paths.push(catalog.join("catalog.css"));
        }
        CatalogMigration::PrebrandToBranded => {
            paths.push(catalog.join("catalog.css"));
            paths.push(catalog.join("favicon.svg"));
        }
        CatalogMigration::UnthemedToBranded => {
            paths.push(catalog.join("catalog.js"));
            paths.push(catalog.join("catalog.css"));
            paths.push(catalog.join("favicon.svg"));
        }
    }
    paths
}

fn withdraw_catalog(catalog: &Path, id: &str) -> Result<(), Box<dyn std::error::Error>> {
    if !identity(id) { return Err("ID guida non valido".into()); }
    let catalog = checked_existing(catalog)?;
    recover_inner(&catalog)?;
    let mut state = read_catalog(&catalog)?;
    let guide = state.guides.get(id).ok_or("Guida non pubblicata")?;
    if guide.withdrawn { return Err("Guida già ritirata".into()); }
    let inbound: Vec<_> = state.guides.iter().filter(|(other, guide)| other.as_str() != id && !guide.withdrawn && guide.references.iter().any(|target| target == id)).map(|(id, _)| id.as_str()).collect();
    if !inbound.is_empty() { return Err(format!("Ritiro bloccato: guide pubblicate con riferimenti entranti: {}", inbound.join(", ")).into()); }
    let version = guide.current.clone();
    let paths = [catalog.join("guides").join(id).join("index.html"), catalog.join("index.html"), catalog.join("catalog-state.json")];
    let old = paths.iter().map(|path| read_source(path, 8 * 1024 * 1024).map(Some)).collect::<Result<Vec<_>, _>>()?;
    state.guides.get_mut(id).unwrap().withdrawn = true;
    let new = [guide_pointer(&state.guides[id]).into_bytes(), catalog_html(&state).into_bytes(), serde_json::to_vec_pretty(&state)?];
    if new[2].len() > 1024 * 1024 { return Err("Catalogo oltre il limite di lettura supportato".into()); }
    let mut updates: Vec<_> = paths.into_iter().zip(new).zip(old).map(|((path, new), old)| (path, new, old)).collect();
    append_catalog_asset_migration(&catalog, &mut updates)?;
    let record = Operation {
        catalog: catalog.clone(),
        guide: id.into(),
        version,
        old: updates.iter().map(|(_, _, old)| old.clone()).collect(),
        new: updates.iter().map(|(_, new, _)| new.clone()).collect(),
        artifacts: BTreeMap::new(),
        withdrawal: true,
        media: Vec::new(),
        created_media: Vec::new(),
    };
    let journal = write_operation(&record)?;
    let mut applied = 0;
    let result = apply_controls(&updates, &mut applied).and_then(|_| fs::remove_file(&journal).map_err(Into::into));
    if let Err(error) = result {
        rollback_controls(&updates, applied)?;
        recover_inner(&catalog)?;
        return Err(error);
    }
    Ok(())
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Operation {
    catalog: PathBuf,
    guide: String,
    version: String,
    old: Vec<Option<Vec<u8>>>,
    new: Vec<Vec<u8>>,
    artifacts: BTreeMap<String, Vec<u8>>,
    #[serde(default, skip_serializing_if = "is_false")]
    withdrawal: bool,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    media: Vec<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    created_media: Vec<String>,
}

fn local_state_path(target: &Path, extension: &str) -> Result<PathBuf, Box<dyn std::error::Error>> {
    let mut hash = 0xcbf29ce484222325u64;
    for byte in target.to_string_lossy().as_bytes() {
        hash = (hash ^ u64::from(*byte)).wrapping_mul(0x100000001b3);
    }
    #[cfg(windows)]
    let home = std::env::var_os("LOCALAPPDATA").ok_or("LOCALAPPDATA non disponibile")?;
    #[cfg(not(windows))]
    let home = std::env::var_os("XDG_STATE_HOME")
        .or_else(|| std::env::var_os("HOME").map(|home| PathBuf::from(home).join(".local/state").into_os_string()))
        .ok_or("Cartella locale persistente non disponibile")?;
    let dir = PathBuf::from(home).join("runbook-publisher");
    fs::create_dir_all(&dir)?;
    checked_existing(&dir)?;
    Ok(dir.join(format!("{hash:016x}.{extension}")))
}

fn journal_path(catalog: &Path) -> Result<PathBuf, Box<dyn std::error::Error>> {
    local_state_path(catalog, "json")
}

pub fn recover_catalog(catalog: &Path) -> Result<(), String> {
    recover_inner(catalog).map_err(|error| error.to_string())
}

fn before_version_count(old: &Option<Vec<u8>>, guide: &str) -> Result<usize, Box<dyn std::error::Error>> {
    match old {
        Some(bytes) => Ok(serde_json::from_slice::<CatalogState>(bytes)?.guides.get(guide).map_or(0, |g| g.versions.iter().filter_map(|v| v.rsplit_once("-v")?.1.parse::<usize>().ok()).max().unwrap_or(0))),
        None => Ok(0),
    }
}

fn clear_pending(path: &Path, old: Option<&[u8]>, new: &[u8]) -> Result<(), Box<dyn std::error::Error>> {
    let pending = pending_file(path)?;
    match fs::symlink_metadata(&pending) {
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(()),
        Err(error) => return Err(error.into()),
        Ok(_) => {}
    }
    let bytes = read_source(&pending, 8 * 1024 * 1024)?;
    if !new.starts_with(&bytes) && !old.is_some_and(|old| old.starts_with(&bytes)) {
        return Err("File temporaneo operativo non riconosciuto".into());
    }
    fs::remove_file(pending)?;
    Ok(())
}

fn clear_cleanup_pending(catalog: &Path) -> Result<(), Box<dyn std::error::Error>> {
    let state_path = catalog.join("catalog-state.json");
    let pending = pending_file(&state_path)?;
    match fs::symlink_metadata(&pending) {
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(()),
        Err(error) => return Err(error.into()),
        Ok(_) => {}
    }
    checked_existing(catalog)?;
    known_entries(catalog, &["catalog.js", "catalog.css", "favicon.svg", "guides", "index.html", "catalog-state.json", ".runbook-catalog-state.json.pending"])?;
    let mut state: CatalogState = serde_json::from_slice(&read_source(&state_path, 1024 * 1024)?)?;
    if state.schema_version != 1 || !catalog_html_matches(&read_source(&catalog.join("index.html"), 8 * 1024 * 1024)?, &state) {
        return Err("Catalogo non riconosciuto".into());
    }
    let bytes = read_source(&pending, 1024 * 1024)?;
    let mut candidates = Vec::new();
    for (id, guide) in &state.guides {
        if !identity(id) || !identity(&guide.current) || !guide.versions.contains(&guide.current) {
            return Err("Guida non riconosciuta".into());
        }
        for version in &guide.versions {
            if !identity(version) { return Err("Versione non riconosciuta".into()); }
            if version != &guide.current && fs::symlink_metadata(catalog.join("guides").join(id).join("versions").join(version)).is_err_and(|error| error.kind() == std::io::ErrorKind::NotFound) {
                candidates.push((id.clone(), version.clone()));
            }
        }
    }
    for (id, version) in candidates {
        state.guides.get_mut(&id).unwrap().versions.retain(|v| v != &version);
    }
    if !serde_json::to_vec_pretty(&state)?.starts_with(&bytes) {
        return Err("Temporaneo di pulizia non riconosciuto".into());
    }
    fs::remove_file(pending)?;
    Ok(())
}

fn recover_withdrawal(catalog: &Path, journal: &Path, operation: &Operation) -> Result<(), Box<dyn std::error::Error>> {
    let before: CatalogState = serde_json::from_slice(operation.old[2].as_deref().ok_or("Stato precedente mancante")?)?;
    let after: CatalogState = serde_json::from_slice(&operation.new[2])?;
    let old = before.guides.get(&operation.guide).ok_or("Guida precedente mancante")?;
    let mut expected = before.clone();
    expected.guides.get_mut(&operation.guide).unwrap().withdrawn = true;
    let Some(migration) = catalog_migration(operation) else {
        return Err("Operazione di ritiro locale non riconosciuta".into());
    };
    if before.schema_version != 1 || after.schema_version != 1 || old.withdrawn || operation.version != old.current
        || !operation.artifacts.is_empty() || expected.guides != after.guides
        || before.guides.iter().any(|(id, guide)| id != &operation.guide && !guide.withdrawn && guide.references.contains(&operation.guide))
        || operation.old[0].as_deref() != Some(guide_pointer(old).as_bytes())
        || operation.old[1].as_deref().is_none_or(|html| !catalog_html_matches(html, &before))
        || operation.new[0] != guide_pointer(&expected.guides[&operation.guide]).as_bytes()
        || !catalog_html_matches(&operation.new[1], &expected) {
        return Err("Operazione di ritiro locale non riconosciuta".into());
    }
    let paths = catalog_control_paths(catalog, &operation.guide, migration);
    for (i, path) in paths.iter().enumerate() {
        let actual = match fs::symlink_metadata(path) {
            Ok(_) => Some(read_source(path, 8 * 1024 * 1024)?),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => None,
            Err(error) => return Err(error.into()),
        };
        if actual.as_deref() != operation.old[i].as_deref() && actual.as_deref() != Some(operation.new[i].as_slice()) {
            return Err("File operativo modificato: recupero del ritiro sospeso".into());
        }
        clear_pending(path, operation.old[i].as_deref(), &operation.new[i])?;
    }
    validate_catalog_files(catalog, &before, Some(&operation.guide), migration != CatalogMigration::None)?;
    let updates: Vec<_> = paths.into_iter().zip(operation.new.iter().cloned()).zip(operation.old.iter().cloned()).map(|((path, new), old)| (path, new, old)).collect();
    rollback_controls(&updates, updates.len())?;
    fs::remove_file(journal)?;
    Ok(())
}

fn recover_inner(catalog: &Path) -> Result<(), Box<dyn std::error::Error>> {
    let catalog = absolute(catalog)?;
    let parent = checked_existing(catalog.parent().ok_or("Catalogo senza cartella padre")?)?;
    let catalog = parent.join(catalog.file_name().ok_or("Catalogo non valido")?);
    let journal = journal_path(&catalog)?;
    match fs::symlink_metadata(&journal) {
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return clear_cleanup_pending(&catalog),
        Err(error) => return Err(error.into()),
        Ok(_) => {}
    }
    let operation: Operation = serde_json::from_slice(&read_source(&journal, 1024 * 1024 * 1024)?)?;
    let Some(migration) = catalog_migration(&operation) else {
        return Err("Operazione locale non valida".into());
    };
    if operation.catalog != catalog || !identity(&operation.guide) || !identity(&operation.version) {
        return Err("Operazione locale non valida".into());
    }
    if operation.withdrawal { return recover_withdrawal(&catalog, &journal, &operation); }
    let base = catalog.join("guides").join(&operation.guide);
    let revision = base.join("versions").join(&operation.version);
    let valid_files = operation.artifacts.keys().all(|name| name == "index.html" || name == "reader.css" || name == "reader.js" || name == "favicon.svg" || name == "manifest.json" || valid_asset(name, ".png") || valid_asset(name, ".mp4"));
    if !valid_files || ["index.html", "reader.css", "reader.js", "manifest.json"].iter().any(|required| !operation.artifacts.contains_key(*required)) {
        return Err("File locali non validi".into());
    }
    if operation.media.iter().any(|name| !valid_pool_media_name(name))
        || operation.created_media.iter().any(|name| !valid_pool_media_name(name) || !operation.media.contains(name))
    {
        return Err("Media locali non validi".into());
    }
    let ordinal = before_version_count(&operation.old[2], &operation.guide)?.checked_add(1).ok_or("Numero versione oltre limite")?;
    let (revision_number, suffix) = operation.version.strip_prefix('r').and_then(|v| v.split_once("-v")).ok_or("Nome versione non valido")?;
    if revision_number.parse::<u32>().ok().filter(|n| *n > 0).is_none() || suffix != ordinal.to_string() {
        return Err("Numero versione non valido".into());
    }
    let controls = catalog_control_paths(&catalog, &operation.guide, migration);
    for (i, path) in controls.iter().enumerate() {
        clear_pending(path, operation.old[i].as_deref(), &operation.new[i])?;
    }
    let media_dir = base.join("media");
    let complete = operation.artifacts.iter().all(|(name, bytes)| read_source(&revision.join(name), 64 * 1024 * 1024).is_ok_and(|actual| actual == *bytes))
        && operation.media.iter().all(|name| {
            pool_media_hash(name).is_some_and(|expected_hash| {
                read_source(&media_dir.join(name), 64 * 1024 * 1024)
                    .is_ok_and(|actual| sha256_hex(&actual) == expected_hash)
            })
        });
    if !complete {
        let state: CatalogState = serde_json::from_slice(&operation.new[2])?;
        let guide = state.guides.get(&operation.guide).ok_or("Guida non presente")?;
        let before: CatalogState = match operation.old[2].as_deref() {
            Some(bytes) => serde_json::from_slice(bytes)?,
            None => CatalogState { schema_version: 1, guides: BTreeMap::new() },
        };
        let mut expected = before.guides.clone();
        if state.schema_version != 1 || before.schema_version != 1 || guide.withdrawn || guide.current != operation.version
            || operation.old[2].is_some() != operation.old[1].is_some()
            || operation.old[2].is_some() != operation.old[0].is_some() && before.guides.contains_key(&operation.guide)
            || operation.new[0] != pointer(&operation.version).as_bytes()
            || !catalog_html_matches(&operation.new[1], &state)
            || operation.old[1].as_ref().is_some_and(|html| !catalog_html_matches(html, &before))
            || before.guides.get(&operation.guide).is_some_and(|old| operation.old[0].as_ref().is_none_or(|html| html != guide_pointer(old).as_bytes())) {
            return Err("Operazione parziale incoerente".into());
        }
        expected.insert(operation.guide.clone(), guide.clone());
        if expected != state.guides || before.guides.get(&operation.guide).is_some_and(|old| old.versions.contains(&operation.version) || guide.versions != [old.versions.clone(), vec![operation.version.clone()]].concat())
            || before.guides.get(&operation.guide).is_none() && guide.versions != [operation.version.clone()] {
            return Err("Versioni parziali incoerenti".into());
        }
        for (i, path) in controls.iter().enumerate() {
            let actual = match fs::symlink_metadata(path) {
                Ok(_) => Some(read_source(path, 8 * 1024 * 1024)?),
                Err(error) if error.kind() == std::io::ErrorKind::NotFound => None,
                Err(error) => return Err(error.into()),
            };
            if actual != operation.old[i] { return Err("File operativi modificati durante la copia".into()); }
        }
        if fs::symlink_metadata(&revision).is_ok() {
            checked_existing(&revision)?;
            for entry in fs::read_dir(&revision)? {
                let entry = entry?;
                let name = entry.file_name().to_string_lossy().into_owned();
                if name != "risorse" && !operation.artifacts.contains_key(&name) { return Err("File estraneo nella copia".into()); }
                checked_existing(&entry.path())?;
            }
            let resources = revision.join("risorse");
            if fs::symlink_metadata(&resources).is_ok() {
                checked_existing(&resources)?;
                for entry in fs::read_dir(&resources)? {
                    let entry = entry?;
                    if !operation.artifacts.contains_key(&format!("risorse/{}", entry.file_name().to_string_lossy())) {
                        return Err("Allegato estraneo nella copia".into());
                    }
                    checked_existing(&entry.path())?;
                }
            }
            for name in operation.artifacts.keys() {
                let path = revision.join(name);
                if fs::symlink_metadata(&path).is_ok() { fs::remove_file(path)?; }
            }
            if fs::symlink_metadata(&resources).is_ok() { fs::remove_dir(resources)?; }
            fs::remove_dir(&revision)?;
        }
        remove_created_pool_media(&media_dir, &operation.created_media)?;
        if before.guides.get(&operation.guide).is_none() && fs::symlink_metadata(&base).is_ok() {
            checked_existing(&base)?;
            if fs::symlink_metadata(base.join("versions")).is_ok() { fs::remove_dir(base.join("versions"))?; }
            fs::remove_dir(&base)?;
        }
        if operation.old[2].is_none() && fs::symlink_metadata(&catalog).is_ok() {
            checked_existing(&catalog)?;
            for entry in fs::read_dir(&catalog)? {
                let entry = entry?;
                if entry.file_name() != "catalog.js" && entry.file_name() != "catalog.css" && entry.file_name() != "favicon.svg" && entry.file_name() != "guides" {
                    return Err("File estraneo nel nuovo catalogo".into());
                }
                checked_existing(&entry.path())?;
            }
            let script = catalog.join("catalog.js");
            if fs::symlink_metadata(&script).is_ok() {
                let bytes = fs::read(&script)?;
                if !generated_text_prefix_matches(&bytes, include_bytes!("catalog.js"))
                    && !generated_text_prefix_matches(&bytes, include_bytes!("catalog.legacy.js")) {
                    return Err("Script catalogo non riconosciuto".into());
                }
                fs::remove_file(script)?;
            }
            let style = catalog.join("catalog.css");
            if fs::symlink_metadata(&style).is_ok() {
                if !generated_text_prefix_matches(&fs::read(&style)?, include_bytes!("reader.css")) {
                    return Err("Stile catalogo non riconosciuto".into());
                }
                fs::remove_file(style)?;
            }
            let favicon = catalog.join("favicon.svg");
            if fs::symlink_metadata(&favicon).is_ok() {
                if !generated_text_prefix_matches(&fs::read(&favicon)?, include_bytes!("../../public/favicon.svg")) {
                    return Err("Favicon catalogo non riconosciuta".into());
                }
                remove_publication_file(&favicon)?;
            }
            let guides = catalog.join("guides");
            if fs::symlink_metadata(&guides).is_ok() { fs::remove_dir(guides)?; }
            fs::remove_dir(&catalog)?;
        }
        fs::remove_file(journal)?;
        return Ok(());
    }
    checked_existing(&catalog)?;
    checked_existing(&revision)?;
    let manifest: serde_json::Value = serde_json::from_slice(&read_source(&revision.join("manifest.json"), 1024 * 1024)?)?;
    let parsed = parse_manifest(&manifest, &operation.guide, None)?;
    if operation.artifacts.len() != parsed.files.len() + 1 || parsed.files.iter().any(|name| !operation.artifacts.contains_key(*name)) {
        return Err("Manifest non valido".into());
    }
    if parsed.schema_version == 1 {
        if !operation.media.is_empty() || !operation.created_media.is_empty() {
            return Err("Manifest non valido".into());
        }
    } else {
        let op_media: Vec<&str> = operation.media.iter().map(String::as_str).collect();
        if parsed.media != op_media {
            return Err("Manifest non valido".into());
        }
    }
    validate_version_artifacts(&revision, &media_dir, &parsed)?;
    let state: CatalogState = serde_json::from_slice(&operation.new[2])?;
    let guide = state.guides.get(&operation.guide).ok_or("Guida non presente")?;
    if state.schema_version != 1 || guide.withdrawn || guide.current != operation.version
        || !guide.versions.contains(&operation.version)
        || operation.new[0] != pointer(&operation.version).as_bytes()
        || !catalog_html_matches(&operation.new[1], &state) {
        return Err("Operazione locale incoerente".into());
    }
    let before = if let Some(old_state) = &operation.old[2] {
        let before: CatalogState = serde_json::from_slice(old_state)?;
        if before.schema_version != 1 || operation.old[1].as_ref().is_none_or(|html| !catalog_html_matches(html, &before))
            || before.guides.get(&operation.guide).is_some_and(|old| operation.old[0].as_ref().is_none_or(|pointer_bytes| pointer_bytes != guide_pointer(old).as_bytes())) {
            return Err("Stato precedente incoerente".into());
        }
        before
    } else {
        if operation.old[0].is_some() || operation.old[1].is_some() {
            return Err("Operazione iniziale incoerente".into());
        }
        CatalogState { schema_version: 1, guides: BTreeMap::new() }
    };
    let mut expected = before.guides.clone();
    if let Some(old) = expected.get_mut(&operation.guide) {
        if guide.versions.len() != old.versions.len() + 1 || guide.versions[..old.versions.len()] != old.versions
            || old.versions.contains(&operation.version) || operation.old[0].is_none() {
            return Err("Versione locale non riconosciuta".into());
        }
    } else if operation.old[0].is_some() || guide.versions != [operation.version.clone()] {
        return Err("Nuova guida non riconosciuta".into());
    }
    expected.insert(operation.guide.clone(), guide.clone());
    if expected != state.guides || manifest["references"] != serde_json::json!(guide.references) {
        return Err("Aggiornamento locale incoerente".into());
    }
    for (index, path) in controls.iter().enumerate() {
        let actual = match fs::symlink_metadata(path) {
            Ok(_) => Some(read_source(path, 8 * 1024 * 1024)?),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => None,
            Err(error) => return Err(error.into()),
        };
        if actual.as_deref() != operation.old[index].as_deref() && actual.as_deref() != Some(operation.new[index].as_slice()) {
            return Err("File operativo modificato: recupero sospeso".into());
        }
    }
    for (index, path) in controls.iter().enumerate() {
        if fs::read(path).ok().as_deref() != Some(operation.new[index].as_slice()) {
            replace_file(path, &operation.new[index])?;
        }
    }
    fs::remove_file(journal)?;
    Ok(())
}

fn validate_current_artifacts(revision: &Path, names: &[&str]) -> Result<(), Box<dyn std::error::Error>> {
    let html = read_source(&revision.join("index.html"), 8 * 1024 * 1024)?;
    let script = read_source(&revision.join("reader.js"), 1024 * 1024)?;
    let style = read_source(&revision.join("reader.css"), 1024 * 1024)?;
    let recognized_reader = [
        (include_bytes!("reader.js").as_slice(), include_bytes!("reader.css").as_slice()),
        (include_bytes!("reader.js").as_slice(), include_bytes!("reader.prebrand.css").as_slice()),
        (include_bytes!("reader.legacy.js").as_slice(), include_bytes!("reader.legacy.css").as_slice()),
        (include_bytes!("reader.theme.js").as_slice(), include_bytes!("reader.theme.css").as_slice()),
    ].iter().any(|(js, css)| generated_text_matches(&script, js) && generated_text_matches(&style, css));
    if !html.starts_with(b"<!doctype html>") || !html.ends_with(b"</body></html>") || !recognized_reader {
        return Err("Pubblicazione corrente incompleta".into());
    }
    if names.contains(&"favicon.svg") {
        let favicon = read_source(&revision.join("favicon.svg"), 1024 * 1024)?;
        if !generated_text_matches(&favicon, include_bytes!("../../public/favicon.svg")) {
            return Err("Pubblicazione corrente incompleta".into());
        }
    }
    for name in names {
        if name.starts_with("risorse/") {
            let actual = read_source(&revision.join(name), 64 * 1024 * 1024)?;
            if name.ends_with(".png") {
                validate_image(&actual)?;
            } else {
                videos::validate(&actual)?;
            }
        }
    }
    Ok(())
}

pub fn cleanup_previous(catalog: &Path, guide_id: &str, confirmed: bool) -> Result<(), String> {
    cleanup_inner(catalog, guide_id, confirmed).map_err(|error| error.to_string())
}

fn cleanup_inner(catalog: &Path, guide_id: &str, confirmed: bool) -> Result<(), Box<dyn std::error::Error>> {
    if !identity(guide_id) { return Err("ID guida non valido".into()); }
    if !confirmed { return Ok(()); }
    recover_inner(catalog)?;
    let catalog = checked_existing(catalog)?;
    let mut state: CatalogState = serde_json::from_slice(&read_source(&catalog.join("catalog-state.json"), 1024 * 1024)?)?;
    if state.schema_version != 1 || !catalog_html_matches(&read_source(&catalog.join("index.html"), 8 * 1024 * 1024)?, &state) {
        return Err("Catalogo incoerente".into());
    }
    let guide = state.guides.get(guide_id).ok_or("Guida non pubblicata")?;
    if !identity(&guide.current) || guide.versions.is_empty() || !guide.versions.contains(&guide.current)
        || guide.versions.iter().any(|v| !identity(v))
        || guide.versions.iter().collect::<HashSet<_>>().len() != guide.versions.len() {
        return Err("Versioni non valide".into());
    }
    let paths = GuideCatalogPaths::new(&catalog, guide_id);
    if read_source(&paths.guide_dir.join("index.html"), 4096)? != guide_pointer(guide).as_bytes() {
        return Err("Destinazione stabile incoerente".into());
    }
    checked_existing(&paths.versions_dir)?;
    let current_dir = paths.versions_dir.join(&guide.current);
    let current_manifest: serde_json::Value = serde_json::from_slice(&read_source(&current_dir.join("manifest.json"), 1024 * 1024)?)?;
    let current_parsed = parse_manifest(&current_manifest, guide_id, Some(&guide.references))?;
    let guide_has_media_dir = has_media_dir(&paths.guide_dir)?;
    if guide_has_media_dir {
        validate_media_directory(&paths.media_dir)?;
    }
    validate_version_artifacts(&current_dir, &paths.media_dir, &current_parsed)?;
    let previous = guide.versions.clone();
    let current = guide.current.clone();
    for version in &previous {
        if version == &current { continue; }
        let revision = paths.versions_dir.join(version);
        if fs::symlink_metadata(&revision).is_err_and(|e| e.kind() == std::io::ErrorKind::NotFound) {
            state.guides.get_mut(guide_id).unwrap().versions.retain(|v| v != version);
            replace_file(&catalog.join("catalog-state.json"), &serde_json::to_vec_pretty(&state)?)?;
            continue;
        }
        checked_existing(&revision)?;
        if fs::symlink_metadata(revision.join("manifest.json")).is_err_and(|e| e.kind() == std::io::ErrorKind::NotFound)
            && fs::read_dir(&revision)?.next().is_none() {
            remove_publication_directory(&revision)?;
            state.guides.get_mut(guide_id).unwrap().versions.retain(|v| v != version);
            replace_file(&catalog.join("catalog-state.json"), &serde_json::to_vec_pretty(&state)?)?;
            continue;
        }
        let manifest: serde_json::Value = serde_json::from_slice(&read_source(&revision.join("manifest.json"), 1024 * 1024)?)?;
        let parsed = parse_manifest(&manifest, guide_id, None)?;
        let allowed: &[&str] = if parsed.schema_version == 1 {
            &["index.html", "reader.css", "reader.js", "favicon.svg", "manifest.json", "risorse"]
        } else {
            &["index.html", "reader.css", "reader.js", "favicon.svg", "manifest.json"]
        };
        for entry in fs::read_dir(&revision)? {
            let entry = entry?;
            if !allowed.iter().any(|name| entry.file_name() == *name) { return Err("File estraneo nella versione".into()); }
            checked_existing(&entry.path())?;
        }
        let resources = revision.join("risorse");
        if parsed.schema_version == 1 && fs::symlink_metadata(&resources).is_ok() {
            let media: Vec<&str> = parsed.files.iter().filter_map(|n| n.strip_prefix("risorse/")).collect();
            checked_existing(&resources)?;
            for entry in fs::read_dir(&resources)? {
                let entry = entry?;
                if !media.iter().any(|name| entry.file_name() == *name) { return Err("Allegato estraneo".into()); }
                checked_existing(&entry.path())?;
            }
        }
        for name in parsed.files.iter().copied().chain(std::iter::once("manifest.json")) {
            let path = revision.join(name);
            if fs::symlink_metadata(&path).is_ok() {
                checked_existing(&path)?;
                if fs::metadata(&path)?.permissions().readonly() {
                    return Err("File protetto da scrittura nella versione".into());
                }
            }
        }
        for name in &parsed.files {
            let path = revision.join(name);
            if fs::symlink_metadata(&path).is_ok() {
                checked_existing(&path)?;
                remove_publication_file(&path)?;
                #[cfg(debug_assertions)]
                if std::env::var_os("RUNBOOK_PUBLISHER_TEST_ABORT").as_deref() == Some(std::ffi::OsStr::new("cleanup")) {
                    std::process::exit(134);
                }
            }
        }
        if parsed.schema_version == 1 && fs::symlink_metadata(&resources).is_ok() { remove_publication_directory(&resources)?; }
        remove_publication_file(&revision.join("manifest.json"))?;
        remove_publication_directory(&revision)?;
        state.guides.get_mut(guide_id).unwrap().versions.retain(|v| v != version);
        replace_file(&catalog.join("catalog-state.json"), &serde_json::to_vec_pretty(&state)?)?;
    }
    if guide_has_media_dir {
        validate_media_directory(&paths.media_dir)?;
        let referenced: HashSet<&str> = current_parsed.media.iter().copied().collect();
        for entry in fs::read_dir(&paths.media_dir)? {
            let entry = entry?;
            let name = entry.file_name();
            let Some(name) = name.to_str() else {
                return Err("File estraneo nel pool media".into());
            };
            if !referenced.contains(name) {
                remove_publication_file(&entry.path())?;
            }
        }
        if fs::read_dir(&paths.media_dir)?.next().is_none() {
            remove_publication_directory(&paths.media_dir)?;
        }
    }
    Ok(())
}

fn remove_publication_file(path: &Path) -> Result<(), Box<dyn std::error::Error>> {
    checked_existing(path)?;
    #[cfg(not(windows))]
    { fs::remove_file(path)?; }
    #[cfg(windows)]
    {
        use std::os::windows::ffi::OsStrExt;
        use windows_sys::Win32::Storage::FileSystem::DeleteFileW;
        let name: Vec<u16> = path.as_os_str().encode_wide().chain(Some(0)).collect();
        if unsafe { DeleteFileW(name.as_ptr()) } == 0 {
            return Err(std::io::Error::last_os_error().into());
        }
    }
    Ok(())
}

fn remove_publication_directory(path: &Path) -> Result<(), Box<dyn std::error::Error>> {
    checked_existing(path)?;
    #[cfg(not(windows))]
    { fs::remove_dir(path)?; }
    #[cfg(windows)]
    {
        use std::os::windows::{fs::OpenOptionsExt, io::AsRawHandle};
        use windows_sys::Win32::Storage::FileSystem::*;
        let directory = fs::OpenOptions::new().access_mode(DELETE | FILE_READ_ATTRIBUTES)
            .custom_flags(FILE_FLAG_OPEN_REPARSE_POINT | FILE_FLAG_BACKUP_SEMANTICS).open(path)?;
        let mut info: FILE_ATTRIBUTE_TAG_INFO = unsafe { std::mem::zeroed() };
        if unsafe { GetFileInformationByHandleEx(directory.as_raw_handle(), FileAttributeTagInfo,
            &mut info as *mut _ as *mut _, std::mem::size_of_val(&info) as u32) } == 0 {
            return Err(std::io::Error::last_os_error().into());
        }
        if info.FileAttributes & FILE_ATTRIBUTE_DIRECTORY == 0
            || (info.FileAttributes & FILE_ATTRIBUTE_REPARSE_POINT != 0
                && !ready_cloud_path(info.FileAttributes, info.ReparseTag, true)) {
            return Err("Directory di pubblicazione non regolare".into());
        }
        let disposition = FILE_DISPOSITION_INFO_EX {
            Flags: FILE_DISPOSITION_FLAG_DELETE | FILE_DISPOSITION_FLAG_IGNORE_READONLY_ATTRIBUTE,
        };
        if unsafe { SetFileInformationByHandle(directory.as_raw_handle(), FileDispositionInfoEx,
            &disposition as *const _ as *const _, std::mem::size_of_val(&disposition) as u32) } == 0 {
            return Err(std::io::Error::last_os_error().into());
        }
    }
    Ok(())
}

fn discard_revision(revision: &Path, guide: &Path, new_guide: bool, created_media: &[String]) -> Result<(), Box<dyn std::error::Error>> {
    if revision.exists() {
        checked_existing(revision)?;
        fs::remove_dir_all(revision)?;
    }
    remove_created_pool_media(&guide.join("media"), created_media)?;
    if new_guide {
        if fs::symlink_metadata(guide.join("versions")).is_ok() {
            fs::remove_dir(guide.join("versions"))?;
        }
        if fs::symlink_metadata(guide).is_ok() {
            fs::remove_dir(guide)?;
        }
    }
    Ok(())
}

fn pending_file(path: &Path) -> Result<PathBuf, Box<dyn std::error::Error>> {
    Ok(path.with_file_name(format!(".runbook-{}.pending", path.file_name().ok_or("File mancante")?.to_string_lossy())))
}

fn rename_file(source: &Path, target: &Path) -> std::io::Result<()> {
    #[cfg(not(windows))]
    { fs::rename(source, target) }
    #[cfg(windows)]
    {
        use std::os::windows::{ffi::OsStrExt, fs::OpenOptionsExt, io::AsRawHandle};
        use windows_sys::Win32::Storage::FileSystem::*;
        let source_name: Vec<u16> = source.as_os_str().encode_wide().chain(Some(0)).collect();
        if unsafe { SetFileAttributesW(source_name.as_ptr(), FILE_ATTRIBUTE_NORMAL) } == 0 {
            return Err(std::io::Error::last_os_error());
        }
        let file = fs::OpenOptions::new().access_mode(DELETE).custom_flags(FILE_FLAG_OPEN_REPARSE_POINT).open(source)?;
        let name: Vec<u16> = target.as_os_str().encode_wide().collect();
        let size = std::mem::size_of::<FILE_RENAME_INFO>() + name.len() * 2;
        let mut storage = vec![0u64; size.div_ceil(8)];
        unsafe {
            let info = storage.as_mut_ptr().cast::<FILE_RENAME_INFO>();
            const FILE_RENAME_REPLACE_IF_EXISTS: u32 = 1;
            const FILE_RENAME_POSIX_SEMANTICS: u32 = 2;
            (*info).Anonymous.Flags = FILE_RENAME_REPLACE_IF_EXISTS | FILE_RENAME_POSIX_SEMANTICS;
            (*info).FileNameLength = (name.len() * 2) as u32;
            std::ptr::copy_nonoverlapping(name.as_ptr(), std::ptr::addr_of_mut!((*info).FileName).cast::<u16>(), name.len());
            if SetFileInformationByHandle(file.as_raw_handle(), FileRenameInfoEx, info.cast(), size as u32) == 0 {
                return Err(std::io::Error::last_os_error());
            }
        }
        Ok(())
    }
}

fn replace_file(path: &Path, bytes: &[u8]) -> Result<(), Box<dyn std::error::Error>> {
    let pending = pending_file(path)?;
    let mut claimed = false;
    let result = (|| -> Result<(), Box<dyn std::error::Error>> {
        let mut file = fs::OpenOptions::new().write(true).create_new(true).open(&pending)?;
        claimed = true;
        #[cfg(debug_assertions)]
        if (std::env::var_os("RUNBOOK_PUBLISHER_TEST_ABORT").as_deref() == Some(std::ffi::OsStr::new("pending"))
            && path.file_name() == Some(std::ffi::OsStr::new("index.html")))
            || (std::env::var_os("RUNBOOK_PUBLISHER_TEST_ABORT").as_deref() == Some(std::ffi::OsStr::new("cleanup-pending"))
            && path.file_name() == Some(std::ffi::OsStr::new("catalog-state.json"))) {
            file.write_all(&bytes[..bytes.len() / 2])?;
            file.sync_all()?;
            std::process::exit(134);
        }
        file.write_all(bytes)?;
        file.sync_all()?;
        drop(file);
        rename_file(&pending, path)?;
        Ok(())
    })();
    if claimed && result.is_err() && fs::symlink_metadata(&pending).is_ok() {
        checked_existing(&pending)?;
        fs::remove_file(pending)?;
    }
    result
}

#[cfg(test)]
mod adr0003_tests {
    use super::*;

    fn write_test_project(root: &Path, id: &str, revision: u32, title: &str) -> PathBuf {
        let dir = root.join(id);
        fs::create_dir_all(&dir).unwrap();
        let data = serde_json::json!({
            "schema_version": 1,
            "id": id,
            "revision": revision,
            "title": title,
            "tags": ["assistenza", "offline"],
            "authors": ["autore"],
            "maintainer": "manutentore",
            "steps": [{
                "id": "inizio",
                "title": "Prima di procedere",
                "blocks": [{
                    "type": "text",
                    "document": {
                        "type": "doc",
                        "content": [{
                            "type": "paragraph",
                            "content": [{"type": "text", "text": "Leggere le istruzioni."}]
                        }]
                    }
                }],
                "expected": "Istruzioni comprese."
            }]
        });
        fs::write(dir.join("progetto.json"), serde_json::to_vec(&data).unwrap()).unwrap();
        dir
    }

    fn normalize_eol(text: &str, ending: &str) -> Vec<u8> {
        text.replace("\r\n", "\n").replace('\n', ending).into_bytes()
    }

    #[test]
    fn legacy_five_entry_unthemed_to_themed_journal_resumes_and_migrates() {
        for ending in ["\n", "\r\n"] {
            let root = tempfile::tempdir().unwrap();
            let source = write_test_project(root.path(), "guida-a", 1, "Versione uno");
            let catalog = root.path().join("catalogo");
            publish_to_catalog(&source, &catalog).unwrap();
            let canonical_catalog = checked_existing(&catalog).unwrap();

            let before_state: CatalogState = serde_json::from_slice(
                &fs::read(canonical_catalog.join("catalog-state.json")).unwrap(),
            )
            .unwrap();
            let old_pointer = pointer("r1-v1").into_bytes();
            let old_index =
                sorted_catalog_html(&before_state, CatalogHtmlVariant::LegacyUnthemed).into_bytes();
            let old_state_bytes = serde_json::to_vec_pretty(&before_state).unwrap();
            let old_js = normalize_eol(include_str!("catalog.legacy.js"), ending);

            fs::write(canonical_catalog.join("index.html"), &old_index).unwrap();
            fs::write(canonical_catalog.join("catalog-state.json"), &old_state_bytes).unwrap();
            fs::write(canonical_catalog.join("catalog.js"), &old_js).unwrap();
            fs::remove_file(canonical_catalog.join("catalog.css")).unwrap();
            fs::remove_file(canonical_catalog.join("favicon.svg")).unwrap();

            write_test_project(root.path(), "guida-a", 2, "Versione due");
            let (_, prepared) = prepare(&source, true).unwrap();
            let version = "r2-v2".to_string();
            let revision_dir = canonical_catalog
                .join("guides/guida-a/versions")
                .join(&version);
            fs::create_dir(&revision_dir).unwrap();
            copy_artifacts(&revision_dir, &prepared.artifacts, false).unwrap();

            let mut after_state = before_state.clone();
            let guide = after_state.guides.get_mut("guida-a").unwrap();
            guide.title = "Versione due".into();
            guide.current = version.clone();
            guide.versions.push(version.clone());

            let new_pointer = pointer(&version).into_bytes();
            let new_index =
                sorted_catalog_html(&after_state, CatalogHtmlVariant::LegacyThemed).into_bytes();
            let new_state_bytes = serde_json::to_vec_pretty(&after_state).unwrap();
            let new_js = normalize_eol(include_str!("catalog.js"), ending);
            let new_css = normalize_eol(include_str!("reader.prebrand.css"), ending);

            let record = Operation {
                catalog: canonical_catalog.clone(),
                guide: "guida-a".into(),
                version: version.clone(),
                old: vec![
                    Some(old_pointer),
                    Some(old_index),
                    Some(old_state_bytes),
                    Some(old_js),
                    None,
                ],
                new: vec![
                    new_pointer.clone(),
                    new_index.clone(),
                    new_state_bytes.clone(),
                    new_js.clone(),
                    new_css.clone(),
                ],
                artifacts: prepared.artifacts,
                withdrawal: false,
                media: Vec::new(),
                created_media: Vec::new(),
            };
            assert_eq!(
                catalog_migration(&record),
                Some(CatalogMigration::LegacyUnthemedToThemed)
            );

            let journal = write_operation(&record).unwrap();
            fs::write(
                canonical_catalog.join("guides/guida-a/index.html"),
                &new_pointer,
            )
            .unwrap();

            recover_catalog(&canonical_catalog).unwrap();
            assert!(!journal.exists());
            assert_eq!(
                fs::read(canonical_catalog.join("guides/guida-a/index.html")).unwrap(),
                new_pointer
            );
            assert_eq!(fs::read(canonical_catalog.join("index.html")).unwrap(), new_index);
            assert_eq!(
                fs::read(canonical_catalog.join("catalog-state.json")).unwrap(),
                new_state_bytes
            );
            assert_eq!(fs::read(canonical_catalog.join("catalog.js")).unwrap(), new_js);
            assert_eq!(fs::read(canonical_catalog.join("catalog.css")).unwrap(), new_css);
            assert!(!canonical_catalog.join("favicon.svg").exists());

            cleanup_previous(&canonical_catalog, "guida-a", true).unwrap();
            assert!(!canonical_catalog.join("guides/guida-a/versions/r1-v1").exists());
            assert!(canonical_catalog.join("guides/guida-a/versions/r2-v2/index.html").is_file());

            publish_to_catalog(&source, &canonical_catalog).unwrap();
            assert_eq!(
                fs::read(canonical_catalog.join("favicon.svg")).unwrap(),
                include_bytes!("../../public/favicon.svg")
            );
            assert_eq!(
                fs::read(canonical_catalog.join("catalog.css")).unwrap(),
                include_bytes!("reader.css")
            );
        }
    }

    #[test]
    fn legacy_five_entry_journal_refuses_externally_modified_control_file() {
        let root = tempfile::tempdir().unwrap();
        let source = write_test_project(root.path(), "guida-a", 1, "Versione uno");
        let catalog = root.path().join("catalogo");
        publish_to_catalog(&source, &catalog).unwrap();
        let canonical_catalog = checked_existing(&catalog).unwrap();

        let before_state: CatalogState = serde_json::from_slice(
            &fs::read(canonical_catalog.join("catalog-state.json")).unwrap(),
        )
        .unwrap();
        let old_pointer = pointer("r1-v1").into_bytes();
        let old_index =
            sorted_catalog_html(&before_state, CatalogHtmlVariant::LegacyUnthemed).into_bytes();
        let old_state_bytes = serde_json::to_vec_pretty(&before_state).unwrap();
        let old_js = include_bytes!("catalog.legacy.js").to_vec();

        fs::write(canonical_catalog.join("index.html"), b"external modification").unwrap();
        fs::write(canonical_catalog.join("catalog-state.json"), &old_state_bytes).unwrap();
        fs::write(canonical_catalog.join("catalog.js"), &old_js).unwrap();
        fs::remove_file(canonical_catalog.join("catalog.css")).unwrap();
        fs::remove_file(canonical_catalog.join("favicon.svg")).unwrap();

        write_test_project(root.path(), "guida-a", 2, "Versione due");
        let (_, prepared) = prepare(&source, true).unwrap();
        let version = "r2-v2".to_string();
        let revision_dir = canonical_catalog
            .join("guides/guida-a/versions")
            .join(&version);
        fs::create_dir(&revision_dir).unwrap();
        copy_artifacts(&revision_dir, &prepared.artifacts, false).unwrap();

        let mut after_state = before_state.clone();
        let guide = after_state.guides.get_mut("guida-a").unwrap();
        guide.title = "Versione due".into();
        guide.current = version.clone();
        guide.versions.push(version.clone());

        let record = Operation {
            catalog: canonical_catalog.clone(),
            guide: "guida-a".into(),
            version: version.clone(),
            old: vec![
                Some(old_pointer),
                Some(old_index),
                Some(old_state_bytes),
                Some(old_js),
                None,
            ],
            new: vec![
                pointer(&version).into_bytes(),
                sorted_catalog_html(&after_state, CatalogHtmlVariant::LegacyThemed).into_bytes(),
                serde_json::to_vec_pretty(&after_state).unwrap(),
                include_bytes!("catalog.js").to_vec(),
                include_bytes!("reader.prebrand.css").to_vec(),
            ],
            artifacts: prepared.artifacts,
            withdrawal: false,
            media: Vec::new(),
            created_media: Vec::new(),
        };
        let journal = write_operation(&record).unwrap();
        let result = recover_catalog(&canonical_catalog);
        let _ = fs::remove_file(&journal);
        assert!(result.is_err());
        assert_eq!(
            fs::read(canonical_catalog.join("index.html")).unwrap(),
            b"external modification"
        );
    }

    #[test]
    fn cleanup_recognizes_previous_reader_snapshots_across_lf_and_crlf_and_rejects_mixed_pairs() {
        let valid_pairs = [
            (include_str!("reader.js"), include_str!("reader.prebrand.css")),
            (include_str!("reader.legacy.js"), include_str!("reader.legacy.css")),
            (include_str!("reader.theme.js"), include_str!("reader.theme.css")),
        ];
        for (script, style) in valid_pairs {
            for (js_eol, css_eol) in [("\n", "\n"), ("\r\n", "\r\n"), ("\n", "\r\n"), ("\r\n", "\n")] {
                let root = tempfile::tempdir().unwrap();
                let source = write_test_project(root.path(), "guida-a", 1, "Guida");
                let catalog = root.path().join("catalogo");
                publish_to_catalog(&source, &catalog).unwrap();
                publish_to_catalog(&source, &catalog).unwrap();

                let prior_dir = catalog.join("guides/guida-a/versions/r1-v1");
                let current_dir = catalog.join("guides/guida-a/versions/r1-v2");
                assert!(prior_dir.is_dir());
                assert!(current_dir.is_dir());

                fs::write(current_dir.join("reader.js"), normalize_eol(script, js_eol)).unwrap();
                fs::write(current_dir.join("reader.css"), normalize_eol(style, css_eol)).unwrap();

                cleanup_previous(&catalog, "guida-a", true).unwrap();
                assert!(!prior_dir.exists());
                assert!(current_dir.join("index.html").is_file());
            }
        }

        let invalid_pairs = [
            (include_str!("reader.legacy.js"), include_str!("reader.prebrand.css")),
            (include_str!("reader.theme.js"), include_str!("reader.prebrand.css")),
        ];
        for (script, style) in invalid_pairs {
            let root = tempfile::tempdir().unwrap();
            let source = write_test_project(root.path(), "guida-a", 1, "Guida");
            let catalog = root.path().join("catalogo");
            publish_to_catalog(&source, &catalog).unwrap();
            publish_to_catalog(&source, &catalog).unwrap();

            let prior_dir = catalog.join("guides/guida-a/versions/r1-v1");
            let current_dir = catalog.join("guides/guida-a/versions/r1-v2");
            fs::write(current_dir.join("reader.js"), normalize_eol(script, "\r\n")).unwrap();
            fs::write(current_dir.join("reader.css"), normalize_eol(style, "\n")).unwrap();

            assert!(cleanup_previous(&catalog, "guida-a", true).is_err());
            assert!(prior_dir.join("index.html").is_file());
        }
    }
}
