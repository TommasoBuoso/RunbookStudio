use runbook_publisher::publish_to_catalog;
use serde_json::{json, Value};
use std::{fs, path::{Path, PathBuf}};
use tempfile::TempDir;

fn project(root: &Path, id: &str, title: &str) -> PathBuf {
    let path = root.join(id);
    fs::create_dir(&path).unwrap();
    let data = json!({
        "schema_version": 1, "id": id, "revision": 1, "title": title,
        "tags": ["assistenza", "offline"], "authors": ["autore"], "maintainer": "manutentore",
        "verification": {"revision": 1, "verifier": "collega", "date": "2026-06-01"},
        "steps": [{"id": "inizio", "title": "Prima di procedere",
            "blocks": [{"type": "text", "document": {"type": "doc", "content": [
                {"type": "paragraph", "content": [{"type": "text", "text": "Leggere le istruzioni."}]}]}}],
            "expected": "Istruzioni comprese."}]
    });
    fs::write(path.join("progetto.json"), serde_json::to_vec(&data).unwrap()).unwrap();
    path
}

fn current_guide(catalog: &Path, id: &str) -> PathBuf {
    let stable = catalog.join("guides").join(id);
    let html = fs::read_to_string(stable.join("index.html")).unwrap();
    let target = html.split("href=\"").nth(1).unwrap().split('"').next().unwrap();
    assert!(target.starts_with("versions/"));
    assert!(!target.contains('#'));
    stable.join(target)
}

fn snapshot(root: &Path) -> std::collections::BTreeMap<PathBuf, Vec<u8>> {
    let mut files = std::collections::BTreeMap::new();
    for entry in fs::read_dir(root).unwrap() {
        let path = entry.unwrap().path();
        let name = path.file_name().unwrap();
        if path.is_dir() {
            for (child, bytes) in snapshot(&path) {
                files.insert(Path::new(name).join(child), bytes);
            }
        } else {
            files.insert(PathBuf::from(name), fs::read(&path).unwrap());
        }
    }
    files
}

fn update(project: &Path, change: impl FnOnce(&mut Value)) {
    let file = project.join("progetto.json");
    let mut data: Value = serde_json::from_slice(&fs::read(&file).unwrap()).unwrap();
    change(&mut data);
    fs::write(file, serde_json::to_vec(&data).unwrap()).unwrap();
}

#[test]
fn catalog_embeds_searchable_current_guides_and_escapes_untrusted_text() {
    let root = TempDir::new().unwrap();
    let source = project(root.path(), "guida-b", "Controllare <rete> & cartella");
    let before = fs::read(source.join("progetto.json")).unwrap();
    let catalog = root.path().join("catalogo");
    let index = publish_to_catalog(&source, &catalog).unwrap();
    assert_eq!(index, fs::canonicalize(catalog.join("index.html")).unwrap());
    let html = fs::read_to_string(index).unwrap();
    assert!(html.contains("Controllare &lt;rete&gt; &amp; cartella"));
    assert!(html.contains("assistenza"));
    assert!(html.contains("offline"));
    assert!(html.contains("guides/guida-b/index.html"));
    assert!(html.contains("type=\"search\""));
    assert!(!html.contains("<rete>"));
    assert!(!html.contains("fetch("));
    assert_eq!(fs::read(source.join("progetto.json")).unwrap(), before);
}

