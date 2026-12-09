use crate::support;
use runbook_publisher::{Archive, Block, Document, Paragraph, Text};
use serde_json::{json, Value};
use std::{
    fs,
    path::{Path, PathBuf},
};

#[test]
fn error_path_position_survives_save_and_preview_without_duplicate_links() {
    let root = tempfile::tempdir().unwrap();
    let archive = Archive::open(root.path()).unwrap();
    let mut opened = archive.create().unwrap();
    let mut draft = opened.project().clone();
    let step = &mut draft.steps[0];
    step.error_path = Some(runbook_publisher::Target::Step { id: step.id.clone() });
    step.blocks = vec![Block::Errorpath {}, Block::Warning { text: "Dopo il percorso".into() }];
    opened.save(draft).unwrap();
    let reopened = archive.open_project(&opened.project().id).unwrap();
    assert!(matches!(reopened.project().steps[0].blocks[0], Block::Errorpath {}));
    let html = runbook_publisher::render_preview(reopened.project()).unwrap();
    assert_eq!(html.matches("In caso di errore: percorso alternativo").count(), 1);
    assert!(html.find("In caso di errore").unwrap() < html.find("Dopo il percorso").unwrap());
    let mut duplicate = reopened.project().clone();
    duplicate.steps[0].blocks.push(Block::Errorpath {});
    assert!(opened.save(duplicate).is_err());
}

#[test]
fn author_creates_edits_and_reopens_an_incomplete_draft() {
    let root = tempfile::tempdir().unwrap();
    let archive = Archive::open(root.path()).unwrap();
    assert!(archive.list().unwrap().is_empty());
    assert!(root.path().join("progetti").is_dir());
    assert!(root.path().join("pubblicato").is_dir());
    let mut opened = archive.create().unwrap();
    let id = opened.project().id.clone();
    let step_id = opened.project().steps[0].id.clone();
    let mut edited = opened.project().clone();
    edited.title = "Ripristino <script>alert(1)</script>".into();
    edited.tags = vec!["assistenza".into()];
    edited.authors = vec!["mario-rossi".into(), "anna".into()];
    edited.maintainer = "anna".into();
    edited.steps[0].title = "Apri la console".into();
    edited.steps[0].blocks = vec![Block::Text {
        id: Some("testo-primo".into()),
        document: Document::Doc {
            content: vec![Paragraph::Paragraph {
                content: vec![Text::Text {
                    text: "Controlla senza eseguire comandi".into(),
                    marks: vec![],
                }],
            }],
        },
    }];
    opened.save(edited).unwrap();
    let reopened = archive.open_project(&id).unwrap();
    assert_eq!(reopened.project(), opened.project());
    assert_eq!(reopened.project().steps[0].id, step_id);
    assert_eq!(
        archive.list().unwrap()[0].title,
        "Ripristino <script>alert(1)</script>"
    );
    assert!(reopened.project().verification.is_none());
    assert_eq!(reopened.project().steps[0].expected, "");
    assert!(runbook_publisher::publish(
        &root.path().join("progetti").join(&id),
        &root.path().join("no-publication")
    )
    .is_err());
    assert_eq!(
        fs::read_dir(root.path().join("pubblicato"))
            .unwrap()
            .count(),
        0
    );
}

#[test]
fn author_composes_reorders_and_reopens_text_with_safe_shared_preview() {
    let root = tempfile::tempdir().unwrap();
    let archive = Archive::open(root.path()).unwrap();
    let mut opened = archive.create().unwrap();
    let mut draft = serde_json::to_value(opened.project()).unwrap();
    draft["steps"] = json!([
        {"id":"secondo", "title":"<script>alert(1)</script>", "expected":"", "alternative":null,
         "blocks":[
            {"id":"blocco-b", "type":"text", "document":{"type":"doc","content":[{"type":"paragraph","content":[{"type":"text","text":"<img src=x onerror=alert(1)>","marks":[{"type":"bold"}]}]}]}},
            {"id":"blocco-a", "type":"text", "document":{"type":"doc","content":[]}}
         ]},
        {"id":"primo", "title":"", "expected":"Risultato <atteso>", "alternative":null, "blocks":[]}
    ]);
    let draft = serde_json::from_value(draft).unwrap();
    opened.save(draft).unwrap();
    let reopened = archive.open_project(&opened.project().id).unwrap();
    assert_eq!(reopened.project(), opened.project());
    let html = runbook_publisher::render_preview(reopened.project()).unwrap();
    let persisted: Value = serde_json::from_slice(
        &fs::read(
            root.path()
                .join("progetti")
                .join(&opened.project().id)
                .join("progetto.json"),
        )
        .unwrap(),
    )
    .unwrap();
    assert_eq!(persisted["steps"][0]["blocks"][0]["id"], "blocco-b");
    assert_eq!(persisted["steps"][0]["blocks"][1]["id"], "blocco-a");
    assert!(html.find("id=\"secondo\"").unwrap() < html.find("id=\"primo\"").unwrap());
    assert!(html.contains("&lt;script&gt;alert(1)&lt;/script&gt;"));
    assert!(html.contains("<strong>&lt;img src=x onerror=alert(1)&gt;</strong>"));
    assert!(!html.contains("Risultato &lt;atteso&gt;"));
    assert_eq!(persisted["steps"][1]["expected"], "Risultato <atteso>");
    assert!(!html.contains("<script"));
    assert!(!html.contains("<img"));
    assert!(fs::read_dir(root.path().join("pubblicato"))
        .unwrap()
        .next()
        .is_none());
    let mut empty = reopened.project().clone();
    empty.steps.clear();
    opened.save(empty).unwrap();
    assert!(archive
        .open_project(&opened.project().id)
        .unwrap()
        .project()
        .steps
        .is_empty());
}

fn strip_preview_sync_attrs(html: &str) -> String {
    let mut out = html.to_owned();
    for attr in [" data-block-index=\"", " data-node-path=\""] {
        while let Some(start) = out.find(attr) {
            let value_start = start + attr.len();
            let Some(end_rel) = out[value_start..].find('"') else { break; };
            out.replace_range(start..value_start + end_rel + 1, "");
        }
    }
    out
}

#[test]
fn author_roundtrips_commands_and_warnings_as_incomplete_then_publishable_blocks() {
    let root = tempfile::tempdir().unwrap();
    let archive = Archive::open(root.path()).unwrap();
    let mut opened = archive.create().unwrap();
    let mut draft = serde_json::to_value(opened.project()).unwrap();
    draft["title"] = json!("Comandi e avvisi");
    draft["authors"] = json!(["autore"]);
    draft["maintainer"] = json!("autore");
    draft["steps"][0]["title"] = json!("Controlla");
    draft["steps"][0]["expected"] = json!("Confermato");
    draft["steps"][0]["blocks"] = json!([
        {"type":"warning", "text":""},
        {"type":"command", "label":"", "text":""}
    ]);
    opened.save(serde_json::from_value(draft).unwrap()).unwrap();
    let mut reopened = archive.open_project(&opened.project().id).unwrap();
    assert_eq!(reopened.project(), opened.project());
    assert!(!reopened.readiness("collega", "2026-06-01").is_empty());
    assert!(reopened.confirm_and_publish("collega", "2026-06-01", true).is_err());
    assert!(fs::read_dir(root.path().join("pubblicato")).unwrap().next().is_none());

    let mut complete = serde_json::to_value(reopened.project()).unwrap();
    complete["steps"][0]["blocks"][0]["text"] = json!("<img src=x onerror=alert(1)> & rischio");
    complete["steps"][0]["blocks"][1]["label"] = json!("Console <script>");
    complete["steps"][0]["blocks"][1]["text"] = json!("echo \"<script>alert(1)</script>\" && exit\nseconda riga");
    for (block, field) in [(0, "text"), (1, "label"), (1, "text")] {
        let mut incomplete = complete.clone();
        incomplete["steps"][0]["blocks"][block][field] = json!("  \n");
        incomplete["revision"] = json!(reopened.project().revision);
        reopened.save(serde_json::from_value(incomplete).unwrap()).unwrap();
        assert!(!reopened.readiness("collega", "2026-06-01").is_empty());
        assert!(reopened.confirm_and_publish("collega", "2026-06-01", true).is_err());
        assert_eq!(archive.open_project(&opened.project().id).unwrap().project(), reopened.project());
    }
    complete["revision"] = json!(reopened.project().revision);
    reopened.save(serde_json::from_value(complete).unwrap()).unwrap();
    let preview = runbook_publisher::render_preview(reopened.project()).unwrap();
    assert!(preview.contains("class=\"warning\" role=\"note\""));
    assert!(preview.contains("<strong>Avviso</strong>"));
    assert!(preview.contains("&lt;img src=x onerror=alert(1)&gt; &amp; rischio"));
    assert!(preview.contains("Console &lt;script&gt;"));
    assert!(preview.contains("echo &quot;&lt;script&gt;alert(1)&lt;/script&gt;&quot; &amp;&amp; exit\nseconda riga"));
    assert!(!preview.contains("<script"));
    assert!(!preview.contains("<img"));
    let status = reopened.confirm_and_publish("collega", "2026-06-01", true).unwrap();
    assert!(status.published, "{:?}", status.error);
    let path = root.path().join("pubblicato/catalogo/guides").join(&opened.project().id)
        .join(format!("versions/r{}-v1/index.html", reopened.project().revision));
    let published = fs::read(&path).unwrap();
    let html = String::from_utf8(published.clone()).unwrap();
    let body = |html: &str| html[html.find("<nav ").unwrap()..html.find("</main>").unwrap() + 7].to_owned();
    assert_eq!(strip_preview_sync_attrs(&body(&preview)), body(&html));
    assert!(html.contains("Copia comando"));
    let mut edited = reopened.project().clone();
    edited.steps[0].blocks.reverse();
    reopened.save(edited).unwrap();
    assert!(reopened.project().verification.is_none());
    assert_eq!(archive.open_project(&opened.project().id).unwrap().project(), reopened.project());
    assert_eq!(fs::read(path).unwrap(), published);
}

