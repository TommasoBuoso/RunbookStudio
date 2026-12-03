use super::*;
use std::collections::{HashMap, VecDeque};
use std::sync::{
    atomic::{AtomicU64, Ordering},
    Arc, Mutex,
};

type Result<T> = std::result::Result<T, String>;
const LIMIT: u64 = 1024 * 1024;
const MAX_CACHED_IMAGES: usize = 64;
const MAX_CACHED_VIDEOS: usize = 16;

#[cfg(test)]
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
struct PreviewCacheStats {
    image_hits: u64,
    image_misses: u64,
    image_disk_reads: u64,
    video_hits: u64,
    video_misses: u64,
    video_disk_reads: u64,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
struct FileStamp {
    len: u64,
    modified: std::time::SystemTime,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
struct ImageFileStamps {
    original: FileStamp,
    layer: Option<FileStamp>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
struct VideoFileStamps {
    selected: FileStamp,
    original: Option<FileStamp>,
}

#[derive(Clone, Debug, PartialEq, Eq, Hash)]
struct ImageCacheKey {
    project_id: String,
    path: String,
    edit_json: String,
}

#[derive(Clone)]
struct CachedImage {
    stamps: Option<ImageFileStamps>,
    original_hash: [u8; 32],
    layer_hash: Option<[u8; 32]>,
    bytes: Vec<u8>,
}

#[derive(Clone, Debug, PartialEq, Eq, Hash)]
struct VideoCacheKey {
    project_id: String,
    path: String,
    original_path: Option<String>,
    start_ms: u64,
    end_ms: u64,
    binding: Option<String>,
}

#[derive(Clone)]
struct CachedVideo {
    stamps: Option<VideoFileStamps>,
    selected_hash: [u8; 32],
    original_hash: Option<[u8; 32]>,
    bytes: Vec<u8>,
}

fn file_stamp(path: &Path) -> Option<FileStamp> {
    let checked = checked_existing(path).ok()?;
    let metadata = fs::metadata(&checked).ok()?;
    if !metadata.is_file() {
        return None;
    }
    Some(FileStamp {
        len: metadata.len(),
        modified: metadata.modified().ok()?,
    })
}

struct BoundedCache<K, V> {
    entries: HashMap<K, V>,
    order: VecDeque<K>,
    capacity: usize,
}

impl<K: Eq + std::hash::Hash + Clone, V: Clone> BoundedCache<K, V> {
    fn new(capacity: usize) -> Self {
        Self {
            entries: HashMap::new(),
            order: VecDeque::new(),
            capacity,
        }
    }

    fn get(&self, key: &K) -> Option<V> {
        self.entries.get(key).cloned()
    }

    fn get_mut(&mut self, key: &K) -> Option<&mut V> {
        self.entries.get_mut(key)
    }

    fn retain(&mut self, mut keep: impl FnMut(&K, &V) -> bool) {
        self.entries.retain(|k, v| keep(k, v));
        self.order.retain(|k| self.entries.contains_key(k));
    }

    fn insert(&mut self, key: K, value: V) {
        if !self.entries.contains_key(&key) {
            if self.order.len() >= self.capacity {
                if let Some(oldest) = self.order.pop_front() {
                    self.entries.remove(&oldest);
                }
            }
            self.order.push_back(key.clone());
        }
        self.entries.insert(key, value);
    }
}

struct PreviewMediaCache {
    images: BoundedCache<ImageCacheKey, CachedImage>,
    videos: BoundedCache<VideoCacheKey, CachedVideo>,
    #[cfg(test)]
    stats: PreviewCacheStats,
}

impl PreviewMediaCache {
    fn record_image_hit(&mut self) {
        #[cfg(test)]
        {
            self.stats.image_hits += 1;
        }
    }

    fn record_image_miss(&mut self) {
        #[cfg(test)]
        {
            self.stats.image_misses += 1;
        }
    }

    fn record_video_hit(&mut self) {
        #[cfg(test)]
        {
            self.stats.video_hits += 1;
        }
    }

