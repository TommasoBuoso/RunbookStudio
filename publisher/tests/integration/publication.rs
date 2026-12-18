use crate::support;
use runbook_publisher::publish;
use serde_json::{json, Value};
use std::{
    fs,
    path::{Path, PathBuf},
};
use tempfile::TempDir;

fn project_copy(root: &Path) -> PathBuf {
    let project = root.join("project");
    fs::create_dir_all(project.join("risorse")).unwrap();
    for path in [
        "progetto.json",
        "risorse/schermata.png",
        "risorse/esempio.mp4",
    ] {
        fs::copy(fixture().join(path), project.join(path)).unwrap();
    }
    project
}

#[test]
fn incomplete_incoherent_and_active_content_never_produces_a_publication() {
    let cases = [
        ("/schema_version", json!(4)),
        ("/revision", json!(0)),
        ("/maintainer", json!("")),
        ("/authors", json!([])),
        ("/title", json!("  ")),
        ("/steps", json!([])),
        (
            "/steps/0/blocks/0/document",
            json!({"type":"html","html":"<script>alert(1)</script>"}),
        ),
        (
            "/steps/0/blocks/0/document/content/0/content/0/marks",
            json!([{"type":"link","attrs":{"href":"javascript:alert(1)"}}]),
        ),
        ("/steps/0/blocks/1/path", json!("../outside.png")),
        ("/steps/0/blocks/1/path", json!("/tmp/outside.png")),
        ("/steps/0/blocks/1/path", json!("risorse/../../outside.png")),
        ("/steps/0/blocks/1/path", json!("C:\\outside.png")),
        ("/steps/0/blocks/1/path", json!("risorse\\outside.png")),
        ("/steps/0/blocks/1/path", json!("https://example.com/a.png")),
        ("/steps/0/blocks/1/path", json!("risorse/evil.svg")),
        (
            "/steps/0/blocks/1/path",
            json!("risorse/schermata.png:payload"),
        ),
        ("/steps/0/blocks/1/alt", json!("Descrizione\u{0007}vietata")),
    ];
    for (pointer, replacement) in cases {
        let root = TempDir::new().unwrap();
        let project = project_copy(root.path());
        let mut data: Value =
            serde_json::from_slice(&fs::read(project.join("progetto.json")).unwrap()).unwrap();
        *data.pointer_mut(pointer).unwrap() = replacement.clone();
        let source = serde_json::to_vec(&data).unwrap();
        fs::write(project.join("progetto.json"), &source).unwrap();
        let destination = root.path().join("published");
        assert!(
            publish(&project, &destination).is_err(),
            "Accepted {pointer}: {replacement}"
        );
        assert!(
            !destination.exists(),
            "Rejected input left a publication: {pointer}"
        );
        assert_eq!(fs::read(project.join("progetto.json")).unwrap(), source);
    }
}

#[test]
fn person_names_allow_capitals_and_spaces() {
    let root = TempDir::new().unwrap();
    let project = project_copy(root.path());
    let mut data: Value = serde_json::from_slice(
        &fs::read(project.join("progetto.json")).unwrap()
    ).unwrap();
    data["authors"] = json!(["Mario Rossi"]);
    data["maintainer"] = json!("Anna Bianchi");
    fs::write(project.join("progetto.json"), serde_json::to_vec(&data).unwrap()).unwrap();
    let path = publish(&project, &root.path().join("published")).unwrap();
    let html = fs::read_to_string(path).unwrap();
    for name in ["Mario Rossi", "Anna Bianchi", "Pubblicata: "] {
        assert!(html.contains(name));
    }
}

