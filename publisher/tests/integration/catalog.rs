use runbook_publisher::{cleanup_previous, publish_to_catalog, recover_catalog};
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
fn catalogs_from_lf_and_crlf_builds_can_be_republished_and_cleaned() {
    for ending in ["\n", "\r\n"] {
        let root = TempDir::new().unwrap();
        let source = project(root.path(), "guida-a", "Guida portabile");
        let before = snapshot(&source);
        let catalog = root.path().join("catalogo");
        publish_to_catalog(&source, &catalog).unwrap();
        let current = current_guide(&catalog, "guida-a");
        for file in [catalog.join("catalog.js"), current.with_file_name("reader.js"), current.with_file_name("reader.css")] {
            let text = fs::read_to_string(&file).unwrap().replace("\r\n", "\n").replace('\n', ending);
            fs::write(file, text).unwrap();
        }
        cleanup_previous(&catalog, "guida-a", true).unwrap();
        publish_to_catalog(&source, &catalog).unwrap();
        cleanup_previous(&catalog, "guida-a", true).unwrap();
        assert!(current_guide(&catalog, "guida-a").is_file());
        assert_eq!(snapshot(&source), before);
        fs::write(catalog.join("catalog.js"), "alert('foreign script')").unwrap();
        let unrecognized = snapshot(&catalog);
        assert!(publish_to_catalog(&source, &catalog).is_err());
        assert_eq!(snapshot(&catalog), unrecognized);
    }
}

#[test]
fn earlier_readers_can_be_recovered_cleaned_and_republished() {
    for (ending, script, style) in [
        (include_str!("../../src/reader.legacy.js"), include_str!("../../src/reader.legacy.css")),
        (include_str!("../../src/reader.theme.js"), include_str!("../../src/reader.theme.css")),
    ].into_iter().flat_map(|(js, css)| ["\n", "\r\n"].map(|ending| (ending, js, css))) {
        let root = TempDir::new().unwrap();
        let source = project(root.path(), "guida-a", "Guida precedente al tema");
        let catalog = root.path().join("catalogo");
        publish_to_catalog(&source, &catalog).unwrap();
        let current = current_guide(&catalog, "guida-a");
        for (name, legacy) in [
            ("reader.js", script),
            ("reader.css", style),
        ] {
            fs::write(current.with_file_name(name), legacy.replace("\r\n", "\n").replace('\n', ending)).unwrap();
        }
        let before = snapshot(&catalog);
        recover_catalog(&catalog).unwrap();
        cleanup_previous(&catalog, "guida-a", true).unwrap();
        assert_eq!(snapshot(&catalog), before);
        publish_to_catalog(&source, &catalog).unwrap();
        assert_ne!(current_guide(&catalog, "guida-a"), current);
        assert_eq!(fs::read(current_guide(&catalog, "guida-a").with_file_name("reader.js")).unwrap(), include_bytes!("../../src/reader.js"));
        cleanup_previous(&catalog, "guida-a", true).unwrap();
        assert!(!current.exists());
    }
}