#[test]
fn author_roundtrips_formatted_subheadings_and_legacy_inline_code() {
    let root = tempfile::tempdir().unwrap();
    let archive = Archive::open(root.path()).unwrap();
    let mut opened = archive.create().unwrap();
    let mut draft = serde_json::to_value(opened.project()).unwrap();
    draft["steps"][0]["blocks"][0]["document"] = json!({"type":"doc","content":[
        {"type":"heading","attrs":{"level":2},"content":[{"type":"text","text":"Controllo","marks":[{"type":"bold"},{"type":"italic"}]}]},
        {"type":"paragraph","content":[{"type":"text","text":"<legacy>","marks":[{"type":"code"}]}]},
        {"type":"paragraph"}
    ]});
    opened.save(serde_json::from_value(draft).unwrap()).unwrap();
    let reopened = archive.open_project(&opened.project().id).unwrap();
    assert_eq!(reopened.project(), opened.project());
    let html = strip_preview_sync_attrs(&runbook_publisher::render_preview(reopened.project()).unwrap());
    assert!(html.contains("<h2><em><strong>Controllo</strong></em></h2>"));
    assert!(html.contains("<p><code>&lt;legacy&gt;</code></p><p></p>"));
    assert!(reopened.project().verification.is_none());
}

#[test]
fn author_roundtrips_lists_links_and_simple_tables_through_publication() {
    let root = tempfile::tempdir().unwrap();
    let archive = Archive::open(root.path()).unwrap();
    let mut opened = archive.create().unwrap();
    let mut draft = serde_json::to_value(opened.project()).unwrap();
    draft["title"] = json!("Formati");
    draft["authors"] = json!(["autore"]);
    draft["maintainer"] = json!("autore");
    draft["steps"][0]["title"] = json!("Controlla");
    draft["steps"][0]["expected"] = json!("Confermato");
    draft["steps"][0]["blocks"][0]["document"] = json!({"type":"doc","content":[
        {"type":"heading","attrs":{"level":3},"content":[{"type":"text","text":"Dettagli"}]},
        {"type":"bulletList","content":[{"type":"listItem","content":[{"type":"paragraph","content":[{"type":"text","text":"Punto","marks":[{"type":"bold"}]}]}]}]},
        {"type":"orderedList","attrs":{"start":2},"content":[{"type":"listItem","content":[{"type":"paragraph","content":[{"type":"text","text":"Secondo","marks":[{"type":"italic"}]}]}]}]},
        {"type":"paragraph","content":[{"type":"text","text":"Manuale & guida","marks":[{"type":"link","attrs":{"href":"https://example.com/?a=1&b=2"}}]}]},
        {"type":"table","content":[
            {"type":"tableRow","content":[{"type":"tableHeader","content":[{"type":"paragraph","content":[{"type":"text","text":"Nome"}]}]},{"type":"tableHeader","content":[{"type":"paragraph","content":[{"type":"text","text":"Valore"}]}]}]},
            {"type":"tableRow","content":[{"type":"tableCell","content":[{"type":"paragraph","content":[{"type":"text","text":"Stato"}]}]},{"type":"tableCell","content":[{"type":"paragraph","content":[{"type":"text","text":"OK"}]}]}]}
        ]}
    ]});
    opened.save(serde_json::from_value(draft).unwrap()).unwrap();
    let mut reopened = archive.open_project(&opened.project().id).unwrap();
    assert_eq!(reopened.project(), opened.project());
    let preview = strip_preview_sync_attrs(&runbook_publisher::render_preview(reopened.project()).unwrap());
    for expected in ["<h3>Dettagli</h3>", "<ul><li><p><strong>Punto</strong></p></li></ul>",
        "<ol start=\"2\"><li><p><em>Secondo</em></p></li></ol>",
        "<a href=\"https://example.com/?a=1&amp;b=2\" rel=\"noopener noreferrer\">Manuale &amp; guida</a>",
        "<table><tbody><tr><th><p>Nome</p></th><th><p>Valore</p></th></tr><tr><td><p>Stato</p></td><td><p>OK</p></td></tr></tbody></table>"] {
        assert!(preview.contains(expected), "Missing {expected}");
    }
    let status = reopened.confirm_and_publish("collega", "2026-06-01", true).unwrap();
    assert!(status.published, "{:?}", status.error);
    let published = fs::read_to_string(root.path().join("pubblicato/catalogo/guides").join(&opened.project().id).join(format!("versions/r{}-v1/index.html", reopened.project().revision))).unwrap();
    let body = |html: &str| html[html.find("<nav ").unwrap()..html.find("</main>").unwrap() + 7].to_owned();
    assert_eq!(body(&preview), body(&published));
    let verified = reopened.project().clone();
    let mut changed = serde_json::to_value(&verified).unwrap();
    changed["steps"][0]["blocks"][0]["document"]["content"][0]["attrs"]["level"] = json!(2);
    reopened.save(serde_json::from_value(changed).unwrap()).unwrap();
    assert!(reopened.project().verification.is_none());
    assert!(reopened.project().revision > verified.revision);
    assert!(!reopened.publication_status().unwrap().verified);
    assert_eq!(archive.open_project(&opened.project().id).unwrap().project(), reopened.project());
    let preserved = fs::read_to_string(root.path().join("pubblicato/catalogo/guides").join(&opened.project().id).join(format!("versions/r{}-v1/index.html", verified.revision))).unwrap();
    assert_eq!(preserved, published);
}

#[test]
fn incomplete_rich_text_with_editor_default_cell_attributes_is_persistible() {
    let root = tempfile::tempdir().unwrap();
    let archive = Archive::open(root.path()).unwrap();
    let mut opened = archive.create().unwrap();
    let mut draft = serde_json::to_value(opened.project()).unwrap();
    draft["steps"][0]["blocks"][0]["document"] = json!({"type":"doc","content":[
        {"type":"orderedList","attrs":{"start":1},"content":[{"type":"listItem","content":[{"type":"paragraph","content":[]}]}]},
        {"type":"table","content":[{"type":"tableRow","content":[
            {"type":"tableHeader","attrs":{"colspan":1,"rowspan":1,"colwidth":null,"align":null},"content":[{"type":"paragraph","content":[]}]},
            {"type":"tableCell","attrs":{"colspan":1,"rowspan":1,"colwidth":null,"align":null},"content":[{"type":"paragraph","content":[]}]}
        ]}]}
    ]});
    opened.save(serde_json::from_value(draft).unwrap()).unwrap();
    let reopened = archive.open_project(&opened.project().id).unwrap();
    assert_eq!(reopened.project(), opened.project());
    assert!(strip_preview_sync_attrs(&runbook_publisher::render_preview(reopened.project()).unwrap()).contains("<table><tbody><tr><th><p></p></th><td><p></p></td></tr></tbody></table>"));
    assert!(!reopened.readiness("collega", "2026-06-01").is_empty());
}

#[test]
fn malformed_or_active_rich_text_is_rejected_without_overwriting_valid_drafts() {
    let mut cases = vec![
        json!({"type":"paragraph","attrs":{"style":"color:red"},"content":[]}),
        json!({"type":"heading","attrs":{"level":1},"content":[]}),
        json!({"type":"heading","attrs":{"level":2,"onclick":"alert(1)"},"content":[]}),
        json!({"type":"script","content":[]}),
        json!({"type":"text","text":"outside paragraph"}),
        json!({"type":"listItem","content":[{"type":"paragraph"}]}),
        json!({"type":"bulletList","content":[{"type":"paragraph"}]}),
        json!({"type":"orderedList","attrs":{"start":0},"content":[{"type":"listItem","content":[{"type":"paragraph"}]}]}),
        json!({"type":"table","content":[{"type":"tableRow","content":[]}]}),
        json!({"type":"table","content":[{"type":"tableRow","content":[{"type":"tableCell","attrs":{"colspan":2,"rowspan":1},"content":[{"type":"paragraph"}]}]}]}),
        json!({"type":"table","content":[{"type":"tableRow","content":[{"type":"tableCell","content":[{"type":"paragraph"}]}]},{"type":"tableRow","content":[{"type":"tableCell","content":[{"type":"paragraph"}]},{"type":"tableCell","content":[{"type":"paragraph"}]}]}]}),
        json!({"type":"paragraph","content":[{"type":"text","text":"x","marks":[{"type":"bold"},{"type":"bold"}]}]}),
        json!({"type":"paragraph","content":[{"type":"text","text":"x","marks":[{"type":"link","attrs":{"href":"https://example.com","target":"_self","onclick":"alert(1)"}}]}]}),
    ];
    let table = json!({"type":"table","content":[{"type":"tableRow","content":[{"type":"tableCell","content":[{"type":"paragraph"}]}]}]});
    cases.push(json!({"type":"bulletList","content":[{"type":"listItem","content":[{"type":"paragraph"},table.clone()]}]}));
    cases.push(json!({"type":"table","content":[{"type":"tableRow","content":[{"type":"tableCell","content":[table]}]}]}));
    for href in ["javascript:alert(1)", "JaVaScRiPt:alert(1)", "data:text/html,<script>", "file:///C:/secret", "//example.com", "https:\\evil", " https://example.com", "https://exa\nmple.com", "mailto:"] {
        cases.push(json!({"type":"paragraph","content":[{"type":"text","text":"link","marks":[{"type":"link","attrs":{"href":href}}]}]}));
    }
    for node in cases {
        let root = tempfile::tempdir().unwrap();
        let archive = Archive::open(root.path()).unwrap();
        let mut opened = archive.create().unwrap();
        let path = root.path().join("progetti").join(&opened.project().id).join("progetto.json");
        let original = fs::read(&path).unwrap();
        let mut value = serde_json::to_value(opened.project()).unwrap();
        value["steps"][0]["blocks"][0]["document"] = json!({"type":"doc","content":[node]});
        if let Ok(project) = serde_json::from_value::<runbook_publisher::Project>(value.clone()) {
            assert!(runbook_publisher::render_preview(&project).is_err(), "Preview accepted {value}");
            assert!(opened.save(project).is_err(), "Save accepted {value}");
        }
        assert_eq!(fs::read(&path).unwrap(), original);
        let hostile = serde_json::to_vec(&value).unwrap();
        fs::write(&path, &hostile).unwrap();
        assert!(archive.open_project(&opened.project().id).is_err(), "Open accepted {value}");
        assert_eq!(fs::read(&path).unwrap(), hostile);
        assert!(fs::read_dir(root.path().join("pubblicato")).unwrap().next().is_none());
    }
}

fn legacy(root: &Path, fixture: &str) -> PathBuf {
    let source = Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../fixtures")
        .join(fixture);
    let json = fs::read(source.join("progetto.json")).unwrap();
    let data: Value = serde_json::from_slice(&json).unwrap();
    let path = root.join("progetti").join(data["id"].as_str().unwrap());
    fs::create_dir_all(path.join("risorse")).unwrap();
    fs::write(path.join("progetto.json"), json).unwrap();
    if fixture == "sample" {
        for media in ["schermata.png", "esempio.mp4"] {
            fs::copy(
                source.join("risorse").join(media),
                path.join("risorse").join(media),
            )
            .unwrap();
        }
    }
    path
}

