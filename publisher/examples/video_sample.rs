//! Controlled real-media smoke fixture for the offline Edge author-lifecycle test.
use runbook_publisher::{Archive, Block};
#[cfg(windows)]
#[path = "../tests/support/synthetic_video.rs"]
mod synthetic_video;

fn main() -> Result<(), String> {
    let directory = tempfile::Builder::new()
        .prefix("runbook-video-")
        .tempdir()
        .map_err(|e| e.to_string())?;
    let archive = Archive::open(directory.path())?;
    let mut opened = archive.create()?;
    let step = opened.project().steps[0].id.clone();
    let origin = opened.begin_video_import(&step, 0)?;
    let external = directory.path().join("external.mp4");
    #[cfg(windows)]
    synthetic_video::synthesize(&external)?;
    #[cfg(not(windows))]
    return Err("Fixture video disponibile solo su Windows".into());
    opened.complete_video_import_file(origin, &external)?;
    std::fs::remove_file(external).map_err(|e| e.to_string())?;
    let mut p = opened.project().clone();
    p.title = "Video offline".into();
    p.authors = vec!["autore".into()];
    p.maintainer = "autore".into();
    p.steps[0].title = "Dimostrazione".into();
    p.steps[0].expected = "Video riproducibile".into();
    p.steps[0].blocks.truncate(1);
    if let Block::Editedvideo { alt, .. } = &mut p.steps[0].blocks[0] {
        *alt = "Dimostrazione tagliata".into();
    }
    opened.save(p)?;
    opened.trim_video(&step, 0, 500, 1500)?;
    let mut reopened = archive.open_project(&opened.project().id)?;
    let status = reopened.confirm_and_publish("collega", "2026-06-01", true)?;
    if !status.published {
        return Err(status.error.unwrap_or("Pubblicazione incompleta".into()));
    }
    let html = directory
        .path()
        .join("pubblicato/catalogo/guides")
        .join(&opened.project().id)
        .join("index.html");
    let root = directory.keep();
    println!("{}", serde_json::json!({ "html": html, "root": root }));
    Ok(())
}
