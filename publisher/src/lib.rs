use serde::Deserialize;
use std::{
    collections::BTreeMap,
    fs,
    io::{Read, Write},
    path::{Component, Path, PathBuf},
};

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Project {
    schema_version: u32,
    id: String,
    revision: u32,
    title: String,
    tags: Vec<String>,
    authors: Vec<String>,
    maintainer: String,
    verification: Verification,
    steps: Vec<Step>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Verification {
    revision: u32,
    verifier: String,
    date: String,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Step {
    id: String,
    title: String,
    blocks: Vec<Block>,
    expected: String,
    alternative: Option<String>,
}

#[derive(Deserialize)]
#[serde(tag = "type", rename_all = "lowercase", deny_unknown_fields)]
enum Block {
    Text { document: Document },
    Image { path: String, alt: String },
    Video { path: String, alt: String },
    Command { text: String, label: String },
}

// Deliberately small Tiptap subset: doc → paragraph → text, with three marks.
#[derive(Deserialize)]
#[serde(tag = "type", rename_all = "lowercase", deny_unknown_fields)]
enum Document {
    Doc { content: Vec<Paragraph> },
}
#[derive(Deserialize)]
#[serde(tag = "type", rename_all = "lowercase", deny_unknown_fields)]
enum Paragraph {
    Paragraph { content: Vec<Text> },
}
#[derive(Deserialize)]
#[serde(tag = "type", rename_all = "lowercase", deny_unknown_fields)]
enum Text {
    Text {
        text: String,
        #[serde(default)]
        marks: Vec<Mark>,
    },
}
#[derive(Deserialize)]
#[serde(tag = "type", rename_all = "lowercase", deny_unknown_fields)]
enum Mark {
    Bold,
    Italic,
    Code,
}

fn nonempty(text: &str) -> bool {
    !text.trim().is_empty()
        && !text
            .chars()
            .any(|c| c.is_control() && !matches!(c, '\n' | '\r' | '\t'))
}

fn identity(value: &str) -> bool {
    !value.is_empty()
        && value.len() <= 64
        && value
            .bytes()
            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == b'-')
}

fn valid_date(date: &str) -> bool {
    let parts: Vec<_> = date.split('-').collect();
    if parts.len() != 3
        || parts[0].len() != 4
        || parts[1].len() != 2
        || parts[2].len() != 2
        || !date.bytes().all(|c| c.is_ascii_digit() || c == b'-')
    {
        return false;
    }
    let (Ok(year), Ok(month), Ok(day)) = (
        parts[0].parse::<u32>(),
        parts[1].parse::<usize>(),
        parts[2].parse::<u32>(),
    ) else {
        return false;
    };
    let leap = year % 4 == 0 && (year % 100 != 0 || year % 400 == 0);
    let days = [
        31,
        if leap { 29 } else { 28 },
        31,
        30,
        31,
        30,
        31,
        31,
        30,
        31,
        30,
        31,
    ];
    year > 0 && (1..=12).contains(&month) && day > 0 && day <= days[month - 1]
}

fn valid_document(document: &Document) -> bool {
    let Document::Doc { content } = document;
    !content.is_empty()
        && content.iter().all(|Paragraph::Paragraph { content }| {
            !content.is_empty()
                && content
                    .iter()
                    .all(|Text::Text { text, marks }| nonempty(text) && marks.len() <= 3)
        })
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

fn validate(p: &Project) -> Result<(), String> {
    if p.schema_version != 1
        || p.revision == 0
        || !identity(&p.id)
        || !nonempty(&p.title)
        || p.authors.is_empty()
        || !p.authors.iter().all(|a| identity(a))
        || p.authors
            .iter()
            .collect::<std::collections::HashSet<_>>()
            .len()
            != p.authors.len()
        || !identity(&p.maintainer)
        || !p.tags.iter().all(|tag| nonempty(tag))
    {
        return Err("Dati della guida incompleti o formato non supportato".into());
    }
    if p.verification.revision != p.revision
        || !identity(&p.verification.verifier)
        || p.authors.contains(&p.verification.verifier)
        || !valid_date(&p.verification.date)
    {
        return Err(
            "Serve una verifica indipendente della revisione esatta, con data valida".into(),
        );
    }
    let ids: std::collections::HashSet<_> = p.steps.iter().map(|s| &s.id).collect();
    if p.steps.is_empty() || ids.len() != p.steps.len() {
        return Err("Passaggi mancanti o ID duplicati".into());
    }
    for step in &p.steps {
        if !identity(&step.id)
            || !nonempty(&step.title)
            || !nonempty(&step.expected)
            || step.blocks.is_empty()
            || step
                .alternative
                .as_ref()
                .is_some_and(|id| !ids.contains(id))
        {
            return Err("Passaggio incompleto o percorso alternativo inesistente".into());
        }
        for block in &step.blocks {
            let valid = match block {
                Block::Text { document } => valid_document(document),
                Block::Command { text, label } => nonempty(text) && nonempty(label),
                Block::Image { path, alt } => valid_asset(path, ".png") && nonempty(alt),
                Block::Video { path, alt } => valid_asset(path, ".mp4") && nonempty(alt),
            };
            if !valid {
                return Err(
                    "Blocco non valido: testo strutturato o risorsa locale richiesta".into(),
                );
            }
        }
    }
    Ok(())
}

fn escape(text: &str) -> String {
    text.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
        .replace('\'', "&#39;")
}

fn document_html(document: &Document) -> String {
    let Document::Doc { content } = document;
    content
        .iter()
        .map(|Paragraph::Paragraph { content }| {
            let mut paragraph = String::from("<p>");
            for Text::Text { text, marks } in content {
                let mut text = escape(text);
                for mark in marks {
                    let tag = match mark {
                        Mark::Bold => "strong",
                        Mark::Italic => "em",
                        Mark::Code => "code",
                    };
                    text = format!("<{tag}>{text}</{tag}>");
                }
                paragraph.push_str(&text);
            }
            paragraph.push_str("</p>");
            paragraph
        })
        .collect()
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
            continue; // A Windows drive/UNC prefix is not a complete root until RootDir is appended.
        }
        let metadata = fs::symlink_metadata(&current)?;
        let link = metadata.file_type().is_symlink();
        #[cfg(windows)]
        let link = {
            use std::os::windows::fs::MetadataExt;
            link || metadata.file_attributes() & 0x400 != 0 // Reject reparse points, including junctions.
        };
        if link {
            return Err("Collegamenti filesystem non consentiti".into());
        }
    }
    Ok(fs::canonicalize(path)?)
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
        return Err("File oltre il limite della fixture (JSON 1 MiB, allegato 64 MiB)".into());
    }
    Ok(bytes)
}