#[test]
fn published_catalog_script_filters_title_tags_and_clears_search_offline() {
    let root = TempDir::new().unwrap();
    let a = project(root.path(), "guida-a", "Controllare <rete> & cartella");
    let b = project(root.path(), "guida-b", "Preparare cartella");
    let catalog = root.path().join("catalogo");
    publish_to_catalog(&a, &catalog).unwrap();
    publish_to_catalog(&b, &catalog).unwrap();
    let output = std::process::Command::new("bun")
        .arg(Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/catalog-search.mjs"))
        .arg(&catalog)
        .arg(current_guide(&catalog, "guida-a").parent().unwrap())
        .output()
        .expect("Bun is required to exercise the published catalog script");
    assert!(output.status.success(), "{}", String::from_utf8_lossy(&output.stderr));
}

#[test]
fn stable_cross_guide_reference_reaches_new_publication_without_republishing_caller() {
    let root = TempDir::new().unwrap();
    let b = project(root.path(), "guida-b", "Destinazione originale");
    let a = project(root.path(), "guida-a", "Guida chiamante");
    update(&a, |data| {
        data["steps"][0]["blocks"].as_array_mut().unwrap().extend([
            json!({"type": "guideref", "guide": "guida-b", "label": "Aprire B dall’inizio"}),
            json!({"type": "stepref", "step": "inizio", "label": "Rileggere questo passaggio"})
        ]);
    });
    let source_a = snapshot(&a);
    let catalog = root.path().join("catalogo");
    publish_to_catalog(&b, &catalog).unwrap();
    publish_to_catalog(&a, &catalog).unwrap();
    let a_path = current_guide(&catalog, "guida-a");
    let a_html = fs::read_to_string(&a_path).unwrap();
    assert!(a_html.contains("href=\"#inizio\""));
    let b_link = a_html.split("href=\"").map(|part| part.split('"').next().unwrap())
        .find(|link| link.ends_with("guida-b/index.html")).unwrap();
    assert!(!b_link.contains('#'));
    assert_eq!(fs::canonicalize(a_path.parent().unwrap().join(b_link)).unwrap(),
        fs::canonicalize(catalog.join("guides/guida-b/index.html")).unwrap());
    let first_b = current_guide(&catalog, "guida-b");
    let old_b = fs::read(&first_b).unwrap();
    let caller = snapshot(&catalog.join("guides/guida-a"));
    update(&b, |data| {
        data["revision"] = json!(2);
        data["verification"]["revision"] = json!(2);
        data["title"] = json!("Destinazione aggiornata");
    });
    let source_b = snapshot(&b);
    publish_to_catalog(&b, &catalog).unwrap();
    let second_b = current_guide(&catalog, "guida-b");
    assert_ne!(first_b, second_b);
    assert!(fs::read_to_string(second_b).unwrap().contains("Destinazione aggiornata"));
    assert_eq!(snapshot(&catalog.join("guides/guida-a")), caller);
    assert_eq!(fs::read(first_b).unwrap(), old_b);
    let index = fs::read_to_string(catalog.join("index.html")).unwrap();
    assert!(index.contains("Destinazione aggiornata"));
    assert!(!index.contains("Destinazione originale"));
    assert!(!index.contains("versions/"));
    assert_eq!(snapshot(&a), source_a);
    assert_eq!(snapshot(&b), source_b);
    let moved = root.path().join("catalogo-spostato");
    fs::rename(&catalog, &moved).unwrap();
    assert!(current_guide(&moved, "guida-a").is_file());
    assert!(current_guide(&moved, "guida-b").is_file());
}

#[test]
fn republishing_the_same_revision_preserves_prior_versions_and_refuses_foreign_paths() {
    let root = TempDir::new().unwrap();
    let source = project(root.path(), "guida-a", "Guida");
    let catalog = root.path().join("catalogo");
    publish_to_catalog(&source, &catalog).unwrap();
    let first = current_guide(&catalog, "guida-a");
    let prior = snapshot(first.parent().unwrap());
    publish_to_catalog(&source, &catalog).unwrap();
    assert_ne!(current_guide(&catalog, "guida-a"), first);
    assert_eq!(snapshot(first.parent().unwrap()), prior);
    let foreign = catalog.join("guides/guida-a/versions/r1-v3");
    fs::create_dir(&foreign).unwrap();
    fs::write(foreign.join("index.html"), "non cancellare").unwrap();
    let before = snapshot(&catalog);
    assert!(publish_to_catalog(&source, &catalog).is_err());
    assert_eq!(snapshot(&catalog), before);
}

#[test]
fn invalid_references_preserve_sources_and_all_existing_catalog_files() {
    for block in [
        json!({"type": "stepref", "step": "mancante", "label": "Errore"}),
        json!({"type": "guideref", "guide": "mancante", "label": "Errore"}),
        json!({"type": "guideref", "guide": "../guida-b", "label": "Errore"}),
        json!({"type": "guideref", "guide": "guida-b#inizio", "label": "Errore"}),
        json!({"type": "guideref", "guide": "https://example.com", "label": "Errore"}),
        json!({"type": "guideref", "guide": "guida-b", "label": ""}),
    ] {
        let root = TempDir::new().unwrap();
        let b = project(root.path(), "guida-b", "Destinazione");
        let a = project(root.path(), "guida-a", "Guida chiamante");
        let catalog = root.path().join("catalogo");
        publish_to_catalog(&b, &catalog).unwrap();
        publish_to_catalog(&a, &catalog).unwrap();
        let before = snapshot(&catalog);
        update(&a, |data| {
            data["revision"] = json!(2);
            data["verification"]["revision"] = json!(2);
            data["steps"][0]["blocks"].as_array_mut().unwrap().push(block.clone());
        });
        let sources = snapshot(&a);
        assert!(publish_to_catalog(&a, &catalog).is_err(), "Accepted {block}");
        assert_eq!(snapshot(&catalog), before);
        assert_eq!(snapshot(&a), sources);
    }
}

#[test]
fn a_missing_published_destination_cannot_be_used_or_damage_remaining_publications() {
    let root = TempDir::new().unwrap();
    let b = project(root.path(), "guida-b", "Destinazione");
    let a = project(root.path(), "guida-a", "Guida chiamante");
    let catalog = root.path().join("catalogo");
    publish_to_catalog(&b, &catalog).unwrap();
    let b_html = current_guide(&catalog, "guida-b");
    fs::remove_file(&b_html).unwrap();
    update(&a, |data| data["steps"][0]["blocks"].as_array_mut().unwrap().push(
        json!({"type": "guideref", "guide": "guida-b", "label": "Aprire B"})
    ));
    let before = snapshot(&catalog);
    assert!(publish_to_catalog(&a, &catalog).is_err());
    assert_eq!(snapshot(&catalog), before);
    fs::create_dir(&b_html).unwrap();
    let before = snapshot(&catalog);
    assert!(publish_to_catalog(&a, &catalog).is_err());
    assert_eq!(snapshot(&catalog), before);
}

#[cfg(windows)]
#[test]
fn locked_control_files_preserve_catalog_and_allow_retry_after_unlock() {
    use std::os::windows::fs::OpenOptionsExt;
    for locked in ["guides/guida-a/index.html", "index.html", "catalog-state.json"] {
        let root = TempDir::new().unwrap();
        let a = project(root.path(), "guida-a", "Guida originale");
        let catalog = root.path().join("catalogo");
        publish_to_catalog(&a, &catalog).unwrap();
        let before = snapshot(&catalog);
        update(&a, |data| {
            data["revision"] = json!(2);
            data["verification"]["revision"] = json!(2);
            data["title"] = json!("Guida aggiornata");
        });
        let sources = snapshot(&a);
        // Allow reads/writes, deny replacement while the handle is open.
        let lock = fs::OpenOptions::new().read(true).share_mode(3)
            .open(catalog.join(locked)).unwrap();
        assert!(publish_to_catalog(&a, &catalog).is_err(), "Accepted locked {locked}");
        assert_eq!(snapshot(&catalog), before, "Changed catalog with locked {locked}");
        assert_eq!(snapshot(&a), sources);
        drop(lock);
        publish_to_catalog(&a, &catalog).unwrap();
        assert!(fs::read_to_string(current_guide(&catalog, "guida-a")).unwrap().contains("Guida aggiornata"));
    }
}

#[test]
fn oversized_catalog_state_is_rejected_before_creating_an_unreadable_catalog() {
    let root = TempDir::new().unwrap();
    let source = project(root.path(), "guida-a", "Guida");
    update(&source, |data| data["tags"] = json!(vec!["tag"; 100_000]));
    assert!(fs::metadata(source.join("progetto.json")).unwrap().len() < 1024 * 1024);
    let catalog = root.path().join("catalogo");
    let before = snapshot(&source);
    let error = publish_to_catalog(&source, &catalog).unwrap_err();
    assert!(error.contains("limiti di lettura"), "{error}");
    assert!(!catalog.exists());
    assert_eq!(snapshot(&source), before);
}

#[test]
fn catalog_cannot_overwrite_foreign_files_or_publish_into_sources() {
    let root = TempDir::new().unwrap();
    let a = project(root.path(), "guida-a", "Guida");
    let foreign = root.path().join("estranea");
    fs::create_dir(&foreign).unwrap();
    fs::write(foreign.join("index.html"), "file estraneo").unwrap();
    let before = snapshot(&foreign);
    assert!(publish_to_catalog(&a, &foreign).is_err());
    assert_eq!(snapshot(&foreign), before);
    let sources = snapshot(&a);
    assert!(publish_to_catalog(&a, &a.join("pubblicato")).is_err());
    assert_eq!(snapshot(&a), sources);
}

#[test]
fn shipped_samples_publish_as_a_complete_catalog_without_source_changes() {
    let root = TempDir::new().unwrap();
    let fixtures = Path::new(env!("CARGO_MANIFEST_DIR")).parent().unwrap().join("fixtures");
    let before = snapshot(&fixtures);
    let catalog = root.path().join("catalogo");
    publish_to_catalog(&fixtures.join("sample"), &catalog).unwrap();
    publish_to_catalog(&fixtures.join("linked-sample"), &catalog).unwrap();
    let html = fs::read_to_string(current_guide(&catalog, "cartella-completa")).unwrap();
    assert!(html.contains("href=\"#consulta\""));
    assert!(html.contains("offline-sample/index.html"));
    assert!(html.contains("type=\"checkbox\""));
    assert!(current_guide(&catalog, "offline-sample").parent().unwrap().join("risorse/esempio.mp4").is_file());
    assert_eq!(snapshot(&fixtures), before);
}