#[test]
fn person_names_reject_duplicates_and_control_characters() {
    for (pointer, replacement) in [
        ("/authors", json!(["Mario Rossi", " mario  ROSSI "])),
        ("/authors", json!(["Mario\nRossi"])),
        ("/maintainer", json!("Anna\tBianchi")),
    ] {
        let root = TempDir::new().unwrap();
        let project = project_copy(root.path());
        let mut data: Value = serde_json::from_slice(
            &fs::read(project.join("progetto.json")).unwrap()
        ).unwrap();
        data["authors"] = json!(["Mario Rossi"]);
        data["maintainer"] = json!("Anna Bianchi");
        *data.pointer_mut(pointer).unwrap() = replacement.clone();
        fs::write(project.join("progetto.json"), serde_json::to_vec(&data).unwrap()).unwrap();
        assert!(publish(&project, &root.path().join("published")).is_err(), "{pointer}: {replacement}");
    }
}

#[test]
fn incomplete_steps_and_invalid_ids_do_not_block_publication() {
    for (pointer, replacement, warnings) in [
        ("/steps/0/title", json!("  "), 0),
        ("/steps/0/blocks", json!([]), 0),
        ("/steps/0/alternative", json!("missing"), 0),
        ("/steps/0/alternative", json!("Missing <target>"), 0),
        ("/steps/0/id", json!("Invalid <id>"), 1),
        ("/steps/0/id", json!(""), 1),
        ("/steps/1/id", json!("leggi"), 1),
    ] {
        let root = TempDir::new().unwrap();
        let project = project_copy(root.path());
        let mut data: Value = serde_json::from_slice(
            &fs::read(project.join("progetto.json")).unwrap()
        ).unwrap();
        *data.pointer_mut(pointer).unwrap() = replacement;
        let p = serde_json::from_value(data.clone()).unwrap();
        assert_eq!(runbook_publisher::publication_warnings(&p).len(), warnings, "{pointer}");
        fs::write(project.join("progetto.json"), serde_json::to_vec(&data).unwrap()).unwrap();
        let path = publish(&project, &root.path().join("published"))
            .unwrap_or_else(|e| panic!("{pointer}: {e}"));
        let html = fs::read_to_string(path).unwrap();
        assert!(!html.contains("<id>"));
        assert!(!html.contains("<target>"));
    }
}

#[test]
fn missing_or_disguised_media_does_not_leave_a_successful_publication() {
    for content in [None, Some(b"<svg onload='alert(1)'>".as_slice())] {
        let root = TempDir::new().unwrap();
        let project = project_copy(root.path());
        let image = project.join("risorse/schermata.png");
        if let Some(bytes) = content {
            fs::write(&image, bytes).unwrap();
        } else {
            fs::remove_file(&image).unwrap();
        }
        let source = fs::read(project.join("progetto.json")).unwrap();
        let destination = root.path().join("published");
        assert!(publish(&project, &destination).is_err());
        assert!(!destination.exists());
        assert_eq!(fs::read(project.join("progetto.json")).unwrap(), source);
    }
}

#[test]
fn truncated_png_and_mp4_headers_are_not_publishable_media() {
    let rejected = [
        ("risorse/schermata.png", b"\x89PNG\r\n\x1a\n".as_slice()),
        (
            "risorse/esempio.mp4",
            b"\x00\x00\x00\x0cftypisom".as_slice(),
        ),
    ]
    .map(|(name, bytes)| {
        let root = TempDir::new().unwrap();
        let project = project_copy(root.path());
        fs::write(project.join(name), bytes).unwrap();
        let destination = root.path().join("published");
        let result = publish(&project, &destination);
        assert_eq!(fs::read(project.join(name)).unwrap(), bytes);
        if let Err(error) = &result {
            assert!(error.contains(if name.ends_with(".png") { "PNG" } else { "MP4" }), "{error}");
            assert!(!destination.exists());
        }
        result.is_err()
    });
    assert_eq!(rejected, [true, true]);
}

