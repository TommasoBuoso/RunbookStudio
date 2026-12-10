use runbook_publisher::{publish, publish_to_catalog, recover_catalog};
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
    assert_eq!(files, vec!["index.html", "reader.css", "reader.js"]);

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