#[test]
fn legacy_fixtures_load_without_rewriting_and_editing_invalidates_only_source_verification() {
    let root = tempfile::tempdir().unwrap();
    let archive = Archive::open(root.path()).unwrap();
    let source = legacy(root.path(), "sample");
    let linked = legacy(root.path(), "linked-sample");
    let original = fs::read(source.join("progetto.json")).unwrap();
    let linked_original = fs::read(linked.join("progetto.json")).unwrap();
    assert_eq!(archive.list().unwrap().len(), 2);
    let mut opened = archive.open_project("offline-sample").unwrap();
    assert_eq!(opened.project().schema_version, 1);
    assert!(opened.project().verification.is_some());
    opened.save(opened.project().clone()).unwrap();
    assert_eq!(fs::read(source.join("progetto.json")).unwrap(), original);
    archive.open_project("cartella-completa").unwrap();
    assert_eq!(
        fs::read(linked.join("progetto.json")).unwrap(),
        linked_original
    );
    let publication = root.path().join("pubblicato").join("previous");
    runbook_publisher::publish(&source, &publication).unwrap();
    let published = fs::read_to_string(publication.join("index.html")).unwrap();
    let preview = runbook_publisher::render_preview(opened.project()).unwrap();
    let content = |html: &str| {
        html[html.find("<nav ").unwrap()..html.find("</main>").unwrap() + 7].to_owned()
    };
    let preview_content = content(&preview);
    let published_content = content(&published);
    assert!(preview_content.contains("data-preview-media=\"image\""));
    assert!(preview_content.contains("data-preview-media=\"video\""));
    assert!(!preview_content.contains("data:image/png"));
    assert!(!preview_content.contains("data:video/mp4"));
    assert!(published_content.contains("src=\"risorse/immagine-0-1.png\""));
    assert!(published_content.contains("src=\"risorse/esempio.mp4\""));
    assert_eq!(
        strip_preview_sync_attrs(
            &preview_content
                .replace(
                    "<figure data-preview-media=\"image\" data-step-index=\"0\" data-block-index=\"1\" data-media-path=\"risorse/schermata.png\" data-media-alt=\"Riquadro blu di esempio: cartella disponibile offline\" data-media-state=\"loading\"><div class=\"preview-media-slot\" role=\"status\">Caricamento immagine…</div><figcaption>Riquadro blu di esempio: cartella disponibile offline — apri per ingrandire</figcaption></figure>",
                    "<figure><a href=\"risorse/immagine-0-1.png\"><img src=\"risorse/immagine-0-1.png\" alt=\"Riquadro blu di esempio: cartella disponibile offline\"></a><figcaption>Riquadro blu di esempio: cartella disponibile offline — apri per ingrandire</figcaption></figure>",
                )
                .replace(
                    "<figure data-preview-media=\"video\" data-step-index=\"0\" data-block-index=\"2\" data-media-path=\"risorse/esempio.mp4\" data-media-alt=\"Video didattico di due secondi; non contiene istruzioni aggiuntive\" data-media-state=\"loading\"><div class=\"preview-media-slot\" role=\"status\">Caricamento video…</div><figcaption>Video didattico di due secondi; non contiene istruzioni aggiuntive</figcaption></figure>",
                    "<figure><video controls preload=\"metadata\" src=\"risorse/esempio.mp4\" aria-label=\"Video didattico di due secondi; non contiene istruzioni aggiuntive\">Video didattico di due secondi; non contiene istruzioni aggiuntive</video><figcaption>Video didattico di due secondi; non contiene istruzioni aggiuntive</figcaption></figure>",
                )
        ),
        published_content
    );
    let before = tree(&publication);
    let previous_steps = opened.project().steps.clone();
    let mut edited = opened.project().clone();
    edited.title = "Titolo nuovo".into();
    opened.save(edited).unwrap();
    let reopened = archive.open_project("offline-sample").unwrap();
    assert_eq!(reopened.project().schema_version, 3);
    assert_eq!(reopened.project().revision, 2);
    assert!(reopened.project().verification.is_none());
    assert_eq!(reopened.project().steps, previous_steps);
    assert_eq!(tree(&publication), before);
    assert!(runbook_publisher::publish(&source, &root.path().join("rejected")).is_err());
}

fn tree(root: &Path) -> Vec<(PathBuf, Vec<u8>)> {
    let mut files = vec![];
    for entry in fs::read_dir(root).unwrap() {
        let path = entry.unwrap().path();
        if path.is_dir() {
            files.extend(tree(&path));
        } else {
            files.push((path.clone(), fs::read(path).unwrap()));
        }
    }
    files.sort_by(|a, b| a.0.cmp(&b.0));
    files
}

#[test]
fn unsupported_or_hostile_sources_are_refused_without_overwriting_them_or_hiding_good_projects() {
    let root = tempfile::tempdir().unwrap();
    let archive = Archive::open(root.path()).unwrap();
    let good = archive.create().unwrap();
    let source = legacy(root.path(), "sample");
    let original: Value =
        serde_json::from_slice(&fs::read(source.join("progetto.json")).unwrap()).unwrap();
    for (pointer, replacement) in [
        ("/schema_version", json!(999)),
        ("/steps/0/blocks/1/path", json!("../outside.png")),
        ("/steps/0/blocks/1/path", json!("https://example.com/a.png")),
        (
            "/steps/0/blocks/0/document",
            json!({"type":"html", "html":"<script>alert(1)</script>"}),
        ),
        ("/id", json!("../outside")),
    ] {
        let mut data = original.clone();
        *data.pointer_mut(pointer).unwrap() = replacement;
        let bytes = serde_json::to_vec(&data).unwrap();
        fs::write(source.join("progetto.json"), &bytes).unwrap();
        assert!(archive.open_project("offline-sample").is_err(), "{pointer}");
        assert_eq!(fs::read(source.join("progetto.json")).unwrap(), bytes);
        let list = archive.list().unwrap();
        assert_eq!(list.len(), 2);
        assert!(list
            .iter()
            .find(|p| p.id == "offline-sample")
            .unwrap()
            .error
            .is_some());
        archive.open_project(&good.project().id).unwrap();
    }
    for id in [
        "../outside",
        "CON",
        "nul",
        "C:\\outside",
        "/outside",
        "risorse/evil",
    ] {
        assert!(archive.open_project(id).is_err());
    }
}

#[test]
fn failed_write_and_interrupted_staging_keep_the_last_valid_draft_and_allow_retry() {
    let root = tempfile::tempdir().unwrap();
    let archive = Archive::open(root.path()).unwrap();
    let mut opened = archive.create().unwrap();
    let source = root.path().join("progetti").join(&opened.project().id);
    let path = source.join("progetto.json");
    let original = fs::read(&path).unwrap();
    fs::write(source.join(".tmp-interrupted"), b"{\"schema_version\":").unwrap();
    assert_eq!(
        archive
            .open_project(&opened.project().id)
            .unwrap()
            .project(),
        opened.project()
    );
    let mut edited = opened.project().clone();
    edited.title = "Non perdere questo lavoro".into();
    let mut permissions = fs::metadata(&path).unwrap().permissions();
    permissions.set_readonly(true);
    fs::set_permissions(&path, permissions).unwrap();
    #[cfg(windows)]
    {
        assert!(opened.save(edited.clone()).is_err());
        assert_eq!(fs::read(&path).unwrap(), original);
        assert_eq!(
            archive
                .open_project(&opened.project().id)
                .unwrap()
                .project()
                .title,
            ""
        );
    }
    let mut permissions = fs::metadata(&path).unwrap().permissions();
    permissions.set_readonly(false);
    fs::set_permissions(&path, permissions).unwrap();
    opened.save(edited).unwrap();
    assert_eq!(
        archive
            .open_project(&opened.project().id)
            .unwrap()
            .project()
            .title,
        "Non perdere questo lavoro"
    );
    assert_eq!(
        fs::read(source.join(".tmp-interrupted")).unwrap(),
        b"{\"schema_version\":"
    );
    let _ = original;
}

#[test]
fn external_edits_and_unknown_schema_block_overwrite_and_preserve_recoverable_local_work() {
    let root = tempfile::tempdir().unwrap();
    let archive = Archive::open(root.path()).unwrap();
    let mut local = archive.create().unwrap();
    let mut other = archive.open_project(&local.project().id).unwrap();
    let mut theirs = other.project().clone();
    theirs.title = "Versione esterna".into();
    other.save(theirs).unwrap();
    let path = root
        .path()
        .join("progetti")
        .join(&local.project().id)
        .join("progetto.json");
    let external = fs::read(&path).unwrap();
    let mut ours = local.project().clone();
    ours.title = "Lavoro locale".into();
    let error = local.save(ours.clone()).unwrap_err();
    assert!(error.contains("nessuna sovrascrittura"));
    assert_eq!(local.recovery_project().unwrap().title, "Lavoro locale");
    assert_eq!(fs::read(&path).unwrap(), external);
    let unsupported = br#"{"schema_version":999}"#;
    fs::write(&path, unsupported).unwrap();
    assert!(local.save(ours).unwrap_err().contains("nessuna sovrascrittura"));
    assert!(local.resolve_recovery(true).is_err());
    assert_eq!(local.recovery_project().unwrap().title, "Lavoro locale");
    assert_eq!(fs::read(&path).unwrap(), unsupported);
}

#[test]
fn unchanged_save_does_not_report_saved_after_an_external_change() {
    let root = tempfile::tempdir().unwrap();
    let archive = Archive::open(root.path()).unwrap();
    let mut local = archive.create().unwrap();
    let mut external = archive.open_project(&local.project().id).unwrap();
    let mut edited = external.project().clone();
    edited.title = "Modifica esterna".into();
    external.save(edited).unwrap();
    let error = local.save(local.project().clone()).unwrap_err();
    assert!(error.contains("nessuna sovrascrittura"));
    assert_eq!(local.recovery_project().unwrap().title, "");
    assert_eq!(
        archive
            .open_project(&local.project().id)
            .unwrap()
            .project()
            .title,
        "Modifica esterna"
    );
}

