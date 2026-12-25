use std::{
    collections::HashSet,
    fs::{self, File},
    io::{BufWriter, Write},
    path::PathBuf,
    sync::{
        atomic::{AtomicU64, Ordering},
        Arc, Mutex,
    },
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};

use reqwest::{redirect::Policy, Client, Url};
use sha2::{Digest, Sha256};

use crate::{
    import_book_files,
    models::{BookRecord, CatalogBook, CatalogManifest},
    AppState,
};

pub const DEFAULT_CATALOG_URL: &str = "https://tianyi1580.github.io/typeread/catalog.json";
pub const FALLBACK_CATALOG_URL: &str =
    "https://raw.githubusercontent.com/tianyi1580/typeread/main/catalog/catalog.json";
pub const CATALOG_CACHE_TTL: Duration = Duration::from_secs(15 * 60);
pub const MAX_CATALOG_MANIFEST_BYTES: usize = 4 * 1024 * 1024;
pub const MAX_CATALOG_EPUB_BYTES: u64 = 50 * 1024 * 1024;

static TEMP_FILE_SEQ: AtomicU64 = AtomicU64::new(0);

struct InFlightGuard {
    set: Arc<Mutex<HashSet<String>>>,
    book_id: String,
}

impl Drop for InFlightGuard {
    fn drop(&mut self) {
        if let Ok(mut guard) = self.set.lock() {
            guard.remove(&self.book_id);
        }
    }
}

struct TempFileGuard {
    path: PathBuf,
    active: bool,
}

impl TempFileGuard {
    fn new(path: PathBuf) -> Self {
        Self { path, active: true }
    }

    fn disarm(&mut self) {
        self.active = false;
    }
}

impl Drop for TempFileGuard {
    fn drop(&mut self) {
        if self.active {
            let _ = fs::remove_file(&self.path);
        }
    }
}

pub fn is_valid_slug(id: &str) -> bool {
    if id.is_empty() {
        return false;
    }
    let mut prev_hyphen = true;
    for byte in id.bytes() {
        if byte == b'-' {
            if prev_hyphen {
                return false;
            }
            prev_hyphen = true;
        } else if byte.is_ascii_lowercase() || byte.is_ascii_digit() {
            prev_hyphen = false;
        } else {
            return false;
        }
    }
    !prev_hyphen
}

pub fn is_valid_sha256_hex(value: &str) -> bool {
    value.len() == 64 && value.bytes().all(|b| b.is_ascii_hexdigit())
}

fn is_loopback_host(host: Option<&str>) -> bool {
    matches!(
        host.map(|h| h.to_ascii_lowercase()).as_deref(),
        Some("127.0.0.1" | "localhost" | "[::1]" | "::1")
    )
}

pub fn validate_catalog_url(url: &Url) -> Result<(), String> {
    if url.host_str().is_none() {
        return Err(format!("Catalog URL '{}' is missing a host.", url));
    }
    match url.scheme() {
        "https" => Ok(()),
        "http" => {
            if is_loopback_host(url.host_str()) {
                Ok(())
            } else {
                Err(format!(
                    "Insecure http:// URL '{}' is only permitted for loopback hosts.",
                    url
                ))
            }
        }
        other => Err(format!(
            "Unsupported URL scheme '{}' in '{}'; only https:// is allowed.",
            other, url
        )),
    }
}

fn origin_tuple(url: &Url) -> Result<(String, String, Option<u16>), String> {
    let host = url
        .host_str()
        .ok_or_else(|| format!("URL '{}' is missing a host.", url))?
        .to_ascii_lowercase();
    Ok((
        url.scheme().to_ascii_lowercase(),
        host,
        url.port_or_known_default(),
    ))
}

pub fn check_redirect_allowed(target: &Url, previous: &[Url]) -> Result<(), String> {
    if previous.len() > 3 {
        return Err("Too many HTTP redirects (maximum 3 allowed).".to_string());
    }
    validate_catalog_url(target)?;
    if let Some(origin) = previous.first() {
        if origin.scheme().eq_ignore_ascii_case("https")
            && !target.scheme().eq_ignore_ascii_case("https")
        {
            return Err(format!(
                "Refusing protocol downgrade redirect from '{}' to '{}'.",
                origin, target
            ));
        }
        if origin_tuple(origin)? != origin_tuple(target)? {
            return Err(format!(
                "Refusing cross-origin redirect from '{}' to '{}'.",
                origin, target
            ));
        }
    }
    Ok(())
}

pub(crate) fn build_http_client() -> Result<Client, String> {
    let redirect_policy = Policy::custom(|attempt| {
        match check_redirect_allowed(attempt.url(), attempt.previous()) {
            Ok(()) => attempt.follow(),
            Err(reason) => attempt.error(std::io::Error::new(
                std::io::ErrorKind::PermissionDenied,
                reason,
            )),
        }
    });

    Client::builder()
        .connect_timeout(Duration::from_secs(10))
        .timeout(Duration::from_secs(90))
        .user_agent(concat!("TypeRead/", env!("CARGO_PKG_VERSION")))
        .redirect(redirect_policy)
        .build()
        .map_err(|e| format!("Failed to construct HTTP client: {e}"))
}

fn format_catalog_network_error(err: &reqwest::Error) -> String {
    if err.is_timeout() {
        "Request timed out.".to_string()
    } else if err.is_connect() {
        "Could not connect. Check your internet connection.".to_string()
    } else {
        "Network request failed.".to_string()
    }
}

fn load_disk_catalog_cache(app_data_dir: &std::path::Path) -> Option<CatalogManifest> {
    let path = app_data_dir.join("catalog-cache.json");
    let raw = fs::read_to_string(path).ok()?;
    serde_json::from_str::<CatalogManifest>(&raw).ok()
}

fn save_disk_catalog_cache(app_data_dir: &std::path::Path, manifest: &CatalogManifest) {
    let path = app_data_dir.join("catalog-cache.json");
    if let Ok(json) = serde_json::to_string(manifest) {
        let _ = fs::write(path, json);
    }
}