#[test]
fn reader_validation_rejects_mixed_pairs_and_modified_assets_without_writes() {
    let root = TempDir::new().unwrap();
    let source = project(root.path(), "guida-a", "Guida");
    let catalog = root.path().join("catalogo");
    publish_to_catalog(&source, &catalog).unwrap();
    let current = current_guide(&catalog, "guida-a");
    let new_js = include_str!("../../src/reader.js");
    let new_css = include_str!("../../src/reader.css");
    let old_js = include_str!("../../src/reader.legacy.js");
    let old_css = include_str!("../../src/reader.legacy.css");
    for (js, css) in [
        (include_str!("../../src/reader.theme.js").to_owned(), new_css.to_owned()),
        (new_js.to_owned(), include_str!("../../src/reader.theme.css").to_owned()),
        (old_js.to_owned(), new_css.to_owned()),
        (new_js.to_owned(), old_css.to_owned()),
        (format!("{new_js}\nalert('foreign')"), new_css.to_owned()),
        (format!("{old_js}\nalert('foreign')"), old_css.to_owned()),
        (new_js.to_owned(), format!("{new_css}\nbody {{ display: none; }}")),
        (old_js.to_owned(), format!("{old_css}\nbody {{ display: none; }}")),
    ] {
        fs::write(current.with_file_name("reader.js"), js).unwrap();
        fs::write(current.with_file_name("reader.css"), css).unwrap();
        let before = snapshot(&catalog);
        assert!(cleanup_previous(&catalog, "guida-a", true).is_err());
        assert!(publish_to_catalog(&source, &catalog).is_err());
        assert_eq!(snapshot(&catalog), before);
    }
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
fn cleanup_requires_consent_and_keeps_current_sources_and_foreign_files() {
    let root = TempDir::new().unwrap();
    let source = project(root.path(), "guida-a", "Guida");
    let catalog = root.path().join("catalogo");
    assert!(cleanup_previous(&catalog, "guida-a", true).is_err());
    publish_to_catalog(&source, &catalog).unwrap();
    let prior = current_guide(&catalog, "guida-a");
    publish_to_catalog(&source, &catalog).unwrap();
    let current = current_guide(&catalog, "guida-a");
    let before = snapshot(&source);
    cleanup_previous(&catalog, "guida-a", false).unwrap();
    assert!(prior.exists());
    let foreign = root.path().join("foreign");
    fs::write(&foreign, "private").unwrap();
    cleanup_previous(&catalog, "guida-a", true).unwrap();
    assert!(!prior.exists());
    assert!(current.exists());
    assert_eq!(fs::read_to_string(foreign).unwrap(), "private");
    assert_eq!(snapshot(&source), before);
    cleanup_previous(&catalog, "guida-a", true).unwrap();
    recover_catalog(&catalog).unwrap();
    publish_to_catalog(&source, &catalog).unwrap();
}

#[test]
fn recovery_preserves_unrecognized_control_temporary_file() {
    let root = TempDir::new().unwrap();
    let source = project(root.path(), "guida-a", "Guida");
    let catalog = root.path().join("catalogo");
    publish_to_catalog(&source, &catalog).unwrap();
    let foreign = catalog.join(".runbook-catalog-state.json.pending");
    fs::write(&foreign, "foreign work").unwrap();
    assert!(recover_catalog(&catalog).is_err());
    assert_eq!(fs::read_to_string(&foreign).unwrap(), "foreign work");
    assert!(current_guide(&catalog, "guida-a").exists());
}

#[test]
fn cleanup_refuses_to_remove_last_valid_prior_when_current_is_incomplete() {
    let root = TempDir::new().unwrap();
    let source = project(root.path(), "guida-a", "Guida");
    let catalog = root.path().join("catalogo");
    publish_to_catalog(&source, &catalog).unwrap();
    let prior = current_guide(&catalog, "guida-a");
    publish_to_catalog(&source, &catalog).unwrap();
    fs::write(current_guide(&catalog, "guida-a"), "truncated").unwrap();
    assert!(cleanup_previous(&catalog, "guida-a", true).is_err());
    assert!(prior.exists());
}

#[cfg(debug_assertions)]
#[test]
fn interrupted_copy_or_control_update_recovers_without_losing_the_last_valid_guide() {
    if let (Some(source), Some(catalog)) = (std::env::var_os("RUNBOOK_TEST_SOURCE"), std::env::var_os("RUNBOOK_TEST_CATALOG")) {
        let _ = publish_to_catalog(Path::new(&source), Path::new(&catalog));
        panic!("child publish should have been aborted");
    }
    for initial in [true, false] {
        for point in ["script", "copy", "truncated-copy", "pending", "controls"] {
            if point == "script" && !initial { continue; }
            let root = TempDir::new().unwrap();
            let source = project(root.path(), "guida-a", "Originale");
            let catalog = root.path().join("catalogo");
            let original = if initial { None } else {
                publish_to_catalog(&source, &catalog).unwrap();
                Some(current_guide(&catalog, "guida-a"))
            };
            update(&source, |data| {
                data["title"] = json!("Aggiornata");
                data["revision"] = json!(2);
                data["verification"]["revision"] = json!(2);
            });
            let updated = snapshot(&source);
            let child = std::process::Command::new(std::env::current_exe().unwrap())
                .arg("--exact")
                .arg("catalog::interrupted_copy_or_control_update_recovers_without_losing_the_last_valid_guide")
                .env("RUNBOOK_TEST_SOURCE", &source)
                .env("RUNBOOK_TEST_CATALOG", &catalog)
                .env("RUNBOOK_PUBLISHER_TEST_ABORT", point)
                .status().unwrap();
            assert!(!child.success());
            if initial && matches!(point, "script" | "copy" | "truncated-copy") {
                let script = catalog.join("catalog.js");
                let text = fs::read_to_string(&script).unwrap();
                let mut opposite = if text.contains("\r\n") { text.replace("\r\n", "\n") } else { text.replace('\n', "\r\n") };
                if point == "script" {
                    if let Some(crlf) = opposite.find("\r\n") { opposite.truncate(crlf + 1); }
                    fs::write(&script, "foreign work").unwrap();
                    assert!(recover_catalog(&catalog).is_err());
                    assert_eq!(fs::read_to_string(&script).unwrap(), "foreign work");
                }
                fs::write(script, opposite).unwrap();
            }
            if let Some(original) = &original {
                assert!(fs::read_to_string(original).unwrap().contains("Originale"));
            }
            recover_catalog(&catalog).unwrap();
            if point == "controls" || point == "pending" {
                assert!(fs::read_to_string(current_guide(&catalog, "guida-a")).unwrap().contains("Aggiornata"));
            } else {
                assert_eq!(catalog.exists(), !initial);
                if let Some(original) = original { assert_eq!(current_guide(&catalog, "guida-a"), original); }
                publish_to_catalog(&source, &catalog).unwrap();
                assert!(fs::read_to_string(current_guide(&catalog, "guida-a")).unwrap().contains("Aggiornata"));
            }
            assert_eq!(snapshot(&source), updated);
        }
    }
}

#[cfg(debug_assertions)]
#[test]
fn failed_first_publication_leaves_no_catalog_skeleton() {
    if let (Some(source), Some(catalog)) = (std::env::var_os("RUNBOOK_TEST_SOURCE"), std::env::var_os("RUNBOOK_TEST_CATALOG")) {
        assert!(publish_to_catalog(Path::new(&source), Path::new(&catalog)).is_err());
        return;
    }
    for boundary in ["copy", "controls"] {
        let root = TempDir::new().unwrap();
        let source = project(root.path(), "guida-a", "Guida");
        let catalog = root.path().join("catalogo");
        let before = snapshot(&source);
        let child = std::process::Command::new(std::env::current_exe().unwrap())
            .arg("--exact").arg("catalog::failed_first_publication_leaves_no_catalog_skeleton")
            .env("RUNBOOK_TEST_SOURCE", &source)
            .env("RUNBOOK_TEST_CATALOG", &catalog)
            .env("RUNBOOK_PUBLISHER_TEST_FAIL", boundary)
            .status().unwrap();
        assert!(child.success(), "failure boundary {boundary}");
        assert!(!catalog.exists(), "skeleton remained after {boundary}");
        recover_catalog(&catalog).unwrap();
        publish_to_catalog(&source, &catalog).unwrap();
        assert!(current_guide(&catalog, "guida-a").exists());
        assert_eq!(snapshot(&source), before);
    }
}

#[cfg(debug_assertions)]
#[test]
fn interrupted_cleanup_keeps_current_publishable_and_requires_new_consent() {
    if let Some(catalog) = std::env::var_os("RUNBOOK_TEST_CLEANUP") {
        let _ = cleanup_previous(Path::new(&catalog), "guida-a", true);
        panic!("child cleanup should have been aborted");
    }
    for point in ["cleanup", "cleanup-pending"] {
        let root = TempDir::new().unwrap();
        let source = project(root.path(), "guida-a", "Originale");
        let catalog = root.path().join("catalogo");
        publish_to_catalog(&source, &catalog).unwrap();
        let prior = current_guide(&catalog, "guida-a").parent().unwrap().to_owned();
        publish_to_catalog(&source, &catalog).unwrap();
        let child = std::process::Command::new(std::env::current_exe().unwrap())
            .arg("--exact")
            .arg("catalog::interrupted_cleanup_keeps_current_publishable_and_requires_new_consent")
            .env("RUNBOOK_TEST_CLEANUP", &catalog)
            .env("RUNBOOK_PUBLISHER_TEST_ABORT", point)
            .status().unwrap();
        assert!(!child.success());
        recover_catalog(&catalog).unwrap();
        let current = current_guide(&catalog, "guida-a");
        publish_to_catalog(&source, &catalog).unwrap();
        assert!(current.exists());
        assert_eq!(prior.exists(), point == "cleanup");
        cleanup_previous(&catalog, "guida-a", false).unwrap();
        assert_eq!(prior.exists(), point == "cleanup");
        cleanup_previous(&catalog, "guida-a", true).unwrap();
        assert!(!prior.exists());
    }
}

#[cfg(windows)]
#[test]
fn partial_cleanup_reports_failure_and_can_be_retried_after_unlock() {
    use std::os::windows::fs::OpenOptionsExt;
    let root = TempDir::new().unwrap();
    let source = project(root.path(), "guida-a", "Guida");
    let catalog = root.path().join("catalogo");
    publish_to_catalog(&source, &catalog).unwrap();
    let prior = current_guide(&catalog, "guida-a").parent().unwrap().to_owned();
    publish_to_catalog(&source, &catalog).unwrap();
    let current = current_guide(&catalog, "guida-a");
    let lock = fs::OpenOptions::new().read(true).share_mode(1)
        .open(prior.join("reader.js")).unwrap();
    assert!(cleanup_previous(&catalog, "guida-a", true).is_err());
    assert!(current.exists());
    drop(lock);
    publish_to_catalog(&source, &catalog).unwrap();
    let latest = current_guide(&catalog, "guida-a");
    cleanup_previous(&catalog, "guida-a", true).unwrap();
    assert!(!prior.exists());
    assert!(!current.exists());
    assert!(latest.exists());
}

#[test]
fn cleanup_rejects_malicious_paths_and_links_without_deletion() {
    let root = TempDir::new().unwrap();
    let source = project(root.path(), "guida-a", "Guida");
    let catalog = root.path().join("catalogo");
    publish_to_catalog(&source, &catalog).unwrap();
    publish_to_catalog(&source, &catalog).unwrap();
    assert!(cleanup_previous(&catalog, "../guida-a", true).is_err());
    let state = catalog.join("catalog-state.json");
    let original = fs::read(&state).unwrap();
    let mut tampered: Value = serde_json::from_slice(&original).unwrap();
    tampered["guides"]["guida-a"]["versions"][0] = json!("../../foreign");
    fs::write(&state, serde_json::to_vec(&tampered).unwrap()).unwrap();
    assert!(cleanup_previous(&catalog, "guida-a", true).is_err());
    fs::write(&state, original).unwrap();
    #[cfg(unix)] {
        use std::os::unix::fs::symlink;
        let old = catalog.join("guides/guida-a/versions/r1-v1/reader.js");
        fs::remove_file(&old).unwrap();
        symlink(source.join("progetto.json"), &old).unwrap();
        assert!(cleanup_previous(&catalog, "guida-a", true).is_err());
        assert!(source.join("progetto.json").exists());
    }
}