#[cfg(target_os = "linux")]
#[test]
fn late_filesystem_failure_preserves_sources_and_previous_publication() {
    let root = TempDir::new().unwrap();
    let project = project_copy(root.path());
    let sources = [
        "progetto.json",
        "risorse/schermata.png",
        "risorse/esempio.mp4",
    ]
    .map(|name| (name, fs::read(project.join(name)).unwrap()));
    let previous = root.path().join("previous");
    publish(&project, &previous).unwrap();
    let artifacts = [
        "index.html",
        "reader.js",
        "reader.css",
        "manifest.json",
        "risorse/immagine-0-1.png",
        "risorse/esempio.mp4",
    ]
    .map(|name| (name, fs::read(previous.join(name)).unwrap()));
    let mut parent = root.path().to_owned();
    while parent.as_os_str().as_encoded_bytes().len() < 3900 {
        parent.push("p".repeat(100));
        fs::create_dir(&parent).unwrap();
    }
    let destination =
        parent.join("d".repeat(4090 - parent.as_os_str().as_encoded_bytes().len() - 1));
    let error = publish(&project, &destination).unwrap_err();
    assert!(error.contains("os error 36"), "{error}");
    assert!(destination.is_dir());
    assert_eq!(fs::read_dir(&destination).unwrap().count(), 0);
    for (name, before) in sources {
        assert_eq!(
            fs::read(project.join(name)).unwrap(),
            before,
            "Source changed: {name}"
        );
    }
    for (name, before) in artifacts {
        assert_eq!(
            fs::read(previous.join(name)).unwrap(),
            before,
            "Previous publication changed: {name}"
        );
    }
}

#[test]
fn source_and_existing_or_foreign_destinations_are_never_overwritten() {
    let root = TempDir::new().unwrap();
    let project = project_copy(root.path());
    let source = fs::read(project.join("progetto.json")).unwrap();
    let destination = root.path().join("published");
    publish(&project, &destination).unwrap();
    let previous = fs::read(destination.join("index.html")).unwrap();
    for target in [
        &destination,
        &project,
        &project.join("published"),
        &project.join("../project/child"),
    ] {
        assert!(
            publish(&project, target).is_err(),
            "Accepted {}",
            target.display()
        );
    }
    assert_eq!(fs::read(destination.join("index.html")).unwrap(), previous);
    assert_eq!(fs::read(project.join("progetto.json")).unwrap(), source);
    assert!(!project.join("published").exists());
    let file = root.path().join("foreign");
    fs::write(&file, "unrelated work").unwrap();
    assert!(publish(&project, &file).is_err());
    assert_eq!(fs::read_to_string(file).unwrap(), "unrelated work");
}

#[cfg(unix)]
#[test]
fn symlinks_cannot_read_foreign_files_or_redirect_publication() {
    use std::os::unix::fs::symlink;
    for attack in [
        "asset",
        "asset-directory",
        "json",
        "project",
        "output-parent",
        "output",
        "dangling-output",
    ] {
        let root = TempDir::new().unwrap();
        let project = project_copy(root.path());
        let foreign = root.path().join("foreign");
        fs::create_dir(&foreign).unwrap();
        fs::write(foreign.join("untouched"), "private").unwrap();
        let mut source = project.clone();
        let mut destination = root.path().join("published");
        match attack {
            "asset" => {
                fs::remove_file(project.join("risorse/schermata.png")).unwrap();
                symlink(
                    fixture().join("risorse/schermata.png"),
                    project.join("risorse/schermata.png"),
                )
                .unwrap();
            }
            "asset-directory" => {
                fs::rename(project.join("risorse"), project.join("originals")).unwrap();
                symlink(project.join("originals"), project.join("risorse")).unwrap();
            }
            "json" => {
                fs::remove_file(project.join("progetto.json")).unwrap();
                symlink(
                    fixture().join("progetto.json"),
                    project.join("progetto.json"),
                )
                .unwrap();
            }
            "project" => {
                source = root.path().join("alias");
                symlink(&project, &source).unwrap();
            }
            "output-parent" => {
                symlink(&foreign, root.path().join("alias")).unwrap();
                destination = root.path().join("alias/published");
            }
            "output" => symlink(&foreign, &destination).unwrap(),
            "dangling-output" => symlink(root.path().join("missing"), &destination).unwrap(),
            _ => unreachable!(),
        }
        assert!(publish(&source, &destination).is_err(), "Accepted {attack}");
        assert_eq!(
            fs::read_to_string(foreign.join("untouched")).unwrap(),
            "private"
        );
        assert_eq!(fs::read_dir(&foreign).unwrap().count(), 1);
    }
}