pub fn validate_catalog_book(book: &CatalogBook) -> Result<(), String> {
    if !is_valid_slug(&book.id) {
        return Err(format!("Invalid catalog book id '{}'.", book.id));
    }
    let expected_filename = format!("{}.epub", book.id);
    if book.filename != expected_filename {
        return Err(format!(
            "Catalog book '{}' has invalid filename '{}' (expected '{}').",
            book.id, book.filename, expected_filename
        ));
    }
    let expected_path = format!("books/{}.epub", book.id);
    if book.path != expected_path
        || book.path.starts_with('/')
        || book.path.starts_with("//")
        || book.path.contains(':')
        || book.path.contains("..")
        || book.path.contains('\\')
        || book.path.contains('?')
        || book.path.contains('#')
    {
        return Err(format!(
            "Catalog book '{}' has invalid relative path '{}' (expected '{}').",
            book.id, book.path, expected_path
        ));
    }
    if !is_valid_sha256_hex(&book.sha256) {
        return Err(format!(
            "Catalog book '{}' has invalid sha256 digest.",
            book.id
        ));
    }
    if book.size_bytes == 0 || book.size_bytes > MAX_CATALOG_EPUB_BYTES {
        return Err(format!(
            "Catalog book '{}' has out-of-range sizeBytes ({}).",
            book.id, book.size_bytes
        ));
    }
    Ok(())
}

pub fn validate_catalog_manifest(manifest: &CatalogManifest) -> Result<(), String> {
    if manifest.version != 1 {
        return Err(format!(
            "Unsupported catalog manifest version {} (expected 1).",
            manifest.version
        ));
    }
    if manifest.books.is_empty() {
        return Err("Catalog manifest contains no books.".to_string());
    }
    let mut seen_ids = HashSet::with_capacity(manifest.books.len());
    for book in &manifest.books {
        if !seen_ids.insert(book.id.as_str()) {
            return Err(format!(
                "Catalog manifest contains duplicate book id '{}'.",
                book.id
            ));
        }
        validate_catalog_book(book)?;
    }
    Ok(())
}

fn resolve_base_dir_url(final_url: &Url) -> Result<String, String> {
    validate_catalog_url(final_url)?;
    let mut dir = final_url
        .join("./")
        .map_err(|e| format!("Failed to resolve catalog base URL from '{}': {e}", final_url))?;
    dir.set_query(None);
    dir.set_fragment(None);
    if !dir.path().ends_with('/') {
        let new_path = format!("{}/", dir.path());
        dir.set_path(&new_path);
    }
    Ok(dir.to_string())
}

pub fn resolve_epub_url(base_url: &str, book_path: &str) -> Result<Url, String> {
    if book_path.is_empty()
        || book_path.starts_with('/')
        || book_path.starts_with("//")
        || book_path.contains(':')
        || book_path.contains("..")
        || book_path.contains('\\')
        || book_path.contains('?')
        || book_path.contains('#')
    {
        return Err(format!("Invalid catalog EPUB path '{}'.", book_path));
    }
    let base = Url::parse(base_url)
        .map_err(|e| format!("Invalid catalog base URL '{}': {e}", base_url))?;
    validate_catalog_url(&base)?;
    let joined = base
        .join(book_path)
        .map_err(|e| format!("Failed to join EPUB path '{}': {e}", book_path))?;
    validate_catalog_url(&joined)?;
    if origin_tuple(&joined)? != origin_tuple(&base)? {
        return Err(format!(
            "Resolved EPUB URL '{}' does not match catalog origin '{}'.",
            joined, base
        ));
    }
    Ok(joined)
}

pub(crate) async fn fetch_catalog_from_urls(
    urls: &[&str],
    cache_key: &str,
    force_refresh: bool,
    state: &AppState,
) -> Result<CatalogManifest, String> {
    if !force_refresh {
        let cache = state
            .catalog_cache
            .lock()
            .map_err(|_| "Failed to lock catalog cache.".to_string())?;
        if let Some((cached_key, cached_at, manifest)) = cache.as_ref() {
            if cached_key == cache_key && cached_at.elapsed() < CATALOG_CACHE_TTL {
                return Ok(manifest.clone());
            }
        }
    }

    let client = match state.http_client.clone() {
        Some(c) => c,
        None => build_http_client()?,
    };
    let mut errors = Vec::new();

    for candidate in urls {
        match fetch_single_manifest(&client, candidate).await {
            Ok(manifest) => {
                let mut cache = state
                    .catalog_cache
                    .lock()
                    .map_err(|_| "Failed to lock catalog cache.".to_string())?;
                *cache = Some((cache_key.to_string(), Instant::now(), manifest.clone()));
                if cache_key == "__default__" {
                    save_disk_catalog_cache(&state.app_data_dir, &manifest);
                }
                return Ok(manifest);
            }
            Err(err) => {
                errors.push(err);
            }
        }
    }

    // Fall back to stale in-memory or disk cache when offline.
    if let Ok(cache) = state.catalog_cache.lock() {
        if let Some((cached_key, _, manifest)) = cache.as_ref() {
            if cached_key == cache_key {
                return Ok(manifest.clone());
            }
        }
    }
    if cache_key == "__default__" {
        if let Some(manifest) = load_disk_catalog_cache(&state.app_data_dir) {
            return Ok(manifest);
        }
    }

    Err(errors
        .into_iter()
        .next()
        .map(|msg| format!("Unable to load the classics catalog. {msg}"))
        .unwrap_or_else(|| "Unable to load the classics catalog. Check your internet connection.".to_string()))
}