#[cfg(windows)]
#[test]
fn cleanup_rejects_junctions_and_preserves_foreign_files() {
    let root = TempDir::new().unwrap();
    let source = project(root.path(), "guida-a", "Guida");
    let catalog = root.path().join("catalogo");
    publish_to_catalog(&source, &catalog).unwrap();
    let prior = current_guide(&catalog, "guida-a").parent().unwrap().to_owned();
    publish_to_catalog(&source, &catalog).unwrap();
    let foreign = root.path().join("foreign");
    fs::create_dir(&foreign).unwrap();
    fs::write(foreign.join("private.txt"), "do not delete").unwrap();
    let resources = prior.join("risorse");
    let output = std::process::Command::new("cmd")
        .args(["/C", "mklink", "/J"])
        .arg(resources.to_str().unwrap().replace('/', "\\"))
        .arg(foreign.to_str().unwrap().replace('/', "\\"))
        .output().unwrap();
    assert!(output.status.success(), "{}", String::from_utf8_lossy(&output.stderr));
    let before = snapshot(&catalog);
    let sources = snapshot(&source);
    assert!(cleanup_previous(&catalog, "guida-a", true).is_err());
    assert_eq!(snapshot(&catalog), before);
    assert_eq!(snapshot(&source), sources);
    assert_eq!(fs::read_to_string(foreign.join("private.txt")).unwrap(), "do not delete");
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
    assert!(!html.contains("type=\"checkbox\""));
    assert!(!html.contains("Risultato atteso"));
    let sample_version = current_guide(&catalog, "offline-sample");
    assert!(crate::support::published_video_paths(sample_version.parent().unwrap())[0].is_file());
    assert_eq!(snapshot(&fixtures), before);
}