#[test]
fn text_is_escaped_not_interpreted_as_active_html() {
    let root = TempDir::new().unwrap();
    let project = project_copy(root.path());
    let mut data: Value =
        serde_json::from_slice(&fs::read(project.join("progetto.json")).unwrap()).unwrap();
    data["title"] = json!("</title><script>alert('title')</script>");
    data["steps"][0]["blocks"][3]["text"] = json!("<img src=x onerror=alert(1)> & echo test");
    fs::write(
        project.join("progetto.json"),
        serde_json::to_vec(&data).unwrap(),
    )
    .unwrap();
    let html =
        fs::read_to_string(publish(&project, &root.path().join("published")).unwrap()).unwrap();
    assert!(!html.contains("<script>alert"));
    assert!(!html.contains("<img src=x"));
    assert!(html.contains("&lt;img src=x onerror=alert(1)&gt; &amp; echo test"));
    assert!(html.contains("&lt;/title&gt;&lt;script&gt;"));
}

fn fixture() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .unwrap()
        .join("fixtures/sample")
}

#[test]
fn verified_project_becomes_an_offline_guide_without_changing_sources() {
    let root = TempDir::new().unwrap();
    let destination = root.path().join("published");
    let project = project_copy(root.path());
    let sources = [
        "progetto.json",
        "risorse/schermata.png",
        "risorse/esempio.mp4",
    ]
    .map(|name| (name, fs::read(project.join(name)).unwrap()));
    let html_path = publish(&project, &destination).unwrap();
    assert_eq!(
        html_path,
        fs::canonicalize(destination.join("index.html")).unwrap()
    );
    let html = fs::read_to_string(html_path).unwrap();
    for text in [
        "Consultare una guida offline",
        "Leggere prima di agire",
        "echo Esempio offline",
        "manutentore-campione",
        "Pubblicata: ",
        "Revisione 1",
    ] {
        assert!(html.contains(text), "Missing {text}");
    }
    for (name, before) in sources {
        assert_eq!(
            fs::read(project.join(name)).unwrap(),
            before,
            "Source changed: {name}"
        );
    }
}

#[test]
fn empty_expected_is_publishable_and_existing_expected_data_is_preserved_but_not_rendered() {
    let root = TempDir::new().unwrap();
    let project = project_copy(root.path());
    let mut data: Value =
        serde_json::from_slice(&fs::read(project.join("progetto.json")).unwrap()).unwrap();
    data["steps"][0]["expected"] = json!("");
    data["steps"][1]["expected"] = json!("Esito privato conservato");
    let source = serde_json::to_vec(&data).unwrap();
    fs::write(project.join("progetto.json"), &source).unwrap();
    let html = fs::read_to_string(publish(&project, &root.path().join("published")).unwrap()).unwrap();
    let parsed: runbook_publisher::Project = serde_json::from_slice(&source).unwrap();
    for rendered in [html, runbook_publisher::render_preview(&parsed).unwrap()] {
        for forbidden in ["type=\"checkbox\"", "Completato", "Risultato atteso", "Esito privato conservato"] {
            assert!(!rendered.contains(forbidden), "Rendered {forbidden}");
        }
    }
    assert_eq!(parsed.steps[0].expected, "");
    assert_eq!(parsed.steps[1].expected, "Esito privato conservato");
    assert_eq!(fs::read(project.join("progetto.json")).unwrap(), source);
}

