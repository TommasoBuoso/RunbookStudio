//! Developer-only smoke command. No arbitrary project, output or shell arguments.
use std::path::Path;

fn main() -> Result<(), String> {
    let project = Path::new(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .unwrap()
        .join("fixtures/sample");
    let directory = tempfile::Builder::new()
        .prefix("runbook-sample-")
        .tempdir()
        .map_err(|error| error.to_string())?
        .keep();
    let html = runbook_publisher::publish(&project, &directory.join("guida"))?;
    println!("{}", html.display());
    Ok(())
}