#[test]
fn save_boundary_refuses_identity_verification_and_unsafe_media_changes_without_data_loss() {
    let root = tempfile::tempdir().unwrap();
    let archive = Archive::open(root.path()).unwrap();
    let mut opened = archive.create().unwrap();
    let original = opened.project().clone();
    let mut changed = original.clone();
    changed.id = "different".into();
    assert!(opened.save(changed).is_err());
    let mut changed = original.clone();
    changed.schema_version = 999;
    assert!(opened.save(changed).is_err());
    let mut changed = original.clone();
    changed.verification = Some(runbook_publisher::Verification {
        revision: 1,
        verifier: "someone".into(),
        date: "2026-06-01".into(),
    });
    assert!(opened.save(changed).is_err());
    let mut changed = original.clone();
    changed.steps[0].blocks.push(Block::Image {
        path: "../sensitive.png".into(),
        alt: "".into(),
    });
    assert!(opened.save(changed).is_err());
    let mut changed = original.clone();
    changed.steps[0].blocks = vec![
        Block::Text {
            id: Some("same".into()),
            document: Document::Doc { content: vec![] },
        },
        Block::Text {
            id: Some("same".into()),
            document: Document::Doc { content: vec![] },
        },
    ];
    assert!(runbook_publisher::render_preview(&changed).is_err());
    assert!(opened.save(changed).is_err());
    let mut changed = original.clone();
    changed.steps[0].blocks = vec![Block::Text {
        id: Some("\" onload=alert(1)".into()),
        document: Document::Doc { content: vec![] },
    }];
    assert!(runbook_publisher::render_preview(&changed).is_err());
    assert!(opened.save(changed).is_err());
    assert_eq!(
        archive.open_project(&original.id).unwrap().project(),
        &original
    );
}

#[cfg(windows)]
#[test]
fn filesystem_links_cannot_redirect_archive_writes() {
    let root = tempfile::tempdir().unwrap();
    let external = tempfile::tempdir().unwrap();
    let status = std::process::Command::new("cmd")
        .args(["/C", "mklink", "/J"])
        .arg(root.path().join("progetti"))
        .arg(external.path())
        .output()
        .unwrap();
    assert!(
        status.status.success(),
        "{}",
        String::from_utf8_lossy(&status.stderr)
    );
    assert!(Archive::open(root.path()).is_err());
    assert_eq!(fs::read_dir(external.path()).unwrap().count(), 0);
    fs::remove_dir(root.path().join("progetti")).unwrap();
}

#[test]
fn author_confirms_independent_test_and_publishes_real_text_offline() {
    let root = tempfile::tempdir().unwrap();
    let archive = Archive::open(root.path()).unwrap();
    let mut opened = archive.create().unwrap();
    let mut p = opened.project().clone();
    p.title = "Guida <sicura>".into();
    p.authors = vec!["mario".into(), "anna".into()];
    p.maintainer = "collega".into();
    p.steps[0].title = "Controlla".into();
    p.steps[0].expected = "Console visibile".into();
    p.steps[0].blocks = vec![Block::Command {
        text: "echo controllo".into(),
        label: "Non eseguire automaticamente".into(),
    }];
    opened.save(p).unwrap();
    assert!(opened.readiness("collega", "2026-06-01").is_empty());
    let result = opened
        .confirm_and_publish("collega", "2026-06-01", true)
        .unwrap();
    assert!(result.error.is_none(), "{:?}", result.error);
    let html = fs::read_to_string(
        root.path()
            .join("pubblicato/catalogo/guides")
            .join(&opened.project().id)
            .join("versions/r2-v1/index.html"),
    )
    .unwrap();
    assert!(html.contains("Guida &lt;sicura&gt;"));
    assert!(html.contains("Verifica: collega (2026-06-01)"));
    assert!(html.contains("echo controllo"));
    assert!(
        archive
            .open_project(&opened.project().id)
            .unwrap()
            .publication_status()
            .unwrap()
            .published
    );
}

#[test]
fn failed_publication_keeps_attestation_for_reopen_retry_but_edits_need_a_new_test() {
    let root = tempfile::tempdir().unwrap();
    let archive = Archive::open(root.path()).unwrap();
    let source = legacy(root.path(), "sample");
    let mut opened = archive.open_project("offline-sample").unwrap();
    assert!(
        !opened.publication_status().unwrap().verified,
        "legacy revision-only verification cannot grant retry"
    );
    assert!(opened.retry_publication().is_err());
    opened
        .confirm_and_publish("indipendente", "2026-06-01", true)
        .unwrap();
    let catalog = root.path().join("pubblicato/catalogo");
    let previous = tree(&catalog);
    let mut p = opened.project().clone();
    p.title = "Nuova versione".into();
    opened.save(p).unwrap();
    assert!(!opened.publication_status().unwrap().verified);
    assert_eq!(tree(&catalog), previous);
    fs::write(catalog.join("estraneo.txt"), "non cancellare").unwrap();
    let result = opened
        .confirm_and_publish("indipendente", "2026-06-02", true)
        .unwrap();
    assert!(result.verified);
    assert!(!result.published);
    assert!(result.error.is_some());
    drop(opened);
    let mut reopened = archive.open_project("offline-sample").unwrap();
    assert!(reopened.publication_status().unwrap().error.is_some());
    assert_eq!(
        reopened.project().verification.as_ref().unwrap().date,
        "2026-06-02"
    );
    fs::remove_file(catalog.join("estraneo.txt")).unwrap();
    assert_eq!(tree(&catalog), previous);
    assert!(reopened.retry_publication().unwrap().published);
    let published = tree(&catalog);
    let mut edited = reopened.project().clone();
    edited.title = "Ancora bozza".into();
    reopened.save(edited).unwrap();
    assert!(reopened.project().verification.is_none());
    assert!(reopened.retry_publication().is_err());
    assert_eq!(tree(&catalog), published);
    let persisted: Value =
        serde_json::from_slice(&fs::read(source.join("progetto.json")).unwrap()).unwrap();
    assert_eq!(persisted["title"], "Ancora bozza");
}

#[test]
fn confirmation_blocks_all_authors_invalid_dates_content_and_missing_attestation() {
    let root = tempfile::tempdir().unwrap();
    let archive = Archive::open(root.path()).unwrap();
    legacy(root.path(), "sample");
    let mut opened = archive.open_project("offline-sample").unwrap();
    let mut p = opened.project().clone();
    p.authors.push("secondo-autore".into());
    opened.save(p).unwrap();
    let source = root.path().join("progetti/offline-sample/progetto.json");
    let before = fs::read(&source).unwrap();
    for (verifier, date, tested) in [
        ("secondo-autore", "2026-06-01", true),
        ("collega", "2026-02-30", true),
        ("collega", "2026-06-01", false),
    ] {
        assert!(opened.confirm_and_publish(verifier, date, tested).is_err());
        assert_eq!(fs::read(&source).unwrap(), before);
    }
    let mut p = opened.project().clone();
    p.steps[0].blocks.clear();
    p.steps[0].title.clear();
    p.steps[0].id = "ID non valido <id>".into();
    p.steps[0].alternative = Some("destinazione inesistente".into());
    opened.save(p).unwrap();
    assert_eq!(archive.open_project("offline-sample").unwrap().project(), opened.project());
    assert_eq!(runbook_publisher::publication_warnings(opened.project()).len(), 1);
    assert!(opened.readiness("collega", "2026-06-01").is_empty());
    let status = opened.confirm_and_publish("collega", "2026-06-01", true).unwrap();
    assert!(status.published, "{:?}", status.error);
}

#[test]
fn confirmation_still_blocks_incomplete_guide_metadata() {
    let root = tempfile::tempdir().unwrap();
    let archive = Archive::open(root.path()).unwrap();
    legacy(root.path(), "sample");
    let mut opened = archive.open_project("offline-sample").unwrap();
    let mut p = opened.project().clone();
    p.title.clear();
    opened.save(p).unwrap();
    assert!(!opened.readiness("collega", "2026-06-01").is_empty());
    assert!(opened
        .confirm_and_publish("collega", "2026-06-01", true)
        .is_err());
    assert!(!root.path().join("pubblicato/catalogo").exists());
}

#[test]
fn missing_guide_references_block_confirmation_and_cleanup_preserves_current() {
    let root = tempfile::tempdir().unwrap();
    let archive = Archive::open(root.path()).unwrap();
    legacy(root.path(), "linked-sample");
    let mut linked = archive.open_project("cartella-completa").unwrap();
    assert!(!linked.readiness("indipendente", "2026-06-01").is_empty());
    assert!(linked
        .confirm_and_publish("indipendente", "2026-06-01", true)
        .is_err());
    legacy(root.path(), "sample");
    archive
        .open_project("offline-sample")
        .unwrap()
        .confirm_and_publish("indipendente", "2026-06-01", true)
        .unwrap();
    assert!(linked.readiness("indipendente", "2026-06-01").is_empty());
    assert!(
        linked
            .confirm_and_publish("indipendente", "2026-06-01", true)
            .unwrap()
            .published
    );
    let catalog = root.path().join("pubblicato/catalogo");
    let before = tree(&catalog);
    archive.cleanup_previous("offline-sample", false).unwrap();
    assert_eq!(tree(&catalog), before);
    archive.cleanup_previous("offline-sample", true).unwrap();
    assert_eq!(tree(&catalog), before);
}