#[test]
fn reader_has_local_media_navigation_and_manual_copy_fallback() {
    let root = TempDir::new().unwrap();
    let destination = root.path().join("published");
    let html = fs::read_to_string(publish(&fixture(), &destination).unwrap()).unwrap();
    for text in [
        "href=\"#leggi\"",
        "href=\"#arresto\"",
        "<video controls",
        "src=\"risorse/esempio.mp4\"",
        "href=\"risorse/immagine-0-1.png\"" ,
        "<button",
        "<p role=\"status\"></p>",
        "reader.js",
    ] {
        assert!(html.contains(text), "Missing {text}");
    }
    support::assert_sample_pixels(&fs::read(destination.join("risorse/immagine-0-1.png")).unwrap());
    assert!(!destination.join("risorse/schermata.png").exists());
    assert_eq!(fs::read(destination.join("risorse/esempio.mp4")).unwrap(), fs::read(fixture().join("risorse/esempio.mp4")).unwrap());
    let script = fs::read_to_string(destination.join("reader.js")).unwrap();
    assert!(!html.contains("Puoi sempre selezionare il testo"));
    assert!(script.contains("Ctrl+C"));
    assert!(script.contains("navigator.clipboard"));
    assert!(script.contains("catch"));
    for forbidden in [
        "fetch(",
        "XMLHttpRequest",
        "http://",
        "https://",
        "@tauri",
    ] {
        assert!(!html.contains(forbidden));
        assert!(!script.contains(forbidden));
    }
}

#[test]
fn preview_emits_block_and_node_sync_markers_only_in_preview() {
    let root = TempDir::new().unwrap();
    let project = project_copy(root.path());
    let mut data: Value =
        serde_json::from_slice(&fs::read(project.join("progetto.json")).unwrap()).unwrap();
    data["steps"][0]["blocks"] = json!([
        {
            "type": "text",
            "document": {
                "type": "doc",
                "content": [
                    { "type": "paragraph", "content": [{ "type": "text", "text": "Intro" }] },
                    { "type": "heading", "attrs": { "level": 2 }, "content": [{ "type": "text", "text": "Sezione" }] },
                    {
                        "type": "bulletList",
                        "content": [
                            { "type": "listItem", "content": [{ "type": "paragraph", "content": [{ "type": "text", "text": "Voce 1" }] }] },
                            { "type": "listItem", "content": [{ "type": "paragraph", "content": [{ "type": "text", "text": "Voce 2" }] }] }
                        ]
                    },
                    {
                        "type": "table",
                        "content": [
                            { "type": "tableRow", "content": [{ "type": "tableHeader", "content": [{ "type": "paragraph", "content": [{ "type": "text", "text": "Col" }] }] }] },
                            { "type": "tableRow", "content": [{ "type": "tableCell", "content": [{ "type": "paragraph", "content": [{ "type": "text", "text": "Val" }] }] }] }
                        ]
                    }
                ]
            }
        },
        { "type": "warning", "text": "Attenzione" },
        { "type": "command", "label": "Esegui", "text": "echo ok" },
        { "type": "stepref", "step": "arresto", "label": "Vai ad arresto" },
        { "type": "choice", "alternatives": [{ "label": "Opzione A", "target": { "type": "step", "id": "arresto" } }] },
        { "type": "errorpath" },
        { "type": "image", "path": "risorse/schermata.png", "alt": "Schermata" },
        { "type": "video", "path": "risorse/esempio.mp4", "alt": "Video" }
    ]);
    data["steps"][0]["error_path"] = json!({ "type": "step", "id": "arresto" });
    let source = serde_json::to_vec(&data).unwrap();
    fs::write(project.join("progetto.json"), &source).unwrap();

    let parsed: runbook_publisher::Project = serde_json::from_slice(&source).unwrap();
    let preview = runbook_publisher::render_preview(&parsed).unwrap();
    for expected in [
        "<p data-block-index=\"0\" data-node-path=\"0\">Intro</p>",
        "<h2 data-block-index=\"0\" data-node-path=\"1\">Sezione</h2>",
        "<li data-block-index=\"0\" data-node-path=\"2.1\">",
        "<tr data-block-index=\"0\" data-node-path=\"3.1\">",
        "<aside data-block-index=\"1\" class=\"warning\"",
        "<div data-block-index=\"2\"><p>Esegui</p>",
        "<a data-block-index=\"3\" href=\"#arresto\">Vai ad arresto</a>",
        "<aside data-block-index=\"4\" aria-label=\"Scelta condizionale\">",
        "<a data-block-index=\"5\" href=\"#arresto\">In caso di errore: percorso alternativo</a>",
        "data-preview-media=\"image\" data-step-index=\"0\" data-block-index=\"6\"",
        "data-preview-media=\"video\" data-step-index=\"0\" data-block-index=\"7\"",
    ] {
        assert!(preview.contains(expected), "Preview missing {expected}");
    }

    let published = fs::read_to_string(publish(&project, &root.path().join("published")).unwrap()).unwrap();
    assert!(!published.contains("data-block-index"));
    assert!(!published.contains("data-node-path"));
}

