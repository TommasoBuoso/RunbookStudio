use runbook_publisher::{render_preview, Archive};
use serde_json::{json, Value};

fn complete(opened: &mut runbook_publisher::OpenProject, title: &str) {
    let mut draft = opened.project().clone();
    draft.title = title.into();
    draft.authors = vec!["autore".into()];
    draft.maintainer = "autore".into();
    draft.steps[0].title = "Controlla".into();
    draft.steps[0].expected = "OK".into();
    draft.steps[0].blocks = vec![runbook_publisher::Block::Warning {
        text: "Leggi".into(),
    }];
    opened.save(draft).unwrap();
}

#[test]
fn nested_guide_paths_use_latest_publication_and_all_catalog_guards() {
    let root = tempfile::tempdir().unwrap();
    let archive = Archive::open(root.path()).unwrap();
    let mut target = archive.create().unwrap();
    complete(&mut target, "Soccorso");
    let mut caller = archive.create().unwrap();
    complete(&mut caller, "Chiamante");
    assert!(caller.guide_options().unwrap().is_empty());
    let target_id = target.project().id.clone();
    let mut draft = serde_json::to_value(caller.project()).unwrap();
    draft["steps"][0]["blocks"] = json!([{"type":"choice","alternatives":[
        {"label":"Se errore","target":{"type":"guide","id":target_id}}
    ]}]);
    caller.save(serde_json::from_value(draft).unwrap()).unwrap();
    let bytes = std::fs::read(
        root.path()
            .join("progetti")
            .join(&caller.project().id)
            .join("progetto.json"),
    )
    .unwrap();
    assert!(!caller.readiness("collega", "2026-06-01").is_empty());
    assert!(caller
        .confirm_and_publish("collega", "2026-06-01", true)
        .is_err());
    assert!(caller.project().verification.is_none());
    assert_eq!(
        bytes,
        std::fs::read(
            root.path()
                .join("progetti")
                .join(&caller.project().id)
                .join("progetto.json")
        )
        .unwrap()
    );
    assert!(
        target
            .confirm_and_publish("collega", "2026-06-01", true)
            .unwrap()
            .published
    );
    assert_eq!(caller.guide_options().unwrap()[0].id, target_id);
    assert!(target.guide_options().unwrap().is_empty());
    assert!(caller.readiness("collega", "2026-06-01").is_empty());
    assert!(
        caller
            .confirm_and_publish("collega", "2026-06-01", true)
            .unwrap()
            .published
    );
    let catalog = root.path().join("pubblicato/catalogo");
    let state: Value =
        serde_json::from_slice(&std::fs::read(catalog.join("catalog-state.json")).unwrap())
            .unwrap();
    let caller_version = state["guides"][&caller.project().id]["current"]
        .as_str()
        .unwrap();
    let version = catalog
        .join("guides")
        .join(&caller.project().id)
        .join("versions")
        .join(caller_version);
    let html_before = std::fs::read(version.join("index.html")).unwrap();
    assert!(
        String::from_utf8_lossy(&html_before).contains(&format!("../../../{target_id}/index.html"))
    );
    let manifest: Value =
        serde_json::from_slice(&std::fs::read(version.join("manifest.json")).unwrap()).unwrap();
    assert_eq!(manifest["references"], json!([target_id]));
    assert!(target.withdraw(true).is_err());
    complete(&mut target, "Soccorso aggiornato");
    let status = target
        .confirm_and_publish("collega", "2026-06-01", true)
        .unwrap();
    assert!(status.published);
    assert!(status
        .coherence_review
        .iter()
        .any(|s| s.contains(&caller.project().id)));
    assert_eq!(
        html_before,
        std::fs::read(version.join("index.html")).unwrap()
    );
    // Replace the choice reference: the parent error path alone still blocks withdrawal.
    let mut changed = caller.project().clone();
    changed.steps[0].error_path = Some(runbook_publisher::Target::Guide {
        id: target_id.clone(),
    });
    changed.steps[0].blocks = vec![runbook_publisher::Block::Warning {
        text: "Solo errore".into(),
    }];
    caller.save(changed).unwrap();
    assert!(
        caller
            .confirm_and_publish("collega", "2026-06-01", true)
            .unwrap()
            .published
    );
    assert!(target.withdraw(true).is_err());
    let mut changed = caller.project().clone();
    changed.steps[0].error_path = None;
    caller.save(changed).unwrap();
    assert!(
        caller
            .confirm_and_publish("collega", "2026-06-01", true)
            .unwrap()
            .published
    );
    assert_eq!(target.withdraw(true).unwrap().withdrawn, Some(true));
    assert!(caller.guide_options().unwrap().is_empty());
    let mut changed = caller.project().clone();
    changed.steps[0].error_path = Some(runbook_publisher::Target::Guide { id: target_id });
    caller.save(changed).unwrap();
    assert!(!caller.readiness("collega", "2026-06-01").is_empty());
    assert!(caller
        .confirm_and_publish("collega", "2026-06-01", true)
        .is_err());
    assert!(caller.project().verification.is_none());
}