async fn fetch_single_manifest(client: &Client, raw_url: &str) -> Result<CatalogManifest, String> {
    let url = Url::parse(raw_url).map_err(|e| format!("Invalid URL: {e}"))?;
    validate_catalog_url(&url)?;

    let mut response = client
        .get(url)
        .timeout(Duration::from_secs(8))
        .send()
        .await
        .map_err(|e| format_catalog_network_error(&e))?;

    if !response.status().is_success() {
        return Err(format!("HTTP status {}", response.status()));
    }

    let final_url = response.url().clone();
    if let Some(len) = response.content_length() {
        if len > MAX_CATALOG_MANIFEST_BYTES as u64 {
            return Err(format!(
                "Catalog manifest exceeds maximum allowed size ({len} > {MAX_CATALOG_MANIFEST_BYTES} bytes)."
            ));
        }
    }

    let mut body = Vec::new();
    while let Some(chunk) = response
        .chunk()
        .await
        .map_err(|e| format!("Failed reading catalog response: {e}"))?
    {
        if body.len().saturating_add(chunk.len()) > MAX_CATALOG_MANIFEST_BYTES {
            return Err(format!(
                "Catalog manifest exceeded maximum allowed size ({MAX_CATALOG_MANIFEST_BYTES} bytes)."
            ));
        }
        body.extend_from_slice(&chunk);
    }

    let mut manifest: CatalogManifest =
        serde_json::from_slice(&body).map_err(|e| format!("Invalid catalog JSON: {e}"))?;
    validate_catalog_manifest(&manifest)?;
    manifest.base_url = Some(resolve_base_dir_url(&final_url)?);
    Ok(manifest)
}

pub(crate) async fn fetch_catalog_inner(
    force_refresh: bool,
    url_override: Option<&str>,
    state: &AppState,
) -> Result<CatalogManifest, String> {
    let cache_key = url_override.unwrap_or("__default__");
    let candidates: Vec<&str> = match url_override {
        Some(url) => vec![url],
        None => vec![DEFAULT_CATALOG_URL, FALLBACK_CATALOG_URL],
    };
    fetch_catalog_from_urls(&candidates, cache_key, force_refresh, state).await
}

fn find_cached_manifest_for_key(
    cache_key: &str,
    state: &AppState,
) -> Result<Option<CatalogManifest>, String> {
    let cache = state
        .catalog_cache
        .lock()
        .map_err(|_| "Failed to lock catalog cache.".to_string())?;
    if let Some((key, cached_at, manifest)) = cache.as_ref() {
        if key == cache_key && cached_at.elapsed() < CATALOG_CACHE_TTL {
            return Ok(Some(manifest.clone()));
        }
    }
    Ok(None)
}

