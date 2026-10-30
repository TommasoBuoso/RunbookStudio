mod support;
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
        ("/verification", Value::Null),
        ("/verification/revision", json!(2)),
        ("/verification/verifier", json!("autore-campione")),
        ("/verification/verifier", json!(" AUTORE-CAMPIONE ")),
        ("/verification/date", json!("2026-02-30")),
        ("/maintainer", json!("")),
        ("/authors", json!([])),
        ("/title", json!("  ")),
        ("/steps", json!([])),
        ("/steps/0/expected", json!("")),
        ("/steps/1/id", json!("leggi")),
        ("/steps/0/alternative", json!("missing")),
        ("/steps/0/blocks", json!([])),
        (
            "/steps/0/blocks/0/document",
            json!({"type":"html","html":"<script>alert(1)</script>"}),
        ),
        (
            "/steps/0/blocks/0/document/content/0/content/0/marks",
            json!([{"type":"link","attrs":{"href":"javascript:alert(1)"}}]),
        ),
        ("/steps/0/blocks/0/document/content/0/content", json!([])),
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
        ("/steps/0/blocks/1/alt", json!("")),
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
    // Linux PATH_MAX=4096: claiming the destination succeeds, creating its risorse directory fails.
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
        "Risultato atteso",
        "echo Esempio offline",
        "manutentore-campione",
        "verificatore-campione",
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
fn reader_has_local_media_navigation_and_manual_copy_fallback() {
    let root = TempDir::new().unwrap();
    let destination = root.path().join("published");
    let html = fs::read_to_string(publish(&fixture(), &destination).unwrap()).unwrap();
    for text in [
        "href=\"#leggi\"",
        "href=\"#arresto\"",
        "type=\"checkbox\"",
        "<video controls",
        "src=\"risorse/esempio.mp4\"",
        "href=\"risorse/immagine-0-1.png\"" ,
        "<button",
        "Ctrl+C",
        "reader.js",
    ] {
        assert!(html.contains(text), "Missing {text}");
    }
    support::assert_sample_pixels(&fs::read(destination.join("risorse/immagine-0-1.png")).unwrap());
    assert!(!destination.join("risorse/schermata.png").exists());
    assert_eq!(fs::read(destination.join("risorse/esempio.mp4")).unwrap(), fs::read(fixture().join("risorse/esempio.mp4")).unwrap());
    let script = fs::read_to_string(destination.join("reader.js")).unwrap();
    assert!(script.contains("navigator.clipboard"));
    assert!(script.contains("catch"));
    for forbidden in [
        "fetch(",
        "XMLHttpRequest",
        "http://",
        "https://",
        "localStorage",
        "@tauri",
    ] {
        assert!(!html.contains(forbidden));
        assert!(!script.contains(forbidden));
    }
}