fn catalog_guide_ids(catalog: &Path) -> Vec<String> {
    let html = fs::read_to_string(catalog.join("index.html")).unwrap();
    html.split("href=\"guides/")
        .skip(1)
        .map(|part| part.split("/index.html\"").next().unwrap().to_string())
        .collect()
}

#[test]
fn catalog_lists_guides_alphabetically_by_title_with_italian_accents_and_tie_breakers() {
    let root = TempDir::new().unwrap();
    let catalog = root.path().join("catalogo");
    let cases = [
        ("guida-a", "Zebra"),
        ("guida-b", "guida 2"),
        ("guida-c", "Guida 10"),
        ("guida-d", "È ora"),
        ("guida-e", "esempio"),
        ("guida-f", "Àncora"),
        ("guida-g", "albero"),
        ("guida-h", "backup"),
        ("guida-i", "Backup"),
        ("guida-j", "Backup"),
    ];
    for (id, title) in cases {
        let source = project(root.path(), id, title);
        publish_to_catalog(&source, &catalog).unwrap();
    }
    assert_eq!(
        catalog_guide_ids(&catalog),
        vec![
            "guida-g",
            "guida-f",
            "guida-i",
            "guida-j",
            "guida-h",
            "guida-d",
            "guida-e",
            "guida-c",
            "guida-b",
            "guida-a",
        ]
    );
}