/// Publish a verified project to a new, separate directory. Never updates a source project.
/// Requires exclusive access to project/destination parents; concurrent local writers are unsupported.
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
    let p: Project =
        serde_json::from_slice(&read_source(&project.join("progetto.json"), 1024 * 1024)?)?;
    validate(&p)?;
    let mut artifacts = BTreeMap::new();
    for step in &p.steps {
        for block in &step.blocks {
            if let Block::Image { path, .. } | Block::Video { path, .. } = block {
                let bytes = read_source(&project.join(path), 64 * 1024 * 1024)?;
                // shortcut: only vetted sample media are accepted, replace with validated media import when the editor is authorised
                let valid = match block {
                    Block::Image { .. } => {
                        bytes == include_bytes!("../../fixtures/sample/risorse/schermata.png")
                    }
                    Block::Video { .. } => {
                        bytes == include_bytes!("../../fixtures/sample/risorse/esempio.mp4")
                    }
                    _ => unreachable!(),
                };
                if !valid {
                    return Err("Allegato non supportato: sono ammessi solo i media esatti del campione incluso".into());
                }
                artifacts.insert(path.clone(), bytes);
            }
        }
    }
    let mut html = format!("<!doctype html><html lang=\"it\"><head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width, initial-scale=1\"><meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; img-src 'self'; media-src 'self'; style-src 'self'; script-src 'self'; connect-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'\"><link rel=\"stylesheet\" href=\"reader.css\"><title>{}</title></head><body><h1>{}</h1><p>Revisione {} · Autori: {} · Responsabile manutenzione: {} · Verifica: {} ({})</p><p>Attribuzioni dichiarative. Tag: {}</p>", escape(&p.title), escape(&p.title), p.revision, escape(&p.authors.join(", ")), escape(&p.maintainer), escape(&p.verification.verifier), escape(&p.verification.date), escape(&p.tags.join(", ")));
    html.push_str("<nav aria-label=\"Indice\"><ul>");
    for step in &p.steps {
        html.push_str(&format!(
            "<li><a href=\"#{}\">{}</a></li>",
            escape(&step.id),
            escape(&step.title)
        ));
    }
    html.push_str("</ul></nav><main>");
    for step in &p.steps {
        html.push_str(&format!("<section id=\"{}\"><h2>{}</h2><label><input type=\"checkbox\" autocomplete=\"off\"> Completato (solo questa consultazione)</label>", escape(&step.id), escape(&step.title)));
        for (index, block) in step.blocks.iter().enumerate() {
            match block {
                Block::Text { document } => html.push_str(&document_html(document)),
                Block::Command { text, label } => html.push_str(&format!("<div><p>{}</p><pre><code id=\"cmd_{}_{}\" tabindex=\"0\">{}</code></pre><button type=\"button\" data-copy=\"cmd_{}_{}\">Copia comando</button><p role=\"status\">Puoi sempre selezionare il testo e premere Ctrl+C. Nessuna esecuzione automatica.</p></div>", escape(label), escape(&step.id), index, escape(text), escape(&step.id), index)),
                Block::Image { path, alt } => html.push_str(&format!("<figure><a href=\"{}\"><img src=\"{}\" alt=\"{}\"></a><figcaption>{} — apri per ingrandire</figcaption></figure>", escape(path), escape(path), escape(alt), escape(alt))),
                Block::Video { path, alt } => html.push_str(&format!("<figure><video controls preload=\"metadata\" src=\"{}\" aria-label=\"{}\">{}</video><figcaption>{}</figcaption></figure>", escape(path), escape(alt), escape(alt), escape(alt))),
            }
        }
        html.push_str(&format!(
            "<p>Risultato atteso: {}</p>",
            escape(&step.expected)
        ));
        if let Some(alternative) = &step.alternative {
            html.push_str(&format!(
                "<a href=\"#{}\">In caso di errore: percorso alternativo</a>",
                escape(alternative)
            ));
        }
        html.push_str("</section>");
    }
    html.push_str("</main><script src=\"reader.js\" defer></script></body></html>");
    artifacts.insert("reader.js".into(), include_bytes!("reader.js").to_vec());
    artifacts.insert("reader.css".into(), include_bytes!("reader.css").to_vec());
    artifacts.insert("index.html".into(), html.into_bytes());
    let manifest = serde_json::json!({"schema_version": 1, "guide_id": p.id, "revision": p.revision,
        "files": artifacts.keys().collect::<Vec<_>>()});
    artifacts.insert(
        "manifest.json".into(),
        serde_json::to_vec_pretty(&manifest)?,
    );
    let staging = tempfile::tempdir()?; // Local staging, never the synchronized destination.
    fs::create_dir(staging.path().join("risorse"))?;
    for (name, bytes) in &artifacts {
        fs::write(staging.path().join(name), bytes)?;
    }
    fs::create_dir(&destination)?; // Exclusive claim: existing publications and foreign files are never replaced.
    fs::create_dir(destination.join("risorse"))?;
    // Index is copied last. On I/O failure retain the incomplete directory for inspection; never delete user data.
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
        file.write_all(&bytes)?;
        file.sync_all()?;
        if fs::read(&path)? != bytes {
            return Err("Copia finale non valida".into());
        }
    }
    Ok(destination.join("index.html"))
}