#[cfg(debug_assertions)]
#[test]
fn publication_excludes_application_mutations_and_consumes_captured_not_live_artifacts() {
    use std::io::{Read, Write};
    if std::env::var_os("RUNBOOK_PROJECT_GATE_CHILD").is_none() {
        for action in ["publish", "withdraw"] {
            let output = std::process::Command::new(std::env::current_exe().unwrap())
                .args(["--exact", "projects::publication_excludes_application_mutations_and_consumes_captured_not_live_artifacts", "--nocapture"])
                .env("RUNBOOK_PROJECT_GATE_CHILD", action).output().unwrap();
            assert!(
                output.status.success(),
                "{action}: {} {}",
                String::from_utf8_lossy(&output.stdout),
                String::from_utf8_lossy(&output.stderr)
            );
        }
        return;
    }
    let withdrawing = std::env::var("RUNBOOK_PROJECT_GATE_CHILD").unwrap() == "withdraw";
    let root = tempfile::tempdir().unwrap();
    let archive = Archive::open(root.path()).unwrap();
    let source = legacy(root.path(), "sample");
    let mut opened = archive.open_project("offline-sample").unwrap();
    let mut other = archive.open_project("offline-sample").unwrap();
    if withdrawing {
        opened
            .confirm_and_publish("indipendente", "2026-06-01", true)
            .unwrap();
    }
    let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    std::env::set_var(
        "RUNBOOK_PROJECT_TEST_GATE",
        listener.local_addr().unwrap().to_string(),
    );
    let publisher = std::thread::spawn(move || {
        if withdrawing {
            opened.withdraw(true)
        } else {
            opened.confirm_and_publish("indipendente", "2026-06-01", true)
        }
    });
    let (mut gate, _) = listener.accept().unwrap();
    let mut ready = [0; 5];
    gate.read_exact(&mut ready).unwrap();
    let checks = [
        other.save(other.project().clone()).is_err(),
        archive.create().is_err(),
        archive.open_project("offline-sample").is_err(),
        archive.list().is_err(),
        Archive::open(root.path()).is_err(),
        archive.cleanup_previous("offline-sample", true).is_err(),
        other.retry_publication().is_err(),
        other.withdraw(true).is_err(),
        other
            .confirm_and_publish("altro", "2026-06-01", true)
            .is_err(),
    ];
    fs::write(source.join("risorse/schermata.png"), b"hostile replacement").unwrap();
    let mut changed: Value =
        serde_json::from_slice(&fs::read(source.join("progetto.json")).unwrap()).unwrap();
    changed["title"] = json!("Testo esterno non verificato");
    fs::write(
        source.join("progetto.json"),
        serde_json::to_vec(&changed).unwrap(),
    )
    .unwrap();
    gate.write_all(b"x").unwrap();
    let result = publisher.join().unwrap().unwrap();
    std::env::remove_var("RUNBOOK_PROJECT_TEST_GATE");
    assert!(
        checks.into_iter().all(|blocked| blocked),
        "all application mutations must fail closed"
    );
    assert_eq!(result.published, !withdrawing);
    let revision = root
        .path()
        .join("pubblicato/catalogo/guides/offline-sample/versions/r1-v1");
    let html = fs::read_to_string(revision.join("index.html")).unwrap();
    assert!(!html.contains("Testo esterno non verificato"));
    support::assert_sample_pixels(&fs::read(revision.join("risorse/immagine-0-1.png")).unwrap());
    assert!(
        !archive
            .open_project("offline-sample")
            .unwrap()
            .publication_status()
            .unwrap()
            .verified
    );
}

#[test]
fn retry_binds_exact_json_and_resource_bytes_and_never_trusts_snapshot_html_or_scripts() {
    let root = tempfile::tempdir().unwrap();
    let archive = Archive::open(root.path()).unwrap();
    let source = legacy(root.path(), "sample");
    let mut opened = archive.open_project("offline-sample").unwrap();
    let catalog = root.path().join("pubblicato/catalogo");
    fs::write(&catalog, b"foreign destination").unwrap();
    assert!(
        opened
            .confirm_and_publish("indipendente", "2026-06-01", true)
            .unwrap()
            .verified
    );
    let captured_json = fs::read(source.join("progetto.json")).unwrap();
    let metadata: Value =
        serde_json::from_slice(&fs::read(source.join(".verifica.json")).unwrap()).unwrap();
    let snapshot = source.join(metadata["directory"].as_str().unwrap());
    let resource = source.join("risorse/schermata.png");
    let original = fs::read(&resource).unwrap();
    fs::write(&resource, b"not verified").unwrap();
    assert!(!opened.publication_status().unwrap().verified);
    assert!(opened.retry_publication().is_err());
    assert_eq!(fs::read(&catalog).unwrap(), b"foreign destination");
    fs::write(&resource, &original).unwrap();
    assert!(opened.publication_status().unwrap().verified);
    let mut whitespace = captured_json.clone();
    whitespace.push(b' ');
    fs::write(source.join("progetto.json"), &whitespace).unwrap();
    let mut external = archive.open_project("offline-sample").unwrap();
    assert!(external.retry_publication().is_err());
    fs::write(source.join("progetto.json"), &captured_json).unwrap();
    fs::write(snapshot.join("progetto.json"), b"{}").unwrap();
    assert!(opened.retry_publication().is_err());
    fs::write(snapshot.join("progetto.json"), &captured_json).unwrap();
    fs::write(snapshot.join("index.html"), b"<script>hostile()</script>").unwrap();
    fs::write(snapshot.join("reader.js"), b"hostile()").unwrap();
    fs::remove_file(&catalog).unwrap();
    assert!(opened.retry_publication().unwrap().published);
    let revision = catalog.join("guides/offline-sample/versions/r1-v1");
    assert!(!fs::read_to_string(revision.join("index.html"))
        .unwrap()
        .contains("hostile()"));
    assert!(!fs::read_to_string(revision.join("reader.js"))
        .unwrap()
        .contains("hostile()"));
    support::assert_sample_pixels(&fs::read(revision.join("risorse/immagine-0-1.png")).unwrap());
    let published = tree(&catalog);
    let mut hostile = metadata;
    hostile["directory"] = json!("../outside");
    fs::write(
        source.join(".verifica.json"),
        serde_json::to_vec(&hostile).unwrap(),
    )
    .unwrap();
    assert!(opened.retry_publication().is_err());
    assert_eq!(tree(&catalog), published);
}

#[cfg(windows)]
#[test]
fn live_and_snapshot_resource_junctions_cannot_grant_retry_even_with_identical_bytes() {
    let root = tempfile::tempdir().unwrap();
    let archive = Archive::open(root.path()).unwrap();
    let source = legacy(root.path(), "sample");
    let mut opened = archive.open_project("offline-sample").unwrap();
    let catalog = root.path().join("pubblicato/catalogo");
    fs::write(&catalog, b"foreign").unwrap();
    opened
        .confirm_and_publish("indipendente", "2026-06-01", true)
        .unwrap();
    let metadata: Value =
        serde_json::from_slice(&fs::read(source.join(".verifica.json")).unwrap()).unwrap();
    let snapshot = source.join(metadata["directory"].as_str().unwrap());
    for parent in [&source, &snapshot] {
        let resource = parent.join("risorse");
        let safe = parent.join("original-resources");
        fs::rename(&resource, &safe).unwrap();
        let output = std::process::Command::new("cmd")
            .args(["/C", "mklink", "/J"])
            .arg(&resource)
            .arg(&safe)
            .output()
            .unwrap();
        assert!(output.status.success());
        assert!(!opened.publication_status().unwrap().verified);
        assert!(opened.retry_publication().is_err());
        assert_eq!(fs::read(&catalog).unwrap(), b"foreign");
        fs::remove_dir(&resource).unwrap();
        fs::rename(&safe, &resource).unwrap();
    }
    fs::remove_file(&catalog).unwrap();
    assert!(opened.retry_publication().unwrap().published);
}

#[cfg(windows)]
#[test]
fn failed_attestation_write_preserves_the_previous_valid_attestation_and_publication() {
    let root = tempfile::tempdir().unwrap();
    let archive = Archive::open(root.path()).unwrap();
    let source = legacy(root.path(), "sample");
    let mut opened = archive.open_project("offline-sample").unwrap();
    opened
        .confirm_and_publish("indipendente", "2026-06-01", true)
        .unwrap();
    let catalog = root.path().join("pubblicato/catalogo");
    let published = tree(&catalog);
    let before = fs::read(source.join("progetto.json")).unwrap();
    let path = source.join("progetto.json");
    let mut permissions = fs::metadata(&path).unwrap().permissions();
    permissions.set_readonly(true);
    fs::set_permissions(&path, permissions).unwrap();
    let failure = opened.confirm_and_publish("indipendente", "2026-06-02", true);
    let mut permissions = fs::metadata(&path).unwrap().permissions();
    permissions.set_readonly(false);
    fs::set_permissions(&path, permissions).unwrap();
    assert!(failure.is_err());
    assert_eq!(fs::read(&path).unwrap(), before);
    assert_eq!(tree(&catalog), published);
    assert!(opened.publication_status().unwrap().verified);
    assert!(
        archive
            .open_project("offline-sample")
            .unwrap()
            .publication_status()
            .unwrap()
            .published
    );
}

#[test]
fn manual_withdrawal_preserves_sources_versions_and_republishes_after_reopening() {
    let root = tempfile::tempdir().unwrap();
    let archive = Archive::open(root.path()).unwrap();
    let source = legacy(root.path(), "sample");
    let mut opened = archive.open_project("offline-sample").unwrap();
    opened
        .confirm_and_publish("indipendente", "2026-06-01", true)
        .unwrap();
    opened.retry_publication().unwrap();
    let catalog = root.path().join("pubblicato/catalogo");
    assert!(!fs::read_to_string(catalog.join("catalog-state.json"))
        .unwrap()
        .contains("\"withdrawn\""));
    let sources = tree(&source);
    let versions = catalog.join("guides/offline-sample/versions");
    let retained = tree(&versions);
    let before = tree(&catalog);
    opened.withdraw(false).unwrap();
    assert_eq!(tree(&catalog), before);
    let status = opened.withdraw(true).unwrap();
    assert_eq!(status.withdrawn, Some(true));
    assert!(!status.published);
    assert!(status.error.is_none(), "successful withdrawal is not a publication failure");
    assert_eq!(tree(&source), sources);
    assert_eq!(tree(&versions), retained);
    assert!(!fs::read_to_string(catalog.join("index.html"))
        .unwrap()
        .contains("guides/offline-sample/index.html"));
    let warning = fs::read_to_string(catalog.join("guides/offline-sample/index.html")).unwrap();
    assert!(warning.contains("Guida ritirata"));
    assert!(!warning.contains("http-equiv=\"refresh\""));
    let mut reopened = archive.open_project("offline-sample").unwrap();
    assert_eq!(reopened.publication_status().unwrap().withdrawn, Some(true));
    assert!(reopened.retry_publication().unwrap().published);
    assert_eq!(
        tree(&source)
            .into_iter()
            .filter(|(p, _)| p.file_name().unwrap() == "progetto.json")
            .collect::<Vec<_>>(),
        sources
            .into_iter()
            .filter(|(p, _)| p.file_name().unwrap() == "progetto.json")
            .collect::<Vec<_>>()
    );
    for (path, bytes) in &retained {
        assert_eq!(&fs::read(path).unwrap(), bytes);
    }
    assert!(fs::read_to_string(catalog.join("index.html"))
        .unwrap()
        .contains("guides/offline-sample/index.html"));
    assert!(
        fs::read_to_string(catalog.join("guides/offline-sample/index.html"))
            .unwrap()
            .contains("versions/r1-v3/index.html")
    );
    assert_eq!(
        reopened.publication_status().unwrap().withdrawn,
        Some(false)
    );
}