fn legacy_id_ordered_index(guides: &[(&str, &str, &[&str])]) -> String {
    let mut html = String::from("<!doctype html><html lang=\"it\"><head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width, initial-scale=1\"><meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; script-src 'self'; style-src 'self'; base-uri 'none'; connect-src 'none'\"><title>Catalogo</title></head><body><h1>Catalogo</h1><label>Cerca per titolo o tag <input type=\"search\" id=\"search\"></label><ul id=\"guides\">");
    for (id, title, tags) in guides {
        html.push_str(&format!(
            "<li data-title=\"{title}\" data-tags=\"{}\"><a href=\"guides/{id}/index.html\">{title}</a></li>",
            tags.join(" ")
        ));
    }
    html.push_str("</ul><script src=\"catalog.js\" defer></script></body></html>");
    html
}

#[test]
fn legacy_id_ordered_catalog_can_be_recovered_cleaned_republished_and_migrated() {
    let root = TempDir::new().unwrap();
    let catalog = root.path().join("catalogo");
    let a = project(root.path(), "guida-a", "Zebra");
    let b = project(root.path(), "guida-b", "Alfa");
    publish_to_catalog(&a, &catalog).unwrap();
    publish_to_catalog(&a, &catalog).unwrap();
    publish_to_catalog(&b, &catalog).unwrap();
    let legacy = legacy_id_ordered_index(&[
        ("guida-a", "Zebra", &["assistenza", "offline"]),
        ("guida-b", "Alfa", &["assistenza", "offline"]),
    ]);
    fs::write(catalog.join("index.html"), &legacy).unwrap();
    fs::write(catalog.join("catalog.js"), include_bytes!("../../src/catalog.legacy.js")).unwrap();
    fs::remove_file(catalog.join("catalog.css")).unwrap();
    fs::remove_file(catalog.join("favicon.svg")).unwrap();
    assert_eq!(catalog_guide_ids(&catalog), vec!["guida-a", "guida-b"]);

    recover_catalog(&catalog).unwrap();
    cleanup_previous(&catalog, "guida-a", true).unwrap();
    assert_eq!(catalog_guide_ids(&catalog), vec!["guida-a", "guida-b"]);

    let c = project(root.path(), "guida-c", "Beta");
    publish_to_catalog(&c, &catalog).unwrap();
    assert_eq!(catalog_guide_ids(&catalog), vec!["guida-b", "guida-c", "guida-a"]);

    fs::write(catalog.join("index.html"), "<!doctype html><html><body>tampered</body></html>").unwrap();
    let tampered = snapshot(&catalog);
    assert!(cleanup_previous(&catalog, "guida-a", true).is_err());
    assert!(publish_to_catalog(&c, &catalog).is_err());
    assert_eq!(snapshot(&catalog), tampered);
}