pub(crate) async fn download_and_import_catalog_book(
    window: Option<tauri::Window>,
    book_id: &str,
    url_override: Option<&str>,
    state: AppState,
) -> Result<BookRecord, String> {
    if !is_valid_slug(book_id) {
        return Err(format!("Invalid catalog book id '{}'.", book_id));
    }

    {
        let mut in_flight = state
            .in_flight_downloads
            .lock()
            .map_err(|_| "Failed to lock active downloads.".to_string())?;
        if !in_flight.insert(book_id.to_string()) {
            return Err("This book is already downloading.".to_string());
        }
    }
    let _in_flight_guard = InFlightGuard {
        set: state.in_flight_downloads.clone(),
        book_id: book_id.to_string(),
    };

    let extracted_dir = state.app_data_dir.join("extracted_books");
    let dest_path = extracted_dir.join(format!("catalog-{}.epub", book_id));
    let dest_path_str = dest_path.to_string_lossy().to_string();

    {
        let db = state.db.clone();
        let existing_path = dest_path_str.clone();
        let existing = tauri::async_runtime::spawn_blocking(move || {
            db.get_book_by_path(&existing_path)
        })
        .await
        .map_err(|e| e.to_string())?
        .map_err(|e| e.to_string())?;
        if let Some(book) = existing {
            if dest_path.exists() {
                return Ok(book);
            }
        }
    }

    let cache_key = url_override.unwrap_or("__default__");
    let manifest = match find_cached_manifest_for_key(cache_key, &state)? {
        Some(cached) => cached,
        None => fetch_catalog_inner(false, url_override, &state).await?,
    };

    let book = manifest
        .books
        .iter()
        .find(|entry| entry.id == book_id)
        .cloned()
        .ok_or_else(|| format!("Book '{}' was not found in the catalog.", book_id))?;

    validate_catalog_book(&book)?;

    let base_url = manifest
        .base_url
        .as_deref()
        .ok_or_else(|| "Catalog manifest is missing resolved base URL.".to_string())?;
    let epub_url = resolve_epub_url(base_url, &book.path)?;

    fs::create_dir_all(&extracted_dir)
        .map_err(|e| format!("Failed to create extracted_books directory: {e}"))?;

    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let seq = TEMP_FILE_SEQ.fetch_add(1, Ordering::Relaxed);
    let tmp_path = extracted_dir.join(format!(".tmp-catalog-{book_id}-{nanos}-{seq}.epub"));
    let mut temp_guard = TempFileGuard::new(tmp_path.clone());

    let client = match state.http_client.clone() {
        Some(c) => c,
        None => build_http_client()?,
    };
    let mut response = client
        .get(epub_url)
        .timeout(Duration::from_secs(90))
        .send()
        .await
        .map_err(|e| format!("Failed to download '{}': {}", book.title, format_catalog_network_error(&e)))?;

    if !response.status().is_success() {
        return Err(format!(
            "Failed to download '{}': HTTP status {}",
            book.title,
            response.status()
        ));
    }

    if let Some(len) = response.content_length() {
        if len > book.size_bytes || len > MAX_CATALOG_EPUB_BYTES {
            return Err(format!(
                "Download size mismatch for '{}': server reported {} bytes, expected {} bytes.",
                book.title, len, book.size_bytes
            ));
        }
    }

    let file = File::create(&tmp_path)
        .map_err(|e| format!("Failed to create temporary EPUB file: {e}"))?;
    let mut writer = BufWriter::new(file);
    let mut hasher = Sha256::new();
    let mut total_bytes: u64 = 0;

    while let Some(chunk) = response
        .chunk()
        .await
        .map_err(|e| format!("Interrupted while downloading '{}': {e}", book.title))?
    {
        let next_total = total_bytes
            .checked_add(chunk.len() as u64)
            .ok_or_else(|| "Download size overflow.".to_string())?;
        if next_total > book.size_bytes || next_total > MAX_CATALOG_EPUB_BYTES {
            return Err(format!(
                "Downloaded file for '{}' exceeded expected size of {} bytes.",
                book.title, book.size_bytes
            ));
        }
        writer
            .write_all(&chunk)
            .map_err(|e| format!("Failed writing temporary EPUB file: {e}"))?;
        hasher.update(&chunk);
        total_bytes = next_total;
    }

    writer
        .flush()
        .map_err(|e| format!("Failed flushing temporary EPUB file: {e}"))?;
    drop(writer);

    if total_bytes != book.size_bytes {
        return Err(format!(
            "Downloaded size mismatch for '{}': got {} bytes, expected {} bytes.",
            book.title, total_bytes, book.size_bytes
        ));
    }

    let actual_sha256 = hex::encode(hasher.finalize());
    let expected_sha256 = book.sha256.to_ascii_lowercase();
    if actual_sha256 != expected_sha256 {
        return Err(format!(
            "SHA-256 checksum mismatch for '{}': got {}, expected {}.",
            book.title, actual_sha256, expected_sha256
        ));
    }

    if dest_path.exists() {
        let _ = fs::remove_file(&dest_path);
    }
    fs::rename(&tmp_path, &dest_path)
        .map_err(|e| format!("Failed to finalize downloaded EPUB '{}': {e}", book.title))?;
    temp_guard.disarm();

    let imported = match import_book_files(window, vec![dest_path.clone()], state).await {
        Ok(records) if !records.is_empty() => records,
        Ok(_) => {
            let _ = fs::remove_file(&dest_path);
            return Err(format!(
                "Failed to import '{}': importer returned no book record.",
                book.title
            ));
        }
        Err(err) => {
            let _ = fs::remove_file(&dest_path);
            return Err(err);
        }
    };

    Ok(imported.into_iter().next().unwrap())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::Path;
    use crate::{db::Database, load_book_inner, parser, starter_books};
    use std::{
        collections::HashMap,
        io::{Read, Write},
        net::TcpListener,
        sync::atomic::{AtomicBool, AtomicUsize},
        thread,
    };

    fn test_state(label: &str) -> (PathBuf, AppState) {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .expect("unix epoch")
            .as_nanos();
        let seq = TEMP_FILE_SEQ.fetch_add(1, Ordering::Relaxed);
        let base = std::env::temp_dir().join(format!("typeread-catalog-{label}-{nanos}-{seq}"));
        let covers_dir = base.join("covers");
        fs::create_dir_all(&covers_dir).expect("create covers dir");
        let db = Database::new(base.join("typeread.sqlite")).expect("init test db");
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
        (base, state)
    }

    #[derive(Clone)]
    struct MockRouteResponse {
        status: String,
        headers: Vec<(String, String)>,
        body: Vec<u8>,
        delay: Option<Duration>,
    }

    impl MockRouteResponse {
        fn ok(content_type: &str, body: Vec<u8>) -> Self {
            Self {
                status: "200 OK".to_string(),
                headers: vec![("Content-Type".to_string(), content_type.to_string())],
                body,
                delay: None,
            }
        }
    }

    struct MockHttpServer {
        base_url: String,
        request_count: Arc<AtomicUsize>,
        stop: Arc<AtomicBool>,
        handle: Option<thread::JoinHandle<()>>,
    }

    impl MockHttpServer {
        fn start(routes: HashMap<String, MockRouteResponse>) -> Self {
            let listener = TcpListener::bind("127.0.0.1:0").expect("bind loopback listener");
            listener
                .set_nonblocking(true)
                .expect("set nonblocking listener");
            let addr = listener.local_addr().expect("listener addr");
            let base_url = format!("http://{addr}");
            let request_count = Arc::new(AtomicUsize::new(0));
            let stop = Arc::new(AtomicBool::new(false));

            let count_clone = request_count.clone();
            let stop_clone = stop.clone();

            let handle = thread::spawn(move || {
                while !stop_clone.load(Ordering::Relaxed) {
                    match listener.accept() {
                        Ok((mut stream, _)) => {
                            let routes = routes.clone();
                            let count = count_clone.clone();
                            thread::spawn(move || {
                                let _ = stream.set_nonblocking(false);
                                let _ = stream.set_read_timeout(Some(Duration::from_secs(5)));
                                let mut req_buf = Vec::with_capacity(1024);
                                let mut chunk = [0u8; 1024];
                                loop {
                                    match stream.read(&mut chunk) {
                                        Ok(0) => break,
                                        Ok(n) => {
                                            req_buf.extend_from_slice(&chunk[..n]);
                                            if req_buf.windows(4).any(|w| w == b"\r\n\r\n")
                                                || req_buf.len() >= 16 * 1024
                                            {
                                                break;
                                            }
                                        }
                                        Err(e) if e.kind() == std::io::ErrorKind::Interrupted => {
                                            continue
                                        }
                                        Err(_) => break,
                                    }
                                }
                                let req = String::from_utf8_lossy(&req_buf);
                                let path = req
                                    .lines()
                                    .next()
                                    .and_then(|line| line.split_whitespace().nth(1))
                                    .unwrap_or("/")
                                    .to_string();
                                count.fetch_add(1, Ordering::Relaxed);

                                let resp = routes.get(&path).cloned().unwrap_or_else(|| {
                                    MockRouteResponse {
                                        status: "404 Not Found".to_string(),
                                        headers: vec![(
                                            "Content-Type".to_string(),
                                            "text/plain".to_string(),
                                        )],
                                        body: b"not found".to_vec(),
                                        delay: None,
                                    }
                                });

                                if let Some(delay) = resp.delay {
                                    thread::sleep(delay);
                                }

                                let mut header_text = format!(
                                    "HTTP/1.1 {}\r\nContent-Length: {}\r\nConnection: close\r\n",
                                    resp.status,
                                    resp.body.len()
                                );
                                for (k, v) in &resp.headers {
                                    header_text.push_str(&format!("{k}: {v}\r\n"));
                                }
                                header_text.push_str("\r\n");
                                let _ = stream.write_all(header_text.as_bytes());
                                let _ = stream.write_all(&resp.body);
                                let _ = stream.flush();
                            });
                        }
                        Err(e) if e.kind() == std::io::ErrorKind::WouldBlock => {
                            thread::sleep(Duration::from_millis(10));
                        }
                        Err(_) => break,
                    }
                }
            });

            Self {
                base_url,
                request_count,
                stop,
                handle: Some(handle),
            }
        }
    }

    impl Drop for MockHttpServer {
        fn drop(&mut self) {
            self.stop.store(true, Ordering::Relaxed);
            if let Some(handle) = self.handle.take() {
                let _ = handle.join();
            }
        }
    }

    fn sample_epub_bytes() -> &'static [u8] {
        starter_books::STARTER_BOOKS[0].bytes
    }

    fn assert_extracted_dir_empty(extracted_dir: &Path) {
        if extracted_dir.exists() {
            assert_eq!(
                fs::read_dir(extracted_dir)
                    .expect("read extracted_books dir")
                    .count(),
                0,
                "expected {} to contain no leftover files",
                extracted_dir.display()
            );
        }
    }

    fn make_manifest_json(
        id: &str,
        filename: &str,
        path: &str,
        size_bytes: u64,
        sha256: &str,
    ) -> Vec<u8> {
        let manifest = CatalogManifest {
            version: 1,
            generated_at: "2026-12-08T00:00:00Z".to_string(),
            base_url: None,
            books: vec![CatalogBook {
                id: id.to_string(),
                title: "Meditations".to_string(),
                author: "Marcus Aurelius".to_string(),
                form: "Essays & Philosophy".to_string(),
                genre: "Philosophy".to_string(),
                language: "en".to_string(),
                year: 180,
                description: "Stoic reflections on virtue and discipline.".to_string(),
                source: "Standard Ebooks".to_string(),
                filename: filename.to_string(),
                path: path.to_string(),
                size_bytes,
                sha256: sha256.to_string(),
                word_count: 45000,
                char_count: 250000,
                chapter_count: 12,
            }],
        };
        serde_json::to_vec(&manifest).expect("serialize manifest")
    }

    #[test]
    fn happy_path_fetch_download_import_load_and_idempotency() {
        let (base, state) = test_state("happy");
        let epub = sample_epub_bytes();
        let digest = hex::encode(Sha256::digest(epub));
        let manifest_bytes = make_manifest_json(
            "meditations",
            "meditations.epub",
            "books/meditations.epub",
            epub.len() as u64,
            &digest,
        );

        let mut routes = HashMap::new();
        routes.insert(
            "/catalog.json".to_string(),
            MockRouteResponse::ok("application/json", manifest_bytes),
        );
        routes.insert(
            "/books/meditations.epub".to_string(),
            MockRouteResponse::ok("application/epub+zip", epub.to_vec()),
        );
        let server = MockHttpServer::start(routes);
        let catalog_url = format!("{}/catalog.json", server.base_url);

        let manifest = tauri::async_runtime::block_on(fetch_catalog_inner(
            false,
            Some(&catalog_url),
            &state,
        ))
        .expect("fetch catalog");
        assert_eq!(manifest.books.len(), 1);
        assert_eq!(
            manifest.base_url.as_deref(),
            Some(format!("{}/", server.base_url).as_str())
        );

        // Cached second fetch should not hit server
        let count_after_first_fetch = server.request_count.load(Ordering::Relaxed);
        let _cached = tauri::async_runtime::block_on(fetch_catalog_inner(
            false,
            Some(&catalog_url),
            &state,
        ))
        .expect("cached fetch");
        assert_eq!(
            server.request_count.load(Ordering::Relaxed),
            count_after_first_fetch
        );

        let record = tauri::async_runtime::block_on(download_and_import_catalog_book(
            None,
            "meditations",
            Some(&catalog_url),
            state.clone(),
        ))
        .expect("download and import");
        assert_eq!(record.title, "Meditations");
        assert!(record.path.ends_with("catalog-meditations.epub"));
        assert!(Path::new(&record.path).exists());

        // Verify load_book_inner works on the imported catalog book
        let parsed = tauri::async_runtime::block_on(load_book_inner(record.id, &state))
            .expect("load downloaded book");
        assert_eq!(parsed.record.id, record.id);
        assert_eq!(parsed.chapters.len(), 12);

        // Idempotent re-download should NOT hit server
        let count_before_redownload = server.request_count.load(Ordering::Relaxed);
        let redownloaded = tauri::async_runtime::block_on(download_and_import_catalog_book(
            None,
            "meditations",
            Some(&catalog_url),
            state.clone(),
        ))
        .expect("idempotent re-download");
        assert_eq!(redownloaded.id, record.id);
        assert_eq!(
            server.request_count.load(Ordering::Relaxed),
            count_before_redownload
        );

        // Deleting a downloaded catalog book removes its managed EPUB cleanly
        state
            .db
            .delete_book(record.id)
            .expect("delete downloaded catalog book");
        assert!(!Path::new(&record.path).exists());

        let _ = fs::remove_dir_all(&base);
    }

    #[test]
    fn corrupt_size_and_corrupt_sha256_rejected_with_clean_temp_dir() {
        let (base, state) = test_state("corrupt");
        let epub = sample_epub_bytes();
        let digest = hex::encode(Sha256::digest(epub));

        // 1. Corrupt size: server sends more bytes than manifest declares
        let manifest_bad_size = make_manifest_json(
            "meditations",
            "meditations.epub",
            "books/meditations.epub",
            (epub.len() as u64) - 10,
            &digest,
        );
        let mut routes = HashMap::new();
        routes.insert(
            "/catalog.json".to_string(),
            MockRouteResponse::ok("application/json", manifest_bad_size),
        );
        routes.insert(
            "/books/meditations.epub".to_string(),
            MockRouteResponse::ok("application/epub+zip", epub.to_vec()),
        );
        let server = MockHttpServer::start(routes);
        let catalog_url = format!("{}/catalog.json", server.base_url);

        let err = tauri::async_runtime::block_on(download_and_import_catalog_book(
            None,
            "meditations",
            Some(&catalog_url),
            state.clone(),
        ))
        .expect_err("corrupt size must fail");
        assert!(err.to_lowercase().contains("size"));
        let extracted_dir = state.app_data_dir.join("extracted_books");
        assert_extracted_dir_empty(&extracted_dir);

        // 2. Corrupt SHA-256: exact size, wrong hash
        let wrong_sha = "0".repeat(64);
        let manifest_bad_sha = make_manifest_json(
            "meditations",
            "meditations.epub",
            "books/meditations.epub",
            epub.len() as u64,
            &wrong_sha,
        );
        let mut routes2 = HashMap::new();
        routes2.insert(
            "/catalog.json".to_string(),
            MockRouteResponse::ok("application/json", manifest_bad_sha),
        );
        routes2.insert(
            "/books/meditations.epub".to_string(),
            MockRouteResponse::ok("application/epub+zip", epub.to_vec()),
        );
        let server2 = MockHttpServer::start(routes2);
        let catalog_url2 = format!("{}/catalog.json", server2.base_url);

        let err2 = tauri::async_runtime::block_on(download_and_import_catalog_book(
            None,
            "meditations",
            Some(&catalog_url2),
            state.clone(),
        ))
        .expect_err("corrupt sha256 must fail");
        assert!(err2.contains("SHA-256"));
        assert_extracted_dir_empty(&extracted_dir);

        // 3. Truncated (under-size) download must fail and clean up temp file
        let manifest_under_size = make_manifest_json(
            "meditations",
            "meditations.epub",
            "books/meditations.epub",
            (epub.len() as u64) + 50,
            &digest,
        );
        let mut routes3 = HashMap::new();
        routes3.insert(
            "/catalog.json".to_string(),
            MockRouteResponse::ok("application/json", manifest_under_size),
        );
        routes3.insert(
            "/books/meditations.epub".to_string(),
            MockRouteResponse::ok("application/epub+zip", epub.to_vec()),
        );
        let server3 = MockHttpServer::start(routes3);
        let catalog_url3 = format!("{}/catalog.json", server3.base_url);

        let err3 = tauri::async_runtime::block_on(download_and_import_catalog_book(
            None,
            "meditations",
            Some(&catalog_url3),
            state.clone(),
        ))
        .expect_err("truncated size must fail");
        assert!(err3.to_lowercase().contains("size"));
        assert_extracted_dir_empty(&extracted_dir);

        let _ = fs::remove_dir_all(&base);
    }

    #[test]
    fn unparseable_epub_matching_size_and_sha_cleans_up_destination() {
        let (base, state) = test_state("bad-epub");
        let garbage = b"not a valid zip epub archive at all".to_vec();
        let digest = hex::encode(Sha256::digest(&garbage));
        let manifest_bytes = make_manifest_json(
            "meditations",
            "meditations.epub",
            "books/meditations.epub",
            garbage.len() as u64,
            &digest,
        );

        let mut routes = HashMap::new();
        routes.insert(
            "/catalog.json".to_string(),
            MockRouteResponse::ok("application/json", manifest_bytes),
        );
        routes.insert(
            "/books/meditations.epub".to_string(),
            MockRouteResponse::ok("application/epub+zip", garbage),
        );
        let server = MockHttpServer::start(routes);
        let catalog_url = format!("{}/catalog.json", server.base_url);

        let err = tauri::async_runtime::block_on(download_and_import_catalog_book(
            None,
            "meditations",
            Some(&catalog_url),
            state.clone(),
        ))
        .expect_err("invalid epub should fail import");
        assert!(!err.is_empty());
        assert!(
            !err.contains("404") && !err.contains("Network request failed"),
            "unexpected transport error instead of EPUB parse failure: {err}"
        );

        let extracted_dir = state.app_data_dir.join("extracted_books");
        assert_extracted_dir_empty(&extracted_dir);

        let _ = fs::remove_dir_all(&base);
    }

    #[test]
    fn path_traversal_and_origin_mismatch_rejected() {
        let (base, state) = test_state("traversal");
        let epub = sample_epub_bytes();
        let digest = hex::encode(Sha256::digest(epub));

        let evil_manifest = make_manifest_json(
            "meditations",
            "meditations.epub",
            "../evil.epub",
            epub.len() as u64,
            &digest,
        );

        let mut routes = HashMap::new();
        routes.insert(
            "/catalog.json".to_string(),
            MockRouteResponse::ok("application/json", evil_manifest),
        );
        let server = MockHttpServer::start(routes);
        let catalog_url = format!("{}/catalog.json", server.base_url);

        let err = tauri::async_runtime::block_on(fetch_catalog_inner(
            true,
            Some(&catalog_url),
            &state,
        ))
        .expect_err("path traversal manifest must be rejected");
        assert!(err.contains("invalid relative path"));

        // Duplicate book IDs in manifest must be rejected
        let dup_book = CatalogBook {
            id: "meditations".to_string(),
            title: "Meditations".to_string(),
            author: "Marcus Aurelius".to_string(),
            form: "Essays & Philosophy".to_string(),
            genre: "Philosophy".to_string(),
            language: "en".to_string(),
            year: 180,
            description: "Stoic reflections.".to_string(),
            source: "Standard Ebooks".to_string(),
            filename: "meditations.epub".to_string(),
            path: "books/meditations.epub".to_string(),
            size_bytes: epub.len() as u64,
            sha256: digest,
            word_count: 1000,
            char_count: 5000,
            chapter_count: 12,
        };
        let dup_manifest = CatalogManifest {
            version: 1,
            generated_at: "2026-12-08T00:00:00Z".to_string(),
            base_url: None,
            books: vec![dup_book.clone(), dup_book],
        };
        assert!(validate_catalog_manifest(&dup_manifest).is_err());

        // Direct resolve_epub_url origin & traversal checks
        assert!(resolve_epub_url("https://tianyi1580.github.io/typeread/", "../evil.epub").is_err());
        assert!(
            resolve_epub_url("https://tianyi1580.github.io/typeread/", "https://evil.com/x.epub")
                .is_err()
        );
        assert!(
            resolve_epub_url("https://tianyi1580.github.io/typeread/", "//evil.com/x.epub")
                .is_err()
        );
        assert!(validate_catalog_url(&Url::parse("http://example.com/catalog.json").unwrap()).is_err());
        assert!(validate_catalog_url(&Url::parse("http://127.0.0.1:8080/catalog.json").unwrap()).is_ok());
        assert!(validate_catalog_url(&Url::parse("http://localhost:8080/catalog.json").unwrap()).is_ok());
        assert!(validate_catalog_url(&Url::parse("http://[::1]:8080/catalog.json").unwrap()).is_ok());

        let _ = fs::remove_dir_all(&base);
    }

    #[test]
    fn cross_origin_and_downgrade_redirects_rejected() {
        let (base, state) = test_state("redirect");
        let epub = sample_epub_bytes();
        let digest = hex::encode(Sha256::digest(epub));
        let manifest_bytes = make_manifest_json(
            "meditations",
            "meditations.epub",
            "books/meditations.epub",
            epub.len() as u64,
            &digest,
        );

        // Target server on another port (different origin)
        let mut target_routes = HashMap::new();
        target_routes.insert(
            "/books/meditations.epub".to_string(),
            MockRouteResponse::ok("application/epub+zip", epub.to_vec()),
        );
        let target_server = MockHttpServer::start(target_routes);

        let mut routes = HashMap::new();
        routes.insert(
            "/catalog.json".to_string(),
            MockRouteResponse::ok("application/json", manifest_bytes),
        );
        routes.insert(
            "/books/meditations.epub".to_string(),
            MockRouteResponse {
                status: "302 Found".to_string(),
                headers: vec![(
                    "Location".to_string(),
                    format!("{}/books/meditations.epub", target_server.base_url),
                )],
                body: Vec::new(),
                delay: None,
            },
        );
        let server = MockHttpServer::start(routes);
        let catalog_url = format!("{}/catalog.json", server.base_url);

        let err = tauri::async_runtime::block_on(download_and_import_catalog_book(
            None,
            "meditations",
            Some(&catalog_url),
            state.clone(),
        ))
        .expect_err("cross-origin redirect must fail");
        assert!(!err.is_empty());
        assert_eq!(target_server.request_count.load(Ordering::Relaxed), 0);

        // Direct redirect policy check for https -> http downgrade
        let https_origin = Url::parse("https://tianyi1580.github.io/typeread/catalog.json").unwrap();
        let http_downgrade = Url::parse("http://tianyi1580.github.io/typeread/catalog.json").unwrap();
        assert!(check_redirect_allowed(&http_downgrade, std::slice::from_ref(&https_origin)).is_err());

        let same_https = Url::parse("https://tianyi1580.github.io/other/catalog.json").unwrap();
        assert!(check_redirect_allowed(&same_https, &[https_origin]).is_ok());

        let _ = fs::remove_dir_all(&base);
    }

    #[test]
    fn concurrent_duplicate_download_is_rejected() {
        let (base, state) = test_state("concurrent");
        let epub = sample_epub_bytes();
        let digest = hex::encode(Sha256::digest(epub));
        let manifest_bytes = make_manifest_json(
            "meditations",
            "meditations.epub",
            "books/meditations.epub",
            epub.len() as u64,
            &digest,
        );

        let mut routes = HashMap::new();
        routes.insert(
            "/catalog.json".to_string(),
            MockRouteResponse::ok("application/json", manifest_bytes),
        );
        routes.insert(
            "/books/meditations.epub".to_string(),
            MockRouteResponse {
                status: "200 OK".to_string(),
                headers: vec![("Content-Type".to_string(), "application/epub+zip".to_string())],
                body: epub.to_vec(),
                delay: Some(Duration::from_millis(250)),
            },
        );
        let server = MockHttpServer::start(routes);
        let catalog_url = format!("{}/catalog.json", server.base_url);

        tauri::async_runtime::block_on(async {
            let url1 = catalog_url.clone();
            let state1 = state.clone();
            let h1 = tauri::async_runtime::spawn(async move {
                download_and_import_catalog_book(None, "meditations", Some(&url1), state1).await
            });
            let url2 = catalog_url.clone();
            let state2 = state.clone();
            let h2 = tauri::async_runtime::spawn(async move {
                download_and_import_catalog_book(None, "meditations", Some(&url2), state2).await
            });
            let r1 = h1.await.expect("task 1 join");
            let r2 = h2.await.expect("task 2 join");
            let (ok_count, err_msg) = match (r1, r2) {
                (Ok(_), Err(e)) => (1, e),
                (Err(e), Ok(_)) => (1, e),
                (Ok(_), Ok(_)) => panic!("one of the concurrent duplicate downloads must fail"),
                (Err(e1), Err(e2)) => panic!("expected one success, got errors: {e1} / {e2}"),
            };
            assert_eq!(ok_count, 1);
            assert_eq!(err_msg, "This book is already downloading.");
        });

        let _ = fs::remove_dir_all(&base);
    }

    #[test]
    fn primary_to_fallback_failover_succeeds() {
        let (base, state) = test_state("failover");
        let epub = sample_epub_bytes();
        let digest = hex::encode(Sha256::digest(epub));
        let manifest_bytes = make_manifest_json(
            "meditations",
            "meditations.epub",
            "books/meditations.epub",
            epub.len() as u64,
            &digest,
        );

        let mut primary_routes = HashMap::new();
        primary_routes.insert(
            "/catalog.json".to_string(),
            MockRouteResponse {
                status: "503 Service Unavailable".to_string(),
                headers: vec![],
                body: b"unavailable".to_vec(),
                delay: None,
            },
        );
        let primary_server = MockHttpServer::start(primary_routes);

        let mut fallback_routes = HashMap::new();
        fallback_routes.insert(
            "/catalog.json".to_string(),
            MockRouteResponse::ok("application/json", manifest_bytes),
        );
        let fallback_server = MockHttpServer::start(fallback_routes);

        let p_url = format!("{}/catalog.json", primary_server.base_url);
        let f_url = format!("{}/catalog.json", fallback_server.base_url);

        let manifest = tauri::async_runtime::block_on(fetch_catalog_from_urls(
            &[&p_url, &f_url],
            "__default__",
            false,
            &state,
        ))
        .expect("fallback failover should succeed");
        assert_eq!(manifest.books.len(), 1);
        assert_eq!(
            manifest.base_url.as_deref(),
            Some(format!("{}/", fallback_server.base_url).as_str())
        );

        let _ = fs::remove_dir_all(&base);
    }

    #[test]
    #[ignore = "parses and imports all 100 curated catalog EPUBs; run explicitly when modifying catalog/ or parser.rs"]
    fn verify_curated_catalog_epubs() -> anyhow::Result<()> {
        let catalog_dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("../catalog");
        let catalog_json_path = catalog_dir.join("catalog.json");
        if !catalog_json_path.exists() {
            return Ok(());
        }

        let raw = fs::read_to_string(&catalog_json_path)?;
        let manifest: CatalogManifest = serde_json::from_str(&raw)?;
        validate_catalog_manifest(&manifest).map_err(|e| anyhow::anyhow!(e))?;
        assert!(
            manifest.books.len() >= 95,
            "expected at least 95 curated catalog books, found {}",
            manifest.books.len()
        );

        let (base, state) = test_state("curated-gate");
        let mut epub_paths = Vec::with_capacity(manifest.books.len());

        for entry in &manifest.books {
            let epub_path = catalog_dir.join(&entry.path);
            assert!(
                epub_path.exists(),
                "missing curated epub for {}: {}",
                entry.id,
                epub_path.display()
            );

            let bytes = fs::read(&epub_path)?;
            assert_eq!(
                bytes.len() as u64,
                entry.size_bytes,
                "size mismatch for {}",
                entry.id
            );
            let actual_sha = hex::encode(Sha256::digest(&bytes));
            assert_eq!(
                actual_sha,
                entry.sha256.to_ascii_lowercase(),
                "sha256 mismatch for {}",
                entry.id
            );

            let parsed = parser::parse_file(&epub_path, &state.covers_dir)?;
            assert_eq!(parsed.format, "epub", "format mismatch for {}", entry.id);
            assert!(
                parsed.total_chars >= 2000,
                "too few chars ({}) for {}",
                parsed.total_chars,
                entry.id
            );
            assert_eq!(parsed.title, entry.title, "title mismatch for {}", entry.id);
            assert_eq!(
                parsed.author.as_deref(),
                Some(entry.author.as_str()),
                "author mismatch for {}",
                entry.id
            );
            assert_eq!(
                parsed.chapters.len(),
                entry.chapter_count as usize,
                "chapter_count mismatch for {}",
                entry.id
            );
            assert_eq!(
                parsed.total_chars,
                entry.char_count as i64,
                "char_count mismatch for {}",
                entry.id
            );

            for chapter in &parsed.chapters {
                assert_ne!(
                    chapter.text.trim(),
                    "This EPUB did not expose readable XHTML content.",
                    "fallback placeholder chapter in {}",
                    entry.id
                );
                assert!(
                    !chapter.text.contains("Project Gutenberg"),
                    "Project Gutenberg boilerplate found in {} / {}",
                    entry.id,
                    chapter.title
                );
            }

            epub_paths.push(epub_path);
        }

        let imported = tauri::async_runtime::block_on(import_book_files(
            None,
            epub_paths,
            state.clone(),
        ))
        .map_err(|e| anyhow::anyhow!(e))?;
        assert_eq!(imported.len(), manifest.books.len());
        assert_eq!(state.db.list_books()?.len(), manifest.books.len());

        let _ = fs::remove_dir_all(&base);
        Ok(())
    }

    #[test]
    #[ignore]
    fn dump_catalog_parser_stats() -> anyhow::Result<()> {
        let books_dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("../catalog/books");
        if !books_dir.exists() {
            anyhow::bail!("{} does not exist", books_dir.display());
        }

        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)?
            .as_nanos();
        let covers_dir = std::env::temp_dir().join(format!("typeread-dump-covers-{nanos}"));
        fs::create_dir_all(&covers_dir)?;

        let mut epubs = fs::read_dir(&books_dir)?
            .filter_map(|entry| entry.ok().map(|e| e.path()))
            .filter(|path| path.extension().and_then(|e| e.to_str()) == Some("epub"))
            .collect::<Vec<_>>();
        epubs.sort();

        for path in epubs {
            let id = path
                .file_stem()
                .and_then(|s| s.to_str())
                .unwrap_or_default();
            let parsed = parser::parse_file(&path, &covers_dir)?;
            let word_count: u64 = parsed
                .chapters
                .iter()
                .map(|c| c.text.split_whitespace().count() as u64)
                .sum();
            println!(
                "{id}\t{}\t{}\t{}\t{}\t{}",
                parsed.title,
                parsed.author.unwrap_or_default(),
                parsed.chapters.len(),
                parsed.total_chars,
                word_count
            );
        }

        let _ = fs::remove_dir_all(&covers_dir);
        Ok(())
    }
}
