mod analytics;
mod audio;
mod catalog;
mod db;
mod models;
mod parser;
mod starter_books;
mod welcome;

use welcome::WELCOME_BOOK_CONTENT;

use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use analytics::{FinalizedAnalytics, LiveSessionAnalytics};
use anyhow::{Context, Result};
use db::Database;
use models::{
    AnalyticsSummary, AppSettings, DeepAnalytics, KeyboardLayoutDefinition,
    ProcessKeystrokeBatchInput, ProcessKeystrokeBatchResult, SessionContext, TransitionGroups,
    TypingSessionInput,
};
use parser::parse_file;
use tauri::{Emitter, Manager};

type ParsedCacheMap = HashMap<PathBuf, Arc<models::ParsedImport>>;
type LiveSessionsMap = HashMap<String, (Instant, LiveSessionAnalytics)>;
const MAX_PARSED_CACHE_ENTRIES: usize = 8;

/// Global application state shared across Tauri commands.
#[derive(Clone)]
struct AppState {
    db: Database,
    covers_dir: std::path::PathBuf,
    app_data_dir: std::path::PathBuf,
    live_sessions: Arc<Mutex<LiveSessionsMap>>,
    parsed_cache: Arc<Mutex<ParsedCacheMap>>,
    catalog_cache: Arc<Mutex<Option<(String, Instant, models::CatalogManifest)>>>,
    in_flight_downloads: Arc<Mutex<HashSet<String>>>,
    http_client: Option<reqwest::Client>,
}

fn cache_parsed_import(cache: &mut ParsedCacheMap, path: PathBuf, parsed: Arc<models::ParsedImport>) {
    if cache.len() >= MAX_PARSED_CACHE_ENTRIES && !cache.contains_key(&path) {
        if let Some(evict_key) = cache.keys().next().cloned() {
            cache.remove(&evict_key);
        }
    }
    cache.insert(path, parsed);
}

fn lock_parsed_cache(
    cache: &Mutex<ParsedCacheMap>,
) -> Result<std::sync::MutexGuard<'_, ParsedCacheMap>, String> {
    cache
        .lock()
        .map_err(|_| "failed to lock parsed book cache".to_string())
}

fn lock_live_sessions(
    sessions: &Mutex<LiveSessionsMap>,
) -> Result<std::sync::MutexGuard<'_, LiveSessionsMap>, String> {
    sessions
        .lock()
        .map_err(|_| "failed to lock live analytics sessions".to_string())
}


#[tauri::command]
async fn import_books(
    window: tauri::WebviewWindow,
    state: tauri::State<'_, AppState>,
) -> Result<Vec<models::BookRecord>, String> {
    let handles = rfd::AsyncFileDialog::new()
        .set_parent(&window)
        .add_filter("Books", &["epub", "md", "txt", "pdf"])
        .pick_files()
        .await
        .unwrap_or_default();
    let files = handles.into_iter().map(|h| h.path().to_path_buf()).collect();

    import_book_files(Some(window.as_ref().window()), files, state.inner().clone()).await
}

#[tauri::command]
async fn import_book_paths(
    window: tauri::Window,
    paths: Vec<String>,
    state: tauri::State<'_, AppState>,
) -> Result<Vec<models::BookRecord>, String> {
    let resolved = paths.into_iter().map(PathBuf::from).collect::<Vec<_>>();
    import_book_files(Some(window), resolved, state.inner().clone()).await
}

#[tauri::command]
async fn list_books(state: tauri::State<'_, AppState>) -> Result<Vec<models::BookRecord>, String> {
    let state_inner = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        state_inner.db.list_books().map_err(to_message)
    })
    .await
    .map_err(|e| e.to_string())?
}

pub(crate) async fn load_book_inner(
    book_id: i64,
    state: &AppState,
) -> Result<models::ParsedBook, String> {
    let state_inner = state.clone();
    let record = tauri::async_runtime::spawn_blocking(move || {
        state_inner
            .db
            .get_book(book_id)
            .map_err(to_message)
    })
    .await
    .map_err(|e| e.to_string())??
    .ok_or_else(|| "Book not found.".to_string())?;

    let raw_path = record.path.trim();
    if raw_path.starts_with(r"\\") || raw_path.starts_with("//") {
        return Err(format!(
            "Could not open \"{}\": network book paths are not supported.",
            record.title
        ));
    }
    let mut path = PathBuf::from(&record.path);
    if !path.exists() {
        if let Some(file_name) = path.file_name() {
            let reanchored = state.app_data_dir.join("extracted_books").join(file_name);
            if reanchored.exists() {
                path = reanchored;
            }
        }
    }

    // Check cache first
    {
        let cache = lock_parsed_cache(&state.parsed_cache)?;
        if let Some(parsed) = cache.get(&path) {
            return Ok(models::ParsedBook {
                record,
                chapters: parsed.chapters.clone(),
            });
        }
    }

    if !path.exists() {
        return Err(format!(
            "Could not open \"{}\": the source file was moved or deleted ({}). Re-import the book to restore it.",
            record.title,
            path.display()
        ));
    }

    // Parse in background if not cached
    let state_inner = state.clone();
    let path_clone = path.clone();
    let parsed = Arc::new(
        tauri::async_runtime::spawn_blocking(move || {
            parser::parse_file(&path_clone, &state_inner.covers_dir)
        })
        .await
        .map_err(|e| e.to_string())?
        .map_err(to_message)?,
    );

    // Cache the result
    {
        let mut cache = lock_parsed_cache(&state.parsed_cache)?;
        cache_parsed_import(&mut cache, path, Arc::clone(&parsed));
    }

    Ok(models::ParsedBook {
        record,
        chapters: parsed.chapters.clone(),
    })
}

#[tauri::command]
async fn load_book(
    book_id: i64,
    state: tauri::State<'_, AppState>,
) -> Result<models::ParsedBook, String> {
    load_book_inner(book_id, state.inner()).await
}

fn catalog_url_override() -> Option<String> {
    std::env::var("TYPEREAD_CATALOG_URL")
        .ok()
        .map(|value| value.trim().to_string())
        .filter(|value| !value.is_empty())
}

#[tauri::command]
async fn fetch_catalog(
    force_refresh: Option<bool>,
    state: tauri::State<'_, AppState>,
) -> Result<models::CatalogManifest, String> {
    let url_override = catalog_url_override();
    catalog::fetch_catalog_inner(
        force_refresh.unwrap_or(false),
        url_override.as_deref(),
        state.inner(),
    )
    .await
}

#[tauri::command]
async fn download_catalog_book(
    window: tauri::Window,
    book_id: String,
    state: tauri::State<'_, AppState>,
) -> Result<models::BookRecord, String> {
    let url_override = catalog_url_override();
    catalog::download_and_import_catalog_book(
        Some(window),
        &book_id,
        url_override.as_deref(),
        state.inner().clone(),
    )
    .await
}