#[test]
fn empty_text_block_is_publishable_omitted_in_published_html_and_kept_in_preview() {
    let root = TempDir::new().unwrap();
    let project = project_copy(root.path());
    let mut data: Value =
        serde_json::from_slice(&fs::read(project.join("progetto.json")).unwrap()).unwrap();
    data["steps"][0]["blocks"] = json!([
        {
            "type": "text",
            "document": { "type": "doc", "content": [{ "type": "paragraph", "content": [] }] }
        },
        {
            "type": "text",
            "document": {
                "type": "doc",
                "content": [{ "type": "paragraph", "content": [{ "type": "text", "text": "Contenuto valido" }] }]
            }
        }
    ]);
    let source = serde_json::to_vec(&data).unwrap();
    fs::write(project.join("progetto.json"), &source).unwrap();

    let parsed: runbook_publisher::Project = serde_json::from_slice(&source).unwrap();
    let preview = runbook_publisher::render_preview(&parsed).unwrap();
    assert!(preview.contains("<p data-block-index=\"0\" data-node-path=\"0\"></p>"));
    assert!(preview.contains("<p data-block-index=\"1\" data-node-path=\"0\">Contenuto valido</p>"));

    let published = fs::read_to_string(publish(&project, &root.path().join("published")).unwrap()).unwrap();
    assert!(!published.contains("<p></p>"));
    assert!(published.contains("<p>Contenuto valido</p>"));
    assert_eq!(fs::read(project.join("progetto.json")).unwrap(), source);
}

#[test]
fn media_without_alt_and_command_without_label_are_publishable_with_clean_html() {
    let root = TempDir::new().unwrap();
    let project = project_copy(root.path());
    let mut data: Value =
        serde_json::from_slice(&fs::read(project.join("progetto.json")).unwrap()).unwrap();
    data["steps"][0]["blocks"] = json!([
        { "type": "image", "path": "risorse/schermata.png", "alt": "   " },
        { "type": "video", "path": "risorse/esempio.mp4", "alt": "" },
        { "type": "command", "label": "  ", "text": "echo ok" }
    ]);
    let source = serde_json::to_vec(&data).unwrap();
    fs::write(project.join("progetto.json"), &source).unwrap();

    let parsed: runbook_publisher::Project = serde_json::from_slice(&source).unwrap();
    let preview = runbook_publisher::render_preview(&parsed).unwrap();
    assert!(preview.contains("<figcaption>Apri per ingrandire</figcaption>"));
    assert!(!preview.contains("— apri per ingrandire"));
    assert!(!preview.contains("<figcaption></figcaption>"));
    assert!(!preview.contains("<p>  </p>"));
    assert!(preview.contains("<div data-block-index=\"2\"><pre><code"));

    let published = fs::read_to_string(publish(&project, &root.path().join("published")).unwrap()).unwrap();
    assert!(published.contains("alt=\"\""));
    assert!(published.contains("<figcaption>Apri per ingrandire</figcaption>"));
    assert!(!published.contains("— apri per ingrandire"));
    assert!(published.contains("<figure><video controls preload=\"metadata\" src=\"risorse/esempio.mp4\"></video></figure>"));
    assert!(!published.contains("aria-label=\"\""));
    assert!(!published.contains("<figcaption></figcaption>"));
    assert!(published.contains("<div><pre><code id=\"cmd_leggi_2\" tabindex=\"0\">echo ok</code></pre>"));
    assert!(!published.contains("<div><p>"));
    assert_eq!(fs::read(project.join("progetto.json")).unwrap(), source);
}