#[test]
fn published_inbound_references_block_withdrawal_without_changing_any_bytes() {
    let root = tempfile::tempdir().unwrap();
    let archive = Archive::open(root.path()).unwrap();
    legacy(root.path(), "sample");
    legacy(root.path(), "linked-sample");
    let mut target = archive.open_project("offline-sample").unwrap();
    target
        .confirm_and_publish("indipendente", "2026-06-01", true)
        .unwrap();
    let mut caller = archive.open_project("cartella-completa").unwrap();
    caller
        .confirm_and_publish("indipendente", "2026-06-01", true)
        .unwrap();
    let before = tree(root.path());
    let error = target.withdraw(true).err().unwrap();
    assert!(error.contains("cartella-completa"));
    assert_eq!(tree(root.path()), before);
    caller.withdraw(true).unwrap();
    assert_eq!(target.withdraw(true).unwrap().withdrawn, Some(true));
    let source = root.path().join("progetti/cartella-completa");
    let before = tree(&source);
    assert!(!caller.readiness("indipendente", "2026-06-02").is_empty());
    assert!(caller
        .confirm_and_publish("indipendente", "2026-06-02", true)
        .is_err());
    assert!(caller.retry_publication().unwrap().error.is_some());
    assert_eq!(
        tree(&source)
            .into_iter()
            .filter(|(p, _)| p.file_name().unwrap() == "progetto.json")
            .collect::<Vec<_>>(),
        before
            .into_iter()
            .filter(|(p, _)| p.file_name().unwrap() == "progetto.json")
            .collect::<Vec<_>>()
    );
    target.retry_publication().unwrap();
    assert!(caller.retry_publication().unwrap().published);
}

#[test]
fn a_state_entry_without_valid_current_publication_cannot_receive_new_attestation() {
    let root = tempfile::tempdir().unwrap();
    let archive = Archive::open(root.path()).unwrap();
    legacy(root.path(), "sample");
    legacy(root.path(), "linked-sample");
    archive
        .open_project("offline-sample")
        .unwrap()
        .confirm_and_publish("indipendente", "2026-06-01", true)
        .unwrap();
    let mut caller = archive.open_project("cartella-completa").unwrap();
    let source = root.path().join("progetti/cartella-completa");
    let before = tree(&source);
    let revision = root
        .path()
        .join("pubblicato/catalogo/guides/offline-sample/versions/r1-v1");
    for (name, missing) in [
        ("index.html", true),
        ("index.html", false),
        ("reader.js", false),
        ("risorse/immagine-0-1.png", false),
    ] {
        let path = revision.join(name);
        let valid = fs::read(&path).unwrap();
        if missing {
            fs::remove_file(&path).unwrap();
        } else {
            fs::write(&path, b"corrotto").unwrap();
        }
        assert!(
            !caller.readiness("indipendente", "2026-06-01").is_empty(),
            "{name}"
        );
        assert!(
            caller
                .confirm_and_publish("indipendente", "2026-06-01", true)
                .is_err(),
            "{name}"
        );
        assert_eq!(tree(&source), before);
        fs::write(path, valid).unwrap();
    }
}

#[cfg(debug_assertions)]
#[test]
fn withdrawal_errors_and_interruptions_recover_the_previous_operational_catalog_on_reopen() {
    if let Some(root) = std::env::var_os("RUNBOOK_WITHDRAWAL_CHILD") {
        let archive = Archive::open(Path::new(&root)).unwrap();
        let result = archive
            .open_project("offline-sample")
            .unwrap()
            .withdraw(true);
        if std::env::var_os("RUNBOOK_PUBLISHER_TEST_FAIL").is_some() {
            assert!(result.is_err());
            return;
        }
        panic!("withdrawal should have been interrupted");
    }
    for (variable, boundary) in [
        ("RUNBOOK_PUBLISHER_TEST_FAIL", "controls"),
        ("RUNBOOK_PUBLISHER_TEST_FAIL", "complete-controls"),
        ("RUNBOOK_PUBLISHER_TEST_ABORT", "controls"),
        ("RUNBOOK_PUBLISHER_TEST_ABORT", "complete-controls"),
        ("RUNBOOK_PUBLISHER_TEST_ABORT", "pending"),
    ] {
        let root = tempfile::tempdir().unwrap();
        let archive = Archive::open(root.path()).unwrap();
        legacy(root.path(), "sample");
        let mut opened = archive.open_project("offline-sample").unwrap();
        opened
            .confirm_and_publish("indipendente", "2026-06-01", true)
            .unwrap();
        opened.retry_publication().unwrap();
        let before = tree(root.path());
        let child = std::process::Command::new(std::env::current_exe().unwrap())
            .args(["--exact", "projects::withdrawal_errors_and_interruptions_recover_the_previous_operational_catalog_on_reopen", "--nocapture"])
            .env("RUNBOOK_WITHDRAWAL_CHILD", root.path()).env(variable, boundary).output().unwrap();
        assert_eq!(
            child.status.success(),
            variable.ends_with("FAIL"),
            "{}",
            String::from_utf8_lossy(&child.stderr)
        );
        if variable.ends_with("ABORT") && boundary == "controls" {
            let index = root.path().join("pubblicato/catalogo/index.html");
            let old = fs::read(&index).unwrap();
            fs::write(&index, b"external control edit").unwrap();
            let tampered = tree(root.path());
            assert!(Archive::open(root.path()).is_err());
            assert_eq!(tree(root.path()), tampered);
            fs::write(index, old).unwrap();
        }
        let reopened = Archive::open(root.path()).unwrap();
        assert_eq!(tree(root.path()), before, "{variable} {boundary}");
        let mut restored = reopened.open_project("offline-sample").unwrap();
        assert_eq!(
            restored.publication_status().unwrap().withdrawn,
            Some(false)
        );
        restored.withdraw(true).unwrap();
        assert!(restored.retry_publication().unwrap().published);
    }
}

#[test]
fn withdrawal_refuses_unknown_catalog_files_without_modifying_sources_or_publication() {
    let root = tempfile::tempdir().unwrap();
    let archive = Archive::open(root.path()).unwrap();
    legacy(root.path(), "sample");
    let mut opened = archive.open_project("offline-sample").unwrap();
    opened
        .confirm_and_publish("indipendente", "2026-06-01", true)
        .unwrap();
    let catalog = root.path().join("pubblicato/catalogo");
    for path in [
        catalog.join("estraneo.txt"),
        catalog.join("guides/offline-sample/versions/r1-v1/risorse/estraneo.txt"),
    ] {
        fs::write(&path, b"do not delete").unwrap();
        let before = tree(root.path());
        assert!(opened.withdraw(true).is_err());
        assert_eq!(tree(root.path()), before);
        fs::remove_file(path).unwrap();
    }
    assert_eq!(opened.withdraw(true).unwrap().withdrawn, Some(true));
}

#[cfg(windows)]
#[test]
fn withdrawal_refuses_junctions_and_rolls_back_filesystem_write_failure() {
    let root = tempfile::tempdir().unwrap();
    let archive = Archive::open(root.path()).unwrap();
    legacy(root.path(), "sample");
    let mut opened = archive.open_project("offline-sample").unwrap();
    opened
        .confirm_and_publish("indipendente", "2026-06-01", true)
        .unwrap();
    let catalog = root.path().join("pubblicato/catalogo");
    let external = tempfile::tempdir().unwrap();
    let versions = root
        .path()
        .join("pubblicato")
        .join("catalogo")
        .join("guides")
        .join("offline-sample")
        .join("versions");
    let retained = external.path().join("versions");
    fs::rename(&versions, &retained).unwrap();
    let result = std::process::Command::new("cmd")
        .args(["/C", "mklink", "/J"])
        .arg(&versions)
        .arg(&retained)
        .output()
        .unwrap();
    assert!(
        result.status.success(),
        "{} {}",
        String::from_utf8_lossy(&result.stdout),
        String::from_utf8_lossy(&result.stderr)
    );
    let before = tree(root.path());
    let outside = tree(external.path());
    assert!(opened.withdraw(true).is_err());
    assert_eq!(tree(root.path()), before);
    assert_eq!(tree(external.path()), outside);
    fs::remove_dir(&versions).unwrap();
    fs::rename(&retained, &versions).unwrap();
    let before = tree(root.path());
    let index = catalog.join("index.html");
    let mut permissions = fs::metadata(&index).unwrap().permissions();
    permissions.set_readonly(true);
    fs::set_permissions(&index, permissions).unwrap();
    let failure = opened.withdraw(true);
    let mut permissions = fs::metadata(&index).unwrap().permissions();
    permissions.set_readonly(false);
    fs::set_permissions(&index, permissions).unwrap();
    assert!(failure.is_err());
    assert_eq!(tree(root.path()), before);
    assert_eq!(
        Archive::open(root.path())
            .unwrap()
            .open_project("offline-sample")
            .unwrap()
            .publication_status()
            .unwrap()
            .withdrawn,
        Some(false)
    );
}

#[cfg(debug_assertions)]
#[test]
fn interrupted_republication_of_a_withdrawn_guide_reuses_existing_recovery() {
    if let Some(root) = std::env::var_os("RUNBOOK_REPUBLISH_WITHDRAWN_CHILD") {
        let archive = Archive::open(Path::new(&root)).unwrap();
        archive
            .open_project("offline-sample")
            .unwrap()
            .retry_publication()
            .unwrap();
        panic!("republication should have been interrupted");
    }
    for boundary in ["copy", "controls", "pending"] {
        let root = tempfile::tempdir().unwrap();
        let archive = Archive::open(root.path()).unwrap();
        let source = legacy(root.path(), "sample");
        let mut opened = archive.open_project("offline-sample").unwrap();
        opened
            .confirm_and_publish("indipendente", "2026-06-01", true)
            .unwrap();
        opened.withdraw(true).unwrap();
        let json = fs::read(source.join("progetto.json")).unwrap();
        let first = root
            .path()
            .join("pubblicato/catalogo/guides/offline-sample/versions/r1-v1");
        let retained = tree(&first);
        let child = std::process::Command::new(std::env::current_exe().unwrap())
            .args([
                "--exact",
                "projects::interrupted_republication_of_a_withdrawn_guide_reuses_existing_recovery",
                "--nocapture",
            ])
            .env("RUNBOOK_REPUBLISH_WITHDRAWN_CHILD", root.path())
            .env("RUNBOOK_PUBLISHER_TEST_ABORT", boundary)
            .output()
            .unwrap();
        assert!(!child.status.success());
        let reopened = Archive::open(root.path()).unwrap();
        assert_eq!(tree(&first), retained);
        assert_eq!(fs::read(source.join("progetto.json")).unwrap(), json);
        let mut project = reopened.open_project("offline-sample").unwrap();
        assert_eq!(
            project.publication_status().unwrap().withdrawn,
            Some(boundary == "copy")
        );
        assert!(project.retry_publication().unwrap().published);
        assert_eq!(project.publication_status().unwrap().withdrawn, Some(false));
    }
}