#[test]
fn incomplete_and_deleted_destinations_save_but_never_attest_and_undo_restores_identity() {
    let root = tempfile::tempdir().unwrap();
    let archive = Archive::open(root.path()).unwrap();
    let mut opened = archive.create().unwrap();
    complete(&mut opened, "Percorsi");
    let mut value = serde_json::to_value(opened.project()).unwrap();
    value["steps"].as_array_mut().unwrap().push(json!({
        "id":"destinazione", "title":"Prima", "expected":"OK", "alternative":null,
        "blocks":[{"type":"warning","text":"Leggi"}]
    }));
    value["steps"][0]["blocks"] = json!([{"type":"choice","alternatives":[
        {"label":"Continua","target":{"type":"step","id":"destinazione"}}
    ]}]);
    value["steps"][0]["error_path"] = json!({"type":"step","id":"destinazione"});
    opened.save(serde_json::from_value(value).unwrap()).unwrap();
    assert!(opened.readiness("collega", "2026-06-01").is_empty());
    let intact = opened.project().clone();
    for alternative in [
        json!({"label":"", "target":{"type":"step","id":"destinazione"}}),
        json!({"label":"Continua", "target":null}),
        json!({"label":"Continua", "target":{"type":"guide","id":""}}),
    ] {
        let mut value = serde_json::to_value(&intact).unwrap();
        value["revision"] = json!(opened.project().revision);
        value["steps"][0]["blocks"][0]["alternatives"][0] = alternative;
        opened.save(serde_json::from_value(value).unwrap()).unwrap();
        assert!(!opened.readiness("collega", "2026-06-01").is_empty());
        assert!(opened
            .confirm_and_publish("collega", "2026-06-01", true)
            .is_err());
        assert!(opened.project().verification.is_none());
    }
    let mut deleted = intact.clone();
    deleted.revision = opened.project().revision;
    deleted.steps.remove(1);
    opened.save(deleted).unwrap();
    let mut reopened = archive.open_project(&opened.project().id).unwrap();
    assert!(
        render_preview(reopened.project())
            .unwrap()
            .matches("Destinazione mancante")
            .count()
            >= 2
    );
    assert!(reopened
        .confirm_and_publish("collega", "2026-06-01", true)
        .is_err());
    let mut undo = intact;
    undo.revision = reopened.project().revision;
    undo.steps[1].title = "Rinominata".into();
    reopened.save(undo).unwrap();
    assert_eq!(reopened.project().steps[1].id, "destinazione");
    assert!(reopened.readiness("collega", "2026-06-01").is_empty());
    assert!(
        reopened
            .confirm_and_publish("collega", "2026-06-01", true)
            .unwrap()
            .published
    );
}

#[test]
fn choices_and_legacy_paths_survive_verification_recovery_without_rewriting_on_open() {
    let root = tempfile::tempdir().unwrap();
    let archive = Archive::open(root.path()).unwrap();
    let mut opened = archive.create().unwrap();
    complete(&mut opened, "Compatibilità");
    let mut value = serde_json::to_value(opened.project()).unwrap();
    value["steps"][0]["alternative"] = json!("primo");
    value["steps"][0]["blocks"] = json!([
        {"type":"stepref","step":"primo","label":"Riprova legacy"},
        {"type":"choice","alternatives":[{"label":"Riprova","target":{"type":"step","id":"primo"}}]}
    ]);
    value["steps"][0]["error_path"] = json!({"type":"step","id":"primo"});
    opened.save(serde_json::from_value(value).unwrap()).unwrap();
    assert!(
        opened
            .confirm_and_publish("collega", "2026-06-01", true)
            .unwrap()
            .published
    );
    let path = root
        .path()
        .join("progetti")
        .join(&opened.project().id)
        .join("progetto.json");
    let verified = std::fs::read(&path).unwrap();
    let mut reopened = archive.open_project(&opened.project().id).unwrap();
    assert!(reopened.publication_status().unwrap().verified);
    assert_eq!(verified, std::fs::read(&path).unwrap());
    let mut local = reopened.project().clone();
    local.steps[0].title = "Recuperata".into();
    reopened.preserve_local(local).unwrap();
    let recovered = reopened.recovery_project().unwrap();
    assert_eq!(recovered.steps[0].alternative.as_deref(), Some("primo"));
    assert_eq!(
        recovered.steps[0].blocks,
        reopened.project().steps[0].blocks
    );
    assert_eq!(
        recovered.steps[0].error_path,
        reopened.project().steps[0].error_path
    );
    assert!(recovered.verification.is_none());
    assert_eq!(verified, std::fs::read(&path).unwrap());
    reopened.resolve_recovery(true).unwrap();
    let restored = archive.open_project(&opened.project().id).unwrap();
    assert_eq!(restored.project().steps[0].title, "Recuperata");
    let html = render_preview(restored.project()).unwrap();
    assert!(html.contains("Riprova legacy"));
    assert!(html.contains("In caso di errore: percorso alternativo (legacy)"));
}

