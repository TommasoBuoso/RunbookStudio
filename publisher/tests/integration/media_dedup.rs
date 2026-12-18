use runbook_publisher::{cleanup_previous, publish, publish_to_catalog, recover_catalog, Archive};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{
    collections::{BTreeMap, BTreeSet},
    fs,
    path::{Path, PathBuf},
    process::Command,
    time::{Duration, SystemTime},
};
use tempfile::TempDir;

fn fixture_sample() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../fixtures/sample")
}

fn copy_sample_project(root: &Path, name: &str) -> PathBuf {
    let dest = root.join(name);
    fs::create_dir_all(dest.join("risorse")).unwrap();
    let sample = fixture_sample();
    fs::copy(sample.join("progetto.json"), dest.join("progetto.json")).unwrap();
    fs::copy(sample.join("risorse/schermata.png"), dest.join("risorse/schermata.png")).unwrap();
    fs::copy(sample.join("risorse/esempio.mp4"), dest.join("risorse/esempio.mp4")).unwrap();
    dest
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

fn current_guide(catalog: &Path, id: &str) -> PathBuf {
    let stable = catalog.join("guides").join(id);
    let html = fs::read_to_string(stable.join("index.html")).unwrap();
    let target = html.split("href=\"").nth(1).unwrap().split('"').next().unwrap();
    assert!(target.starts_with("versions/"));
    stable.join(target)
}

#[test]
fn publish_to_catalog_creates_per_guide_media_pool_manifest_v2_and_relative_html_links() {
    let root = TempDir::new().unwrap();
    let project = copy_sample_project(root.path(), "sample");
    let catalog = root.path().join("catalogo");

    publish_to_catalog(&project, &catalog).unwrap();

    let version_index = current_guide(&catalog, "offline-sample");
    let version_dir = version_index.parent().unwrap();
    let media_dir = catalog.join("guides/offline-sample/media");

    assert!(media_dir.is_dir());
    assert!(!version_dir.join("risorse").exists());

    let manifest: Value =
        serde_json::from_slice(&fs::read(version_dir.join("manifest.json")).unwrap()).unwrap();
    assert_eq!(manifest["schema_version"], 2);
    assert_eq!(manifest["guide_id"], "offline-sample");
    assert_eq!(manifest["revision"], 1);
    let published_at = manifest["published_at"].as_str().unwrap();
    assert_eq!(published_at.len(), 20);
    assert!(published_at.ends_with('Z'));
    assert_eq!(&published_at[10..11], "T");

    let files: Vec<&str> = manifest["files"]
        .as_array()
        .unwrap()
        .iter()
        .map(|v| v.as_str().unwrap())
        .collect();
    assert_eq!(files, vec!["favicon.svg", "index.html", "reader.css", "reader.js"]);

    let media: Vec<&str> = manifest["media"]
        .as_array()
        .unwrap()
        .iter()
        .map(|v| v.as_str().unwrap())
        .collect();
    assert_eq!(media.len(), 2);

    let video_bytes = fs::read(project.join("risorse/esempio.mp4")).unwrap();
    let expected_video = format!("{}.mp4", sha256_hex(&video_bytes));
    assert!(media.contains(&expected_video.as_str()));

    let png_entry = media
        .iter()
        .copied()
        .find(|name| name.ends_with(".png"))
        .unwrap();
    let png_bytes = fs::read(media_dir.join(png_entry)).unwrap();
    assert_eq!(format!("{}.png", sha256_hex(&png_bytes)), png_entry);
    assert_eq!(fs::read(media_dir.join(&expected_video)).unwrap(), video_bytes);

    let html = fs::read_to_string(&version_index).unwrap();
    let expected_img_url = format!("../../media/{png_entry}");
    let expected_vid_url = format!("../../media/{expected_video}");
    assert!(html.contains(&format!("href=\"{expected_img_url}\"")));
    assert!(html.contains(&format!("src=\"{expected_img_url}\"")));
    assert!(html.contains(&format!("src=\"{expected_vid_url}\"")));
    assert!(!html.contains("src=\"risorse/"));

    assert!(version_dir.join(&expected_img_url).is_file());
    assert!(version_dir.join(&expected_vid_url).is_file());
}

fn pool_entries(media_dir: &Path) -> BTreeSet<String> {
    fs::read_dir(media_dir)
        .unwrap()
        .map(|e| e.unwrap().file_name().to_string_lossy().into_owned())
        .collect()
}

fn set_old_mtime(path: &Path) -> SystemTime {
    let past = SystemTime::UNIX_EPOCH + Duration::from_secs(1_700_000_000);
    fs::OpenOptions::new()
        .write(true)
        .open(path)
        .unwrap()
        .set_modified(past)
        .unwrap();
    fs::metadata(path).unwrap().modified().unwrap()
}

fn update_project(project: &Path, change: impl FnOnce(&mut Value)) {
    let file = project.join("progetto.json");
    let mut data: Value = serde_json::from_slice(&fs::read(&file).unwrap()).unwrap();
    change(&mut data);
    fs::write(file, serde_json::to_vec(&data).unwrap()).unwrap();
}

#[test]
fn republishing_after_text_only_change_reuses_pool_media_without_rewriting() {
    let root = TempDir::new().unwrap();
    let project = copy_sample_project(root.path(), "sample");
    let catalog = root.path().join("catalogo");

    publish_to_catalog(&project, &catalog).unwrap();
    let media_dir = catalog.join("guides/offline-sample/media");
    let before_entries = pool_entries(&media_dir);
    assert_eq!(before_entries.len(), 2);

    let mut before_mtimes = Vec::new();
    for name in &before_entries {
        let path = media_dir.join(name);
        before_mtimes.push((name.clone(), set_old_mtime(&path), fs::read(&path).unwrap()));
    }

    update_project(&project, |data| {
        data["revision"] = json!(2);
        data["title"] = json!("Guida aggiornata solo nel testo");
    });

    publish_to_catalog(&project, &catalog).unwrap();

    let after_entries = pool_entries(&media_dir);
    assert_eq!(after_entries, before_entries);
    for (name, old_mtime, old_bytes) in before_mtimes {
        let path = media_dir.join(&name);
        assert_eq!(fs::metadata(&path).unwrap().modified().unwrap(), old_mtime);
        assert_eq!(fs::read(&path).unwrap(), old_bytes);
    }

    let version_index = current_guide(&catalog, "offline-sample");
    assert!(version_index.to_string_lossy().contains("r2-v2"));
    let html = fs::read_to_string(&version_index).unwrap();
    for name in &before_entries {
        assert!(html.contains(&format!("../../media/{name}")));
    }
}

#[test]
fn modifying_one_media_adds_only_new_hash_and_leaves_unchanged_media_untouched() {
    let root = TempDir::new().unwrap();
    let project = copy_sample_project(root.path(), "sample");
    let catalog = root.path().join("catalogo");

    publish_to_catalog(&project, &catalog).unwrap();
    let media_dir = catalog.join("guides/offline-sample/media");
    let before_entries = pool_entries(&media_dir);
    let video_name = before_entries
        .iter()
        .find(|n| n.ends_with(".mp4"))
        .unwrap()
        .clone();
    let original_png = before_entries
        .iter()
        .find(|n| n.ends_with(".png"))
        .unwrap()
        .clone();

    let video_mtime = set_old_mtime(&media_dir.join(&video_name));
    let original_png_mtime = set_old_mtime(&media_dir.join(&original_png));

    update_project(&project, |data| {
        data["schema_version"] = json!(3);
        data["revision"] = json!(2);
        let blocks = data["steps"][0]["blocks"].as_array_mut().unwrap();
        let img = blocks
            .iter_mut()
            .find(|b| b["type"] == "image")
            .unwrap();
        *img = json!({
            "type": "editedimage",
            "path": "risorse/schermata.png",
            "alt": "Schermata ritagliata",
            "edit": {
                "version": 1,
                "objects": [],
                "layer": null,
                "crop": {"x": 0, "y": 0, "width": 320, "height": 180},
                "masks": []
            }
        });
    });

    publish_to_catalog(&project, &catalog).unwrap();

    let after_entries = pool_entries(&media_dir);
    assert_eq!(after_entries.len(), 3);
    assert!(after_entries.contains(&video_name));
    assert!(after_entries.contains(&original_png));
    assert_eq!(
        fs::metadata(media_dir.join(&video_name)).unwrap().modified().unwrap(),
        video_mtime
    );
    assert_eq!(
        fs::metadata(media_dir.join(&original_png)).unwrap().modified().unwrap(),
        original_png_mtime
    );

    let new_png = after_entries
        .difference(&before_entries)
        .next()
        .unwrap()
        .clone();
    assert!(new_png.ends_with(".png"));
    let version_index = current_guide(&catalog, "offline-sample");
    let html = fs::read_to_string(&version_index).unwrap();
    assert!(html.contains(&format!("../../media/{new_png}")));
    assert!(html.contains(&format!("../../media/{video_name}")));
    assert!(!html.contains(&format!("../../media/{original_png}")));
}

#[test]
fn corrupted_existing_pool_file_rejects_publish_without_overwriting() {
    let root = TempDir::new().unwrap();
    let project = copy_sample_project(root.path(), "sample");
    let catalog = root.path().join("catalogo");

    publish_to_catalog(&project, &catalog).unwrap();
    let media_dir = catalog.join("guides/offline-sample/media");
    let first_entries = pool_entries(&media_dir);
    let original_png = first_entries
        .iter()
        .find(|n| n.ends_with(".png"))
        .unwrap()
        .clone();
    let original_png_path = media_dir.join(&original_png);

    let mut corrupted = fs::read(&original_png_path).unwrap();
    corrupted[0] ^= 0xff;
    fs::write(&original_png_path, &corrupted).unwrap();

    assert!(publish_to_catalog(&project, &catalog).is_err());
    assert_eq!(fs::read(&original_png_path).unwrap(), corrupted);
    assert!(current_guide(&catalog, "offline-sample")
        .to_string_lossy()
        .contains("r1-v1"));

    let restored = {
        let root2 = TempDir::new().unwrap();
        let cat2 = root2.path().join("cat");
        publish_to_catalog(&project, &cat2).unwrap();
        fs::read(cat2.join("guides/offline-sample/media").join(&original_png)).unwrap()
    };
    fs::write(&original_png_path, &restored).unwrap();

    update_project(&project, |data| {
        data["schema_version"] = json!(3);
        data["revision"] = json!(2);
        let blocks = data["steps"][0]["blocks"].as_array_mut().unwrap();
        blocks.retain(|b| b["type"] != "image");
    });
    publish_to_catalog(&project, &catalog).unwrap();
    assert!(current_guide(&catalog, "offline-sample")
        .to_string_lossy()
        .contains("r2-v2"));

    fs::write(&original_png_path, &corrupted).unwrap();
    let project_restored = copy_sample_project(root.path(), "sample-restored");
    update_project(&project_restored, |data| {
        data["revision"] = json!(3);
    });
    assert!(publish_to_catalog(&project_restored, &catalog).is_err());
    assert_eq!(fs::read(&original_png_path).unwrap(), corrupted);
    assert!(current_guide(&catalog, "offline-sample")
        .to_string_lossy()
        .contains("r2-v2"));
}

fn snapshot(root: &Path) -> BTreeMap<PathBuf, Vec<u8>> {
    let mut files = BTreeMap::new();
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

fn build_legacy_v1_catalog(project: &Path, catalog: &Path) -> PathBuf {
    fs::create_dir_all(catalog.join("guides/offline-sample/versions")).unwrap();
    let v1_dir = catalog.join("guides/offline-sample/versions/r1-v1");
    publish(project, &v1_dir).unwrap();

    let state = json!({
        "schema_version": 1,
        "guides": {
            "offline-sample": {
                "title": "Controllo stato servizio",
                "tags": ["servizi", "diagnostica"],
                "current": "r1-v1",
                "versions": ["r1-v1"],
                "references": []
            }
        }
    });
    fs::write(
        catalog.join("catalog-state.json"),
        serde_json::to_vec_pretty(&state).unwrap(),
    )
    .unwrap();
    fs::write(
        catalog.join("catalog.js"),
        include_bytes!("../../src/catalog.js"),
    )
    .unwrap();
    fs::write(
        catalog.join("catalog.css"),
        include_bytes!("../../src/reader.css"),
    )
    .unwrap();
    let pointer = "<!doctype html><html lang=\"it\"><head><meta charset=\"utf-8\"><meta http-equiv=\"refresh\" content=\"0; url=versions/r1-v1/index.html\"><title>Guida</title></head><body><a href=\"versions/r1-v1/index.html\">Apri la guida</a></body></html>";
    fs::write(catalog.join("guides/offline-sample/index.html"), pointer).unwrap();
    let index_html = "<!doctype html><html lang=\"it\"><head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width, initial-scale=1\"><meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; script-src 'self'; style-src 'self'; base-uri 'none'; connect-src 'none'\"><link rel=\"stylesheet\" href=\"catalog.css\"><title>Catalogo</title></head><body><h1>Catalogo</h1><label>Cerca per titolo o tag <input type=\"search\" id=\"search\"></label><ul id=\"guides\"><li data-title=\"Controllo stato servizio\" data-tags=\"servizi diagnostica\"><a href=\"guides/offline-sample/index.html\">Controllo stato servizio</a></li></ul><script src=\"catalog.js\" defer></script></body></html>";
    fs::write(catalog.join("index.html"), index_html).unwrap();
    v1_dir
}

#[test]
fn legacy_v1_catalog_version_is_readable_validatable_and_republishable_to_v2() {
    let root = TempDir::new().unwrap();
    let project = copy_sample_project(root.path(), "sample");
    let catalog = root.path().join("catalogo");

    let v1_dir = build_legacy_v1_catalog(&project, &catalog);
    let v1_before = snapshot(&v1_dir);
    let v1_manifest: Value =
        serde_json::from_slice(&fs::read(v1_dir.join("manifest.json")).unwrap()).unwrap();
    assert_eq!(v1_manifest["schema_version"], 1);
    assert!(v1_dir.join("risorse").is_dir());

    recover_catalog(&catalog).unwrap();

    update_project(&project, |data| {
        data["revision"] = json!(2);
        data["title"] = json!("Controllo stato servizio v2");
    });
    publish_to_catalog(&project, &catalog).unwrap();

    assert_eq!(snapshot(&v1_dir), v1_before);

    let v2_index = current_guide(&catalog, "offline-sample");
    let v2_dir = v2_index.parent().unwrap();
    assert!(v2_dir.to_string_lossy().contains("r2-v2"));
    assert!(!v2_dir.join("risorse").exists());

    let v2_manifest: Value =
        serde_json::from_slice(&fs::read(v2_dir.join("manifest.json")).unwrap()).unwrap();
    assert_eq!(v2_manifest["schema_version"], 2);
    assert_eq!(v2_manifest["media"].as_array().unwrap().len(), 2);
    assert!(catalog.join("guides/offline-sample/media").is_dir());

    recover_catalog(&catalog).unwrap();
}

#[test]
fn recover_catalog_removes_partial_version_and_only_newly_created_pool_media() {
    if let (Ok(project), Ok(catalog)) = (
        std::env::var("RUNBOOK_TEST_DEDUP_PROJECT"),
        std::env::var("RUNBOOK_TEST_DEDUP_CATALOG"),
    ) {
        publish_to_catalog(Path::new(&project), Path::new(&catalog)).unwrap();
        return;
    }

    let root = TempDir::new().unwrap();
    let project = copy_sample_project(root.path(), "sample");
    let catalog = root.path().join("catalogo");

    publish_to_catalog(&project, &catalog).unwrap();
    let media_dir = catalog.join("guides/offline-sample/media");
    let before_media = snapshot(&media_dir);
    let before_entries = pool_entries(&media_dir);
    assert_eq!(before_entries.len(), 2);

    update_project(&project, |data| {
        data["schema_version"] = json!(3);
        data["revision"] = json!(2);
        let blocks = data["steps"][0]["blocks"].as_array_mut().unwrap();
        let img = blocks.iter_mut().find(|b| b["type"] == "image").unwrap();
        *img = json!({
            "type": "editedimage",
            "path": "risorse/schermata.png",
            "alt": "Schermata ritagliata",
            "edit": {
                "version": 1,
                "objects": [],
                "layer": null,
                "crop": {"x": 0, "y": 0, "width": 320, "height": 180},
                "masks": []
            }
        });
    });

    let status = Command::new(std::env::current_exe().unwrap())
        .args([
            "--exact",
            "media_dedup::recover_catalog_removes_partial_version_and_only_newly_created_pool_media",
        ])
        .env("RUNBOOK_TEST_DEDUP_PROJECT", &project)
        .env("RUNBOOK_TEST_DEDUP_CATALOG", &catalog)
        .env("RUNBOOK_PUBLISHER_TEST_ABORT", "copy")
        .status()
        .unwrap();
    assert!(!status.success());

    let partial_entries = pool_entries(&media_dir);
    assert_eq!(partial_entries.len(), 3);
    assert!(catalog.join("guides/offline-sample/versions/r2-v2").exists());

    recover_catalog(&catalog).unwrap();

    assert!(!catalog.join("guides/offline-sample/versions/r2-v2").exists());
    assert_eq!(pool_entries(&media_dir), before_entries);
    assert_eq!(snapshot(&media_dir), before_media);
    assert!(current_guide(&catalog, "offline-sample")
        .to_string_lossy()
        .contains("r1-v1"));

    publish_to_catalog(&project, &catalog).unwrap();
    assert!(current_guide(&catalog, "offline-sample")
        .to_string_lossy()
        .contains("r2-v2"));
    assert_eq!(pool_entries(&media_dir).len(), 3);
}

#[test]
fn recover_catalog_rolls_forward_completed_v2_publish() {
    if let (Ok(project), Ok(catalog)) = (
        std::env::var("RUNBOOK_TEST_DEDUP_FWD_PROJECT"),
        std::env::var("RUNBOOK_TEST_DEDUP_FWD_CATALOG"),
    ) {
        let _ = publish_to_catalog(Path::new(&project), Path::new(&catalog));
        return;
    }

    let root = TempDir::new().unwrap();
    let project = copy_sample_project(root.path(), "sample");
    let catalog = root.path().join("catalogo");

    publish_to_catalog(&project, &catalog).unwrap();
    update_project(&project, |data| {
        data["revision"] = json!(2);
        data["title"] = json!("Controllo stato servizio completato");
    });

    let status = Command::new(std::env::current_exe().unwrap())
        .args([
            "--exact",
            "media_dedup::recover_catalog_rolls_forward_completed_v2_publish",
        ])
        .env("RUNBOOK_TEST_DEDUP_FWD_PROJECT", &project)
        .env("RUNBOOK_TEST_DEDUP_FWD_CATALOG", &catalog)
        .env("RUNBOOK_PUBLISHER_TEST_ABORT", "controls")
        .status()
        .unwrap();
    assert!(!status.success());

    recover_catalog(&catalog).unwrap();
    let version_index = current_guide(&catalog, "offline-sample");
    assert!(version_index.to_string_lossy().contains("r2-v2"));
    assert!(fs::read_to_string(&version_index)
        .unwrap()
        .contains("Controllo stato servizio completato"));
    publish_to_catalog(&project, &catalog).unwrap();
}

#[test]
fn cleanup_previous_removes_v1_and_v2_versions_and_garbage_collects_orphan_pool_media() {
    let root = TempDir::new().unwrap();
    let project = copy_sample_project(root.path(), "sample");
    let catalog = root.path().join("catalogo");

    let v1_dir = build_legacy_v1_catalog(&project, &catalog);
    assert!(v1_dir.is_dir());

    update_project(&project, |data| {
        data["revision"] = json!(2);
        data["title"] = json!("Controllo stato servizio v2");
    });
    publish_to_catalog(&project, &catalog).unwrap();
    let v2_dir = current_guide(&catalog, "offline-sample")
        .parent()
        .unwrap()
        .to_path_buf();
    let media_dir = catalog.join("guides/offline-sample/media");
    let v2_entries = pool_entries(&media_dir);
    assert_eq!(v2_entries.len(), 2);
    let shared_video = v2_entries
        .iter()
        .find(|n| n.ends_with(".mp4"))
        .unwrap()
        .clone();
    let orphan_png = v2_entries
        .iter()
        .find(|n| n.ends_with(".png"))
        .unwrap()
        .clone();

    update_project(&project, |data| {
        data["schema_version"] = json!(3);
        data["revision"] = json!(3);
        let blocks = data["steps"][0]["blocks"].as_array_mut().unwrap();
        let img = blocks.iter_mut().find(|b| b["type"] == "image").unwrap();
        *img = json!({
            "type": "editedimage",
            "path": "risorse/schermata.png",
            "alt": "Schermata ritagliata",
            "edit": {
                "version": 1,
                "objects": [],
                "layer": null,
                "crop": {"x": 0, "y": 0, "width": 320, "height": 180},
                "masks": []
            }
        });
    });
    publish_to_catalog(&project, &catalog).unwrap();
    let v3_index = current_guide(&catalog, "offline-sample");
    let v3_dir = v3_index.parent().unwrap().to_path_buf();
    let before_cleanup_entries = pool_entries(&media_dir);
    assert_eq!(before_cleanup_entries.len(), 3);
    let current_png = before_cleanup_entries
        .difference(&v2_entries)
        .next()
        .unwrap()
        .clone();
    let current_png_bytes = fs::read(media_dir.join(&current_png)).unwrap();
    let shared_video_bytes = fs::read(media_dir.join(&shared_video)).unwrap();

    cleanup_previous(&catalog, "offline-sample", true).unwrap();

    assert!(!v1_dir.exists());
    assert!(!v2_dir.exists());
    assert!(v3_dir.is_dir());
    assert_eq!(current_guide(&catalog, "offline-sample"), v3_index);

    let state: Value =
        serde_json::from_slice(&fs::read(catalog.join("catalog-state.json")).unwrap()).unwrap();
    assert_eq!(
        state["guides"]["offline-sample"]["versions"],
        json!(["r3-v3"])
    );

    let after_cleanup_entries = pool_entries(&media_dir);
    let expected_entries: BTreeSet<String> =
        [current_png.clone(), shared_video.clone()].into_iter().collect();
    assert_eq!(after_cleanup_entries, expected_entries);
    assert!(!media_dir.join(&orphan_png).exists());
    assert_eq!(fs::read(media_dir.join(&current_png)).unwrap(), current_png_bytes);
    assert_eq!(fs::read(media_dir.join(&shared_video)).unwrap(), shared_video_bytes);

    recover_catalog(&catalog).unwrap();
    publish_to_catalog(&project, &catalog).unwrap();
}

#[test]
fn cleanup_previous_removes_empty_media_pool_and_rejects_foreign_pool_files() {
    let root = TempDir::new().unwrap();
    let project = copy_sample_project(root.path(), "sample");
    let catalog = root.path().join("catalogo");

    publish_to_catalog(&project, &catalog).unwrap();
    let v1_dir = current_guide(&catalog, "offline-sample")
        .parent()
        .unwrap()
        .to_path_buf();
    let media_dir = catalog.join("guides/offline-sample/media");
    assert_eq!(pool_entries(&media_dir).len(), 2);

    update_project(&project, |data| {
        data["revision"] = json!(2);
        let blocks = data["steps"][0]["blocks"].as_array_mut().unwrap();
        blocks.retain(|b| b["type"] != "image" && b["type"] != "video");
    });
    publish_to_catalog(&project, &catalog).unwrap();
    let v2_index = current_guide(&catalog, "offline-sample");
    assert!(media_dir.is_dir());

    cleanup_previous(&catalog, "offline-sample", true).unwrap();
    assert!(!v1_dir.exists());
    assert!(!media_dir.exists());
    assert_eq!(current_guide(&catalog, "offline-sample"), v2_index);
    recover_catalog(&catalog).unwrap();

    let project_with_media = copy_sample_project(root.path(), "sample-2");
    update_project(&project_with_media, |data| {
        data["revision"] = json!(3);
    });
    publish_to_catalog(&project_with_media, &catalog).unwrap();
    assert_eq!(pool_entries(&media_dir).len(), 2);

    let foreign = media_dir.join("estraneo.txt");
    fs::write(&foreign, b"non eliminare").unwrap();
    let before = snapshot(&catalog);
    assert!(cleanup_previous(&catalog, "offline-sample", true).is_err());
    assert_eq!(snapshot(&catalog), before);
    assert_eq!(fs::read(&foreign).unwrap(), b"non eliminare");
}

#[test]
fn cleanup_previous_without_confirmation_preserves_versions_and_media_pool() {
    let root = TempDir::new().unwrap();
    let project = copy_sample_project(root.path(), "sample");
    let catalog = root.path().join("catalogo");

    build_legacy_v1_catalog(&project, &catalog);
    update_project(&project, |data| {
        data["revision"] = json!(2);
    });
    publish_to_catalog(&project, &catalog).unwrap();
    update_project(&project, |data| {
        data["schema_version"] = json!(3);
        data["revision"] = json!(3);
        let blocks = data["steps"][0]["blocks"].as_array_mut().unwrap();
        let img = blocks.iter_mut().find(|b| b["type"] == "image").unwrap();
        *img = json!({
            "type": "editedimage",
            "path": "risorse/schermata.png",
            "alt": "Schermata ritagliata",
            "edit": {
                "version": 1,
                "objects": [],
                "layer": null,
                "crop": {"x": 0, "y": 0, "width": 320, "height": 180},
                "masks": []
            }
        });
    });
    publish_to_catalog(&project, &catalog).unwrap();

    let before = snapshot(&catalog);
    cleanup_previous(&catalog, "offline-sample", false).unwrap();
    assert_eq!(snapshot(&catalog), before);
}

#[test]
fn withdraw_preserves_versions_and_media_pool_and_manual_cleanup_updates_previous_versions() {
    let root = TempDir::new().unwrap();
    let archive = Archive::open(root.path()).unwrap();
    copy_sample_project(&root.path().join("progetti"), "offline-sample");

    let mut opened = archive.open_project("offline-sample").unwrap();
    let first_status = opened.publish().unwrap();
    assert!(first_status.published);
    assert!(!first_status.previous_versions);

    let catalog = root.path().join("pubblicato/catalogo");
    let media_dir = catalog.join("guides/offline-sample/media");
    let first_entries = pool_entries(&media_dir);
    assert_eq!(first_entries.len(), 2);
    let shared_video = first_entries
        .iter()
        .find(|n| n.ends_with(".mp4"))
        .unwrap()
        .clone();
    let orphan_png = first_entries
        .iter()
        .find(|n| n.ends_with(".png"))
        .unwrap()
        .clone();

    let mut edited = serde_json::to_value(opened.project()).unwrap();
    edited["schema_version"] = json!(3);
    let blocks = edited["steps"][0]["blocks"].as_array_mut().unwrap();
    let img = blocks.iter_mut().find(|b| b["type"] == "image").unwrap();
    *img = json!({
        "type": "editedimage",
        "path": "risorse/schermata.png",
        "alt": "Schermata ritagliata",
        "edit": {
            "version": 1,
            "objects": [],
            "layer": null,
            "crop": {"x": 0, "y": 0, "width": 320, "height": 180},
            "masks": []
        }
    });
    opened.save(serde_json::from_value(edited).unwrap()).unwrap();
    let second_status = opened.publish().unwrap();
    assert!(second_status.published);
    assert!(second_status.previous_versions);

    let versions_dir = catalog.join("guides/offline-sample/versions");
    let versions_before_withdraw = snapshot(&versions_dir);
    let media_before_withdraw = snapshot(&media_dir);
    assert_eq!(pool_entries(&media_dir).len(), 3);

    let withdrawn_status = opened.withdraw(true).unwrap();
    assert_eq!(withdrawn_status.withdrawn, Some(true));
    assert!(withdrawn_status.previous_versions);
    assert_eq!(snapshot(&versions_dir), versions_before_withdraw);
    assert_eq!(snapshot(&media_dir), media_before_withdraw);

    archive.cleanup_previous("offline-sample", false).unwrap();
    assert_eq!(snapshot(&versions_dir), versions_before_withdraw);
    assert_eq!(snapshot(&media_dir), media_before_withdraw);
    assert!(opened.publication_status().unwrap().previous_versions);

    archive.cleanup_previous("offline-sample", true).unwrap();
    let status_after_cleanup = opened.publication_status().unwrap();
    assert!(!status_after_cleanup.previous_versions);
    assert_eq!(status_after_cleanup.withdrawn, Some(true));
    assert!(!versions_dir.join("r1-v1").exists());
    assert!(versions_dir.join("r2-v2").is_dir());

    let remaining_media = pool_entries(&media_dir);
    assert_eq!(remaining_media.len(), 2);
    assert!(!remaining_media.contains(&orphan_png));
    assert!(remaining_media.contains(&shared_video));
}

fn backdate_manifest_published_at(version_dir: &Path, published_at: &str) {
    let manifest_path = version_dir.join("manifest.json");
    let mut manifest: Value = serde_json::from_slice(&fs::read(&manifest_path).unwrap()).unwrap();
    manifest["published_at"] = json!(published_at);
    fs::write(&manifest_path, serde_json::to_vec_pretty(&manifest).unwrap()).unwrap();
}

fn catalog_guide_versions(catalog: &Path, id: &str) -> Vec<String> {
    let state: Value =
        serde_json::from_slice(&fs::read(catalog.join("catalog-state.json")).unwrap()).unwrap();
    state["guides"][id]["versions"]
        .as_array()
        .unwrap()
        .iter()
        .map(|v| v.as_str().unwrap().to_owned())
        .collect()
}

fn set_image_crop(project: &Path, revision: u64, width: u32, height: u32) {
    update_project(project, |data| {
        data["schema_version"] = json!(3);
        data["revision"] = json!(revision);
        let blocks = data["steps"][0]["blocks"].as_array_mut().unwrap();
        let img = blocks
            .iter_mut()
            .find(|b| b["type"] == "image" || b["type"] == "editedimage")
            .unwrap();
        *img = json!({
            "type": "editedimage",
            "path": "risorse/schermata.png",
            "alt": format!("Schermata {width}x{height}"),
            "edit": {
                "version": 1,
                "objects": [],
                "layer": null,
                "crop": {"x": 0, "y": 0, "width": width, "height": height},
                "masks": []
            }
        });
    });
}

#[test]
fn auto_cleanup_removes_v2_versions_older_than_24h_beyond_current_plus_one_and_gcs_unreferenced_media() {
    let root = TempDir::new().unwrap();
    let project = copy_sample_project(root.path(), "sample");
    let catalog = root.path().join("catalogo");

    publish_to_catalog(&project, &catalog).unwrap();
    let v1_dir = current_guide(&catalog, "offline-sample")
        .parent()
        .unwrap()
        .to_path_buf();
    let media_dir = catalog.join("guides/offline-sample/media");
    let v1_entries = pool_entries(&media_dir);
    let shared_video = v1_entries
        .iter()
        .find(|n| n.ends_with(".mp4"))
        .unwrap()
        .clone();
    let v1_png = v1_entries
        .iter()
        .find(|n| n.ends_with(".png"))
        .unwrap()
        .clone();

    set_image_crop(&project, 2, 320, 180);
    publish_to_catalog(&project, &catalog).unwrap();
    let v2_dir = current_guide(&catalog, "offline-sample")
        .parent()
        .unwrap()
        .to_path_buf();
    let v2_png = pool_entries(&media_dir)
        .into_iter()
        .find(|n| n.ends_with(".png") && *n != v1_png)
        .unwrap();

    backdate_manifest_published_at(&v1_dir, "2020-01-01T00:00:00Z");

    set_image_crop(&project, 3, 200, 120);
    publish_to_catalog(&project, &catalog).unwrap();
    let v3_dir = current_guide(&catalog, "offline-sample")
        .parent()
        .unwrap()
        .to_path_buf();

    assert!(!v1_dir.exists());
    assert!(v2_dir.is_dir());
    assert!(v3_dir.is_dir());
    assert_eq!(
        catalog_guide_versions(&catalog, "offline-sample"),
        vec!["r2-v2".to_string(), "r3-v3".to_string()]
    );

    let remaining_media = pool_entries(&media_dir);
    assert!(!remaining_media.contains(&v1_png));
    assert!(remaining_media.contains(&v2_png));
    assert!(remaining_media.contains(&shared_video));
    assert_eq!(remaining_media.len(), 3);
    recover_catalog(&catalog).unwrap();
}

#[test]
fn auto_cleanup_preserves_recent_v2_versions_under_24h_even_beyond_current_plus_one() {
    let root = TempDir::new().unwrap();
    let project = copy_sample_project(root.path(), "sample");
    let catalog = root.path().join("catalogo");

    publish_to_catalog(&project, &catalog).unwrap();
    let v1_dir = current_guide(&catalog, "offline-sample")
        .parent()
        .unwrap()
        .to_path_buf();

    set_image_crop(&project, 2, 320, 180);
    publish_to_catalog(&project, &catalog).unwrap();
    let v2_dir = current_guide(&catalog, "offline-sample")
        .parent()
        .unwrap()
        .to_path_buf();

    set_image_crop(&project, 3, 200, 120);
    publish_to_catalog(&project, &catalog).unwrap();
    let v3_dir = current_guide(&catalog, "offline-sample")
        .parent()
        .unwrap()
        .to_path_buf();

    assert!(v1_dir.is_dir());
    assert!(v2_dir.is_dir());
    assert!(v3_dir.is_dir());
    assert_eq!(
        catalog_guide_versions(&catalog, "offline-sample"),
        vec!["r1-v1".to_string(), "r2-v2".to_string(), "r3-v3".to_string()]
    );
    assert_eq!(
        pool_entries(&catalog.join("guides/offline-sample/media")).len(),
        4
    );
}

#[test]
fn auto_cleanup_preserves_single_previous_v2_version_even_when_older_than_24h() {
    let root = TempDir::new().unwrap();
    let project = copy_sample_project(root.path(), "sample");
    let catalog = root.path().join("catalogo");

    publish_to_catalog(&project, &catalog).unwrap();
    let v1_dir = current_guide(&catalog, "offline-sample")
        .parent()
        .unwrap()
        .to_path_buf();
    backdate_manifest_published_at(&v1_dir, "2020-01-01T00:00:00Z");

    set_image_crop(&project, 2, 320, 180);
    publish_to_catalog(&project, &catalog).unwrap();
    let v2_dir = current_guide(&catalog, "offline-sample")
        .parent()
        .unwrap()
        .to_path_buf();

    assert!(v1_dir.is_dir());
    assert!(v2_dir.is_dir());
    assert_eq!(
        catalog_guide_versions(&catalog, "offline-sample"),
        vec!["r1-v1".to_string(), "r2-v2".to_string()]
    );
    assert_eq!(
        pool_entries(&catalog.join("guides/offline-sample/media")).len(),
        3
    );
}

#[test]
fn auto_cleanup_never_removes_legacy_v1_versions_beyond_current_plus_one() {
    let root = TempDir::new().unwrap();
    let project = copy_sample_project(root.path(), "sample");
    let catalog = root.path().join("catalogo");

    let legacy_dir = build_legacy_v1_catalog(&project, &catalog);
    let media_dir = catalog.join("guides/offline-sample/media");

    set_image_crop(&project, 2, 320, 180);
    publish_to_catalog(&project, &catalog).unwrap();
    let v2_dir = current_guide(&catalog, "offline-sample")
        .parent()
        .unwrap()
        .to_path_buf();
    let v2_png = pool_entries(&media_dir)
        .into_iter()
        .find(|n| n.ends_with(".png"))
        .unwrap();
    backdate_manifest_published_at(&v2_dir, "2020-01-01T00:00:00Z");

    set_image_crop(&project, 3, 240, 140);
    publish_to_catalog(&project, &catalog).unwrap();
    let v3_dir = current_guide(&catalog, "offline-sample")
        .parent()
        .unwrap()
        .to_path_buf();

    set_image_crop(&project, 4, 180, 100);
    publish_to_catalog(&project, &catalog).unwrap();
    let v4_dir = current_guide(&catalog, "offline-sample")
        .parent()
        .unwrap()
        .to_path_buf();

    assert!(legacy_dir.is_dir());
    assert!(!v2_dir.exists());
    assert!(v3_dir.is_dir());
    assert!(v4_dir.is_dir());
    assert_eq!(
        catalog_guide_versions(&catalog, "offline-sample"),
        vec!["r1-v1".to_string(), "r3-v3".to_string(), "r4-v4".to_string()]
    );
    assert!(!pool_entries(&media_dir).contains(&v2_png));

    cleanup_previous(&catalog, "offline-sample", true).unwrap();
    assert!(!legacy_dir.exists());
    assert!(!v3_dir.exists());
    assert!(v4_dir.is_dir());
    assert_eq!(
        catalog_guide_versions(&catalog, "offline-sample"),
        vec!["r4-v4".to_string()]
    );
}

#[cfg(windows)]
#[test]
fn auto_cleanup_error_does_not_fail_publish_and_reports_non_blocking_warning() {
    use std::os::windows::fs::OpenOptionsExt;

    let root = TempDir::new().unwrap();
    let archive = Archive::open(root.path()).unwrap();
    copy_sample_project(&root.path().join("progetti"), "offline-sample");
    let catalog = root.path().join("pubblicato/catalogo");
    let versions_dir = catalog.join("guides/offline-sample/versions");

    let mut opened = archive.open_project("offline-sample").unwrap();
    let first = opened.publish().unwrap();
    assert!(first.published);
    assert!(first.error.is_none());
    assert!(first.cleanup_warning.is_none());
    assert!(!first.previous_versions);

    let save_crop = |opened: &mut runbook_publisher::OpenProject, width: u32, height: u32| {
        let mut edited = serde_json::to_value(opened.project()).unwrap();
        edited["schema_version"] = json!(3);
        let blocks = edited["steps"][0]["blocks"].as_array_mut().unwrap();
        let img = blocks
            .iter_mut()
            .find(|b| b["type"] == "image" || b["type"] == "editedimage")
            .unwrap();
        *img = json!({
            "type": "editedimage",
            "path": "risorse/schermata.png",
            "alt": format!("Schermata {width}x{height}"),
            "edit": {
                "version": 1,
                "objects": [],
                "layer": null,
                "crop": {"x": 0, "y": 0, "width": width, "height": height},
                "masks": []
            }
        });
        opened.save(serde_json::from_value(edited).unwrap()).unwrap();
    };

    save_crop(&mut opened, 320, 180);
    let second = opened.publish().unwrap();
    assert!(second.published);
    assert!(second.error.is_none());
    assert!(second.cleanup_warning.is_none());
    assert!(second.previous_versions);

    let v1_dir = versions_dir.join("r1-v1");
    backdate_manifest_published_at(&v1_dir, "2020-01-01T00:00:00Z");

    let lock = fs::OpenOptions::new()
        .read(true)
        .share_mode(1)
        .open(v1_dir.join("reader.js"))
        .unwrap();

    save_crop(&mut opened, 220, 130);
    let third = opened.publish().unwrap();
    assert!(third.published);
    assert!(third.error.is_none());
    let warning = third.cleanup_warning.as_deref().unwrap();
    assert!(warning.contains("r1-v1"));
    assert!(third.previous_versions);
    assert_eq!(
        current_guide(&catalog, "offline-sample"),
        versions_dir.join("r3-v3/index.html")
    );
    assert!(catalog_guide_versions(&catalog, "offline-sample").contains(&"r1-v1".to_string()));

    drop(lock);
    save_crop(&mut opened, 160, 100);
    let fourth = opened.publish().unwrap();
    assert!(fourth.published);
    assert!(fourth.error.is_none());
    assert!(fourth.cleanup_warning.is_none());
    assert!(fourth.previous_versions);
    assert!(!v1_dir.exists());
    assert_eq!(
        catalog_guide_versions(&catalog, "offline-sample"),
        vec!["r2-v2".to_string(), "r3-v3".to_string(), "r4-v4".to_string()]
    );
    recover_catalog(&catalog).unwrap();
}

#[test]
fn auto_cleanup_foreign_file_in_eligible_version_does_not_fail_publish_and_reports_warning() {
    let root = TempDir::new().unwrap();
    let archive = Archive::open(root.path()).unwrap();
    copy_sample_project(&root.path().join("progetti"), "offline-sample");
    let catalog = root.path().join("pubblicato/catalogo");
    let versions_dir = catalog.join("guides/offline-sample/versions");
    let media_dir = catalog.join("guides/offline-sample/media");

    let mut opened = archive.open_project("offline-sample").unwrap();
    let first = opened.publish().unwrap();
    assert!(first.published);
    assert!(first.error.is_none());
    assert!(first.cleanup_warning.is_none());
    assert!(!first.previous_versions);

    let v1_png = pool_entries(&media_dir)
        .into_iter()
        .find(|n| n.ends_with(".png"))
        .unwrap();

    let save_crop = |opened: &mut runbook_publisher::OpenProject, width: u32, height: u32| {
        let mut edited = serde_json::to_value(opened.project()).unwrap();
        edited["schema_version"] = json!(3);
        let blocks = edited["steps"][0]["blocks"].as_array_mut().unwrap();
        let img = blocks
            .iter_mut()
            .find(|b| b["type"] == "image" || b["type"] == "editedimage")
            .unwrap();
        *img = json!({
            "type": "editedimage",
            "path": "risorse/schermata.png",
            "alt": format!("Schermata {width}x{height}"),
            "edit": {
                "version": 1,
                "objects": [],
                "layer": null,
                "crop": {"x": 0, "y": 0, "width": width, "height": height},
                "masks": []
            }
        });
        opened.save(serde_json::from_value(edited).unwrap()).unwrap();
    };

    save_crop(&mut opened, 320, 180);
    let second = opened.publish().unwrap();
    assert!(second.published);
    assert!(second.error.is_none());
    assert!(second.cleanup_warning.is_none());
    assert!(second.previous_versions);

    let v1_dir = versions_dir.join("r1-v1");
    backdate_manifest_published_at(&v1_dir, "2020-01-01T00:00:00Z");

    let foreign = v1_dir.join("estraneo.txt");
    fs::write(&foreign, b"non eliminare").unwrap();

    save_crop(&mut opened, 220, 130);
    let third = opened.publish().unwrap();
    assert!(third.published);
    assert!(third.error.is_none());
    let warning = third.cleanup_warning.as_deref().unwrap();
    assert!(warning.contains("r1-v1"));
    assert!(third.previous_versions);
    assert_eq!(
        current_guide(&catalog, "offline-sample"),
        versions_dir.join("r3-v3/index.html")
    );
    assert!(v1_dir.is_dir());
    assert_eq!(fs::read(&foreign).unwrap(), b"non eliminare");
    assert!(pool_entries(&media_dir).contains(&v1_png));
    assert_eq!(
        catalog_guide_versions(&catalog, "offline-sample"),
        vec!["r1-v1".to_string(), "r2-v2".to_string(), "r3-v3".to_string()]
    );

    fs::remove_file(&foreign).unwrap();
    save_crop(&mut opened, 160, 100);
    let fourth = opened.publish().unwrap();
    assert!(fourth.published);
    assert!(fourth.error.is_none());
    assert!(fourth.cleanup_warning.is_none());
    assert!(fourth.previous_versions);
    assert!(!v1_dir.exists());
    assert!(!pool_entries(&media_dir).contains(&v1_png));
    assert_eq!(
        catalog_guide_versions(&catalog, "offline-sample"),
        vec!["r2-v2".to_string(), "r3-v3".to_string(), "r4-v4".to_string()]
    );
    recover_catalog(&catalog).unwrap();
}