#[test]
fn published_catalog_links_stylesheet_and_validates_theme_assets() {
    let root = TempDir::new().unwrap();
    let source = project(root.path(), "guida-a", "Guida");
    let catalog = root.path().join("catalogo");
    publish_to_catalog(&source, &catalog).unwrap();
    let html = fs::read_to_string(catalog.join("index.html")).unwrap();
    assert!(html.contains("<link rel=\"stylesheet\" href=\"catalog.css\">"));
    assert_eq!(fs::read(catalog.join("catalog.css")).unwrap(), include_bytes!("../../src/reader.css"));
    assert_eq!(fs::read(catalog.join("catalog.js")).unwrap(), include_bytes!("../../src/catalog.js"));

    let valid = snapshot(&catalog);
    for (script, style) in [
        (include_str!("../../src/catalog.legacy.js").to_owned(), Some(include_str!("../../src/reader.css").to_owned())),
        (include_str!("../../src/catalog.js").to_owned(), None),
        (include_str!("../../src/catalog.js").to_owned(), Some(format!("{}\nbody {{ display: none; }}", include_str!("../../src/reader.css")))),
        (format!("{}\nalert('foreign')", include_str!("../../src/catalog.js")), Some(include_str!("../../src/reader.css").to_owned())),
    ] {
        fs::write(catalog.join("catalog.js"), script).unwrap();
        match style {
            Some(css) => fs::write(catalog.join("catalog.css"), css).unwrap(),
            None => { let _ = fs::remove_file(catalog.join("catalog.css")); }
        }
        let invalid = snapshot(&catalog);
        assert!(publish_to_catalog(&source, &catalog).is_err());
        assert_eq!(snapshot(&catalog), invalid);
    }
    fs::write(catalog.join("catalog.js"), &valid[Path::new("catalog.js")]).unwrap();
    fs::write(catalog.join("catalog.css"), &valid[Path::new("catalog.css")]).unwrap();

    let unthemed = legacy_id_ordered_index(&[("guida-a", "Guida", &["assistenza", "offline"])]);
    fs::write(catalog.join("index.html"), &unthemed).unwrap();
    let mixed_unthemed_html = snapshot(&catalog);
    assert!(publish_to_catalog(&source, &catalog).is_err());
    assert_eq!(snapshot(&catalog), mixed_unthemed_html);

    fs::write(catalog.join("index.html"), &valid[Path::new("index.html")]).unwrap();
    fs::write(catalog.join("catalog.js"), include_bytes!("../../src/catalog.legacy.js")).unwrap();
    fs::remove_file(catalog.join("catalog.css")).unwrap();
    let mixed_themed_html = snapshot(&catalog);
    assert!(publish_to_catalog(&source, &catalog).is_err());
    assert_eq!(snapshot(&catalog), mixed_themed_html);

    fs::write(catalog.join("catalog.js"), &valid[Path::new("catalog.js")]).unwrap();
    fs::write(catalog.join("catalog.css"), &valid[Path::new("catalog.css")]).unwrap();
    publish_to_catalog(&source, &catalog).unwrap();
}