#[test]
fn reopen_reports_missing_or_corrupt_publication_without_losing_valid_verification() {
    for damage in ["missing", "state", "html"] {
        let root = tempfile::tempdir().unwrap();
        let archive = Archive::open(root.path()).unwrap();
        legacy(root.path(), "sample");
        let mut opened = archive.open_project("offline-sample").unwrap();
        assert!(opened.confirm_and_publish("indipendente", "2026-06-01", true).unwrap().published);
        let catalog = root.path().join("pubblicato/catalogo");
        match damage {
            "missing" => fs::remove_dir_all(&catalog).unwrap(),
            "state" => fs::write(catalog.join("catalog-state.json"), b"{}").unwrap(),
            _ => fs::write(catalog.join("guides/offline-sample/versions/r1-v1/index.html"), b"truncated").unwrap(),
        }
        drop(opened);
        drop(archive);
        let archive = Archive::open(root.path()).unwrap();
        let mut reopened = archive.open_project("offline-sample").unwrap();
        let status = reopened.publication_status().unwrap();
        assert!(status.verified, "{damage}: verification remains valid");
        assert!(!status.published, "{damage}: unavailable publication must not claim success");
        assert!(status.error.is_some(), "{damage}");
        assert!(status.path.is_none(), "{damage}");
        if damage == "missing" {
            assert!(reopened.retry_publication().unwrap().published);
        } else {
            let before = tree(&catalog);
            assert!(!reopened.retry_publication().unwrap().published);
            assert_eq!(tree(&catalog), before, "never overwrite corrupt catalog");
        }
    }
}

#[test]
fn confirmed_multiversion_cleanup_protects_current_publication_and_all_sources() {
    let root = tempfile::tempdir().unwrap();
    let archive = Archive::open(root.path()).unwrap();
    let source = legacy(root.path(), "sample");
    let mut opened = archive.open_project("offline-sample").unwrap();
    opened.confirm_and_publish("indipendente", "2026-06-01", true).unwrap();
    let mut draft = opened.project().clone();
    draft.title = "Seconda revisione".into();
    opened.save(draft).unwrap();
    let status = opened.confirm_and_publish("indipendente", "2026-06-02", true).unwrap();
    assert!(status.previous_versions);
    let catalog = root.path().join("pubblicato/catalogo");
    let versions = catalog.join("guides/offline-sample/versions");
    let current = tree(&versions.join("r2-v2"));
    let sources = tree(&source);
    let before = tree(&catalog);
    archive.cleanup_previous("offline-sample", false).unwrap();
    assert_eq!(tree(&catalog), before);
    archive.cleanup_previous("offline-sample", true).unwrap();
    assert!(!versions.join("r1-v1").exists());
    assert_eq!(tree(&versions.join("r2-v2")), current);
    assert_eq!(tree(&source), sources);
    let status = opened.publication_status().unwrap();
    assert!(status.published);
    assert!(!status.previous_versions);
}

#[cfg(windows)]
#[test]
fn cleanup_of_readonly_publication_directories_preserves_current_and_sources() {
    let root = tempfile::tempdir().unwrap();
    let archive = Archive::open(root.path()).unwrap();
    let source = legacy(root.path(), "sample");
    let mut opened = archive.open_project("offline-sample").unwrap();
    assert!(opened.confirm_and_publish("indipendente", "2026-06-01", true).unwrap().published);
    let mut draft = opened.project().clone();
    draft.title = "Seconda revisione".into();
    opened.save(draft).unwrap();
    assert!(opened.confirm_and_publish("indipendente", "2026-06-02", true).unwrap().published);
    assert_eq!(opened.withdraw(true).unwrap().withdrawn, Some(true));
    let catalog = root.path().join("pubblicato/catalogo");
    let versions = catalog.join("guides/offline-sample/versions");
    let prior = versions.join("r1-v1");
    let current = tree(&versions.join("r2-v2"));
    let sources = tree(&source);
    for directory in [&prior, &prior.join("risorse")] {
        let mut permissions = fs::metadata(directory).unwrap().permissions();
        permissions.set_readonly(true);
        fs::set_permissions(directory, permissions).unwrap();
    }
    let foreign = prior.join("risorse/unrecognized.txt");
    fs::write(&foreign, b"preserve").unwrap();
    let before = tree(&catalog);
    assert!(archive.cleanup_previous("offline-sample", true).is_err());
    assert_eq!(tree(&catalog), before, "nonempty unrecognized content must not be removed");
    fs::remove_file(foreign).unwrap();
    let protected = prior.join("index.html");
    let mut permissions = fs::metadata(&protected).unwrap().permissions();
    permissions.set_readonly(true);
    fs::set_permissions(&protected, permissions).unwrap();
    let before = tree(&catalog);
    assert!(archive.cleanup_previous("offline-sample", true).is_err());
    assert_eq!(tree(&catalog), before, "readonly files remain protected");
    let mut permissions = fs::metadata(&protected).unwrap().permissions();
    permissions.set_readonly(false);
    fs::set_permissions(&protected, permissions).unwrap();
    use std::os::windows::fs::OpenOptionsExt;
    let lock = fs::OpenOptions::new().access_mode(1).share_mode(1)
        .custom_flags(windows_sys::Win32::Storage::FileSystem::FILE_FLAG_BACKUP_SEMANTICS)
        .open(prior.join("risorse")).unwrap();
    assert!(archive.cleanup_previous("offline-sample", true).is_err());
    assert!(prior.join("manifest.json").exists(), "partial cleanup remains recognizable");
    assert!(prior.join("risorse").exists());
    assert_eq!(tree(&versions.join("r2-v2")), current);
    assert_eq!(tree(&source), sources);
    drop(lock);
    let result = archive.cleanup_previous("offline-sample", true);
    assert!(result.is_ok(), "cleanup of owned directory customization attributes: {result:?}");
    assert!(!prior.exists());
    archive.cleanup_previous("offline-sample", true).unwrap();
    assert_eq!(tree(&versions.join("r2-v2")), current);
    assert_eq!(tree(&source), sources);
    let status = opened.publication_status().unwrap();
    assert_eq!(status.withdrawn, Some(true));
    assert!(!status.previous_versions);
}

#[test]
fn republishing_target_lists_operational_callers_for_review_without_invalidating_them() {
    let root = tempfile::tempdir().unwrap();
    let archive = Archive::open(root.path()).unwrap();
    legacy(root.path(), "sample");
    legacy(root.path(), "linked-sample");
    let mut target = archive.open_project("offline-sample").unwrap();
    target.confirm_and_publish("indipendente", "2026-06-01", true).unwrap();
    let mut caller = archive.open_project("cartella-completa").unwrap();
    assert!(caller.confirm_and_publish("indipendente", "2026-06-01", true).unwrap().published);
    let caller_source = tree(&root.path().join("progetti/cartella-completa"));
    let caller_publication = tree(&root.path().join("pubblicato/catalogo/guides/cartella-completa"));
    let mut draft = target.project().clone();
    draft.title = "Destinazione aggiornata".into();
    target.save(draft).unwrap();
    let status = target.confirm_and_publish("indipendente", "2026-06-02", true).unwrap();
    let status = serde_json::to_value(status).unwrap();
    assert_eq!(status["coherence_review"], json!(["Verificare la cartella del catalogo (cartella-completa)"]));
    assert_eq!(tree(&root.path().join("progetti/cartella-completa")), caller_source);
    assert_eq!(tree(&root.path().join("pubblicato/catalogo/guides/cartella-completa")), caller_publication);
    assert!(caller.publication_status().unwrap().published);
    caller.withdraw(true).unwrap();
    let status = serde_json::to_value(target.publication_status().unwrap()).unwrap();
    assert_eq!(status["coherence_review"], json!([]));
}

#[test]
fn publication_status_verifies_snapshot_without_recomposing_media_while_publish_paths_still_validate() {
    let root = tempfile::tempdir().unwrap();
    let archive = Archive::open(root.path()).unwrap();
    let source = legacy(root.path(), "sample");
    let mut opened = archive.open_project("offline-sample").unwrap();

    let original_png = fs::read(source.join("risorse/schermata.png")).unwrap();
    let objects = vec![runbook_publisher::ImageObject {
        id: "nota-1".into(),
        kind: runbook_publisher::ImageObjectKind::Rectangle,
        direction: None,
        x: 0,
        y: 0,
        width: 1,
        height: 1,
        text: None,
    }];
    let layer_path = opened
        .create_annotation_layer(&objects, &original_png)
        .unwrap();
    let mut edited = opened.project().clone();
    edited.schema_version = 3;
    edited.steps[0].blocks[1] = Block::Editedimage {
        path: "risorse/schermata.png".into(),
        alt: "Schermata annotata".into(),
        edit: runbook_publisher::ImageEdit {
            version: 1,
            objects,
            layer: Some(layer_path.clone()),
            crop: None,
            masks: vec![],
        },
    };
    opened.save(edited).unwrap();

    let catalog = root.path().join("pubblicato/catalogo");
    fs::write(&catalog, b"foreign destination").unwrap();
    let confirmed = opened
        .confirm_and_publish("indipendente", "2026-06-01", true)
        .unwrap();
    assert!(confirmed.verified);
    assert!(!confirmed.published);

    let metadata: Value =
        serde_json::from_slice(&fs::read(source.join(".verifica.json")).unwrap()).unwrap();
    let snapshot = source.join(metadata["directory"].as_str().unwrap());

    for (relative, corrupt_bytes) in [
        ("risorse/schermata.png", b"not-a-valid-png".as_slice()),
        (layer_path.as_str(), b"not-a-valid-layer-png".as_slice()),
        ("risorse/esempio.mp4", b"not-a-valid-mp4".as_slice()),
    ] {
        let live_file = source.join(relative);
        let snapshot_file = snapshot.join(relative);
        let original = fs::read(&live_file).unwrap();

        fs::write(&live_file, corrupt_bytes).unwrap();
        fs::write(&snapshot_file, corrupt_bytes).unwrap();

        assert!(
            opened.publication_status().unwrap().verified,
            "publication_status should not decode/recompose {relative}"
        );
        assert!(
            !opened.readiness("indipendente", "2026-06-02").is_empty(),
            "readiness must still reject invalid {relative}"
        );
        assert!(
            opened
                .confirm_and_publish("indipendente", "2026-06-02", true)
                .is_err(),
            "confirm_and_publish must still reject invalid {relative}"
        );
        assert!(
            opened.retry_publication().is_err(),
            "retry_publication must still reject invalid {relative}"
        );

        fs::write(&live_file, &original).unwrap();
        fs::write(&snapshot_file, &original).unwrap();
    }

    fs::remove_file(&catalog).unwrap();
    assert!(opened.retry_publication().unwrap().published);
}