    fn record_video_miss(&mut self) {
        #[cfg(test)]
        {
            self.stats.video_misses += 1;
        }
    }
}

impl Default for PreviewMediaCache {
    fn default() -> Self {
        Self {
            images: BoundedCache::new(MAX_CACHED_IMAGES),
            videos: BoundedCache::new(MAX_CACHED_VIDEOS),
            #[cfg(test)]
            stats: PreviewCacheStats::default(),
        }
    }
}

const ARCHIVE_BUSY_ERROR: &str = "Operazione in corso: archivio temporaneamente in sola lettura";
static ACTIVE: std::sync::Mutex<Option<HashSet<PathBuf>>> = std::sync::Mutex::new(None);
struct ActiveGuard(PathBuf);
impl Drop for ActiveGuard {
    fn drop(&mut self) {
        if let Ok(mut active) = ACTIVE.lock() {
            if let Some(active) = active.as_mut() {
                active.remove(&self.0);
            }
        }
    }
}

struct ArchiveOperation {
    _file: fs::File,
    _active: ActiveGuard,
}
impl ArchiveOperation {
    fn begin(root: &Path) -> Result<Self> {
        let root = fs::canonicalize(checked_existing(root).map_err(|e| e.to_string())?)
            .map_err(|e| e.to_string())?;
        let active = {
            let mut active = ACTIVE.lock().map_err(|e| e.to_string())?;
            if !active.get_or_insert_with(HashSet::new).insert(root.clone()) {
                return Err(ARCHIVE_BUSY_ERROR.into());
            }
            ActiveGuard(root.clone())
        };
        let lock_path = local_state_path(&root, "lock").map_err(|e| e.to_string())?;
        match fs::symlink_metadata(&lock_path) {
            Ok(_) => {
                checked_existing(&lock_path).map_err(|e| e.to_string())?;
            }
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
            Err(e) => return Err(e.to_string()),
        }
        let file = fs::OpenOptions::new()
            .read(true)
            .write(true)
            .create(true)
            .truncate(false)
            .open(&lock_path)
            .map_err(|e| e.to_string())?;
        match file.try_lock() {
            Ok(()) => Ok(Self {
                _file: file,
                _active: active,
            }),
            Err(std::fs::TryLockError::WouldBlock) => Err(ARCHIVE_BUSY_ERROR.into()),
            Err(std::fs::TryLockError::Error(e)) => Err(e.to_string()),
        }
    }
}

pub struct Archive {
    root: PathBuf,
    preview_cache: Arc<Mutex<PreviewMediaCache>>,
}

#[derive(Serialize)]
pub struct ProjectSummary {
    pub id: String,
    pub title: String,
    pub error: Option<String>,
    pub recovery: bool,
}

#[derive(Serialize)]
pub struct GuideOption {
    pub id: String,
    pub title: String,
}

#[derive(Default, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct PublicationStatus {
    #[serde(default)]
    pub withdrawn: Option<bool>,
    #[serde(default)]
    pub previous_versions: bool,
    #[serde(default)]
    pub coherence_review: Vec<String>,
    pub verified: bool,
    pub published: bool,
    pub error: Option<String>,
    pub path: Option<String>,
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct SavedVerification {
    directory: String,
    status: PublicationStatus,
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Recovery {
    local: String,
    archive: Option<String>,
    conflict: bool,
}

pub struct ImageCaptureOrigin {
    project: Project,
    step: String,
    index: usize,
    replace: bool,
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct VideoImportOrigin {
    project: Project,
    step: String,
    index: usize,
}

#[derive(Clone)]
pub struct OpenProject {
    path: PathBuf,
    project: Project,
    original: Vec<u8>,
    recovery_only: bool,
    preview_cache: Arc<Mutex<PreviewMediaCache>>,
}

impl Archive {
    pub fn open(root: &Path) -> Result<Self> {
        let root = checked_existing(root).map_err(|e| e.to_string())?;
        let _operation = ArchiveOperation::begin(&root)?;
        if !root.is_dir() {
            return Err("Scegliere una cartella di archivio".into());
        }
        for area in ["progetti", "pubblicato"] {
            let path = root.join(area);
            match fs::create_dir(&path) {
                Ok(()) => {}
                Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => {}
                Err(e) => return Err(e.to_string()),
            }
            checked_existing(&path).map_err(|e| e.to_string())?;
            if !path.is_dir() {
                return Err("Area archivio non regolare".into());
            }
        }
        recover_inner(&root.join("pubblicato/catalogo")).map_err(|e| e.to_string())?;
        Ok(Self {
            root,
            preview_cache: Arc::new(Mutex::new(PreviewMediaCache::default())),
        })
    }

    pub fn cleanup_previous(&self, guide_id: &str, confirmed: bool) -> Result<()> {
        let _operation = ArchiveOperation::begin(&self.root)?;
        super::cleanup_previous(&self.root.join("pubblicato/catalogo"), guide_id, confirmed)
    }

    pub fn root(&self) -> &Path {
        &self.root
    }

    pub fn list(&self) -> Result<Vec<ProjectSummary>> {
        let _operation = ArchiveOperation::begin(&self.root)?;
        let source = checked_existing(&self.root.join("progetti")).map_err(|e| e.to_string())?;
        let mut projects = Vec::new();
        for entry in fs::read_dir(source).map_err(|e| e.to_string())? {
            let entry = entry.map_err(|e| e.to_string())?;
            let id = entry.file_name().to_string_lossy().into_owned();
            let result = self.open_project_unlocked(&id);
            projects.push(match result {
                Ok(opened) => ProjectSummary {
                    id,
                    title: opened.project.title,
                    error: None,
                    recovery: false,
                },
                Err(error) => ProjectSummary {
                    title: id.clone(),
                    id: id.clone(),
                    error: Some(error),
                    recovery: self.open_recovery_unlocked(&id).is_ok(),
                },
            });
        }
        projects.sort_by(|a, b| a.title.cmp(&b.title).then(a.id.cmp(&b.id)));
        Ok(projects)
    }

    pub fn create(&self) -> Result<OpenProject> {
        let _operation = ArchiveOperation::begin(&self.root)?;
        static NEXT: AtomicU64 = AtomicU64::new(0);
        let timestamp = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map_err(|e| e.to_string())?
            .as_nanos();
        let id = format!(
            "guida-{timestamp:x}-{:x}",
            NEXT.fetch_add(1, Ordering::Relaxed)
        );
        let parent = checked_existing(&self.root.join("progetti")).map_err(|e| e.to_string())?;
        let path = parent.join(&id);
        fs::create_dir(&path).map_err(|e| e.to_string())?;
        let project = Project {
            schema_version: 3,
            id,
            revision: 1,
            title: String::new(),
            tags: vec![],
            authors: vec![],
            maintainer: String::new(),
            verification: None,
            steps: vec![Step {
                id: "primo".into(),
                title: String::new(),
                expected: String::new(),
                alternative: None,
                error_path: None,
                blocks: vec![Block::Text {
                    id: Some("testo-primo".into()),
                    document: Document::Doc { content: vec![] },
                }],
            }],
        };
        let bytes = serde_json::to_vec_pretty(&project).map_err(|e| e.to_string())?;
        write_new(&path.join("progetto.json"), &bytes)?;
        Ok(OpenProject {
            path,
            project,
            original: bytes,
            recovery_only: false,
            preview_cache: Arc::clone(&self.preview_cache),
        })
    }

    pub fn open_recovery(&self, id: &str) -> Result<OpenProject> {
        let _operation = ArchiveOperation::begin(&self.root)?;
        self.open_recovery_unlocked(id)
    }

    fn open_recovery_unlocked(&self, id: &str) -> Result<OpenProject> {
        if !identity(id) {
            return Err("ID progetto non valido".into());
        }
        let path =
            checked_existing(&self.root.join("progetti").join(id)).map_err(|e| e.to_string())?;
        let record = recovery_record(&path)?.ok_or("Nessuna bozza da recuperare")?;
        let project: Project = serde_json::from_slice(
            &read_source(&path.join(record.local).join("progetto.json"), LIMIT)
                .map_err(|e| e.to_string())?,
        )
        .map_err(|e| e.to_string())?;
        validate_draft(&project)?;
        if project.id != id {
            return Err("Identità recupero diversa dal progetto".into());
        }
        Ok(OpenProject {
            path,
            project,
            original: vec![],
            recovery_only: true,
            preview_cache: Arc::clone(&self.preview_cache),
        })
    }

    pub fn open_project(&self, id: &str) -> Result<OpenProject> {
        let _operation = ArchiveOperation::begin(&self.root)?;
        self.open_project_unlocked(id)
    }

    fn open_project_unlocked(&self, id: &str) -> Result<OpenProject> {
        if !identity(id) {
            return Err("ID progetto non valido".into());
        }
        let path =
            checked_existing(&self.root.join("progetti").join(id)).map_err(|e| e.to_string())?;
        let original =
            read_source(&path.join("progetto.json"), LIMIT).map_err(|e| e.to_string())?;
        let project: Project = serde_json::from_slice(&original).map_err(|e| e.to_string())?;
        validate_draft(&project)?;
        if project.id != id {
            return Err("ID progetto diverso dalla cartella".into());
        }
        Ok(OpenProject {
            path,
            project,
            original,
            recovery_only: false,
            preview_cache: Arc::clone(&self.preview_cache),
        })
    }
}

pub struct ProjectRecording {
    directory: PathBuf,
    archive: PathBuf,
    origin: VideoImportOrigin,
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct RecordingOrigin {
    archive: PathBuf,
    origin: VideoImportOrigin,
}

impl ProjectRecording {
    pub fn load(directory: &Path) -> Result<Self> {
        let directory = checked_existing(directory).map_err(|e| e.to_string())?;
        let record: RecordingOrigin = serde_json::from_slice(&read_source(&directory.join("destinazione.json"), LIMIT * 2)
            .map_err(|e| e.to_string())?).map_err(|e| e.to_string())?;
        validate_draft(&record.origin.project)?;
        let blocks = &record.origin.project.steps.iter().find(|step| step.id == record.origin.step)
            .ok_or("Destinazione registrazione non valida")?.blocks;
        if record.origin.index > blocks.len() { return Err("Posizione registrazione non valida".into()); }
        Ok(Self { directory, archive: record.archive, origin: record.origin })
    }

    pub fn directory(&self) -> &Path { &self.directory }
    pub fn archive(&self) -> &Path { &self.archive }
    pub fn output(&self) -> PathBuf { self.directory.join("registrazione.mp4") }
    pub fn project(&self) -> &Project { &self.origin.project }
    pub fn step(&self) -> &str { &self.origin.step }
    pub fn index(&self) -> usize { self.origin.index }
    pub fn owns(&self, opened: &OpenProject) -> bool {
        fs::canonicalize(&opened.path).ok().zip(fs::canonicalize(self.archive.join("progetti").join(&self.origin.project.id)).ok())
            .is_some_and(|(opened, origin)| opened == origin)
    }

    fn input(&self) -> Result<PathBuf> {
        checked_existing(&self.output()).map_err(|e| e.to_string())
    }

    pub fn info(&self) -> Result<runbook_recorder::VideoInfo> {
        runbook_recorder::inspect(&self.input()?)
    }

    pub fn finalized(&self) -> Result<()> {
        let output = self.input()?;
        runbook_recorder::inspect(&output)?;
        fs::OpenOptions::new().write(true).open(output).and_then(|file| file.sync_all()).map_err(|e| e.to_string())?;
        write_new(&self.directory.join("finalizzata"), b"ok")
    }

    pub fn complete_trim(&self, start_ms: u64, end_ms: u64) -> Result<Project> {
        if self.directory.join("associata").exists() { return Err("Registrazione già associata; riaprire il progetto di origine".into()); }
        read_source(&self.directory.join("finalizzata"), 2).map_err(|_| "Finalizzazione non confermata: conservare i file di recupero".to_string())?;
        let input = self.input()?;
        let selected = tempfile::Builder::new().prefix("taglio-").tempdir_in(&self.directory).map_err(|e| e.to_string())?.keep();
        let output = selected.join("taglio.mp4");
        runbook_recorder::trim_bounded(&input, start_ms, end_ms, &output, 64 * 1024 * 1024)
            .map_err(|e| format!("{e}. Registrazione integrale conservata: {}", self.output().display()))?;
        self.complete_file(&output)
    }

    pub fn complete(&self) -> Result<Project> {
        self.complete_file(&self.output())
    }

    fn complete_file(&self, source: &Path) -> Result<Project> {
        if self.directory.join("associata").exists() { return Err("Registrazione già associata; riaprire il progetto di origine".into()); }
        read_source(&self.directory.join("finalizzata"), 2).map_err(|_| "Finalizzazione non confermata: conservare i file di recupero".to_string())?;
        let archive = Archive::open(&self.archive)?;
        let mut opened = archive.open_project(&self.origin.project.id)?;
        let origin = VideoImportOrigin { project: self.origin.project.clone(), step: self.origin.step.clone(), index: self.origin.index };
        opened.complete_video_import_file(origin, source).map_err(|e|
            format!("{e}. Registrazione integrale conservata fuori dal progetto: {}. Se supera 64 MiB, selezionare un intervallo nel recupero registrazioni", self.output().display()))?;
        write_new(&self.directory.join("associata"), b"ok").map_err(|error|
            format!("Video salvato nel progetto {}; riaprirlo. Ricevuta non salvata: {error}", opened.project.id))?;
        Ok(opened.project)
    }
}

impl OpenProject {
    pub fn begin_recording(&self, step: &str, index: usize, recordings: &Path) -> Result<ProjectRecording> {
        let origin = self.begin_video_import(step, index)?;
        let archive = fs::canonicalize(self.path.parent().and_then(Path::parent).ok_or("Archivio mancante")?).map_err(|e| e.to_string())?;
        let recordings = checked_existing(recordings).map_err(|e| e.to_string())?;
        let directory = tempfile::Builder::new().prefix("sessione-").tempdir_in(recordings).map_err(|e| e.to_string())?.keep();
        let bytes = serde_json::to_vec_pretty(&RecordingOrigin { archive, origin }).map_err(|e| e.to_string())?;
        write_new(&directory.join("destinazione.json"), &bytes)?;
        ProjectRecording::load(&directory)
    }

    pub fn begin_video_import(&self, step: &str, index: usize) -> Result<VideoImportOrigin> {
        self.unchanged()?;
        let blocks = &self.project.steps.iter().find(|item| item.id == step)
            .ok_or("Passaggio video non più disponibile")?.blocks;
        if index > blocks.len() { return Err("Posizione video non più disponibile".into()); }
        Ok(VideoImportOrigin { project: self.project.clone(), step: step.into(), index })
    }

    pub fn complete_video_import_file(&mut self, origin: VideoImportOrigin, source: &Path) -> Result<()> {
        let bytes = read_source(source, 64 * 1024 * 1024).map_err(|e| e.to_string())?;
        self.complete_video_import(origin, &bytes)
    }

    pub fn complete_video_import(&mut self, origin: VideoImportOrigin, bytes: &[u8]) -> Result<()> {
        if self.project != origin.project { return Err("Destinazione video modificata: reinserire nel punto desiderato; file esterno non modificato".into()); }
        let operation = self.operation()?;
        self.unchanged()?;
        let (normalized, duration) = videos::normalize(bytes, 0, None)?;
        let binding = Some(videos::binding(bytes, 0, duration, &normalized));
        let original = self.store_video(bytes)?;
        let path = self.store_video(&normalized)?;
        let mut candidate = self.project.clone();
        candidate.steps.iter_mut().find(|item| item.id == origin.step).unwrap().blocks.insert(origin.index,
            Block::Editedvideo { path, original, alt: String::new(), start_ms: 0, end_ms: duration, binding });
        drop(operation);
        self.save(candidate).map_err(|error| format!("{error}. Video conservati nelle risorse del progetto; riaprire o recuperare la bozza"))
    }

    pub fn trim_video(&mut self, step: &str, index: usize, start_ms: u64, end_ms: u64) -> Result<()> {
        let operation = self.operation()?;
        self.unchanged()?;
        let mut candidate = self.project.clone();
        let block = candidate.steps.iter_mut().find(|item| item.id == step)
            .and_then(|step| step.blocks.get_mut(index)).ok_or("Blocco video non più disponibile")?;
        let (original, alt) = match block {
            Block::Video { path, alt } => (path.clone(), alt.clone()),
            Block::Editedvideo { original, alt, .. } => (original.clone(), alt.clone()),
            _ => return Err("Blocco non video".into()),
        };
        let captured = read_source(&self.path.join(&original), 64 * 1024 * 1024).map_err(|e| e.to_string())?;
        let (trimmed, _) = videos::normalize(&captured, start_ms, Some(end_ms))?;
        let binding = Some(videos::binding(&captured, start_ms, end_ms, &trimmed));
        let path = self.store_video(&trimmed)?;
        *block = Block::Editedvideo { path, original, alt, start_ms, end_ms, binding };
        drop(operation);
        self.save(candidate).map_err(|error| format!("{error}. Originale e taglio conservati nelle risorse del progetto; recuperare la bozza"))
    }

    fn store_video(&self, bytes: &[u8]) -> Result<String> {
        let directory = self.path.join("risorse");
        match fs::create_dir(&directory) {
            Ok(()) => {},
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => {},
            Err(e) => return Err(e.to_string()),
        }
        let directory = checked_existing(&directory).map_err(|e| e.to_string())?;
        let mut file = tempfile::Builder::new().prefix("video-").suffix(".mp4").tempfile_in(directory).map_err(|e| e.to_string())?;
        file.write_all(bytes).and_then(|()| file.as_file().sync_all()).map_err(|e| e.to_string())?;
        let name = file.path().file_name().unwrap().to_string_lossy().into_owned();
        file.keep().map_err(|e| e.to_string())?;
        Ok(format!("risorse/{name}"))
    }

    pub fn video_info(&self, path: &str) -> Result<runbook_recorder::VideoInfo> {
        let block = self.project.steps.iter().flat_map(|s| &s.blocks).find(|block|
            matches!(block, Block::Video { path: selected, .. } | Block::Editedvideo { path: selected, .. } if selected == path))
            .ok_or("Video non selezionato nel progetto")?;
        let original = match block { Block::Editedvideo { original, .. } => original, _ => path };
        let bytes = read_source(&self.path.join(original), 64 * 1024 * 1024).map_err(|e| e.to_string())?;
        videos::info(&bytes)
    }

    pub fn video_source(&self, path: &str) -> Result<String> {
        use base64::Engine;
        if !valid_asset(path, ".mp4") { return Err("Video non selezionato nel progetto".into()); }
        let block = self.project.steps.iter().flat_map(|s| &s.blocks).find(|block|
            matches!(block, Block::Video { path: selected, .. } | Block::Editedvideo { path: selected, .. } if selected == path))
            .ok_or("Video non selezionato nel progetto")?;
        let bytes = videos::selected(block, &self.path)?;
        Ok(format!("data:video/mp4;base64,{}", base64::engine::general_purpose::STANDARD.encode(bytes)))
    }

    pub fn begin_image_capture(&self, step: &str, index: usize, replace: bool) -> Result<ImageCaptureOrigin> {
        self.unchanged()?;
        let blocks = &self.project.steps.iter().find(|item| item.id == step)
            .ok_or("Passaggio cattura non più disponibile")?.blocks;
        if index > blocks.len() || (replace && !matches!(blocks.get(index), Some(Block::Image { .. } | Block::Editedimage { .. }))) {
            return Err("Blocco cattura non più disponibile".into());
        }
        Ok(ImageCaptureOrigin { project: self.project.clone(), step: step.into(), index, replace })
    }

    pub fn complete_image_capture(&mut self, origin: ImageCaptureOrigin, bytes: &[u8]) -> Result<()> {
        if self.project != origin.project {
            return Err("Destinazione cattura modificata: progetto, passaggio o revisione non più disponibili".into());
        }
        self.unchanged()?;
        let path = self.import_image(bytes)?;
        let mut project = self.project.clone();
        let blocks = &mut project.steps.iter_mut().find(|item| item.id == origin.step)
            .ok_or("Passaggio cattura non più disponibile")?.blocks;
        if origin.replace {
            let alt = match &blocks[origin.index] { Block::Image { alt,.. } | Block::Editedimage { alt,.. } => alt.clone(), _ => return Err("Blocco non immagine".into()) };
            blocks[origin.index] = Block::Image { path, alt };
        } else {
            blocks.insert(origin.index, Block::Image { path, alt: String::new() });
        }
        self.save(project)
    }

    pub fn import_image_file(&self, source: &Path) -> Result<String> {
        let bytes = read_source(source, 64 * 1024 * 1024).map_err(|e| e.to_string())?;
        self.import_image(&bytes)
    }

    pub fn create_annotation_layer(&self, objects: &[ImageObject], bytes: &[u8]) -> Result<String> {
        self.import_image(&images::annotation_layer(bytes, objects)?)
    }

    pub fn import_image(&self, bytes: &[u8]) -> Result<String> {
        let _operation = self.operation()?;
        self.unchanged()?;
        validate_image(bytes)?;
        let directory = self.path.join("risorse");
        match fs::create_dir(&directory) {
            Ok(()) => {},
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => {},
            Err(e) => return Err(e.to_string()),
        }
        let directory = checked_existing(&directory).map_err(|e| e.to_string())?;
        let mut file = tempfile::Builder::new().prefix("immagine-").suffix(".png")
            .tempfile_in(directory).map_err(|e| e.to_string())?;
        file.write_all(bytes).map_err(|e| e.to_string())?;
        file.as_file().sync_all().map_err(|e| e.to_string())?;
        let name = file.path().file_name().unwrap().to_string_lossy().into_owned();
        file.keep().map_err(|e| e.to_string())?;
        Ok(format!("risorse/{name}"))
    }

    pub fn image_source(&self, path: &str) -> Result<String> {
        use base64::Engine;
        let _operation = self.operation()?;
        if !valid_asset(path, ".png") { return Err("Percorso immagine non sicuro".into()); }
        let bytes = read_source(&self.path.join(path), 64 * 1024 * 1024).map_err(|e| e.to_string())?;
        validate_image(&bytes)?;
        Ok(format!("data:image/png;base64,{}", base64::engine::general_purpose::STANDARD.encode(bytes)))
    }

    #[cfg(test)]
    fn preview_cache_stats(&self) -> PreviewCacheStats {
        self.preview_cache
            .lock()
            .map(|cache| cache.stats)
            .unwrap_or_default()
    }

    pub fn preview_image(&self, path: &str, edit: Option<&ImageEdit>) -> Result<Vec<u8>> {
        use sha2::{Digest, Sha256};
        if !valid_asset(path, ".png") {
            return Err("Percorso immagine non sicuro".into());
        }
        if let Some(edit) = edit {
            if !edit.safe() {
                return Err("Oggetti, ritaglio o oscuramenti non validi".into());
            }
        }
        let edit_json = serde_json::to_string(&edit).map_err(|e| e.to_string())?;
        let key = ImageCacheKey {
            project_id: self.project.id.clone(),
            path: path.to_owned(),
            edit_json: edit_json.clone(),
        };
        let original_path = self.path.join(path);
        let layer_path = edit.and_then(|e| e.layer.as_ref()).map(|p| self.path.join(p));
        let current_stamps = file_stamp(&original_path).and_then(|original| {
            let layer = match &layer_path {
                Some(p) => Some(file_stamp(p)?),
                None => None,
            };
            Some(ImageFileStamps { original, layer })
        });
        if let Some(stamps) = current_stamps {
            let mut cache = self.preview_cache.lock().map_err(|e| e.to_string())?;
            if let Some(cached) = cache.images.get(&key) {
                if cached.stamps == Some(stamps) {
                    cache.record_image_hit();
                    return Ok(cached.bytes);
                }
            }
        }
        #[cfg(test)]
        {
            if let Ok(mut cache) = self.preview_cache.lock() {
                cache.stats.image_disk_reads += 1;
            }
        }
        let original = read_source(&original_path, 64 * 1024 * 1024).map_err(|e| e.to_string())?;
        let original_hash: [u8; 32] = Sha256::digest(&original).into();
        let layer = layer_path
            .as_ref()
            .map(|p| read_source(p, 64 * 1024 * 1024).map_err(|e| e.to_string()))
            .transpose()?;
        let layer_hash = layer.as_deref().map(|bytes| Sha256::digest(bytes).into());
        {
            let mut cache = self.preview_cache.lock().map_err(|e| e.to_string())?;
            cache.images.retain(|k, v| {
                k.project_id != self.project.id
                    || k.path != path
                    || (v.original_hash == original_hash
                        && (k.edit_json != edit_json || v.layer_hash == layer_hash))
            });
            if let Some(cached) = cache.images.get_mut(&key) {
                if cached.original_hash == original_hash && cached.layer_hash == layer_hash {
                    cached.stamps = current_stamps;
                    let bytes = cached.bytes.clone();
                    cache.record_image_hit();
                    return Ok(bytes);
                }
            }
        }
        let bytes = if edit.is_some_and(ImageEdit::has_modifications) {
            images::compose(&original, edit, layer.as_deref())?
        } else {
            images::validate_png_structure(&original)?;
            original
        };
        {
            let mut cache = self.preview_cache.lock().map_err(|e| e.to_string())?;
            cache.record_image_miss();
            cache.images.insert(
                key,
                CachedImage {
                    stamps: current_stamps,
                    original_hash,
                    layer_hash,
                    bytes: bytes.clone(),
                },
            );
        }
        Ok(bytes)
    }

    pub fn preview_video(&self, block: &Block) -> Result<Vec<u8>> {
        use sha2::{Digest, Sha256};
        let (path, edited) = match block {
            Block::Video { path, .. } => (path, None),
            Block::Editedvideo {
                path,
                original,
                start_ms,
                end_ms,
                binding,
                ..
            } => (
                path,
                Some((original.as_str(), *start_ms, *end_ms, binding.as_deref())),
            ),
            _ => return Err("Blocco non video".into()),
        };
        if !valid_asset(path, ".mp4") {
            return Err("Percorso video non sicuro".into());
        }
        if let Some((original, _, _, _)) = edited {
            if !valid_asset(original, ".mp4") {
                return Err("Percorso video originale non sicuro".into());
            }
        }
        #[cfg(debug_assertions)]
        test_gate("RUNBOOK_PREVIEW_TEST_GATE")?;
        let (original_path, start_ms, end_ms, binding) = edited
            .map(|(o, s, e, b)| (Some(o.to_owned()), s, e, b.map(str::to_owned)))
            .unwrap_or((None, 0, 0, None));
        let key = VideoCacheKey {
            project_id: self.project.id.clone(),
            path: path.clone(),
            original_path: original_path.clone(),
            start_ms,
            end_ms,
            binding,
        };
        let selected_file = self.path.join(path);
        let original_file = original_path.as_ref().map(|p| self.path.join(p));
        let current_stamps = file_stamp(&selected_file).and_then(|selected| {
            let original = match &original_file {
                Some(p) => Some(file_stamp(p)?),
                None => None,
            };
            Some(VideoFileStamps { selected, original })
        });
        if let Some(stamps) = current_stamps {
            let mut cache = self.preview_cache.lock().map_err(|e| e.to_string())?;
            if let Some(cached) = cache.videos.get(&key) {
                if cached.stamps == Some(stamps) {
                    cache.record_video_hit();
                    return Ok(cached.bytes);
                }
            }
        }
        #[cfg(test)]
        {
            if let Ok(mut cache) = self.preview_cache.lock() {
                cache.stats.video_disk_reads += 1;
            }
        }
        let selected_bytes =
            read_source(&selected_file, 64 * 1024 * 1024).map_err(|e| e.to_string())?;
        let selected_hash: [u8; 32] = Sha256::digest(&selected_bytes).into();
        let original_bytes = original_file
            .as_ref()
            .map(|p| read_source(p, 64 * 1024 * 1024).map_err(|e| e.to_string()))
            .transpose()?;
        let original_hash = original_bytes
            .as_deref()
            .map(|bytes| Sha256::digest(bytes).into());
        {
            let mut cache = self.preview_cache.lock().map_err(|e| e.to_string())?;
            cache.videos.retain(|k, v| {
                k.project_id != self.project.id
                    || k.path != *path
                    || (v.selected_hash == selected_hash && v.original_hash == original_hash)
            });
            if let Some(cached) = cache.videos.get_mut(&key) {
                if cached.selected_hash == selected_hash && cached.original_hash == original_hash {
                    cached.stamps = current_stamps;
                    let bytes = cached.bytes.clone();
                    cache.record_video_hit();
                    return Ok(bytes);
                }
            }
        }
        if let (Some((_, start_ms, end_ms, stored)), Some(source)) =
            (edited, original_bytes.as_deref())
        {
            if stored != Some(videos::binding(source, start_ms, end_ms, &selected_bytes).as_str())
            {
                return Err("Riapplicare il taglio video".into());
            }
        }
        videos::validate_mp4_structure(&selected_bytes)?;
        {
            let mut cache = self.preview_cache.lock().map_err(|e| e.to_string())?;
            cache.record_video_miss();
            cache.videos.insert(
                key,
                CachedVideo {
                    stamps: current_stamps,
                    selected_hash,
                    original_hash,
                    bytes: selected_bytes.clone(),
                },
            );
        }
        Ok(selected_bytes)
    }

    pub fn preview(&self, project: &Project) -> Result<String> {
        if project.id != self.project.id { return Err("Progetto anteprima diverso da quello aperto".into()); }
        let html = render_preview(project)?;
        Ok(html.replace("default-src 'none'; style-src", "default-src 'none'; img-src blob:; media-src blob:; style-src"))
    }

    fn operation(&self) -> Result<ArchiveOperation> {
        ArchiveOperation::begin(self.path.parent().unwrap().parent().unwrap())
    }

    fn catalog(&self) -> PathBuf {
        self.path
            .parent()
            .unwrap()
            .parent()
            .unwrap()
            .join("pubblicato/catalogo")
    }

    fn unchanged(&self) -> Result<()> {
        if self.recovery_only {
            return Err(
                "Sorgente archivio non supportato o non leggibile: recupero in sola lettura".into(),
            );
        }
        if read_source(&self.path.join("progetto.json"), LIMIT).map_err(|e| e.to_string())?
            != self.original
        {
            return Err(
                "Progetto modificato esternamente: riaprire e verificare la revisione corrente"
                    .into(),
            );
        }
        Ok(())
    }

    pub fn guide_options(&self) -> Result<Vec<GuideOption>> {
        let _operation = self.operation()?;
        let catalog = self.catalog();
        match fs::symlink_metadata(&catalog) {
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(vec![]),
            Err(e) => return Err(e.to_string()),
            Ok(_) => {}
        }
        let state = read_catalog(&catalog).map_err(|e| e.to_string())?;
        Ok(state.guides.into_iter()
            .filter(|(id, guide)| id != &self.project.id && !guide.withdrawn)
            .map(|(id, guide)| GuideOption { id, title: guide.title })
            .collect())
    }

    fn check_references(&self, p: &Project) -> Result<()> {
        let references = guide_references(p);
        if references.is_empty() {
            return Ok(());
        }
        let state = read_catalog(&self.catalog())
            .map_err(|e| format!("Guide destinazione non pubblicate o catalogo non valido: {e}"))?;
        for target in references {
            if !state
                .guides
                .get(&target)
                .is_some_and(|guide| !guide.withdrawn)
            {
                return Err(format!("Guida destinazione non pubblicata: {target}"));
            }
        }
        Ok(())
    }

    pub fn readiness(&self, verifier: &str, date: &str) -> Vec<String> {
        let _operation = match self.operation() {
            Ok(guard) => guard,
            Err(e) => return vec![e],
        };
        let mut candidate = self.project.clone();
        candidate.verification = Some(Verification {
            revision: candidate.revision,
            verifier: verifier.into(),
            date: date.into(),
        });
        self.unchanged()
            .and_then(|_| self.check_references(&candidate))
            .and_then(|_| {
                prepare_project(candidate, &self.path, true)
                    .map(|_| ())
                    .map_err(|e| e.to_string())
            })
            .err()
            .into_iter()
            .collect()
    }

    fn saved_verification_snapshot(&self) -> Result<(SavedVerification, PathBuf)> {
        self.unchanged()?;
        validate(&self.project)?;
        let saved: SavedVerification = serde_json::from_slice(
            &read_source(&self.path.join(".verifica.json"), LIMIT).map_err(|e| e.to_string())?,
        )
        .map_err(|e| e.to_string())?;
        let suffix = saved
            .directory
            .strip_prefix(".verifica-")
            .ok_or("Snapshot verifica non valido")?;
        if suffix.is_empty() || !suffix.bytes().all(|b| b.is_ascii_alphanumeric()) {
            return Err("Snapshot verifica non valido".into());
        }
        let snapshot = self.path.join(&saved.directory);
        if read_source(&snapshot.join("progetto.json"), LIMIT).map_err(|e| e.to_string())?
            != self.original
        {
            return Err("Serve una nuova conferma: revisione diversa dalla verifica".into());
        }
        for name in images::input_paths(&self.project) {
            let captured = read_source(&snapshot.join(&name), 64 * 1024 * 1024).map_err(|e| e.to_string())?;
            if read_source(&self.path.join(&name), 64 * 1024 * 1024).map_err(|e| e.to_string())? != captured {
                return Err("Risorse modificate: serve una nuova conferma della verifica".into());
            }
        }
        Ok((saved, snapshot))
    }

    fn saved_verification(
        &self,
    ) -> Result<(SavedVerification, Project, BTreeMap<String, Vec<u8>>)> {
        let (saved, snapshot) = self.saved_verification_snapshot()?;
        let (p, artifacts) = prepare_project(self.project.clone(), &snapshot, true).map_err(|e| e.to_string())?;
        Ok((saved, p, artifacts))
    }

    pub fn publication_status(&self) -> Result<PublicationStatus> {
        let _operation = self.operation()?;
        Ok(self.publication_status_unlocked())
    }

    fn publication_status_unlocked(&self) -> PublicationStatus {
        let mut status = match self.saved_verification_snapshot() {
            Ok((mut saved, _)) => {
                saved.status.verified = true;
                saved.status
            }
            Err(_) => PublicationStatus::default(),
        };
        self.refresh_catalog_status(&mut status);
        status
    }

    fn refresh_catalog_status(&self, status: &mut PublicationStatus) {
        status.previous_versions = false;
        status.coherence_review.clear();
        match read_catalog(&self.catalog()) {
            Ok(state) => {
                status.withdrawn = state.guides.get(&self.project.id).map(|guide| guide.withdrawn);
                status.previous_versions = state.guides.get(&self.project.id).is_some_and(|guide| guide.versions.len() > 1);
                if status.published && status.withdrawn == Some(false) {
                    status.coherence_review = state.guides.iter()
                        .filter(|(id, guide)| *id != &self.project.id && !guide.withdrawn && guide.references.contains(&self.project.id))
                        .map(|(id, guide)| format!("{} ({id})", guide.title))
                        .collect();
                }
                if status.withdrawn == Some(true) {
                    status.published = false;
                    status.path = None;
                } else if status.published && status.withdrawn.is_none() {
                    status.published = false;
                    status.path = None;
                    status.error = Some("Pubblicazione non disponibile nel catalogo operativo".into());
                }
            }
            Err(error) => {
                if status.published {
                    status.error = Some(format!("Pubblicazione non disponibile: {error}"));
                }
                status.published = false;
                status.path = None;
            }
        }
    }

    pub fn withdraw(&mut self, confirmed: bool) -> Result<PublicationStatus> {
        let _operation = self.operation()?;
        if confirmed {
            #[cfg(debug_assertions)]
            operation_test_gate()?;
            withdraw_catalog(&self.catalog(), &self.project.id).map_err(|e| e.to_string())?;
        }
        Ok(self.publication_status_unlocked())
    }

    pub fn confirm_and_publish(
        &mut self,
        verifier: &str,
        date: &str,
        independently_tested: bool,
    ) -> Result<PublicationStatus> {
        let _operation = self.operation()?;
        if !independently_tested {
            return Err("Confermare la prova indipendente della guida".into());
        }
        self.unchanged()?;
        let mut candidate = self.project.clone();
        candidate.verification = Some(Verification {
            revision: candidate.revision,
            verifier: verifier.into(),
            date: date.into(),
        });
        self.check_references(&candidate)?;
        validate(&candidate).map_err(|e| e.to_string())?;
        let bytes = serde_json::to_vec_pretty(&candidate).map_err(|e| e.to_string())?;
        if bytes.len() as u64 > LIMIT {
            return Err("Progetto oltre il limite di 1 MiB".into());
        }
        let snapshot = tempfile::Builder::new()
            .prefix(".verifica-")
            .tempdir_in(checked_existing(&self.path).map_err(|e| e.to_string())?)
            .map_err(|e| e.to_string())?;
        fs::create_dir(snapshot.path().join("risorse")).map_err(|e| e.to_string())?;
        for name in images::input_paths(&candidate) {
            let captured = read_source(&self.path.join(&name), 64 * 1024 * 1024).map_err(|e| e.to_string())?;
            write_new(&snapshot.path().join(name), &captured)?;
        }
        prepare_project(candidate.clone(), snapshot.path(), true).map_err(|e| e.to_string())?;
        write_new(&snapshot.path().join("progetto.json"), &bytes)?;
        let directory = snapshot
            .path()
            .file_name()
            .unwrap()
            .to_string_lossy()
            .into_owned();
        let _ = snapshot.keep();
        let saved = SavedVerification {
            directory,
            status: PublicationStatus {
                verified: true,
                error: Some("Pubblicazione non completata; riprovare".into()),
                ..Default::default()
            },
        };
        let metadata = self.path.join(".verifica.json");
        let previous = match fs::symlink_metadata(&metadata) {
            Ok(_) => Some(read_source(&metadata, LIMIT).map_err(|e| e.to_string())?),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => None,
            Err(e) => return Err(e.to_string()),
        };
        self.persist_verification(&saved)?;
        let commit = self.unchanged().and_then(|_| {
            replace_file(&self.path.join("progetto.json"), &bytes).map_err(|e| e.to_string())
        });
        if let Err(error) = commit {
            let rollback = match previous {
                Some(previous) => replace_file(&metadata, &previous).map_err(|e| e.to_string()),
                None => fs::remove_file(&metadata).map_err(|e| e.to_string()),
            };
            rollback.map_err(|e| {
                format!("{error}. Ripristino verifica precedente non riuscito: {e}")
            })?;
            return Err(error);
        }
        self.original = bytes;
        self.project = candidate;
        match self.publish_verified() {
            Ok(status) => Ok(status),
            Err(error) => {
                let mut status = self.publication_status_unlocked();
                status.error = Some(error);
                Ok(status)
            }
        }
    }

    fn persist_verification(&self, saved: &SavedVerification) -> Result<()> {
        checked_existing(&self.path).map_err(|e| e.to_string())?;
        let path = self.path.join(".verifica.json");
        if fs::symlink_metadata(&path).is_ok() {
            checked_existing(&path).map_err(|e| e.to_string())?;
        }
        replace_file(
            &path,
            &serde_json::to_vec_pretty(saved).map_err(|e| e.to_string())?,
        )
        .map_err(|e| e.to_string())
    }

    pub fn retry_publication(&mut self) -> Result<PublicationStatus> {
        let _operation = self.operation()?;
        self.publish_verified()
    }

    fn publish_verified(&mut self) -> Result<PublicationStatus> {
        let (mut saved, p, artifacts) = self
            .saved_verification()
            .map_err(|e| format!("Serve una nuova conferma della verifica: {e}"))?;
        #[cfg(debug_assertions)]
        operation_test_gate()?;
        let result = catalog_artifacts(&self.catalog(), p, artifacts).map_err(|e| e.to_string());
        saved.status.verified = true;
        saved.status.published = result.is_ok();
        saved.status.path = result.as_ref().ok().map(|p| p.display().to_string());
        saved.status.error = result.err();
        self.refresh_catalog_status(&mut saved.status);
        if let Err(error) = self.persist_verification(&saved) {
            saved.status.error = Some(format!(
                "Stato pubblicazione non salvato: {error}. {}",
                saved
                    .status
                    .error
                    .as_deref()
                    .unwrap_or("Pubblicazione locale completata")
            ));
        }
        if self.saved_verification_snapshot().is_err() {
            saved.status.verified = false;
            saved.status.error = Some("Sorgenti modificate esternamente durante la pubblicazione: riaprire e verificare la bozza. La pubblicazione contiene soltanto gli artefatti verificati.".into());
        }
        Ok(saved.status)
    }

    pub fn project(&self) -> &Project {
        &self.project
    }

    fn recovery(&self) -> Result<Option<Recovery>> {
        recovery_record(&self.path)
    }

    fn persist_recovery(&self, recovery: &Recovery) -> Result<()> {
        let path = self.path.join(".recupero.json");
        if fs::symlink_metadata(&path).is_ok() {
            checked_existing(&path).map_err(|e| e.to_string())?;
        }
        replace_file(
            &path,
            &serde_json::to_vec(recovery).map_err(|e| e.to_string())?,
        )
        .map_err(|e| e.to_string())
    }

    fn snapshot(&self, project: &Project, bytes: &[u8], previous: Option<&str>) -> Result<String> {
        let directory = tempfile::Builder::new()
            .prefix(".recupero-")
            .tempdir_in(checked_existing(&self.path).map_err(|e| e.to_string())?)
            .map_err(|e| e.to_string())?;
        fs::create_dir(directory.path().join("risorse")).map_err(|e| e.to_string())?;
        let preserved = previous
            .map(|directory| self.read_recovery(directory))
            .transpose()?
            .map(|p| images::input_paths(&p))
            .unwrap_or_default();
        for path in images::input_paths(project) {
            let origin = if preserved.contains(&path) {
                self.path.join(previous.unwrap())
            } else {
                self.path.clone()
            };
            if let Some(resource) = recovery_resource(&origin.join(&path))? {
                write_new(&directory.path().join(path), &resource)?;
            }
        }
        write_new(&directory.path().join("progetto.json"), bytes)?;
        let name = directory
            .path()
            .file_name()
            .unwrap()
            .to_string_lossy()
            .into_owned();
        let _ = directory.keep();
        Ok(name)
    }

    pub fn preserve_local(&self, mut project: Project) -> Result<()> {
        let _operation = self.operation()?;
        if project.id != self.project.id {
            return Err("Identità recupero diversa dal progetto".into());
        }
        project.schema_version = 3;
        project.revision = self
            .project
            .revision
            .checked_add(1)
            .ok_or("Revisioni esaurite")?;
        project.verification = None;
        validate_draft(&project)?;
        let bytes = serde_json::to_vec_pretty(&project).map_err(|e| e.to_string())?;
        if bytes.len() as u64 > LIMIT {
            return Err("Progetto oltre il limite di 1 MiB".into());
        }
        let previous = self.recovery()?;
        let local = self.snapshot(
            &project,
            &bytes,
            previous.as_ref().map(|r| r.local.as_str()),
        )?;
        self.persist_recovery(&Recovery {
            local,
            archive: previous.as_ref().and_then(|r| r.archive.clone()),
            conflict: previous.is_some_and(|r| r.conflict),
        })
    }

    pub fn recovery_conflict(&self) -> Result<bool> {
        let _operation = self.operation()?;
        Ok(self.recovery_only || self.recovery()?.is_some_and(|r| r.conflict))
    }

    pub fn recovery_available(&self) -> Result<bool> {
        let _operation = self.operation()?;
        Ok(self.recovery()?.is_some())
    }

    pub fn recovery_project(&self) -> Result<Project> {
        let _operation = self.operation()?;
        let recovery = self.recovery()?.ok_or("Nessuna bozza da recuperare")?;
        self.read_recovery(&recovery.local)
    }

    fn read_recovery(&self, directory: &str) -> Result<Project> {
        let p: Project = serde_json::from_slice(
            &read_source(&self.path.join(directory).join("progetto.json"), LIMIT)
                .map_err(|e| e.to_string())?,
        )
        .map_err(|e| e.to_string())?;
        validate_draft(&p)?;
        if p.id != self.project.id {
            return Err("Identità recupero diversa dal progetto".into());
        }
        Ok(p)
    }

    pub fn resolve_recovery(&mut self, local: bool) -> Result<()> {
        let _operation = self.operation()?;
        let mut recovery = self.recovery()?.ok_or("Nessuna bozza da recuperare")?;
        let path = self.path.join("progetto.json");
        let external_bytes = read_source(&path, LIMIT).map_err(|e| e.to_string())?;
        let external: Project =
            serde_json::from_slice(&external_bytes).map_err(|e| e.to_string())?;
        validate_draft(&external)?;
        if external.id != self.project.id {
            return Err("Identità archivio diversa dal progetto".into());
        }
        if !local && recovery.archive.is_none() {
            recovery.conflict = false;
            self.persist_recovery(&recovery)?;
            self.original = external_bytes;
            self.project = external;
            self.recovery_only = false;
            return Ok(());
        }
        let directory = if local {
            recovery.local.clone()
        } else {
            recovery.archive.clone().unwrap()
        };
        let mut selected = self.read_recovery(&directory)?;
        if !local && external_bytes != self.original {
            return Err("Nuove modifiche esterne: ripristino archivio sospeso. Riaprire il progetto corrente; la bozza locale è conservata".into());
        }
        let archive_snapshot = if local {
            Some(self.snapshot(&external, &external_bytes, None)?)
        } else {
            recovery.archive.clone()
        };
        let suffix = directory.strip_prefix(".recupero-").unwrap();
        let mut mapping = BTreeMap::new();
        for (resource_index, resource) in images::input_paths(&selected).into_iter().enumerate() {
                let bytes = recovery_resource(&self.path.join(&directory).join(&*resource))?;
                let extension = Path::new(&*resource).extension().unwrap().to_string_lossy();
                let target = format!("risorse/recupero-{suffix}-{resource_index}.{extension}");
                let parent = self.path.join("risorse");
                if !parent.exists() {
                    fs::create_dir(&parent).map_err(|e| e.to_string())?;
                }
                checked_existing(&parent).map_err(|e| e.to_string())?;
                match fs::symlink_metadata(self.path.join(&target)) {
                    Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
                        if let Some(bytes) = bytes {
                            write_new(&self.path.join(&target), &bytes)?;
                        }
                    }
                    _ => {
                        if recovery_resource(&self.path.join(&target))? != bytes {
                            return Err("Risorsa recuperata modificata esternamente: nessuna sovrascrittura".into());
                        }
                    }
                }
                mapping.insert(resource, target);
        }
        images::remap_inputs(&mut selected, &mapping);
        selected.schema_version = 3;
        selected.revision = external
            .revision
            .max(selected.revision)
            .checked_add(1)
            .ok_or("Revisioni esaurite")?;
        selected.verification = None;
        validate_draft(&selected)?;
        recovery.archive = archive_snapshot;
        let bytes = serde_json::to_vec_pretty(&selected).map_err(|e| e.to_string())?;
        if bytes.len() as u64 > LIMIT {
            return Err("Progetto oltre il limite di 1 MiB".into());
        }
        recovery.conflict = false;
        self.persist_recovery(&recovery)?;
        if let Err(error) = self.commit_source(&bytes, &external_bytes) {
            if read_source(&path, LIMIT).ok().as_ref() != Some(&external_bytes) {
                recovery.conflict = true;
                if let Err(preservation) = self.persist_recovery(&recovery) {
                    return Err(format!("{error}. Stato recupero non salvato: {preservation}"));
                }
            }
            return Err(error);
        }
        self.project = selected;
        self.original = bytes;
        self.recovery_only = false;
        Ok(())
    }

    fn commit_source(&self, bytes: &[u8], expected: &[u8]) -> Result<()> {
        let path = self.path.join("progetto.json");
        let parent = checked_existing(&self.path).map_err(|e| e.to_string())?;
        let mut staging = tempfile::NamedTempFile::new_in(parent).map_err(|e| e.to_string())?;
        staging.write_all(bytes).map_err(|e| e.to_string())?;
        staging.as_file().sync_all().map_err(|e| e.to_string())?;
        #[cfg(debug_assertions)]
        save_test_gate()?;
        if read_source(&path, LIMIT).ok().as_deref() != Some(expected) {
            return Err("Conflitto durante il salvataggio: nessuna sovrascrittura; bozza locale conservata. Scegliere la versione da riaprire".into());
        }
        rename_file(staging.path(), &path).map_err(|e| format!("{e}. Destinazione salvataggio: {}", path.display()))?;
        Ok(())
    }

    pub fn save(&mut self, mut project: Project) -> Result<()> {
        let _operation = self.operation()?;
        if self.recovery_only {
            return Err(
                "Sorgente archivio non supportato o non leggibile: nessuna sovrascrittura".into(),
            );
        }
        if project.id != self.project.id
            || !(project.schema_version == self.project.schema_version || project.schema_version == 3)
            || project.revision != self.project.revision
            || project.verification != self.project.verification
        {
            return Err("Identità, schema e verifica non modificabili dal salvataggio".into());
        }
        validate_draft(&project)?;
        for block in project.steps.iter().flat_map(|step| &step.blocks) {
            if let Block::Editedimage { path, edit, .. } = block {
                self.preview_image(path, Some(edit))?;
            }
        }
        if self.recovery()?.is_some_and(|r| r.conflict) {
            return Err("Conflitto: salvataggi sospesi, nessuna sovrascrittura. Scegliere la versione da riaprire".into());
        }
        if project == self.project
            && read_source(&self.path.join("progetto.json"), LIMIT)
                .ok()
                .as_ref()
                == Some(&self.original)
        {
            return Ok(());
        }
        project.schema_version = 3;
        project.revision = project
            .revision
            .checked_add(1)
            .ok_or("Revisioni esaurite")?;
        project.verification = None;
        let bytes = serde_json::to_vec_pretty(&project).map_err(|e| e.to_string())?;
        if bytes.len() as u64 > LIMIT {
            return Err("Progetto oltre il limite di 1 MiB".into());
        }
        let path = self.path.join("progetto.json");
        let current = read_source(&path, LIMIT).map_err(|e| e.to_string());
        let conflict = current.as_ref().ok() != Some(&self.original);
        let recovery = Recovery {
            local: self.snapshot(&project, &bytes, None)?,
            archive: None,
            conflict,
        };
        self.persist_recovery(&recovery)?;
        if conflict {
            return Err(format!("Progetto modificato esternamente o non leggibile: nessuna sovrascrittura. Bozza locale recuperabile: {}. Riaprire la versione desiderata senza fusione automatica.", self.path.join(&recovery.local).join("progetto.json").display()));
        }
        if let Err(error) = self.commit_source(&bytes, &self.original) {
            if read_source(&path, LIMIT).ok().as_ref() != Some(&self.original) {
                if let Err(preservation) = self.persist_recovery(&Recovery {
                    conflict: true,
                    ..recovery
                }) {
                    return Err(format!("{error}. Stato recupero non salvato: {preservation}"));
                }
            }
            return Err(error);
        }
        self.original = bytes;
        self.project = project;
        if fs::remove_file(self.path.join(".recupero.json")).is_ok() {
            let _ = fs::remove_dir_all(self.path.join(recovery.local));
        }
        Ok(())
    }
}

fn recovery_resource(path: &Path) -> Result<Option<Vec<u8>>> {
    let parent = path.parent().ok_or("Cartella risorse mancante")?;
    match fs::symlink_metadata(parent) {
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(e) => return Err(e.to_string()),
        Ok(_) => {
            checked_existing(parent).map_err(|e| e.to_string())?;
        }
    }
    match fs::symlink_metadata(path) {
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(e.to_string()),
        Ok(_) => read_source(path, 64 * 1024 * 1024)
            .map(Some)
            .map_err(|e| e.to_string()),
    }
}

fn recovery_record(source: &Path) -> Result<Option<Recovery>> {
    let path = source.join(".recupero.json");
    match fs::symlink_metadata(&path) {
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(e.to_string()),
        Ok(_) => {
            let record: Recovery =
                serde_json::from_slice(&read_source(&path, LIMIT).map_err(|e| e.to_string())?)
                    .map_err(|e| e.to_string())?;
            for directory in std::iter::once(&record.local).chain(record.archive.iter()) {
                let suffix = directory
                    .strip_prefix(".recupero-")
                    .ok_or("Recupero non valido")?;
                if suffix.is_empty() || !suffix.bytes().all(|b| b.is_ascii_alphanumeric()) {
                    return Err("Percorso recupero non valido".into());
                }
            }
            Ok(Some(record))
        }
    }
}

#[cfg(debug_assertions)]
fn save_test_gate() -> Result<()> {
    test_gate("RUNBOOK_SAVE_TEST_GATE")
}

#[cfg(debug_assertions)]
fn operation_test_gate() -> Result<()> {
    test_gate("RUNBOOK_PROJECT_TEST_GATE")
}

#[cfg(debug_assertions)]
fn test_gate(variable: &str) -> Result<()> {
    if let Some(address) = std::env::var_os(variable) {
        let address: std::net::SocketAddr = address
            .to_string_lossy()
            .parse()
            .map_err(|e: std::net::AddrParseError| e.to_string())?;
        if !address.ip().is_loopback() {
            return Err("Barriera di test non locale".into());
        }
        let mut gate = std::net::TcpStream::connect(address).map_err(|e| e.to_string())?;
        gate.write_all(b"ready").map_err(|e| e.to_string())?;
        gate.read_exact(&mut [0]).map_err(|e| e.to_string())?;
    }
    Ok(())
}

fn write_new(path: &Path, bytes: &[u8]) -> Result<()> {
    let parent = path.parent().ok_or("Cartella progetto mancante")?;
    let mut staging = tempfile::NamedTempFile::new_in(parent).map_err(|e| e.to_string())?;
    staging.write_all(bytes).map_err(|e| e.to_string())?;
    staging.as_file().sync_all().map_err(|e| e.to_string())?;
    staging.persist_noclobber(path).map_err(|e| e.to_string())?;
    Ok(())
}

pub(super) fn validate_draft(p: &Project) -> Result<()> {
    if !matches!(p.schema_version, 1 | 2 | 3) {
        return Err("Versione schema non supportata; progetto non modificato".into());
    }
    if p.schema_version == 1 && p.verification.is_none() {
        return Err("Schema legacy richiede la verifica; usare schema 2 per le bozze".into());
    }
    if p.revision == 0 || !identity(&p.id) {
        return Err("Identità o revisione non valida".into());
    }
    let mut block_ids = HashSet::new();
    for step in &p.steps {
        if step.blocks.iter().filter(|block| matches!(block, Block::Errorpath {})).count() > 1 {
            return Err("Percorso di errore duplicato".into());
        }
        if step.error_path.as_ref().is_some_and(|target| !target.safe()) {
            return Err("Percorso di errore non sicuro".into());
        }
        for block in &step.blocks {
            if let Block::Text { id: Some(id), .. } = block {
                if !identity(id) || !block_ids.insert(id) {
                    return Err("ID blocco non valido o duplicato".into());
                }
            }
            let safe = match block {
                Block::Text { document, .. } => safe_document(document),
                Block::Image { path, .. } => valid_asset(path, ".png"),
                Block::Editedimage { path, edit, .. } => p.schema_version == 3 && valid_asset(path, ".png") && edit.safe(),
                Block::Video { path, .. } => valid_asset(path, ".mp4"),
                Block::Editedvideo { path, original, start_ms, end_ms, .. } => p.schema_version == 3 && valid_asset(path, ".mp4") && valid_asset(original, ".mp4") && path != original && start_ms < end_ms,
                Block::Stepref { step, .. } => identity(step),
                Block::Guideref { guide, .. } => identity(guide),
                Block::Choice { alternatives } => alternatives.iter().all(|a| a.target.as_ref().is_none_or(Target::safe)),
                _ => true,
            };
            if !safe {
                return Err("Testo strutturato, percorso o riferimento non sicuro".into());
            }
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn png(width: u32, height: u32, pixels: &[u8]) -> Vec<u8> {
        let mut bytes = Vec::new();
        {
            let mut encoder = png::Encoder::new(&mut bytes, width, height);
            encoder.set_color(png::ColorType::Rgba);
            let mut writer = encoder.write_header().unwrap();
            writer.write_image_data(pixels).unwrap();
        }
        bytes
    }

    #[test]
    fn bounded_cache_evicts_oldest_and_retains_matching_keys() {
        let mut cache = BoundedCache::new(2);
        cache.insert("a", 1);
        cache.insert("b", 2);
        cache.insert("c", 3);
        assert_eq!(cache.get(&"a"), None);
        assert_eq!(cache.get(&"b"), Some(2));
        assert_eq!(cache.get(&"c"), Some(3));

        cache.retain(|k, _| *k != "b");
        assert_eq!(cache.get(&"b"), None);
        assert_eq!(cache.get(&"c"), Some(3));
    }

    #[test]
    fn preview_cache_shares_images_across_project_reopens_and_switches_within_archive() {
        let root = tempfile::tempdir().unwrap();
        let archive = Archive::open(root.path()).unwrap();
        let mut opened_a = archive.create().unwrap();

        let original_pixels = png(2, 1, &[255, 0, 0, 255, 0, 0, 255, 255]);
        let shared_path = "risorse/immagine-condivisa.png".to_string();
        let dir_a = root.path().join("progetti").join(&opened_a.project().id);
        fs::create_dir_all(dir_a.join("risorse")).unwrap();
        fs::write(dir_a.join(&shared_path), &original_pixels).unwrap();

        let mut project_a = opened_a.project().clone();
        project_a.steps[0].blocks.push(Block::Image {
            path: shared_path.clone(),
            alt: "Originale A".into(),
        });
        opened_a.save(project_a).unwrap();
        let opened_a = archive.open_project(&opened_a.project().id).unwrap();

        let inline_bytes = opened_a.preview_image(&shared_path, None).unwrap();
        assert_eq!(inline_bytes, original_pixels);
        assert_eq!(
            opened_a.preview_cache_stats(),
            PreviewCacheStats {
                image_hits: 0,
                image_misses: 1,
                image_disk_reads: 1,
                video_hits: 0,
                video_misses: 0,
                video_disk_reads: 0,
            }
        );

        let html = opened_a.preview(opened_a.project()).unwrap();
        assert!(!html.contains("data:image/png"));
        assert!(html.contains("data-preview-media=\"image\""));
        assert_eq!(opened_a.preview_cache_stats().image_hits, 0);
        assert_eq!(opened_a.preview_cache_stats().image_misses, 1);

        assert_eq!(opened_a.preview_image(&shared_path, None).unwrap(), inline_bytes);
        assert_eq!(opened_a.preview_cache_stats().image_hits, 1);
        assert_eq!(opened_a.preview_cache_stats().image_misses, 1);
        assert_eq!(opened_a.preview_cache_stats().image_disk_reads, 1);

        let source_file_a = dir_a.join(&shared_path);
        let updated_pixels = png(2, 1, &[10, 20, 30, 255, 40, 50, 60, 255]);
        fs::write(&source_file_a, &updated_pixels).unwrap();
        assert_eq!(opened_a.preview_image(&shared_path, None).unwrap(), updated_pixels);
        assert_eq!(opened_a.preview_cache_stats().image_hits, 1);
        assert_eq!(opened_a.preview_cache_stats().image_misses, 2);

        let masked_edit = ImageEdit {
            version: 1,
            objects: vec![],
            layer: None,
            crop: None,
            masks: vec![ImageRect {
                x: 0,
                y: 0,
                width: 1,
                height: 1,
            }],
        };
        let masked_bytes = opened_a.preview_image(&shared_path, Some(&masked_edit)).unwrap();
        assert_eq!(opened_a.preview_cache_stats().image_misses, 3);
        assert_eq!(
            opened_a.preview_image(&shared_path, Some(&masked_edit)).unwrap(),
            masked_bytes
        );
        assert_eq!(opened_a.preview_cache_stats().image_hits, 2);

        let mut opened_b = archive.create().unwrap();
        let pixels_b = png(2, 1, &[0, 255, 0, 255, 255, 255, 0, 255]);
        let dir_b = root.path().join("progetti").join(&opened_b.project().id);
        fs::create_dir_all(dir_b.join("risorse")).unwrap();
        fs::write(dir_b.join(&shared_path), &pixels_b).unwrap();
        let mut project_b = opened_b.project().clone();
        project_b.steps[0].blocks.push(Block::Image {
            path: shared_path.clone(),
            alt: "Originale B".into(),
        });
        opened_b.save(project_b).unwrap();
        let opened_b = archive.open_project(&opened_b.project().id).unwrap();

        assert_eq!(opened_b.preview_image(&shared_path, None).unwrap(), pixels_b);
        assert_eq!(opened_b.preview_cache_stats().image_misses, 4);
        assert_eq!(opened_b.preview_cache_stats().image_hits, 2);

        let reopened_a = archive.open_project(&opened_a.project().id).unwrap();
        assert_eq!(
            reopened_a.preview_image(&shared_path, None).unwrap(),
            updated_pixels
        );
        assert_eq!(
            reopened_a.preview_image(&shared_path, Some(&masked_edit)).unwrap(),
            masked_bytes
        );
        assert_eq!(reopened_a.preview_cache_stats().image_misses, 4);
        assert_eq!(reopened_a.preview_cache_stats().image_hits, 4);
        assert_eq!(reopened_a.preview_cache_stats().image_disk_reads, 4);

        let reopened_b = archive.open_project(&opened_b.project().id).unwrap();
        assert_eq!(reopened_b.preview_image(&shared_path, None).unwrap(), pixels_b);
        assert_eq!(reopened_b.preview_cache_stats().image_misses, 4);
        assert_eq!(reopened_b.preview_cache_stats().image_hits, 5);
        assert_eq!(reopened_b.preview_cache_stats().image_disk_reads, 4);

        let fresh_archive = Archive::open(root.path()).unwrap();
        let fresh_a = fresh_archive.open_project(&opened_a.project().id).unwrap();
        assert_eq!(fresh_a.preview_cache_stats(), PreviewCacheStats::default());
        assert_eq!(
            fresh_a.preview_image(&shared_path, None).unwrap(),
            updated_pixels
        );
        assert_eq!(fresh_a.preview_cache_stats().image_misses, 1);
        assert_eq!(fresh_a.preview_cache_stats().image_hits, 0);
    }

    fn minimal_mp4(brand: &[u8; 4]) -> Vec<u8> {
        let mut bytes = Vec::new();
        bytes.extend_from_slice(&16u32.to_be_bytes());
        bytes.extend_from_slice(b"ftyp");
        bytes.extend_from_slice(brand);
        bytes.extend_from_slice(&0u32.to_be_bytes());
        bytes.extend_from_slice(&8u32.to_be_bytes());
        bytes.extend_from_slice(b"moov");
        bytes.extend_from_slice(&8u32.to_be_bytes());
        bytes.extend_from_slice(b"mdat");
        bytes
    }

    #[test]
    fn preview_cache_shares_videos_across_project_reopens_and_switches_within_archive() {
        let root = tempfile::tempdir().unwrap();
        let archive = Archive::open(root.path()).unwrap();
        let shared_path = "risorse/video-condiviso.mp4".to_string();

        let opened_a = archive.create().unwrap();
        let dir_a = root.path().join("progetti").join(&opened_a.project().id);
        fs::create_dir_all(dir_a.join("risorse")).unwrap();
        let video_a = minimal_mp4(b"isom");
        fs::write(dir_a.join(&shared_path), &video_a).unwrap();
        let block_a = Block::Video {
            path: shared_path.clone(),
            alt: "Video A".into(),
        };

        let opened_b = archive.create().unwrap();
        let dir_b = root.path().join("progetti").join(&opened_b.project().id);
        fs::create_dir_all(dir_b.join("risorse")).unwrap();
        let video_b = minimal_mp4(b"mp42");
        fs::write(dir_b.join(&shared_path), &video_b).unwrap();
        let block_b = Block::Video {
            path: shared_path.clone(),
            alt: "Video B".into(),
        };

        assert_eq!(opened_a.preview_video(&block_a).unwrap(), video_a);
        assert_eq!(opened_a.preview_cache_stats().video_misses, 1);
        assert_eq!(opened_a.preview_cache_stats().video_hits, 0);

        assert_eq!(opened_b.preview_video(&block_b).unwrap(), video_b);
        assert_eq!(opened_b.preview_cache_stats().video_misses, 2);
        assert_eq!(opened_b.preview_cache_stats().video_hits, 0);

        let reopened_a = archive.open_project(&opened_a.project().id).unwrap();
        assert_eq!(reopened_a.preview_video(&block_a).unwrap(), video_a);
        assert_eq!(reopened_a.preview_cache_stats().video_misses, 2);
        assert_eq!(reopened_a.preview_cache_stats().video_hits, 1);
        assert_eq!(reopened_a.preview_cache_stats().video_disk_reads, 2);

        let reopened_b = archive.open_project(&opened_b.project().id).unwrap();
        assert_eq!(reopened_b.preview_video(&block_b).unwrap(), video_b);
        assert_eq!(reopened_b.preview_cache_stats().video_misses, 2);
        assert_eq!(reopened_b.preview_cache_stats().video_hits, 2);
        assert_eq!(reopened_b.preview_cache_stats().video_disk_reads, 2);

        let updated_a = minimal_mp4(b"iso2");
        fs::write(dir_a.join(&shared_path), &updated_a).unwrap();
        assert_eq!(reopened_a.preview_video(&block_a).unwrap(), updated_a);
        assert_eq!(reopened_a.preview_cache_stats().video_misses, 3);
        assert_eq!(reopened_a.preview_cache_stats().video_hits, 2);

        let fresh_archive = Archive::open(root.path()).unwrap();
        let fresh_a = fresh_archive.open_project(&opened_a.project().id).unwrap();
        assert_eq!(fresh_a.preview_cache_stats(), PreviewCacheStats::default());
        assert_eq!(fresh_a.preview_video(&block_a).unwrap(), updated_a);
        assert_eq!(fresh_a.preview_cache_stats().video_misses, 1);
        assert_eq!(fresh_a.preview_cache_stats().video_hits, 0);
    }

    #[cfg(windows)]
    #[test]
    fn preview_cache_tracks_video_hits_misses_and_invalidation() {
        let root = tempfile::tempdir().unwrap();
        let archive = Archive::open(root.path()).unwrap();
        let mut opened = archive.create().unwrap();
        let fixture = fs::read(
            std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
                .join("../fixtures/sample/risorse/esempio.mp4"),
        )
        .unwrap();
        let step = opened.project().steps[0].id.clone();
        let origin = opened.begin_video_import(&step, 0).unwrap();
        opened.complete_video_import(origin, &fixture).unwrap();

        let html = opened.preview(opened.project()).unwrap();
        assert!(!html.contains("data:video/mp4"));
        assert!(html.contains("data-preview-media=\"video\""));
        assert_eq!(opened.preview_cache_stats().video_misses, 0);
        assert_eq!(opened.preview_cache_stats().video_hits, 0);

        let block = opened.project().steps[0].blocks[0].clone();
        let first_bytes = opened.preview_video(&block).unwrap();
        assert_eq!(opened.preview_cache_stats().video_misses, 1);
        assert_eq!(opened.preview_cache_stats().video_hits, 0);

        let second_bytes = opened.preview_video(&block).unwrap();
        assert_eq!(second_bytes, first_bytes);
        assert_eq!(opened.preview_cache_stats().video_misses, 1);
        assert_eq!(opened.preview_cache_stats().video_hits, 1);

        opened.trim_video(&step, 0, 200, 800).unwrap();
        let trimmed_block = opened.project().steps[0].blocks[0].clone();
        let trimmed_bytes = opened.preview_video(&trimmed_block).unwrap();
        assert_ne!(trimmed_bytes, first_bytes);
        assert_eq!(opened.preview_cache_stats().video_misses, 2);
        assert_eq!(opened.preview_cache_stats().video_hits, 1);
    }
}
