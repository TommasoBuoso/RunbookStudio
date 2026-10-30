//! Developer-only smoke command. No arbitrary project, output or shell arguments.
use std::path::Path;

fn main() -> Result<(), String> {
    let project = Path::new(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .unwrap()
        .join("fixtures");
    let directory = tempfile::Builder::new()
        .prefix("runbook-sample-")
        .tempdir()
        .map_err(|error| error.to_string())?
        .keep();
    let catalog = directory.join("catalogo");
    runbook_publisher::publish_to_catalog(&project.join("sample"), &catalog)?;
    runbook_publisher::publish_to_catalog(&project.join("linked-sample"), &catalog)?;
    let html = runbook_publisher::publish_to_catalog(&project.join("choice-sample"), &catalog)?;
    println!("{}", html.display());
    Ok(())
}