#[test]
fn publication_status_detects_live_metadata_and_snapshot_tampering() {
    let root = tempfile::tempdir().unwrap();
    let archive = Archive::open(root.path()).unwrap();
    let source = legacy(root.path(), "sample");
    let mut opened = archive.open_project("offline-sample").unwrap();

    let original_png = fs::read(source.join("risorse/schermata.png")).unwrap();
    let objects = vec![runbook_publisher::ImageObject {
        id: "nota-1".into(),
        kind: runbook_publisher::ImageObjectKind::Rectangle,
        direction: None,
        x: 0,
        y: 0,
        width: 1,
        height: 1,
        text: None,
    }];
    let layer_path = opened
        .create_annotation_layer(&objects, &original_png)
        .unwrap();
    let mut edited = opened.project().clone();
    edited.schema_version = 3;
    edited.steps[0].blocks[1] = Block::Editedimage {
        path: "risorse/schermata.png".into(),
        alt: "Schermata annotata".into(),
        edit: runbook_publisher::ImageEdit {
            version: 1,
            objects,
            layer: Some(layer_path.clone()),
            crop: None,
            masks: vec![],
        },
    };
    opened.save(edited).unwrap();
    assert!(opened
        .confirm_and_publish("indipendente", "2026-06-01", true)
        .unwrap()
        .published);
    assert!(opened.publication_status().unwrap().verified);

    let metadata_bytes = fs::read(source.join(".verifica.json")).unwrap();
    let metadata: Value = serde_json::from_slice(&metadata_bytes).unwrap();
    let snapshot = source.join(metadata["directory"].as_str().unwrap());
    let verified_json = fs::read(source.join("progetto.json")).unwrap();

    let mut whitespace = verified_json.clone();
    whitespace.push(b' ');
    fs::write(source.join("progetto.json"), &whitespace).unwrap();
    assert!(!opened.publication_status().unwrap().verified);
    assert!(!archive
        .open_project("offline-sample")
        .unwrap()
        .publication_status()
        .unwrap()
        .verified);
    fs::write(source.join("progetto.json"), &verified_json).unwrap();
    assert!(opened.publication_status().unwrap().verified);

    fs::write(snapshot.join("progetto.json"), b"{}").unwrap();
    assert!(!opened.publication_status().unwrap().verified);
    fs::write(snapshot.join("progetto.json"), &verified_json).unwrap();
    assert!(opened.publication_status().unwrap().verified);

    for tampered_meta in [
        Some(serde_json::to_vec(&json!({"directory": "../outside", "status": metadata["status"]})).unwrap()),
        Some(serde_json::to_vec(&json!({"directory": ".verifica-", "status": metadata["status"]})).unwrap()),
        Some(b"{not-json".to_vec()),
        None,
    ] {
        if let Some(bytes) = tampered_meta {
            fs::write(source.join(".verifica.json"), bytes).unwrap();
        } else {
            fs::remove_file(source.join(".verifica.json")).unwrap();
        }
        assert!(!opened.publication_status().unwrap().verified);
    }
    fs::write(source.join(".verifica.json"), &metadata_bytes).unwrap();
    assert!(opened.publication_status().unwrap().verified);

    for relative in ["risorse/schermata.png", layer_path.as_str(), "risorse/esempio.mp4"] {
        let live_file = source.join(relative);
        let snapshot_file = snapshot.join(relative);
        let original = fs::read(&live_file).unwrap();

        fs::write(&live_file, b"live-tampered").unwrap();
        assert!(
            !opened.publication_status().unwrap().verified,
            "live divergence must invalidate verification for {relative}"
        );
        fs::write(&live_file, &original).unwrap();

        fs::write(&snapshot_file, b"snapshot-tampered").unwrap();
        assert!(
            !opened.publication_status().unwrap().verified,
            "snapshot divergence must invalidate verification for {relative}"
        );

        fs::remove_file(&snapshot_file).unwrap();
        assert!(
            !opened.publication_status().unwrap().verified,
            "missing snapshot resource must invalidate verification for {relative}"
        );

        fs::write(&snapshot_file, &original).unwrap();
        assert!(opened.publication_status().unwrap().verified);
    }

    for (pointer, replacement) in [
        ("/verification", Value::Null),
        ("/verification/revision", json!(999)),
        ("/verification/verifier", json!("autore-campione")),
        ("/verification/date", json!("2026-02-30")),
    ] {
        let mut tampered: Value = serde_json::from_slice(&verified_json).unwrap();
        *tampered.pointer_mut(pointer).unwrap() = replacement.clone();
        let bytes = serde_json::to_vec_pretty(&tampered).unwrap();
        fs::write(source.join("progetto.json"), &bytes).unwrap();
        fs::write(snapshot.join("progetto.json"), &bytes).unwrap();
        let reopened = archive.open_project("offline-sample").unwrap();
        assert!(
            !reopened.publication_status().unwrap().verified,
            "tampered verification metadata {pointer}={replacement} must not be treated as verified"
        );
    }
    fs::write(source.join("progetto.json"), &verified_json).unwrap();
    fs::write(snapshot.join("progetto.json"), &verified_json).unwrap();
    assert!(archive
        .open_project("offline-sample")
        .unwrap()
        .publication_status()
        .unwrap()
        .verified);
}

#[test]
fn archive_lock_excludes_concurrent_local_processes_and_releases_on_exit() {
    use std::io::{Read, Write};

    #[cfg(windows)]
    const STATE_VAR: &str = "LOCALAPPDATA";
    #[cfg(not(windows))]
    const STATE_VAR: &str = "XDG_STATE_HOME";

    if let Ok(role) = std::env::var("RUNBOOK_ARCHIVE_LOCK_ROLE") {
        let root = std::path::PathBuf::from(std::env::var_os("RUNBOOK_ARCHIVE_LOCK_ROOT").unwrap());
        let project_id = std::env::var("RUNBOOK_ARCHIVE_LOCK_PROJECT").unwrap();
        match role.as_str() {
            "holder" | "verify_release" => {
                let archive = Archive::open(&root).unwrap();
                let mut opened = archive.open_project(&project_id).unwrap();
                let mut edited = opened.project().clone();
                edited.title = if role == "holder" {
                    "Salvato dal processo holder".into()
                } else {
                    "Salvato dopo rilascio lock".into()
                };
                opened.save(edited).unwrap();
            }
            "contender" => {
                for candidate in [root.clone(), root.join(".")] {
                    let error = match Archive::open(&candidate) {
                        Ok(_) => panic!("second local process must not open archive while locked"),
                        Err(error) => error,
                    };
                    assert_eq!(
                        error,
                        "Operazione in corso: archivio temporaneamente in sola lettura"
                    );
                }
            }
            other => panic!("unexpected role: {other}"),
        }
        return;
    }

    let root = tempfile::tempdir().unwrap();
    let state_dir = tempfile::tempdir().unwrap();
    let archive = Archive::open(root.path()).unwrap();
    let opened = archive.create().unwrap();
    let project_id = opened.project().id.clone();

    let child = |role: &str| {
        let mut command = std::process::Command::new(std::env::current_exe().unwrap());
        command
            .args([
                "--exact",
                "projects::archive_lock_excludes_concurrent_local_processes_and_releases_on_exit",
                "--nocapture",
            ])
            .env("RUNBOOK_ARCHIVE_LOCK_ROLE", role)
            .env("RUNBOOK_ARCHIVE_LOCK_ROOT", root.path())
            .env("RUNBOOK_ARCHIVE_LOCK_PROJECT", &project_id)
            .env(STATE_VAR, state_dir.path());
        command
    };

    let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let mut holder = child("holder")
        .env("RUNBOOK_SAVE_TEST_GATE", listener.local_addr().unwrap().to_string())
        .spawn()
        .unwrap();

    let (mut gate, _) = listener.accept().unwrap();
    let mut ready = [0; 5];
    gate.read_exact(&mut ready).unwrap();

    let lock_dir = state_dir.path().join("runbook-publisher");
    let lock_files: Vec<String> = fs::read_dir(&lock_dir)
        .unwrap()
        .map(|entry| entry.unwrap().file_name().to_string_lossy().into_owned())
        .filter(|name| name.ends_with(".lock"))
        .collect();
    assert_eq!(lock_files.len(), 1, "expected a single OS state lock file");
    let hash_part = lock_files[0].strip_suffix(".lock").unwrap();
    assert_eq!(hash_part.len(), 16);
    assert!(hash_part.bytes().all(|b| b.is_ascii_hexdigit()));

    let mut stack = vec![root.path().to_path_buf()];
    while let Some(dir) = stack.pop() {
        for entry in fs::read_dir(&dir).unwrap() {
            let path = entry.unwrap().path();
            if path.is_dir() {
                stack.push(path);
            } else {
                assert_ne!(
                    path.extension().and_then(|ext| ext.to_str()),
                    Some("lock"),
                    "no lock file may be created inside the archive directory: {}",
                    path.display()
                );
            }
        }
    }

    let contender = child("contender").output().unwrap();
    let _ = gate.write_all(b"x");
    let holder_status = holder.wait().unwrap();

    assert!(
        holder_status.success(),
        "holder process failed with status {holder_status}"
    );
    assert!(
        contender.status.success(),
        "contender check failed: {} {}",
        String::from_utf8_lossy(&contender.stdout),
        String::from_utf8_lossy(&contender.stderr)
    );

    let after_release = child("verify_release").output().unwrap();
    assert!(
        after_release.status.success(),
        "archive must be lockable again after holder exits: {} {}",
        String::from_utf8_lossy(&after_release.stdout),
        String::from_utf8_lossy(&after_release.stderr)
    );

    let kill_listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let mut killed_holder = child("holder")
        .env(
            "RUNBOOK_SAVE_TEST_GATE",
            kill_listener.local_addr().unwrap().to_string(),
        )
        .spawn()
        .unwrap();

    let (mut kill_gate, _) = kill_listener.accept().unwrap();
    let mut kill_ready = [0; 5];
    kill_gate.read_exact(&mut kill_ready).unwrap();
    killed_holder.kill().unwrap();
    let _ = killed_holder.wait().unwrap();

    let after_kill = child("verify_release").output().unwrap();
    assert!(
        after_kill.status.success(),
        "archive must be lockable again after holder is killed: {} {}",
        String::from_utf8_lossy(&after_kill.stdout),
        String::from_utf8_lossy(&after_kill.stderr)
    );
}
