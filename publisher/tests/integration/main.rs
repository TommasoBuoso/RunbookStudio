#[path = "../support/mod.rs"]
mod support;
#[cfg(windows)]
#[path = "../support/synthetic_video.rs"]
mod synthetic_video;

mod catalog;
#[cfg(windows)]
mod cloud_paths;
mod image_edits;
mod images;
mod media_dedup;
mod paths;
mod preview_cache;
#[cfg(windows)]
mod project_recording;
mod projects;
mod publication;
mod recovery;
#[cfg(windows)]
mod videos;
#[cfg(windows)]
mod windows_save;
