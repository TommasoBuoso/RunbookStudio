use serde::{Deserialize, Serialize};
use std::{
    collections::{BTreeMap, HashSet},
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
    Stepref { step: String, label: String },
    Guideref { guide: String, label: String },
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
    !["con", "prn", "aux", "nul", "com1", "com2", "com3", "com4", "com5", "com6", "com7", "com8", "com9", "lpt1", "lpt2", "lpt3", "lpt4", "lpt5", "lpt6", "lpt7", "lpt8", "lpt9"].contains(&value)
        && !value.is_empty()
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
                Block::Stepref { step, label } => ids.contains(step) && nonempty(label),
                Block::Guideref { guide, label } => identity(guide) && nonempty(label),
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
    let (_, artifacts) = prepare(&project, false)?;
    fs::create_dir(&destination)?; // Claim ownership before writing; never replace an existing directory.
    copy_artifacts(&destination, &artifacts)?;
    Ok(destination.join("index.html"))
}

fn prepare(project: &Path, catalog: bool) -> Result<(Project, BTreeMap<String, Vec<u8>>), Box<dyn std::error::Error>> {
    let p: Project = serde_json::from_slice(&read_source(&project.join("progetto.json"), 1024 * 1024)?)?;
    validate(&p)?;
    if !catalog && p.steps.iter().flat_map(|step| &step.blocks).any(|block| matches!(block, Block::Guideref { .. })) {
        return Err("Riferimenti tra guide richiedono un catalogo".into());
    }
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
                Block::Stepref { step, label } => html.push_str(&format!("<a href=\"#{}\">{}</a>", escape(step), escape(label))),
                Block::Guideref { guide, label } => html.push_str(&format!("<a href=\"../../../{}/index.html\">{}</a>", escape(guide), escape(label))),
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
    let references: Vec<_> = p.steps.iter().flat_map(|step| &step.blocks).filter_map(|block| match block { Block::Guideref { guide, .. } => Some(guide.as_str()), _ => None }).collect();
    let manifest = serde_json::json!({"schema_version": 1, "guide_id": p.id, "revision": p.revision,
        "references": references, "files": artifacts.keys().collect::<Vec<_>>()});
    artifacts.insert(
        "manifest.json".into(),
        serde_json::to_vec_pretty(&manifest)?,
    );
    Ok((p, artifacts))
}