#[test]
fn legacy_unthemed_catalog_recovers_cleans_and_migrates_on_publish() {
    for ending in ["\n", "\r\n"] {
        let root = TempDir::new().unwrap();
        let catalog = root.path().join("catalogo");
        let a = project(root.path(), "guida-a", "Alfa");
        publish_to_catalog(&a, &catalog).unwrap();
        publish_to_catalog(&a, &catalog).unwrap();
        let legacy_html = legacy_id_ordered_index(&[("guida-a", "Alfa", &["assistenza", "offline"])]);
        fs::write(catalog.join("index.html"), &legacy_html).unwrap();
        fs::write(
            catalog.join("catalog.js"),
            include_str!("../../src/catalog.legacy.js").replace("\r\n", "\n").replace('\n', ending),
        ).unwrap();
        fs::remove_file(catalog.join("catalog.css")).unwrap();
        fs::remove_file(catalog.join("favicon.svg")).unwrap();

        recover_catalog(&catalog).unwrap();
        cleanup_previous(&catalog, "guida-a", true).unwrap();
        assert!(!catalog.join("catalog.css").exists());

        let b = project(root.path(), "guida-b", "Beta");
        publish_to_catalog(&b, &catalog).unwrap();
        let migrated_html = fs::read_to_string(catalog.join("index.html")).unwrap();
        assert!(migrated_html.contains("<link rel=\"stylesheet\" href=\"catalog.css\">"));
        assert_eq!(fs::read(catalog.join("catalog.css")).unwrap(), include_bytes!("../../src/reader.css"));
        assert_eq!(fs::read(catalog.join("catalog.js")).unwrap(), include_bytes!("../../src/catalog.js"));
    }
}

#[test]
fn published_catalog_emits_adaptive_favicon_inline_logo_and_migrates_prebrand_catalog() {
    let root = TempDir::new().unwrap();
    let catalog = root.path().join("catalogo");
    let a = project(root.path(), "guida-a", "Alfa");
    publish_to_catalog(&a, &catalog).unwrap();

    let html = fs::read_to_string(catalog.join("index.html")).unwrap();
    assert!(html.contains("img-src 'self'"));
    assert!(html.contains("<link rel=\"icon\" type=\"image/svg+xml\" href=\"favicon.svg\">"));
    assert!(html.contains("class=\"brand-mark\""));
    assert!(html.contains("aria-hidden=\"true\""));
    assert!(html.contains("M6 6 H38 L50 18 V58 H6 Z"));
    assert_eq!(
        fs::read(catalog.join("favicon.svg")).unwrap(),
        include_bytes!("../../../public/favicon.svg")
    );

    fs::write(catalog.join("favicon.svg"), b"<svg>tampered</svg>").unwrap();
    let tampered = snapshot(&catalog);
    assert!(publish_to_catalog(&a, &catalog).is_err());
    assert_eq!(snapshot(&catalog), tampered);

    let prebrand_html = "<!doctype html><html lang=\"it\"><head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width, initial-scale=1\"><meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; script-src 'self'; style-src 'self'; base-uri 'none'; connect-src 'none'\"><link rel=\"stylesheet\" href=\"catalog.css\"><title>Catalogo</title></head><body><h1>Catalogo</h1><label>Cerca per titolo o tag <input type=\"search\" id=\"search\"></label><ul id=\"guides\"><li data-title=\"Alfa\" data-tags=\"assistenza offline\"><a href=\"guides/guida-a/index.html\">Alfa</a></li></ul><script src=\"catalog.js\" defer></script></body></html>";
    let current_a = current_guide(&catalog, "guida-a");
    fs::write(current_a.with_file_name("reader.css"), include_bytes!("../../src/reader.prebrand.css")).unwrap();
    fs::write(catalog.join("index.html"), prebrand_html).unwrap();
    fs::remove_file(catalog.join("favicon.svg")).unwrap();
    fs::write(catalog.join("catalog.css"), include_bytes!("../../src/reader.prebrand.css")).unwrap();

    recover_catalog(&catalog).unwrap();
    cleanup_previous(&catalog, "guida-a", true).unwrap();
    let b = project(root.path(), "guida-b", "Beta");
    publish_to_catalog(&b, &catalog).unwrap();

    let migrated = fs::read_to_string(catalog.join("index.html")).unwrap();
    assert!(migrated.contains("<link rel=\"icon\" type=\"image/svg+xml\" href=\"favicon.svg\">"));
    assert!(migrated.contains("class=\"brand-mark\""));
    assert_eq!(
        fs::read(catalog.join("catalog.css")).unwrap(),
        include_bytes!("../../src/reader.css")
    );
    assert_eq!(
        fs::read(catalog.join("favicon.svg")).unwrap(),
        include_bytes!("../../../public/favicon.svg")
    );
}