#[test]
fn untrusted_choice_and_error_ids_cannot_be_used_as_paths_or_active_html() {
    let root = tempfile::tempdir().unwrap();
    let archive = Archive::open(root.path()).unwrap();
    let mut opened = archive.create().unwrap();
    complete(&mut opened, "Sicurezza");
    let original = opened.project().clone();
    for id in [
        "../segreto",
        "C:/segreto",
        "javascript:alert(1)",
        "x\" onclick=\"alert(1)",
        "nul",
        "a/b",
        "a\\b",
    ] {
        for kind in ["step", "guide"] {
            for error in [false, true] {
                let mut value = serde_json::to_value(&original).unwrap();
                let target = json!({"type":kind,"id":id});
                if error {
                    value["steps"][0]["error_path"] = target;
                } else {
                    value["steps"][0]["blocks"] =
                        json!([{"type":"choice","alternatives":[{"label":"Via","target":target}]}]);
                }
                let malicious = serde_json::from_value(value).unwrap();
                assert!(render_preview(&malicious).is_err());
                assert!(opened.save(malicious).is_err());
                assert_eq!(
                    archive.open_project(&original.id).unwrap().project(),
                    &original
                );
            }
        }
    }
    let mut value = serde_json::to_value(&original).unwrap();
    value["steps"][0]["blocks"] = json!([{"type":"choice","alternatives":[
        {"label":"<img src=x onerror=alert(1)>","target":{"type":"step","id":"primo"}}
    ]}]);
    opened.save(serde_json::from_value(value).unwrap()).unwrap();
    let html = render_preview(opened.project()).unwrap();
    assert!(html.contains("&lt;img src=x onerror=alert(1)&gt;"));
    assert!(!html.contains("<img"));
}

#[test]
fn author_composes_reorders_edits_and_reopens_choices_and_error_paths() {
    let root = tempfile::tempdir().unwrap();
    let archive = Archive::open(root.path()).unwrap();
    let mut opened = archive.create().unwrap();
    let mut draft = serde_json::to_value(opened.project()).unwrap();
    draft["steps"] = json!([
        {"id":"primo","title":"Controlla","expected":"OK","alternative":null,"blocks":[
            {"type":"choice","alternatives":[
                {"label":"Se pronto","target":{"type":"step","id":"secondo"}},
                {"label":"Da completare","target":null}
            ]}
        ],"error_path":{"type":"guide","id":"soccorso"}},
        {"id":"secondo","title":"Continua","expected":"Fine","alternative":null,"blocks":[{"type":"warning","text":"Attenzione"}]}
    ]);
    opened.save(serde_json::from_value(draft).unwrap()).unwrap();
    let mut edited = serde_json::to_value(opened.project()).unwrap();
    edited["steps"][1]["title"] = json!("Titolo cambiato");
    edited["steps"][0]["blocks"][0]["alternatives"]
        .as_array_mut()
        .unwrap()
        .swap(0, 1);
    edited["steps"][0]["blocks"][0]["alternatives"][1]["label"] = json!("Se funziona <bene>");
    opened
        .save(serde_json::from_value(edited).unwrap())
        .unwrap();
    let reopened = archive.open_project(&opened.project().id).unwrap();
    assert_eq!(reopened.project(), opened.project());
    let html = render_preview(reopened.project()).unwrap();
    assert!(html.contains("Scelta condizionale"));
    assert!(html.contains("href=\"#secondo\">Se funziona &lt;bene&gt;</a>"));
    assert!(html.contains("Destinazione mancante"));
    assert!(html.contains("../../../soccorso/index.html"));
    assert!(html.contains("In caso di errore"));
    assert!(!reopened.readiness("collega", "2026-06-01").is_empty());
    assert!(reopened.project().verification.is_none());
}