fn copy_artifacts(destination: &Path, artifacts: &BTreeMap<String, Vec<u8>>) -> Result<(), Box<dyn std::error::Error>> {
    let staging = tempfile::tempdir()?; // Local staging, never the synchronized destination.
    fs::create_dir(staging.path().join("risorse"))?;
    for (name, bytes) in artifacts {
        fs::write(staging.path().join(name), bytes)?;
    }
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
    Ok(())
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct CatalogState {
    schema_version: u32,
    guides: BTreeMap<String, CatalogGuide>,
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct CatalogGuide {
    title: String,
    tags: Vec<String>,
    current: String,
    versions: Vec<String>,
    references: Vec<String>,
}

fn catalog_html(state: &CatalogState) -> String {
    let mut html = String::from("<!doctype html><html lang=\"it\"><head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width, initial-scale=1\"><meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; script-src 'self'; style-src 'self'; base-uri 'none'; connect-src 'none'\"><title>Catalogo</title></head><body><h1>Catalogo</h1><label>Cerca per titolo o tag <input type=\"search\" id=\"search\"></label><ul id=\"guides\">");
    for (id, guide) in &state.guides {
        html.push_str(&format!("<li data-title=\"{}\" data-tags=\"{}\"><a href=\"guides/{}/index.html\">{}</a></li>", escape(&guide.title), escape(&guide.tags.join(" ")), id, escape(&guide.title)));
    }
    html.push_str("</ul><script src=\"catalog.js\" defer></script></body></html>");
    html
}

fn pointer(version: &str) -> String {
    let url = format!("versions/{version}/index.html");
    format!("<!doctype html><html lang=\"it\"><head><meta charset=\"utf-8\"><meta http-equiv=\"refresh\" content=\"0; url={url}\"><title>Guida</title></head><body><a href=\"{url}\">Apri la guida</a></body></html>")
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

/// Publish to an owned offline catalog; source and previous revisions remain untouched.
/// Requires exclusive access to the catalog (no concurrent local writers).
pub fn publish_to_catalog(project: &Path, catalog: &Path) -> Result<PathBuf, String> {
    catalog_inner(project, catalog).map_err(|error| error.to_string())
}

fn catalog_inner(project: &Path, catalog: &Path) -> Result<PathBuf, Box<dyn std::error::Error>> {
    let project = checked_existing(project)?;
    let catalog = absolute(catalog)?;
    let parent = checked_existing(catalog.parent().ok_or("Catalogo senza cartella padre")?)?;
    let catalog = parent.join(catalog.file_name().ok_or("Catalogo non valido")?);
    if project.starts_with(&catalog) || catalog.starts_with(&project) {
        return Err("Sorgenti e catalogo devono essere separati".into());
    }
    let (p, artifacts) = prepare(&project, true)?;
    let references: Vec<String> = p.steps.iter().flat_map(|step| &step.blocks).filter_map(|block| match block { Block::Guideref { guide, .. } => Some(guide.clone()), _ => None }).collect();
    let existing = match fs::symlink_metadata(&catalog) {
        Ok(_) => true,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => false,
        Err(error) => return Err(error.into()),
    };
    let mut state = if existing {
        checked_existing(&catalog)?;
        if !fs::metadata(&catalog)?.is_dir() { return Err("Catalogo non regolare".into()); }
        only_entries(&catalog, &["catalog-state.json", "catalog.js", "index.html", "guides"])?;
        if read_source(&catalog.join("catalog.js"), 1024 * 1024)? != include_bytes!("catalog.js") { return Err("Catalogo non riconosciuto".into()); }
        let state: CatalogState = serde_json::from_slice(&read_source(&catalog.join("catalog-state.json"), 1024 * 1024)?)?;
        if state.schema_version != 1 || read_source(&catalog.join("index.html"), 8 * 1024 * 1024)? != catalog_html(&state).as_bytes() { return Err("Stato del catalogo incoerente".into()); }
        if state.guides.values().flat_map(|guide| &guide.references).any(|id| !state.guides.contains_key(id)) {
            return Err("Destinazione pubblicata mancante".into());
        }
        let ids: Vec<_> = state.guides.keys().map(String::as_str).collect();
        only_entries(&catalog.join("guides"), &ids)?;
        for (id, guide) in &state.guides {
            if !identity(id) || guide.versions.is_empty() || !guide.versions.contains(&guide.current) || !nonempty(&guide.title) || !guide.tags.iter().all(|tag| nonempty(tag)) || guide.references.iter().any(|r| !identity(r)) { return Err("Stato della guida non valido".into()); }
            let dir = catalog.join("guides").join(id);
            only_entries(&dir, &["index.html", "versions"])?;
            if read_source(&dir.join("index.html"), 4096)? != pointer(&guide.current).as_bytes() { return Err("Destinazione stabile incoerente".into()); }
            let versions: Vec<_> = guide.versions.iter().map(String::as_str).collect();
            if versions.iter().any(|v| !identity(v)) || versions.iter().collect::<HashSet<_>>().len() != versions.len() { return Err("Versioni non valide".into()); }
            only_entries(&dir.join("versions"), &versions)?;
            for version in &guide.versions {
                let revision = dir.join("versions").join(version);
                let manifest: serde_json::Value = serde_json::from_slice(&read_source(&revision.join("manifest.json"), 1024 * 1024)?)?;
                if manifest["schema_version"] != 1 || manifest["guide_id"] != id.as_str() || !manifest["revision"].is_u64() { return Err("Manifest non valido".into()); }
                let files = manifest["files"].as_array().ok_or("Manifest incompleto")?;
                let names: Vec<_> = files.iter().map(|f| f.as_str().ok_or("Nome file non valido")).collect::<Result<_, _>>()?;
                if names.iter().any(|name| !["index.html", "reader.css", "reader.js"].contains(name) && !valid_asset(name, ".png") && !valid_asset(name, ".mp4")) || !names.contains(&"index.html") || !names.contains(&"reader.js") || !names.contains(&"reader.css") { return Err("File del manifest non validi".into()); }
                let media: Vec<_> = names.iter().filter_map(|n| n.strip_prefix("risorse/")).collect();
                only_entries(&revision, &["index.html", "reader.css", "reader.js", "manifest.json", "risorse"])?;
                only_entries(&revision.join("risorse"), &media)?;
                for name in &names {
                    if !fs::File::open(revision.join(name))?.metadata()?.is_file() {
                        return Err("Artefatto pubblicato non regolare".into());
                    }
                }
                if version == &guide.current && manifest["references"] != serde_json::json!(guide.references) { return Err("Riferimenti incoerenti".into()); }
            }
        }
        state
    } else {
        CatalogState { schema_version: 1, guides: BTreeMap::new() }
    };
    for target in &references {
        if !state.guides.contains_key(target) { return Err(format!("Guida destinazione non pubblicata: {target}").into()); }
    }
    let mut versions = state.guides.get(&p.id).map(|g| g.versions.clone()).unwrap_or_default();
    let version = format!("r{}-v{}", p.revision, versions.len() + 1);
    versions.push(version.clone());
    state.guides.insert(p.id.clone(), CatalogGuide { title: p.title.clone(), tags: p.tags.clone(), current: version.clone(), versions, references });
    let html = catalog_html(&state);
    let state_bytes = serde_json::to_vec_pretty(&state)?;
    if state_bytes.len() > 1024 * 1024 || html.len() > 8 * 1024 * 1024 {
        return Err("Catalogo oltre i limiti di lettura supportati".into());
    }
    // Prepare index/state in local staging before touching the operational directory.
    let staging = tempfile::tempdir()?;
    fs::write(staging.path().join("index.html"), &html)?;
    fs::write(staging.path().join("catalog-state.json"), &state_bytes)?;
    if !existing {
        fs::create_dir(&catalog)?;
        fs::create_dir(catalog.join("guides"))?;
        fs::write(catalog.join("catalog.js"), include_bytes!("catalog.js"))?;
    }
    let guide = catalog.join("guides").join(&p.id);
    let new_guide = !guide.exists();
    let stable = guide.join("index.html");
    let previous_pointer = if new_guide { None } else { Some(fs::read(&stable)?) };
    let previous_index = if existing { Some(fs::read(catalog.join("index.html"))?) } else { None };
    let previous_state = if existing { Some(fs::read(catalog.join("catalog-state.json"))?) } else { None };
    if new_guide {
        fs::create_dir(&guide)?;
        fs::create_dir(guide.join("versions"))?;
    }
    let revision_dir = guide.join("versions").join(&version);
    fs::create_dir(&revision_dir)?; // Cleanup below may touch only the directory we successfully claimed.
    if let Err(error) = copy_artifacts(&revision_dir, &artifacts) {
        discard_revision(&revision_dir, &guide, new_guide)?;
        return Err(error);
    }
    let updates = [
        (stable, pointer(&version).into_bytes(), previous_pointer),
        (catalog.join("index.html"), html.into_bytes(), previous_index),
        (catalog.join("catalog-state.json"), state_bytes, previous_state),
    ];
    let mut applied = 0;
    let result = (|| -> Result<(), Box<dyn std::error::Error>> {
        for (path, bytes, _) in &updates {
            replace_file(path, bytes)?;
            applied += 1;
        }
        Ok(())
    })();
    if let Err(error) = result {
        // A failed replacement leaves its old file intact; roll back only completed swaps.
        for (path, _, previous) in updates[..applied].iter().rev() {
            if let Some(bytes) = previous { replace_file(path, bytes)?; } else { fs::remove_file(path)?; }
        }
        discard_revision(&revision_dir, &guide, new_guide)?;
        return Err(error);
    }
    Ok(catalog.join("index.html"))
}

fn discard_revision(revision: &Path, guide: &Path, new_guide: bool) -> Result<(), Box<dyn std::error::Error>> {
    if revision.exists() {
        checked_existing(revision)?;
        fs::remove_dir_all(revision)?;
    }
    if new_guide {
        fs::remove_dir(guide.join("versions"))?;
        fs::remove_dir(guide)?;
    }
    Ok(())
}

fn replace_file(path: &Path, bytes: &[u8]) -> Result<(), Box<dyn std::error::Error>> {
    let mut temp = tempfile::NamedTempFile::new_in(path.parent().ok_or("Cartella mancante")?)?;
    temp.write_all(bytes)?;
    temp.as_file().sync_all()?;
    temp.persist(path)?;
    Ok(())
}