#[tauri::command]
async fn update_progress(
    book_id: i64,
    current_index: i64,
    current_chapter: i64,
    progress: Option<f64>,
    state: tauri::State<'_, AppState>,
) -> Result<(), String> {
    let state_inner = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        state_inner
            .db
            .update_progress(book_id, current_index, current_chapter, progress)
            .map_err(to_message)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn update_read_progress(
    book_id: i64,
    read_index: i64,
    read_chapter: i64,
    progress: Option<f64>,
    state: tauri::State<'_, AppState>,
) -> Result<(), String> {
    let state_inner = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        state_inner
            .db
            .update_read_progress(book_id, read_index, read_chapter, progress)
            .map_err(to_message)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn rename_book(
    book_id: i64,
    title: String,
    state: tauri::State<'_, AppState>,
) -> Result<(), String> {
    if title.trim().is_empty() {
        return Err("Book title cannot be empty.".to_string());
    }
    let state_inner = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        state_inner.db.rename_book(book_id, &title).map_err(to_message)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn set_book_pinned(
    book_id: i64,
    pinned: bool,
    state: tauri::State<'_, AppState>,
) -> Result<(), String> {
    let state_inner = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        state_inner
            .db
            .set_book_pinned(book_id, pinned)
            .map_err(to_message)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn delete_book(book_id: i64, state: tauri::State<'_, AppState>) -> Result<(), String> {
    let state_inner = state.inner().clone();
    let db_clone = state_inner.db.clone();
    
    let book = tauri::async_runtime::spawn_blocking(move || {
        db_clone.get_book(book_id).map_err(to_message)
    })
    .await
    .map_err(|e| e.to_string())??;

    let db_clone = state_inner.db.clone();
    tauri::async_runtime::spawn_blocking(move || {
        db_clone.delete_book(book_id).map_err(to_message)
    })
    .await
    .map_err(|e| e.to_string())??;

    if let Some(record) = book {
        let path = PathBuf::from(&record.path);
        let mut cache = lock_parsed_cache(&state_inner.parsed_cache)?;
        cache.remove(&path);
    }

    ensure_welcome_book(&state_inner, &state_inner.app_data_dir)
        .await
        .map_err(|e| e.to_string())?;

    Ok(())
}

#[tauri::command]
async fn save_session(
    session: TypingSessionInput,
    state: tauri::State<'_, AppState>,
) -> Result<(), String> {
    let state_inner = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let fallback_context = SessionContext {
            book_id: session.book_id,
            source: session.source.clone(),
            source_label: session.source_label.clone(),
            keyboard_layout: KeyboardLayoutDefinition {
                id: "qwerty-us".to_string(),
                name: "QWERTY (US)".to_string(),
                rows: vec![
                    "`1234567890-=".to_string(),
                    "qwertyuiop[]\\".to_string(),
                    "asdfghjkl;'".to_string(),
                    "zxcvbnm,./".to_string(),
                ],
            },
        };
        let fallback_finalized = FinalizedAnalytics {
            deep_analytics: DeepAnalytics {
                macro_wpm: Vec::new(),
                macro_accuracy: Vec::new(),
                recent_wpm: Vec::new(),
                confusion_pairs: Vec::new(),
                transitions: TransitionGroups::default(),
                rhythm_score: 0.0,
                cadence_cv: 0.0,
                focus_score: 100.0,
                active_typing_seconds: session.duration_seconds,
                key_accuracies: Vec::new(),
            },

            transition_stats: Vec::new(),
            endurance_segments: 0,
        };
        state_inner
            .db
            .finalize_session(&session, &fallback_context, &fallback_finalized)
            .map(|_| ())
            .map_err(to_message)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn get_analytics(state: tauri::State<'_, AppState>) -> Result<AnalyticsSummary, String> {
    let state_inner = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        state_inner.db.analytics().map_err(to_message)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn process_keystroke_batch(
    payload: ProcessKeystrokeBatchInput,
    state: tauri::State<'_, AppState>,
) -> Result<ProcessKeystrokeBatchResult, String> {
    let state_inner = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        process_keystroke_batch_inner(&state_inner.live_sessions, &state_inner.db, payload)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn get_settings(state: tauri::State<'_, AppState>) -> Result<AppSettings, String> {
    let state_inner = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        state_inner.db.get_settings().map_err(to_message)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn save_settings(
    settings: AppSettings,
    state: tauri::State<'_, AppState>,
) -> Result<AppSettings, String> {
    let state_inner = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        state_inner.db.save_settings(&settings).map_err(to_message)
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Strips characters that are invalid in file names across platforms.
fn sanitize_file_name(name: &str) -> String {
    let cleaned: String = name
        .chars()
        .map(|c| match c {
            '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|' => '-',
            c if c.is_control() => '-',
            c => c,
        })
        .collect();
    let trimmed = cleaned.trim().trim_matches('.');
    let base = if trimmed.is_empty() { "typeread-share" } else { trimmed };
    if base.to_ascii_lowercase().ends_with(".png") {
        base.to_string()
    } else {
        format!("{base}.png")
    }
}

/// Decodes a base64 PNG and validates its signature.
fn decode_share_png(image_base64: &str) -> Result<Vec<u8>, String> {
    use base64::{engine::general_purpose, Engine as _};
    let payload = image_base64
        .split_once(',')
        .map(|(_, data)| data)
        .unwrap_or(image_base64);
    let bytes = general_purpose::STANDARD
        .decode(payload.trim())
        .map_err(|e| format!("Invalid image data: {e}"))?;
    if !bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
        return Err("Invalid PNG data".to_string());
    }
    Ok(bytes)
}

/// Opens a native save dialog and writes a share card PNG. Returns false if cancelled.
#[tauri::command]
async fn save_share_image(
    window: tauri::WebviewWindow,
    image_base64: String,
    default_name: String,
) -> Result<bool, String> {
    let bytes = decode_share_png(&image_base64)?;
    let Some(handle) = rfd::AsyncFileDialog::new()
        .set_parent(&window)
        .add_filter("PNG Image", &["png"])
        .set_file_name(sanitize_file_name(&default_name))
        .save_file()
        .await
    else {
        return Ok(false);
    };
    let path = handle.path().to_path_buf();
    tauri::async_runtime::spawn_blocking(move || fs::write(&path, bytes).map_err(|e| e.to_string()))
        .await
        .map_err(|e| e.to_string())??;
    Ok(true)
}

#[tauri::command]
async fn export_database(
    window: tauri::WebviewWindow,
    state: tauri::State<'_, AppState>,
) -> Result<bool, String> {
    let Some(handle) = rfd::AsyncFileDialog::new()
        .set_parent(&window)
        .add_filter("SQLite", &["sqlite", "db"])
        .set_file_name("typeread-backup.sqlite")
        .save_file()
        .await
    else {
        return Ok(false);
    };
    let path = handle.path().to_path_buf();

    let state_inner = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        state_inner.db.export_to(&path).map(|()| true).map_err(to_message)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn import_database(
    window: tauri::WebviewWindow,
    state: tauri::State<'_, AppState>,
) -> Result<bool, String> {
    let Some(handle) = rfd::AsyncFileDialog::new()
        .set_parent(&window)
        .add_filter("SQLite", &["sqlite", "db"])
        .pick_file()
        .await
    else {
        return Ok(false);
    };
    let path = handle.path().to_path_buf();

    let state_inner = state.inner().clone();
    {
        let mut live = lock_live_sessions(&state_inner.live_sessions)?;
        live.clear();
    }
    let db_clone = state_inner.db.clone();
    tauri::async_runtime::spawn_blocking(move || {
        db_clone.import_from(&path).map_err(to_message)
    })
    .await
    .map_err(|e| e.to_string())??;

    {
        let mut cache = lock_parsed_cache(&state_inner.parsed_cache)?;
        cache.clear();
    }

    Ok(true)
}

#[tauri::command]
async fn clear_session_history(state: tauri::State<'_, AppState>) -> Result<(), String> {
    let state_inner = state.inner().clone();
    {
        let mut live = lock_live_sessions(&state_inner.live_sessions)?;
        live.clear();
    }
    let db_clone = state_inner.db.clone();
    tauri::async_runtime::spawn_blocking(move || {
        db_clone.clear_session_history().map_err(to_message)
    })
    .await
    .map_err(|e| e.to_string())??;

    Ok(())
}

#[tauri::command]
async fn delete_library(state: tauri::State<'_, AppState>) -> Result<(), String> {
    let state_inner = state.inner().clone();
    let db_clone = state_inner.db.clone();
    tauri::async_runtime::spawn_blocking(move || {
        db_clone.delete_library().map_err(to_message)
    })
    .await
    .map_err(|e| e.to_string())??;

    {
        let mut cache = lock_parsed_cache(&state_inner.parsed_cache)?;
        cache.clear();
    }
    {
        let mut live = lock_live_sessions(&state_inner.live_sessions)?;
        live.clear();
    }

    ensure_starter_library(&state_inner, &state_inner.app_data_dir)
        .await
        .map_err(|e| e.to_string())?;

    Ok(())
}

#[tauri::command]
async fn gain_one_level(state: tauri::State<'_, AppState>) -> Result<(), String> {
    if !cfg!(debug_assertions) {
        return Err("Developer level-up is disabled in release builds.".to_string());
    }
    let state_inner = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        state_inner.db.gain_one_level().map_err(to_message)
    })
    .await
    .map_err(|e| e.to_string())?
}

fn prepare_state(app: &tauri::AppHandle) -> Result<AppState> {
    let app_data_dir = app
        .path()
        .app_data_dir()
        .context("failed to resolve app data directory")?;
    let covers_dir = app_data_dir.join("covers");
    fs::create_dir_all(&covers_dir).context("failed to create covers directory")?;
    let database_path = app_data_dir.join("typeread.sqlite");
    let db = Database::new(database_path)?;
    let state = AppState {
        db,
        covers_dir,
        app_data_dir: app_data_dir.clone(),
        live_sessions: Arc::new(Mutex::new(HashMap::new())),
        parsed_cache: Arc::new(Mutex::new(HashMap::new())),
        catalog_cache: Arc::new(Mutex::new(None)),
        in_flight_downloads: Arc::new(Mutex::new(HashSet::new())),
        http_client: catalog::build_http_client().ok(),
    };

    tauri::async_runtime::block_on(ensure_starter_library(&state, &app_data_dir))?;

    Ok(state)
}

async fn ensure_starter_library(state: &AppState, app_data_dir: &std::path::Path) -> Result<()> {
    let db = state.db.clone();
    let app_dir = app_data_dir.to_path_buf();
    let starter_paths = tauri::async_runtime::spawn_blocking(move || -> Result<Option<Vec<PathBuf>>> {
        let existing = db.list_books()?;
        if !existing.is_empty() {
            return Ok(None);
        }

        let extracted_dir = app_dir.join("extracted_books");
        fs::create_dir_all(&extracted_dir).context("failed to create extracted books dir")?;

        let mut paths = Vec::with_capacity(starter_books::STARTER_BOOKS.len() + 1);
        for asset in starter_books::STARTER_BOOKS {
            let epub_path = extracted_dir.join(asset.file_name);
            fs::write(&epub_path, asset.bytes)
                .with_context(|| format!("failed to write starter book {}", asset.file_name))?;
            paths.push(epub_path);
        }

        let welcome_path = extracted_dir.join("Welcome to TypeRead.md");
        fs::write(&welcome_path, WELCOME_BOOK_CONTENT)
            .context("failed to write default welcome book")?;
        paths.push(welcome_path);
        Ok(Some(paths))
    })
    .await
    .map_err(|e| anyhow::anyhow!(e))??;

    if let Some(paths) = starter_paths {
        import_book_files(None, paths, state.clone())
            .await
            .map_err(|e| anyhow::anyhow!(e))?;
    }
    Ok(())
}

async fn ensure_welcome_book(state: &AppState, app_data_dir: &std::path::Path) -> Result<()> {
    let db = state.db.clone();
    let app_dir = app_data_dir.to_path_buf();
    let welcome_path = tauri::async_runtime::spawn_blocking(move || -> Result<Option<PathBuf>> {
        let existing = db.list_books()?;
        if !existing.is_empty() {
            return Ok(None);
        }
        let extracted_dir = app_dir.join("extracted_books");
        fs::create_dir_all(&extracted_dir).context("failed to create extracted books dir")?;
        let path = extracted_dir.join("Welcome to TypeRead.md");
        fs::write(&path, WELCOME_BOOK_CONTENT)
            .context("failed to write default welcome book")?;
        Ok(Some(path))
    })
    .await
    .map_err(|e| anyhow::anyhow!(e))??;

    if let Some(path) = welcome_path {
        import_book_files(None, vec![path], state.clone())
            .await
            .map_err(|e| anyhow::anyhow!(e))?;
    }
    Ok(())
}

fn to_message(error: anyhow::Error) -> String {
    let mut message = error.to_string();
    let mut current = error.source();
    while let Some(source) = current {
        message.push_str(": ");
        message.push_str(&source.to_string());
        current = source.source();
    }
    println!("API Error: {}", message);
    message
}

pub(crate) async fn import_book_files(
    window: Option<tauri::Window>,
    paths: Vec<PathBuf>,
    state: AppState,
) -> Result<Vec<models::BookRecord>, String> {
    let mut imported = Vec::new();
    let mut failures = Vec::new();

    for path in paths {
        let path_str = path.to_string_lossy().to_string();
        if let Some(ref w) = window {
            let _ = w.emit("import-started", &path_str);
        }
        
        let state_clone = state.clone();
        let path_clone = path.clone();
        
        let result = tauri::async_runtime::spawn_blocking(move || {
            let mut final_path = path_clone.clone();
            
            let extension = path_clone
                .extension()
                .and_then(|value| value.to_str())
                .map(|value| value.to_ascii_lowercase());
                
            let parsed = parse_file(&path_clone, &state_clone.covers_dir)?;

            let extracted_dir = state_clone.app_data_dir.join("extracted_books");
            let hash = parser::stable_path_hash(&path_clone);
            let raw_stem = path_clone
                .file_stem()
                .unwrap_or_default()
                .to_string_lossy()
                .chars()
                .map(|ch| {
                    if ch.is_ascii_alphanumeric() || ch == ' ' || ch == '-' || ch == '_' {
                        ch
                    } else {
                        '_'
                    }
                })
                .collect::<String>();
            let safe_stem = if raw_stem.trim().is_empty() {
                "book"
            } else {
                raw_stem.trim()
            };

            if extension.as_deref() == Some("pdf") {
                fs::create_dir_all(&extracted_dir).context("failed to create extracted books dir")?;
                let json_name = format!("{}_{:016x}.json", safe_stem, hash);
                let json_path = extracted_dir.join(json_name);

                let serialized = serde_json::to_string(&parsed)
                    .context("failed to serialize extracted PDF chapters")?;
                fs::write(&json_path, serialized).with_context(|| {
                    format!("failed to write extracted book cache to {}", json_path.display())
                })?;
                final_path = json_path;
            } else if !path_clone.starts_with(&state_clone.app_data_dir) {
                if let Some(ext) = extension.as_deref() {
                    fs::create_dir_all(&extracted_dir)
                        .context("failed to create extracted books dir")?;
                    let managed_name = format!("{}_{:016x}.{}", safe_stem, hash, ext);
                    let managed_path = extracted_dir.join(managed_name);
                    fs::copy(&path_clone, &managed_path).with_context(|| {
                        format!(
                            "failed to store local copy of {} at {}",
                            path_clone.display(),
                            managed_path.display()
                        )
                    })?;
                    final_path = managed_path;
                }
            }

            // Populate cache during import to speed up initial open
            {
                let mut cache = lock_parsed_cache(&state_clone.parsed_cache)
                    .map_err(anyhow::Error::msg)?;
                cache_parsed_import(&mut cache, final_path.clone(), Arc::new(parsed.clone()));
            }

            let record = state_clone.db.upsert_book(
                &parsed.title,
                parsed.author.as_deref(),
                &final_path.to_string_lossy(),
                &parsed.format,
                parsed.cover_path.as_deref(),
                parsed.total_chars,
            )?;
            Ok::<models::BookRecord, anyhow::Error>(record)
        }).await.map_err(|e| e.to_string())?;

        match result {
            Ok(record) => {
                imported.push(record);
                if let Some(ref w) = window {
                    let _ = w.emit("import-finished", &path_str);
                }
            }
            Err(e) => {
                if let Some(ref w) = window {
                    let _ = w.emit("import-finished", &path_str);
                }
                let name = path.file_name().unwrap_or_default().to_string_lossy();
                failures.push(format!("{name}: {e:#}"));
            }
        }
    }

    if failures.is_empty() {
        Ok(imported)
    } else {
        Err(format!("Imported {}. Failed to import {}.", imported.len(), failures.join("; ")))
    }
}

const MAX_LIVE_SESSIONS: usize = 32;
const LIVE_SESSION_TTL: Duration = Duration::from_secs(2 * 60 * 60);

fn process_keystroke_batch_inner(
    live_sessions: &Mutex<HashMap<String, (Instant, LiveSessionAnalytics)>>,
    db: &Database,
    payload: ProcessKeystrokeBatchInput,
) -> Result<ProcessKeystrokeBatchResult, String> {
    let now = Instant::now();
    let mut sessions = lock_live_sessions(live_sessions)?;

    sessions.retain(|key, (last_seen, _)| {
        key == &payload.session_key || now.duration_since(*last_seen) < LIVE_SESSION_TTL
    });

    let mut live = sessions
        .remove(&payload.session_key)
        .map(|(_, session)| session)
        .unwrap_or_else(|| LiveSessionAnalytics::new(payload.context.clone()));

    let buffered_events = live.push_events(&payload.events);

    if let Some(finalize_session) = payload.finalize_session {
        drop(sessions);
        // Keep the session in memory on failure so buffered analytics are not
        // discarded by a transient database error during finalization.
        let finalized = live.clone().finalize(&finalize_session);
        let saved = match db.finalize_session(&finalize_session, &payload.context, &finalized) {
            Ok(saved) => saved,
            Err(error) => {
                let mut sessions = lock_live_sessions(live_sessions)?;
                sessions.insert(payload.session_key, (Instant::now(), live));
                return Err(to_message(error));
            }
        };

        return Ok(ProcessKeystrokeBatchResult {
            buffered_events,
            saved_session: Some(saved),
        });
    }

    if sessions.len() >= MAX_LIVE_SESSIONS {
        if let Some(oldest_key) = sessions
            .iter()
            .min_by_key(|(_, (seen, _))| *seen)
            .map(|(k, _)| k.clone())
        {
            sessions.remove(&oldest_key);
        }
    }

    sessions.insert(payload.session_key, (now, live));
    Ok(ProcessKeystrokeBatchResult {
        buffered_events,
        saved_session: None,
    })
}

fn apply_window_vibrancy_on_main_thread(
    window: &tauri::WebviewWindow,
    enabled: bool,
) -> Result<bool, String> {
    #[cfg(target_os = "macos")]
    {
        use window_vibrancy::{NSVisualEffectMaterial, NSVisualEffectState};

        while matches!(window_vibrancy::clear_vibrancy(window), Ok(true)) {}
        let _ = window.set_theme(if enabled {
            Some(tauri::Theme::Dark)
        } else {
            None
        });

        if enabled {
            window_vibrancy::apply_vibrancy(
                window,
                NSVisualEffectMaterial::Popover,
                Some(NSVisualEffectState::Active),
                None,
            )
            .map_err(|e| format!("Failed to apply macOS window vibrancy: {e}"))?;
        }
        Ok(true)
    }

    #[cfg(target_os = "windows")]
    {
        let _ = window_vibrancy::clear_acrylic(window);
        let _ = window_vibrancy::clear_mica(window);
        let _ = window_vibrancy::clear_tabbed(window);
        let _ = window_vibrancy::clear_blur(window);

        if !db::os_supports_native_vibrancy() {
            let _ = window.set_theme(None);
            return Ok(false);
        }

        let _ = window.set_theme(if enabled {
            Some(tauri::Theme::Dark)
        } else {
            None
        });

        if enabled {
            match window_vibrancy::apply_mica(window, Some(true)) {
                Ok(()) => return Ok(true),
                Err(window_vibrancy::Error::UnsupportedPlatformVersion(_)) => {
                    let _ = window.set_theme(None);
                    return Ok(false);
                }
                Err(e) => return Err(format!("Failed to apply Windows 11 Mica backdrop: {e}")),
            }
        }
        Ok(false)
    }

    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    {
        let _ = (window, enabled);
        Ok(false)
    }
}

#[tauri::command]
async fn set_window_vibrancy(
    window: tauri::WebviewWindow,
    enabled: bool,
) -> Result<bool, String> {
    let (tx, rx) = std::sync::mpsc::sync_channel::<Result<bool, String>>(1);
    let win_for_main = window.clone();

    window
        .run_on_main_thread(move || {
            let res = apply_window_vibrancy_on_main_thread(&win_for_main, enabled);
            let _ = tx.send(res);
        })
        .map_err(|e| format!("Failed to schedule vibrancy update on main thread: {e}"))?;

    tauri::async_runtime::spawn_blocking(move || {
        rx.recv()
            .map_err(|e| format!("Vibrancy main-thread channel closed: {e}"))?
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn prepare_keyboard_sound_native(
    app: tauri::AppHandle,
    pack_id: String,
    audio: tauri::State<'_, audio::NativeAudioEngine>,
) -> Result<(), String> {
    let resource_dir = app.path().resource_dir().ok();
    let rx = audio.enqueue_prepare_pack(pack_id, resource_dir)?;
    tauri::async_runtime::spawn_blocking(move || {
        rx.recv()
            .map_err(|_| "Audio manager failed to reply.".to_string())?
            .map(|_| ())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn load_custom_keyboard_sound_native(
    samples_base64: String,
    sample_rate: u32,
    audio: tauri::State<'_, audio::NativeAudioEngine>,
) -> Result<(), String> {
    use base64::{engine::general_purpose, Engine as _};
    if !(8_000..=384_000).contains(&sample_rate) {
        return Err("Unsupported custom audio sample rate.".to_string());
    }
    let bytes = general_purpose::STANDARD
        .decode(samples_base64.as_bytes())
        .map_err(|e| format!("Invalid custom audio payload: {e}"))?;
    // Allow up to 2 seconds at 192 kHz (384,000 samples) with a small safety margin.
    if bytes.is_empty() || bytes.len() % 4 != 0 || bytes.len() > 4 * 400_000 {
        return Err("Invalid custom audio buffer size.".to_string());
    }
    let samples: Vec<f32> = bytes
        .chunks_exact(4)
        .map(|chunk| {
            let v = f32::from_le_bytes([chunk[0], chunk[1], chunk[2], chunk[3]]);
            if v.is_finite() { v } else { 0.0 }
        })
        .collect();
    let rx = audio.enqueue_load_custom(samples, sample_rate)?;
    tauri::async_runtime::spawn_blocking(move || {
        rx.recv()
            .map_err(|_| "Audio manager failed to reply.".to_string())?
            .map(|_| ())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn wake_keyboard_sound_native(audio: tauri::State<'_, audio::NativeAudioEngine>) -> Result<(), String> {
    audio.wake();
    Ok(())
}

#[tauri::command]
async fn play_keyboard_sound_native(code: String, audio: tauri::State<'_, audio::NativeAudioEngine>) -> Result<(), String> {
    let _ = audio.play(&code);
    Ok(())
}

#[tauri::command]
async fn stop_keyboard_sound_native(
    audio: tauri::State<'_, audio::NativeAudioEngine>,
) -> Result<(), String> {
    let Some(rx) = audio.enqueue_stop() else {
        return Ok(());
    };
    tauri::async_runtime::spawn_blocking(move || {
        let _ = rx.recv_timeout(Duration::from_secs(2));
    })
    .await
    .map_err(|e| e.to_string())
}

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_clipboard_manager::init())
        .setup(|app| {
            let state = prepare_state(app.handle())?;
            let use_vibrancy = state
                .db
                .get_settings()
                .map(|s| s.theme == "frosted-glass")
                .unwrap_or_else(|_| db::os_supports_native_vibrancy());
            if let Some(main_window) = app.get_webview_window("main") {
                #[cfg(target_os = "windows")]
                {
                    let _ = main_window.set_decorations(false);
                    let win_for_main = main_window.clone();
                    let _ = main_window.run_on_main_thread(move || {
                        if let Err(err) =
                            apply_window_vibrancy_on_main_thread(&win_for_main, use_vibrancy)
                        {
                            eprintln!("Warning: {err}");
                        }
                    });
                }
                #[cfg(not(target_os = "windows"))]
                {
                    if let Err(err) =
                        apply_window_vibrancy_on_main_thread(&main_window, use_vibrancy)
                    {
                        eprintln!("Warning: {err}");
                    }
                }
            }
            app.manage(state);
            app.manage(audio::NativeAudioEngine::new());
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            import_books,
            list_books,
            load_book,
            update_progress,
            update_read_progress,
            rename_book,
            set_book_pinned,
            delete_book,
            save_session,
            process_keystroke_batch,
            get_analytics,
            get_settings,
            save_settings,
            import_book_paths,
            export_database,
            import_database,
            clear_session_history,
            delete_library,
            gain_one_level,
            update_book_cover,
            get_book_cover,
            set_window_vibrancy,
            fetch_catalog,
            download_catalog_book,
            save_share_image,
            prepare_keyboard_sound_native,
            load_custom_keyboard_sound_native,
            play_keyboard_sound_native,
            wake_keyboard_sound_native,
            stop_keyboard_sound_native
        ])
        .run(tauri::generate_context!())
        .expect("failed to run application");
}

fn update_book_cover_inner(
    db: &Database,
    covers_dir: &Path,
    book_id: i64,
    image_data_base64: &str,
) -> Result<(), String> {
    use base64::{engine::general_purpose, Engine as _};
    use std::sync::atomic::{AtomicU64, Ordering};

    static COVER_COUNTER: AtomicU64 = AtomicU64::new(0);

    db.get_book(book_id)
        .map_err(to_message)?
        .ok_or_else(|| "Book not found.".to_string())?;

    if image_data_base64.is_empty() {
        db.update_book_cover(book_id, None).map_err(to_message)?;
        return Ok(());
    }

    const MAX_COVER_BYTES: usize = 8 * 1024 * 1024;
    if image_data_base64.len() > (MAX_COVER_BYTES * 4) / 3 + 16 {
        return Err("Cover image exceeds maximum allowed size (8 MB).".to_string());
    }
    let data = general_purpose::STANDARD
        .decode(image_data_base64)
        .map_err(|e| format!("Failed to decode base64: {}", e))?;
    if data.len() > MAX_COVER_BYTES {
        return Err("Cover image exceeds maximum allowed size (8 MB).".to_string());
    }
    let is_valid_image = data.starts_with(&[0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A])
        || data.starts_with(&[0xFF, 0xD8, 0xFF])
        || (data.len() >= 12 && &data[0..4] == b"RIFF" && &data[8..12] == b"WEBP")
        || data.starts_with(b"GIF87a")
        || data.starts_with(b"GIF89a");
    if !is_valid_image {
        return Err("Cover image must be a valid PNG, JPEG, WebP, or GIF image.".to_string());
    }

    let seq = COVER_COUNTER.fetch_add(1, Ordering::Relaxed);
    let ts_millis = chrono::Utc::now().timestamp_millis();
    let file_name = format!("cover_{book_id}_{ts_millis}_{seq}.png");
    let cover_path = covers_dir.join(&file_name);

    if let Err(e) = fs::write(&cover_path, &data) {
        let _ = fs::remove_file(&cover_path);
        return Err(format!("Failed to write cover data: {}", e));
    }

    if let Err(err) = db.update_book_cover(book_id, Some(&cover_path.to_string_lossy())) {
        let _ = fs::remove_file(&cover_path);
        return Err(to_message(err));
    }

    Ok(())
}

#[tauri::command]
async fn update_book_cover(
    book_id: i64,
    image_data_base64: String,
    state: tauri::State<'_, AppState>,
) -> Result<(), String> {
    let state_inner = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        update_book_cover_inner(
            &state_inner.db,
            &state_inner.covers_dir,
            book_id,
            &image_data_base64,
        )
    })
    .await
    .map_err(|e| e.to_string())?
}

fn resolve_safe_cover_path(covers_dir: &Path, requested: &Path) -> Result<PathBuf, String> {
    let raw = requested.to_string_lossy();
    if raw.trim().starts_with(r"\\") || raw.trim().starts_with("//") {
        return Err("Cover path must reside within the application covers directory.".to_string());
    }
    let canonical_covers = covers_dir
        .canonicalize()
        .map_err(|e| format!("Failed to resolve covers directory: {e}"))?;
    let canonical_target = match requested.canonicalize() {
        Ok(p) => p,
        Err(_) => {
            // Attempt re-anchoring managed filename from backups moved across machines.
            let Some(name) = requested.file_name() else {
                return Err("Failed to resolve cover file.".to_string());
            };
            covers_dir
                .join(name)
                .canonicalize()
                .map_err(|e| format!("Failed to resolve cover file: {e}"))?
        }
    };
    if !canonical_target.starts_with(&canonical_covers) {
        return Err("Cover path must reside within the application covers directory.".to_string());
    }
    Ok(canonical_target)
}

fn infer_image_mime(path: &Path, bytes: &[u8]) -> &'static str {
    if bytes.starts_with(&[0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A]) {
        return "image/png";
    }
    if bytes.starts_with(&[0xFF, 0xD8, 0xFF]) {
        return "image/jpeg";
    }
    if bytes.len() >= 12 && &bytes[0..4] == b"RIFF" && &bytes[8..12] == b"WEBP" {
        return "image/webp";
    }
    if bytes.starts_with(b"GIF87a") || bytes.starts_with(b"GIF89a") {
        return "image/gif";
    }
    match path
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_ascii_lowercase())
        .as_deref()
    {
        Some("jpg" | "jpeg") => "image/jpeg",
        Some("webp") => "image/webp",
        Some("gif") => "image/gif",
        Some("svg") => "image/svg+xml",
        _ => "image/png",
    }
}

#[tauri::command]
async fn get_book_cover(
    path: String,
    state: tauri::State<'_, AppState>,
) -> Result<String, String> {
    use base64::{engine::general_purpose, Engine as _};

    let covers_dir = state.covers_dir.clone();
    tauri::async_runtime::spawn_blocking(move || {
        use std::io::Read;
        let safe_path = resolve_safe_cover_path(&covers_dir, Path::new(&path))?;
        let mut file = std::fs::File::open(&safe_path).map_err(|e| e.to_string())?;
        let mut buffer = Vec::new();
        file.read_to_end(&mut buffer).map_err(|e| e.to_string())?;
        let mime = infer_image_mime(&safe_path, &buffer);

        Ok::<String, String>(format!(
            "data:{mime};base64,{}",
            general_purpose::STANDARD.encode(buffer)
        ))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;
    use anyhow::Context;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn test_db_path(label: &str) -> Result<PathBuf> {
        let timestamp = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .context("system clock is before unix epoch")?
            .as_nanos();
        let dir = std::env::temp_dir().join(format!("typeread-main-{label}-{timestamp}"));
        fs::create_dir_all(&dir).with_context(|| format!("failed to create {}", dir.display()))?;
        Ok(dir.join("typeread.sqlite"))
    }

    fn test_context() -> SessionContext {
        SessionContext {
            book_id: Some(1),
            source: "book".to_string(),
            source_label: "Test Book".to_string(),
            keyboard_layout: KeyboardLayoutDefinition {
                id: "qwerty-us".to_string(),
                name: "QWERTY (US)".to_string(),
                rows: vec![
                    "`1234567890-=".to_string(),
                    "qwertyuiop[]\\".to_string(),
                    "asdfghjkl;'".to_string(),
                    "zxcvbnm,./".to_string(),
                ],
            },
        }
    }

    fn test_payload() -> ProcessKeystrokeBatchInput {
        ProcessKeystrokeBatchInput {
            session_key: "session-key".to_string(),
            context: test_context(),
            events: vec![models::KeystrokeEvent {
                at: 1_000,
                r#type: "char".to_string(),
                char: Some("a".to_string()),
                expected: Some("a".to_string()),
                is_correct: Some(true),
                layout: Some("qwerty-us".to_string()),
                chapter_index: None,
                cursor_index: Some(0),
                skipped_word: Some(false),
                correct_chars: Some(1),
                typed_chars: Some(1),
                errors: Some(0),
            }],
            finalize_session: Some(TypingSessionInput {
                book_id: Some(1),
                source: "book".to_string(),
                source_label: "Test Book".to_string(),
                start_time: "2026-04-26T12:00:00Z".to_string(),
                end_time: "2026-04-26T12:00:10Z".to_string(),
                words_typed: 10,
                chars_typed: 50,
                errors: 0,
                wpm: 60.0,
                accuracy: 100.0,
                duration_seconds: 10,
            }),
        }
    }

    #[test]
    fn failed_session_finalization_keeps_live_session_state() -> Result<()> {
        let db_path = test_db_path("finalize-failure")?;
        let db = Database::new(&db_path)?;
        let conn = db.connection()?;
        conn.execute("DROP TABLE profile_progress", [])
            .context("failed to break database for test")?;

        let live_sessions = Mutex::new(HashMap::new());
        let result = process_keystroke_batch_inner(&live_sessions, &db, test_payload());
        assert!(result.is_err());
        assert!(live_sessions
            .lock()
            .expect("live sessions lock")
            .contains_key("session-key"));

        let _ = fs::remove_file(&db_path);
        let _ = fs::remove_dir_all(
            db_path
                .parent()
                .unwrap_or_else(|| std::path::Path::new(".")),
        );
        Ok(())
    }

    #[test]
    fn resolve_safe_cover_path_rejects_outside_files() -> Result<()> {
        let base = test_db_path("cover-scope")?
            .parent()
            .unwrap()
            .to_path_buf();
        let covers_dir = base.join("covers");
        fs::create_dir_all(&covers_dir)?;
        let inside = covers_dir.join("valid.jpg");
        fs::write(&inside, [0xFF, 0xD8, 0xFF, 0xE0])?;
        let outside = base.join("secret.txt");
        fs::write(&outside, "secret")?;

        assert!(resolve_safe_cover_path(&covers_dir, &inside).is_ok());
        assert!(resolve_safe_cover_path(&covers_dir, &outside).is_err());
        assert_eq!(infer_image_mime(&inside, &[0xFF, 0xD8, 0xFF, 0xE0]), "image/jpeg");

        let _ = fs::remove_dir_all(&base);
        Ok(())
    }

    #[test]
    fn process_keystroke_batch_evicts_oldest_when_exceeding_max_live_sessions() -> Result<()> {
        let db_path = test_db_path("eviction")?;
        let db = Database::new(&db_path)?;
        let live_sessions = Mutex::new(HashMap::new());

        for i in 0..=MAX_LIVE_SESSIONS {
            let mut payload = test_payload();
            payload.session_key = format!("session-{i}");
            payload.finalize_session = None;
            let res = process_keystroke_batch_inner(&live_sessions, &db, payload)
                .map_err(|e| anyhow::anyhow!(e))?;
            assert_eq!(res.buffered_events, 1);
            assert!(res.saved_session.is_none());
        }

        let guard = live_sessions.lock().expect("live sessions lock");
        assert_eq!(guard.len(), MAX_LIVE_SESSIONS);
        assert!(guard.contains_key(&format!("session-{MAX_LIVE_SESSIONS}")));
        drop(guard);

        let _ = fs::remove_dir_all(db_path.parent().unwrap_or_else(|| Path::new(".")));
        Ok(())
    }

    #[test]
    fn share_image_helpers_sanitize_names_and_validate_png() {
        assert_eq!(sanitize_file_name("typeread-book-2026-12-08.png"), "typeread-book-2026-12-08.png");
        assert_eq!(sanitize_file_name("a/b:c*?"), "a-b-c--.png");
        assert_eq!(sanitize_file_name("   "), "typeread-share.png");
        assert_eq!(sanitize_file_name("card.PNG"), "card.PNG");

        use base64::{engine::general_purpose, Engine as _};
        let png = b"\x89PNG\r\n\x1a\nrest-of-file".to_vec();
        let encoded = general_purpose::STANDARD.encode(&png);
        assert_eq!(decode_share_png(&encoded).unwrap(), png);
        assert_eq!(
            decode_share_png(&format!("data:image/png;base64,{encoded}")).unwrap(),
            png
        );
        let not_png = general_purpose::STANDARD.encode(b"GIF89a....");
        assert!(decode_share_png(&not_png).is_err());
        assert!(decode_share_png("%%%not-base64").is_err());
    }

    #[test]
    fn infer_image_mime_detects_magic_bytes_and_extensions() {
        assert_eq!(
            infer_image_mime(Path::new("x.bin"), &[0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A]),
            "image/png"
        );
        assert_eq!(
            infer_image_mime(Path::new("x.bin"), b"RIFF\x00\x00\x00\x00WEBP"),
            "image/webp"
        );
        assert_eq!(infer_image_mime(Path::new("x.bin"), b"GIF89a"), "image/gif");
        assert_eq!(infer_image_mime(Path::new("x.svg"), b"<svg/>"), "image/svg+xml");
        assert_eq!(infer_image_mime(Path::new("x.unknown"), b"???"), "image/png");
    }

    #[test]
    fn update_book_cover_inner_rejects_missing_book_without_orphan_file() -> Result<()> {
        let db_path = test_db_path("cover-orphan")?;
        let base = db_path.parent().unwrap().to_path_buf();
        let covers_dir = base.join("covers");
        fs::create_dir_all(&covers_dir)?;
        let db = Database::new(&db_path)?;

        // Missing book_id must fail and leave covers_dir empty
        let err = update_book_cover_inner(&db, &covers_dir, 9999, "AQID")
            .expect_err("nonexistent book_id must fail");
        assert!(err.contains("Book not found."));
        assert_eq!(fs::read_dir(&covers_dir)?.count(), 0);

        // Valid book_id with invalid image bytes must be rejected
        let book = db.upsert_book("Cover Book", None, "/tmp/cov.txt", "txt", None, 10)?;
        let invalid_err = update_book_cover_inner(&db, &covers_dir, book.id, "AQID")
            .expect_err("non-image bytes must be rejected");
        assert!(invalid_err.contains("valid PNG, JPEG, WebP, or GIF"));

        // Valid book_id with valid 1x1 PNG writes cover and links it
        let tiny_png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
        update_book_cover_inner(&db, &covers_dir, book.id, tiny_png)
            .map_err(|e| anyhow::anyhow!(e))?;
        assert_eq!(fs::read_dir(&covers_dir)?.count(), 1);
        let updated = db.get_book(book.id)?.expect("book exists");
        assert!(updated.cover_path.is_some());

        let _ = fs::remove_dir_all(&base);
        Ok(())
    }

    #[test]
    fn bundled_starter_books_parse_cleanly_with_metadata_chapters_and_covers() -> Result<()> {
        let db_path = test_db_path("starter-parse")?;
        let base = db_path.parent().unwrap().to_path_buf();
        let covers_dir = base.join("covers");
        fs::create_dir_all(&covers_dir)?;

        let expected = [
            ("meditations.epub", "Meditations", "Marcus Aurelius", 12usize),
            ("the-time-machine.epub", "The Time Machine", "H. G. Wells", 17usize),
            (
                "the-adventures-of-sherlock-holmes.epub",
                "The Adventures of Sherlock Holmes",
                "Arthur Conan Doyle",
                12usize,
            ),
            (
                "the-great-gatsby.epub",
                "The Great Gatsby",
                "F. Scott Fitzgerald",
                9usize,
            ),
        ];

        assert_eq!(starter_books::STARTER_BOOKS.len(), expected.len());

        for (asset, (file_name, title, author, chapter_count)) in
            starter_books::STARTER_BOOKS.iter().zip(expected.iter())
        {
            assert_eq!(asset.file_name, *file_name);
            let epub_path = base.join(asset.file_name);
            fs::write(&epub_path, asset.bytes)?;

            let parsed = parser::parse_file(&epub_path, &covers_dir)?;
            assert_eq!(parsed.title, *title);
            assert_eq!(parsed.author.as_deref(), Some(*author));
            assert_eq!(parsed.format, "epub");
            assert_eq!(
                parsed.chapters.len(),
                *chapter_count,
                "unexpected chapter count for {title}"
            );
            assert!(parsed.total_chars > 100_000, "{title} should have full text");

            let cover_str = parsed
                .cover_path
                .as_deref()
                .expect("starter book should extract a cover");
            let safe_cover = resolve_safe_cover_path(&covers_dir, Path::new(cover_str))
                .map_err(|e| anyhow::anyhow!(e))?;
            let cover_bytes = fs::read(&safe_cover)?;
            assert_eq!(infer_image_mime(&safe_cover, &cover_bytes), "image/svg+xml");

            for chapter in &parsed.chapters {
                assert!(
                    !chapter.text.contains("Project Gutenberg"),
                    "found leftover Project Gutenberg boilerplate in {title} / {}",
                    chapter.title
                );
            }
        }

        let _ = fs::remove_dir_all(&base);
        Ok(())
    }

    #[test]
    fn ensure_starter_library_seeds_five_books_once_and_deletes_cleanly() -> Result<()> {
        let db_path = test_db_path("starter-seed")?;
        let base = db_path.parent().unwrap().to_path_buf();
        let covers_dir = base.join("covers");
        fs::create_dir_all(&covers_dir)?;

        let db = Database::new(&db_path)?;
        let state = AppState {
            db,
            covers_dir: covers_dir.clone(),
            app_data_dir: base.clone(),
            live_sessions: Arc::new(Mutex::new(HashMap::new())),
            parsed_cache: Arc::new(Mutex::new(HashMap::new())),
            catalog_cache: Arc::new(Mutex::new(None)),
            in_flight_downloads: Arc::new(Mutex::new(HashSet::new())),
            http_client: None,
        };

        tauri::async_runtime::block_on(ensure_starter_library(&state, &base))?;
        let seeded = state.db.list_books()?;
        assert_eq!(seeded.len(), 5);
        assert_eq!(seeded[0].title, "Welcome to TypeRead");

        // Idempotent when library is non-empty
        tauri::async_runtime::block_on(ensure_starter_library(&state, &base))?;
        assert_eq!(state.db.list_books()?.len(), 5);

        // Deleting a starter book removes its managed EPUB and extracted cover
        let gatsby = seeded
            .iter()
            .find(|b| b.title == "The Great Gatsby")
            .expect("Gatsby seeded")
            .clone();
        let gatsby_epub = PathBuf::from(&gatsby.path);
        let gatsby_cover = PathBuf::from(gatsby.cover_path.as_deref().expect("Gatsby cover"));
        assert!(gatsby_epub.exists());
        assert!(gatsby_cover.exists());

        state.db.delete_book(gatsby.id)?;
        assert!(!gatsby_epub.exists());
        assert!(!gatsby_cover.exists());

        let _ = fs::remove_dir_all(&base);
        Ok(())
    }

    #[test]
    fn fixture_batch_survives_rejection_reimport_and_cold_reopen() -> Result<()> {
        let db_path = test_db_path("fixture-batch")?;
        let base = db_path.parent().unwrap();
        let state = AppState {
            db: Database::new(&db_path)?,
            covers_dir: base.join("covers"),
            app_data_dir: base.join("library"),
            live_sessions: Arc::new(Mutex::new(HashMap::new())),
            parsed_cache: Arc::new(Mutex::new(HashMap::new())),
            catalog_cache: Arc::new(Mutex::new(None)),
            in_flight_downloads: Arc::new(Mutex::new(HashSet::new())),
            http_client: None,
        };
        fs::create_dir_all(&state.covers_dir)?;
        let books = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../tests/books");
        let originals = base.join("originals");
        fs::create_dir_all(&originals)?;
        let mut paths = Vec::new();
        for name in ["Typing Lab.txt", "Typing Lab Markdown.md", "Typing Lab EPUB.epub", "Typing Lab PDF.pdf"] {
            let path = originals.join(name);
            fs::copy(books.join(name), &path)?;
            paths.push(path);
        }
        let import = |paths| tauri::async_runtime::block_on(import_book_files(None, paths, state.clone()));
        assert!(import(vec![]).unwrap().is_empty());
        let mut batch = paths.clone();
        batch.insert(1, books.join("import/Typing Lab Corrupt.epub"));
        let error = import(batch).unwrap_err();
        assert!(error.contains("Imported 4") && error.contains("Typing Lab Corrupt.epub"), "{error}");
        let records = state.db.list_books()?;
        assert_eq!(records.len(), 4);
        for record in &records {
            state.db.update_progress(record.id, 2, 0, Some(0.01))?;
        }
        let reimported = import(paths).map_err(anyhow::Error::msg)?;
        assert_eq!(reimported.len(), 4);
        assert_eq!(state.db.list_books()?.len(), 4);
        fs::remove_dir_all(originals)?;
        state.parsed_cache.lock().unwrap().clear();
        for record in records {
            let book = tauri::async_runtime::block_on(load_book_inner(record.id, &state))
                .map_err(anyhow::Error::msg)?;
            assert_eq!(book.record.current_index, 2);
            assert_eq!(book.record.type_progress, 0.01);
            assert!(!book.chapters.is_empty());
            assert!(PathBuf::from(&book.record.path).starts_with(&state.app_data_dir));
        }
        fs::remove_dir_all(base)?;
        Ok(())
    }

    #[test]
    fn import_book_files_allows_more_than_ten_books() -> Result<()> {
        let db_path = test_db_path("unlimited-import")?;
        let base = db_path.parent().unwrap().to_path_buf();
        let covers_dir = base.join("covers");
        let source_dir = base.join("sources");
        fs::create_dir_all(&covers_dir)?;
        fs::create_dir_all(&source_dir)?;

        let db = Database::new(&db_path)?;
        let state = AppState {
            db,
            covers_dir,
            app_data_dir: base.clone(),
            live_sessions: Arc::new(Mutex::new(HashMap::new())),
            parsed_cache: Arc::new(Mutex::new(HashMap::new())),
            catalog_cache: Arc::new(Mutex::new(None)),
            in_flight_downloads: Arc::new(Mutex::new(HashSet::new())),
            http_client: None,
        };

        let mut paths = Vec::with_capacity(12);
        for idx in 1..=12 {
            let p = source_dir.join(format!("book-{idx:02}.txt"));
            fs::write(
                &p,
                format!("Chapter 1\n\nThis is sample text for book number {idx}. It has enough words to parse cleanly."),
            )?;
            paths.push(p);
        }

        let imported = tauri::async_runtime::block_on(import_book_files(None, paths, state.clone()))
            .map_err(|e| anyhow::anyhow!(e))?;
        assert_eq!(imported.len(), 12);
        assert_eq!(state.db.list_books()?.len(), 12);

        // Importing another batch beyond 12 also succeeds without any 10-book cap
        let extra = source_dir.join("book-13.txt");
        fs::write(&extra, "Book 13 content that should also import cleanly.")?;
        let extra_imported =
            tauri::async_runtime::block_on(import_book_files(None, vec![extra], state.clone()))
                .map_err(|e| anyhow::anyhow!(e))?;
        assert_eq!(extra_imported.len(), 1);
        assert_eq!(state.db.list_books()?.len(), 13);

        let _ = fs::remove_dir_all(&base);
        Ok(())
    }

    #[test]
    fn poisoned_mutexes_return_errors_without_panicking() -> Result<()> {
        let db_path = test_db_path("poisoned-mutex")?;
        let base = db_path.parent().unwrap().to_path_buf();
        let covers_dir = base.join("covers");
        fs::create_dir_all(&covers_dir)?;
        let db = Database::new(&db_path)?;
        let book = db.upsert_book("Poison Test", None, "/tmp/poison.txt", "txt", None, 10)?;

        let state = AppState {
            db,
            covers_dir,
            app_data_dir: base.clone(),
            live_sessions: Arc::new(Mutex::new(HashMap::new())),
            parsed_cache: Arc::new(Mutex::new(HashMap::new())),
            catalog_cache: Arc::new(Mutex::new(None)),
            in_flight_downloads: Arc::new(Mutex::new(HashSet::new())),
            http_client: None,
        };

        let cache_arc = Arc::clone(&state.parsed_cache);
        let _ = std::thread::spawn(move || {
            let _guard = cache_arc.lock().unwrap();
            panic!("intentional cache poison");
        })
        .join();

        let live_arc = Arc::clone(&state.live_sessions);
        let _ = std::thread::spawn(move || {
            let _guard = live_arc.lock().unwrap();
            panic!("intentional live_sessions poison");
        })
        .join();

        let cache_err = lock_parsed_cache(&state.parsed_cache)
            .expect_err("poisoned parsed_cache must return Err");
        assert!(cache_err.contains("failed to lock parsed book cache"));

        let load_err = tauri::async_runtime::block_on(load_book_inner(book.id, &state))
            .expect_err("load_book_inner must return Err on poisoned cache");
        assert!(load_err.contains("failed to lock parsed book cache"));

        let Err(live_err) = lock_live_sessions(&state.live_sessions) else {
            panic!("poisoned live_sessions must return Err");
        };
        assert!(live_err.contains("failed to lock live analytics sessions"));

        let batch_err = process_keystroke_batch_inner(&state.live_sessions, &state.db, test_payload())
            .expect_err("process_keystroke_batch_inner must return Err on poisoned live_sessions");
        assert!(batch_err.contains("failed to lock live analytics sessions"));

        let _ = fs::remove_dir_all(&base);
        Ok(())
    }
}