#[test]
fn optional_command_label_and_video_alt_reject_control_characters() {
    for (block, label) in [
        (json!({ "type": "command", "label": "Etichetta\u{0007}", "text": "echo ok" }), "command label"),
        (json!({ "type": "video", "path": "risorse/esempio.mp4", "alt": "Video\u{0007}" }), "video alt"),
    ] {
        let root = TempDir::new().unwrap();
        let project = project_copy(root.path());
        let mut data: Value =
            serde_json::from_slice(&fs::read(project.join("progetto.json")).unwrap()).unwrap();
        data["steps"][0]["blocks"] = json!([block]);
        fs::write(project.join("progetto.json"), serde_json::to_vec(&data).unwrap()).unwrap();
        assert!(publish(&project, &root.path().join("published")).is_err(), "Accepted control char in {label}");
    }
}

#[test]
fn validation_collects_all_blockers_with_step_and_block_location() {
    let root = TempDir::new().unwrap();
    let project = project_copy(root.path());
    let mut data: Value =
        serde_json::from_slice(&fs::read(project.join("progetto.json")).unwrap()).unwrap();
    data["title"] = json!("   ");
    data["steps"][0]["title"] = json!("Prerequisiti");
    data["steps"][0]["blocks"] = json!([
        { "type": "command", "label": "Esegui", "text": "" },
        { "type": "warning", "text": "   " }
    ]);
    data["steps"][1]["title"] = json!("Arresto");
    data["steps"][1]["blocks"] = json!([
        { "type": "stepref", "step": "inesistente", "label": "" }
    ]);
    fs::write(project.join("progetto.json"), serde_json::to_vec(&data).unwrap()).unwrap();

    let err = publish(&project, &root.path().join("published")).unwrap_err();
    for expected in [
        "Dati della guida incompleti o formato non supportato",
        "Passaggio 1 (Prerequisiti), Blocco 1 (Comando)",
        "Passaggio 1 (Prerequisiti), Blocco 2 (Avviso)",
        "Passaggio 2 (Arresto), Blocco 1 (Collegamento a passaggio)",
    ] {
        assert!(err.contains(expected), "Missing {expected} in:\n{err}");
    }
}

#[test]
fn published_guide_emits_adaptive_svg_favicon_without_inline_header_logo() {
    let root = TempDir::new().unwrap();
    let project = project_copy(root.path());
    let destination = root.path().join("published");
    publish(&project, &destination).unwrap();
    let html = fs::read_to_string(destination.join("index.html")).unwrap();
    assert!(html.contains("<link rel=\"icon\" type=\"image/svg+xml\" href=\"favicon.svg\">"));
    assert!(!html.contains("brand-mark"));
    assert_eq!(
        fs::read(destination.join("favicon.svg")).unwrap(),
        include_bytes!("../../../public/favicon.svg")
    );
    let manifest: Value =
        serde_json::from_slice(&fs::read(destination.join("manifest.json")).unwrap()).unwrap();
    let files: Vec<&str> = manifest["files"]
        .as_array()
        .unwrap()
        .iter()
        .map(|value| value.as_str().unwrap())
        .collect();
    assert!(files.contains(&"favicon.svg"));
}
