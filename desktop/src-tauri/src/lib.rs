use semver::Version;
use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use std::fs;
use std::net::IpAddr;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, UNIX_EPOCH};
use tauri::{DragDropEvent, Emitter, Manager, WindowEvent};
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_updater::UpdaterExt;
use url::{Host, Url};

const MAX_READ_BYTES: u64 = 50 * 1024 * 1024; // 50 MB safety cap for score/project files
const MAX_WRITE_BYTES: u64 = 50 * 1024 * 1024; // 50 MB safety cap for score/project saves
const MAX_EXPORT_BYTES: usize = 128 * 1024 * 1024; // 128 MB safety cap for exported WAV/GP/XML/MIDI files
const MAX_FILENAME_STEM_CHARS: usize = 120;
const DEFAULT_UPDATER_ENDPOINT: &str =
    "https://github.com/g1331/Genmu/releases/latest/download/latest.json";
const NIGHTLY_UPDATER_ENDPOINT: &str =
    "https://github.com/g1331/Genmu/releases/download/nightly/latest.json";
const RELEASE_PAGE_BASE: &str = "https://github.com/g1331/Genmu/releases";
const UPDATER_CHECK_TIMEOUT_SECS: u64 = 15;
const MAX_CUSTOM_ENDPOINT_LEN: usize = 512;

static TMP_COUNTER: AtomicU64 = AtomicU64::new(0);

/// Stores the file path passed on the command line (e.g. double-clicking a
/// `.gp` or `.genmu.json` file in Windows Explorer).
struct LaunchState(Mutex<Option<String>>);

/// Tracks canonicalized local score paths explicitly authorized by the user
/// via CLI launch arguments, native drag-and-drop, or native OS dialogs.
pub(crate) struct AuthorizedPaths(Mutex<HashSet<PathBuf>>);

impl AuthorizedPaths {
    pub(crate) fn new() -> Self {
        Self(Mutex::new(HashSet::new()))
    }

    /// Canonicalizes `path` and registers it if it points to an existing
    /// regular file with an allowed score extension.
    pub(crate) fn authorize_score_path(&self, path: &Path) -> Option<PathBuf> {
        let canon = fs::canonicalize(path).ok()?;
        if !canon.is_file() || !is_allowed_read_score_path(&canon) {
            return None;
        }
        if let Ok(mut guard) = self.0.lock() {
            guard.insert(canon.clone());
        }
        Some(canon)
    }

    pub(crate) fn contains(&self, canon_path: &Path) -> bool {
        self.0
            .lock()
            .map(|guard| guard.contains(canon_path))
            .unwrap_or(false)
    }
}

/// Tracks canonicalized export directories explicitly authorized by the user
/// via native OS folder/save dialogs, plus remembers the last chosen folder.
pub(crate) struct AuthorizedExportDirs {
    dirs: Mutex<HashSet<PathBuf>>,
    last_dir: Mutex<Option<PathBuf>>,
}

impl AuthorizedExportDirs {
    pub(crate) fn new() -> Self {
        Self {
            dirs: Mutex::new(HashSet::new()),
            last_dir: Mutex::new(None),
        }
    }

    pub(crate) fn authorize_dir(&self, dir: &Path) -> Option<PathBuf> {
        let canon = fs::canonicalize(dir).ok()?;
        if !canon.is_dir() {
            return None;
        }
        if let Ok(mut guard) = self.dirs.lock() {
            guard.insert(canon.clone());
        }
        if let Ok(mut last) = self.last_dir.lock() {
            *last = Some(canon.clone());
        }
        Some(canon)
    }

    pub(crate) fn contains(&self, canon_dir: &Path) -> bool {
        self.dirs
            .lock()
            .map(|guard| guard.contains(canon_dir))
            .unwrap_or(false)
    }

    pub(crate) fn last_dir(&self) -> Option<PathBuf> {
        self.last_dir
            .lock()
            .ok()
            .and_then(|g| g.clone())
            .filter(|p| p.is_dir())
    }
}

pub(crate) fn is_allowed_export_path(path: &Path) -> bool {
    let file_name = match path.file_name().and_then(|n| n.to_str()) {
        Some(n) if !n.is_empty() && !n.starts_with('.') => n,
        _ => return false,
    };
    let lower = file_name.to_ascii_lowercase();
    for suffix in [
        ".genmu.json",
        ".musicxml",
        ".wav",
        ".gp",
        ".mid",
        ".midi",
        ".xml",
        ".json",
    ] {
        if lower.ends_with(suffix) && lower.len() > suffix.len() {
            return true;
        }
    }
    false
}

pub(crate) fn is_allowed_read_score_path(path: &Path) -> bool {
    let ext = match path.extension().and_then(|e| e.to_str()) {
        Some(e) => e.to_ascii_lowercase(),
        None => return false,
    };
    matches!(
        ext.as_str(),
        "gp" | "gp3" | "gp4" | "gp5" | "gp6" | "gp7" | "gp8" | "gpx" | "musicxml" | "xml" | "mxl" | "json"
    )
}

pub(crate) fn is_allowed_write_score_path(path: &Path) -> bool {
    let file_name = match path.file_name().and_then(|n| n.to_str()) {
        Some(n) if !n.is_empty() && !n.starts_with('.') => n,
        _ => return false,
    };
    let lower = file_name.to_ascii_lowercase();
    (lower.ends_with(".genmu.json") && lower.len() > ".genmu.json".len())
        || (lower.ends_with(".json") && lower.len() > ".json".len())
}

fn is_within_dir(canon_target: &Path, dir: &Path) -> bool {
    match fs::canonicalize(dir) {
        Ok(canon_dir) => canon_target != canon_dir && canon_target.starts_with(&canon_dir),
        Err(_) => false,
    }
}

fn resolve_write_target_path(target: &Path) -> Result<PathBuf, String> {
    if fs::symlink_metadata(target).is_ok() {
        let canon = fs::canonicalize(target)
            .map_err(|e| format!("Failed to resolve target file '{}': {}", target.display(), e))?;
        if !canon.is_file() {
            return Err(format!(
                "Target path is not a regular file: '{}'",
                canon.display()
            ));
        }
        return Ok(canon);
    }

    let file_name = target
        .file_name()
        .ok_or_else(|| format!("Target path has no file name: '{}'", target.display()))?;
    let parent = match target.parent() {
        Some(p) if !p.as_os_str().is_empty() => p,
        _ => Path::new("."),
    };
    let canon_parent = fs::canonicalize(parent).map_err(|e| {
        format!(
            "Failed to resolve parent directory '{}': {}",
            parent.display(),
            e
        )
    })?;
    Ok(canon_parent.join(file_name))
}

/// Metadata for a managed `.genmu.json` score inside the local library directory.
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct LibraryScoreMeta {
    pub id: String,
    pub path: String,
    pub file_name: String,
    pub title: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub score_id: Option<String>,
    pub bars_count: usize,
    pub tracks_count: usize,
    pub updated_at: u64,
    pub size_bytes: u64,
}

/// Result returned by library save and Save As dialog commands.
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SaveResult {
    pub saved: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub cancelled: Option<bool>,
    pub path: String,
    pub file_name: String,
}

/// Lightweight zero-allocation bar-count header parsed from `.genmu.json` files.
#[derive(Debug, Deserialize)]
struct MinimalTrackHeader {
    #[serde(default)]
    bars: Option<Vec<serde::de::IgnoredAny>>,
}

#[derive(Debug, Deserialize)]
struct MinimalScoreHeader {
    #[serde(default)]
    title: Option<String>,
    #[serde(default, rename = "scoreId")]
    score_id: Option<String>,
    #[serde(default)]
    bars: Option<Vec<serde::de::IgnoredAny>>,
    #[serde(default)]
    tracks: Option<Vec<MinimalTrackHeader>>,
}

fn extract_score_id_from_str(content: &str) -> Option<String> {
    serde_json::from_str::<MinimalScoreHeader>(content)
        .ok()
        .and_then(|h| h.score_id)
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty() && s.len() <= 128)
}

fn read_score_id_from_file(path: &Path) -> Option<String> {
    let meta = fs::metadata(path).ok()?;
    if !meta.is_file() || meta.len() > MAX_READ_BYTES {
        return None;
    }
    let bytes = fs::read(path).ok()?;
    serde_json::from_slice::<MinimalScoreHeader>(&bytes)
        .ok()
        .and_then(|h| h.score_id)
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty() && s.len() <= 128)
}

fn extract_launch_arg<I>(args: I) -> Option<String>
where
    I: IntoIterator<Item = String>,
{
    for raw in args.into_iter().skip(1) {
        let trimmed = raw.trim();
        if trimmed.is_empty() || trimmed.starts_with('-') {
            continue;
        }
        return Some(trimmed.to_string());
    }
    None
}

fn encode_base64(input: &[u8]) -> String {
    const TABLE: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(input.len().div_ceil(3) * 4);
    for chunk in input.chunks(3) {
        let b0 = chunk[0] as u32;
        let b1 = if chunk.len() > 1 { chunk[1] as u32 } else { 0 };
        let b2 = if chunk.len() > 2 { chunk[2] as u32 } else { 0 };
        let triple = (b0 << 16) | (b1 << 8) | b2;

        out.push(TABLE[((triple >> 18) & 0x3f) as usize] as char);
        out.push(TABLE[((triple >> 12) & 0x3f) as usize] as char);
        if chunk.len() > 1 {
            out.push(TABLE[((triple >> 6) & 0x3f) as usize] as char);
        } else {
            out.push('=');
        }
        if chunk.len() > 2 {
            out.push(TABLE[(triple & 0x3f) as usize] as char);
        } else {
            out.push('=');
        }
    }
    out
}

pub(crate) fn decode_base64(input: &str, max_bytes: usize) -> Result<Vec<u8>, String> {
    let mut vals: Vec<u8> = Vec::with_capacity(input.len());
    let mut pad = 0usize;
    for b in input.bytes() {
        if b.is_ascii_whitespace() {
            continue;
        }
        if b == b'=' {
            pad += 1;
            if pad > 2 {
                return Err("Invalid base64 padding.".into());
            }
            vals.push(0);
            continue;
        }
        if pad > 0 {
            return Err("Invalid base64 character after padding.".into());
        }
        let v = match b {
            b'A'..=b'Z' => b - b'A',
            b'a'..=b'z' => b - b'a' + 26,
            b'0'..=b'9' => b - b'0' + 52,
            b'+' => 62,
            b'/' => 63,
            _ => return Err("Invalid base64 character.".into()),
        };
        vals.push(v);
    }
    if vals.len() % 4 != 0 {
        return Err("Invalid base64 length.".into());
    }
    let decoded_len = (vals.len() / 4) * 3 - pad;
    if decoded_len > max_bytes {
        return Err(format!(
            "Export payload exceeds the {} MB size limit.",
            max_bytes / (1024 * 1024)
        ));
    }
    let mut out = Vec::with_capacity(decoded_len);
    for (ci, chunk) in vals.chunks_exact(4).enumerate() {
        let is_last = (ci + 1) * 4 == vals.len();
        let triple = ((chunk[0] as u32) << 18)
            | ((chunk[1] as u32) << 12)
            | ((chunk[2] as u32) << 6)
            | (chunk[3] as u32);
        out.push(((triple >> 16) & 0xff) as u8);
        if !is_last || pad < 2 {
            out.push(((triple >> 8) & 0xff) as u8);
        }
        if !is_last || pad == 0 {
            out.push((triple & 0xff) as u8);
        }
    }
    Ok(out)
}

pub(crate) fn sanitize_export_filename(raw: &str) -> String {
    let mut cleaned = String::with_capacity(raw.len());
    for ch in raw.trim().chars() {
        match ch {
            '/' | '\\' => {}
            '<' | '>' | ':' | '"' | '|' | '?' | '*' => cleaned.push('_'),
            c if c.is_control() => {}
            c => cleaned.push(c),
        }
    }
    while cleaned.contains("..") {
        cleaned = cleaned.replace("..", "");
    }
    let trimmed = cleaned.trim();
    let lower = trimmed.to_ascii_lowercase();
    let known_suffix = [
        ".genmu.json",
        ".musicxml",
        ".wav",
        ".gp",
        ".mid",
        ".midi",
        ".xml",
        ".json",
    ]
    .into_iter()
    .find(|suf| lower.ends_with(suf));
    let suffix = known_suffix.unwrap_or(".wav");
    let raw_stem = if let Some(suf) = known_suffix {
        &trimmed[..trimmed.len() - suf.len()]
    } else {
        trimmed
    };
    let mut stem = raw_stem
        .trim_matches(|c: char| c.is_whitespace() || c == '.')
        .chars()
        .take(MAX_FILENAME_STEM_CHARS)
        .collect::<String>()
        .trim_matches(|c: char| c.is_whitespace() || c == '.')
        .to_string();
    if stem.is_empty() {
        stem = "untitled".to_string();
    } else if is_windows_reserved_stem(&stem) {
        stem.insert(0, '_');
    }
    format!("{}{}", stem, suffix)
}

fn is_windows_reserved_stem(stem: &str) -> bool {
    let base = stem.split('.').next().unwrap_or(stem);
    matches!(
        base.to_ascii_uppercase().as_str(),
        "CON"
            | "PRN"
            | "AUX"
            | "NUL"
            | "COM1"
            | "COM2"
            | "COM3"
            | "COM4"
            | "COM5"
            | "COM6"
            | "COM7"
            | "COM8"
            | "COM9"
            | "LPT1"
            | "LPT2"
            | "LPT3"
            | "LPT4"
            | "LPT5"
            | "LPT6"
            | "LPT7"
            | "LPT8"
            | "LPT9"
    )
}

fn strip_score_suffix(name: &str) -> &str {
    let lower = name.to_ascii_lowercase();
    if lower.ends_with(".genmu.json") {
        &name[..name.len() - ".genmu.json".len()]
    } else if lower.ends_with(".json") {
        &name[..name.len() - ".json".len()]
    } else {
        name
    }
}

/// Strictly sanitizes a score filename for the managed library directory:
/// strips path separators, forbids `..`, replaces illegal filesystem characters,
/// enforces `.genmu.json` suffix, and falls back to `untitled.genmu.json`.
pub(crate) fn sanitize_library_filename(raw: &str) -> String {
    let mut cleaned = String::with_capacity(raw.len());
    for ch in raw.trim().chars() {
        match ch {
            '/' | '\\' => {}
            '<' | '>' | ':' | '"' | '|' | '?' | '*' => cleaned.push('_'),
            c if c.is_control() => {}
            c => cleaned.push(c),
        }
    }

    while cleaned.contains("..") {
        cleaned = cleaned.replace("..", "");
    }

    let mut stem = strip_score_suffix(cleaned.trim())
        .trim_matches(|c: char| c.is_whitespace() || c == '.')
        .to_string();

    while stem.contains("..") {
        stem = stem.replace("..", "");
    }
    stem = stem
        .trim_matches(|c: char| c.is_whitespace() || c == '.')
        .chars()
        .take(MAX_FILENAME_STEM_CHARS)
        .collect::<String>()
        .trim_matches(|c: char| c.is_whitespace() || c == '.')
        .to_string();

    if stem.is_empty() {
        stem = "untitled".to_string();
    } else if is_windows_reserved_stem(&stem) {
        stem = format!("_{}", stem);
    }

    format!("{}.genmu.json", stem)
}

fn write_bytes_atomic(target: &Path, bytes: &[u8]) -> Result<(), String> {
    let parent = target.parent().unwrap_or_else(|| Path::new("."));
    if !parent.as_os_str().is_empty() && !parent.exists() {
        return Err(format!(
            "Parent directory does not exist: '{}'",
            parent.display()
        ));
    }

    let file_name = target
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("genmu");
    let seq = TMP_COUNTER.fetch_add(1, Ordering::Relaxed);
    let tmp_path = parent.join(format!(
        ".{}.{}.{}.genmu.tmp",
        file_name,
        std::process::id(),
        seq
    ));

    if let Err(e) = fs::write(&tmp_path, bytes) {
        let _ = fs::remove_file(&tmp_path);
        return Err(format!(
            "Failed to write temporary file '{}': {}",
            tmp_path.display(),
            e
        ));
    }

    match fs::rename(&tmp_path, target) {
        Ok(()) => Ok(()),
        Err(_) => {
            // On Windows, fs::rename can fail if destination is locked or cross-device; fall back cleanly.
            let write_res = fs::write(target, bytes);
            let _ = fs::remove_file(&tmp_path);
            write_res.map_err(|e| format!("Failed to write '{}': {}", target.display(), e))
        }
    }
}

fn write_text_atomic(target: &Path, content: &str) -> Result<(), String> {
    write_bytes_atomic(target, content.as_bytes())
}

pub(crate) fn write_export_file_in_authorized_dir(
    authorized: &AuthorizedExportDirs,
    dir_path: &str,
    file_name: &str,
    bytes: &[u8],
) -> Result<SaveResult, String> {
    if bytes.len() > MAX_EXPORT_BYTES {
        return Err(format!(
            "Export file exceeds the {} MB size limit.",
            MAX_EXPORT_BYTES / (1024 * 1024)
        ));
    }
    let canon_dir = fs::canonicalize(Path::new(dir_path.trim()))
        .map_err(|e| format!("Export directory does not exist: {}", e))?;
    if !canon_dir.is_dir() || !authorized.contains(&canon_dir) {
        return Err("Export directory was not authorized via native folder picker.".into());
    }
    let safe_name = sanitize_export_filename(file_name);
    let target = canon_dir.join(&safe_name);
    if !is_allowed_export_path(&target) {
        return Err("Export file extension is not permitted.".into());
    }
    if target.parent() != Some(canon_dir.as_path()) {
        return Err("Invalid export target path.".into());
    }
    write_bytes_atomic(&target, bytes)?;
    Ok(SaveResult {
        saved: true,
        cancelled: Some(false),
        path: target.to_string_lossy().into_owned(),
        file_name: safe_name,
    })
}

fn resolve_library_dir(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    if let Ok(doc_dir) = app.path().document_dir() {
        let candidate = doc_dir.join("Genmu").join("Scores");
        if fs::create_dir_all(&candidate).is_ok() {
            return Ok(candidate);
        }
    }
    let fallback = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("Failed to resolve document or app data directory: {}", e))?
        .join("Scores");
    fs::create_dir_all(&fallback).map_err(|e| {
        format!(
            "Failed to create library directory '{}': {}",
            fallback.display(),
            e
        )
    })?;
    Ok(fallback)
}

pub(crate) fn list_library_scores_in_dir(dir: &Path) -> Result<Vec<LibraryScoreMeta>, String> {
    if !dir.exists() {
        return Ok(Vec::new());
    }
    let entries = fs::read_dir(dir)
        .map_err(|e| format!("Failed to read library directory '{}': {}", dir.display(), e))?;

    let mut items = Vec::new();
    for entry_res in entries {
        let entry = match entry_res {
            Ok(e) => e,
            Err(_) => continue,
        };
        let path = entry.path();
        let file_name = match path.file_name().and_then(|n| n.to_str()) {
            Some(n) => n.to_string(),
            None => continue,
        };
        // Ignore hidden/temp files such as `.score.123.genmu.tmp`
        if file_name.starts_with('.') {
            continue;
        }
        let lower = file_name.to_ascii_lowercase();
        if !lower.ends_with(".genmu.json") && !lower.ends_with(".json") {
            continue;
        }

        let meta = match entry.metadata() {
            Ok(m) if m.is_file() => m,
            _ => continue,
        };
        let size_bytes = meta.len();
        let updated_at = meta
            .modified()
            .ok()
            .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
            .map(|d| d.as_millis() as u64)
            .unwrap_or(0);

        let fallback_title = {
            let s = strip_score_suffix(&file_name).trim();
            if s.is_empty() {
                file_name.clone()
            } else {
                s.to_string()
            }
        };

        let (title, score_id, bars_count, tracks_count) = if size_bytes <= MAX_READ_BYTES {
            match fs::read(&path)
                .ok()
                .and_then(|bytes| serde_json::from_slice::<MinimalScoreHeader>(&bytes).ok())
            {
                Some(header) => {
                    let parsed_title = header
                        .title
                        .as_deref()
                        .map(str::trim)
                        .filter(|s| !s.is_empty())
                        .map(str::to_string)
                        .unwrap_or(fallback_title);
                    let parsed_score_id = header
                        .score_id
                        .as_deref()
                        .map(str::trim)
                        .filter(|s| !s.is_empty() && s.len() <= 128)
                        .map(str::to_string);
                    let tracks_count = header
                        .tracks
                        .as_ref()
                        .map(|t| t.len())
                        .filter(|&n| n > 0)
                        .unwrap_or(1);
                    let top_bars = header.bars.as_ref().map(|b| b.len()).unwrap_or(0);
                    let bars_count = if top_bars > 0 {
                        top_bars
                    } else {
                        header
                            .tracks
                            .as_ref()
                            .and_then(|t| t.first())
                            .and_then(|tr| tr.bars.as_ref())
                            .map(|b| b.len())
                            .unwrap_or(0)
                    };
                    (parsed_title, parsed_score_id, bars_count, tracks_count)
                }
                None => (fallback_title, None, 0, 1),
            }
        } else {
            (fallback_title, None, 0, 1)
        };

        let path_str = path.to_string_lossy().into_owned();
        items.push(LibraryScoreMeta {
            id: path_str.clone(),
            path: path_str,
            file_name,
            title,
            score_id,
            bars_count,
            tracks_count,
            updated_at,
            size_bytes,
        });
    }

    items.sort_by(|a, b| {
        b.updated_at
            .cmp(&a.updated_at)
            .then_with(|| a.file_name.cmp(&b.file_name))
    });
    Ok(items)
}

pub(crate) fn save_library_score_in_dir(
    dir: &Path,
    file_name: &str,
    content: &str,
) -> Result<SaveResult, String> {
    if (content.len() as u64) > MAX_WRITE_BYTES {
        return Err(format!(
            "Score content exceeds the {} MB size limit.",
            MAX_WRITE_BYTES / (1024 * 1024)
        ));
    }
    fs::create_dir_all(dir)
        .map_err(|e| format!("Failed to create library directory '{}': {}", dir.display(), e))?;
    let safe_name = sanitize_library_filename(file_name);
    if safe_name.contains('/') || safe_name.contains('\\') || safe_name.contains("..") {
        return Err("Invalid sanitized filename.".into());
    }

    let incoming_score_id = extract_score_id_from_str(content);
    let stem = strip_score_suffix(&safe_name).to_string();
    let mut chosen_name = safe_name.clone();
    let mut target = dir.join(&chosen_name);

    // Avoid overwriting a DIFFERENT score that happens to share the same title/filename.
    // Only overwrite in place when both files carry the exact same persistent scoreId.
    if target.exists() {
        let same_score = incoming_score_id.is_some()
            && read_score_id_from_file(&target) == incoming_score_id;
        if !same_score {
            let mut resolved = None;
            for n in 2..=9999u32 {
                let cand_name = sanitize_library_filename(&format!("{} ({})", stem, n));
                let cand_path = dir.join(&cand_name);
                if !cand_path.exists() {
                    resolved = Some((cand_name, cand_path));
                    break;
                }
                if incoming_score_id.is_some()
                    && read_score_id_from_file(&cand_path) == incoming_score_id
                {
                    resolved = Some((cand_name, cand_path));
                    break;
                }
            }
            if let Some((cand_name, cand_path)) = resolved {
                chosen_name = cand_name;
                target = cand_path;
            } else {
                let seq = TMP_COUNTER.fetch_add(1, Ordering::Relaxed);
                let cand_name = sanitize_library_filename(&format!(
                    "{} ({}_{})",
                    stem,
                    std::process::id(),
                    seq
                ));
                chosen_name = cand_name;
                target = dir.join(&chosen_name);
            }
        }
    }

    if chosen_name.contains('/') || chosen_name.contains('\\') || chosen_name.contains("..") {
        return Err("Invalid sanitized filename.".into());
    }
    if target.parent() != Some(dir) {
        return Err("Target path escapes library directory.".into());
    }

    write_text_atomic(&target, content)?;
    Ok(SaveResult {
        saved: true,
        cancelled: None,
        path: target.to_string_lossy().into_owned(),
        file_name: chosen_name,
    })
}

pub(crate) fn delete_library_score_in_dir(library_dir: &Path, path: &str) -> Result<(), String> {
    let trimmed = path.trim();
    if trimmed.is_empty() {
        return Err("Target file path is empty.".into());
    }
    let canon_dir = fs::canonicalize(library_dir).map_err(|e| {
        format!(
            "Failed to canonicalize library directory '{}': {}",
            library_dir.display(),
            e
        )
    })?;
    let canon_target = fs::canonicalize(Path::new(trimmed))
        .map_err(|e| format!("Failed to resolve target file '{}': {}", trimmed, e))?;

    if canon_target == canon_dir || !canon_target.starts_with(&canon_dir) {
        return Err("Refused to delete file outside the Genmu library directory.".into());
    }
    if !canon_target.is_file() {
        return Err("Target path is not a regular file.".into());
    }

    fs::remove_file(&canon_target)
        .map_err(|e| format!("Failed to delete '{}': {}", canon_target.display(), e))
}

pub(crate) fn read_local_file_b64_checked(
    library_dir: &Path,
    auth: &AuthorizedPaths,
    path: &str,
) -> Result<String, String> {
    let trimmed = path.trim();
    if trimmed.is_empty() {
        return Err("File path is empty.".into());
    }
    let canon_target = fs::canonicalize(Path::new(trimmed))
        .map_err(|e| format!("Failed to resolve '{}': {}", trimmed, e))?;
    if !is_allowed_read_score_path(&canon_target) {
        return Err(format!(
            "Refused to read '{}': unsupported score file extension.",
            canon_target.display()
        ));
    }
    if !is_within_dir(&canon_target, library_dir) && !auth.contains(&canon_target) {
        return Err(format!(
            "Refused to read unauthorized local file outside the Genmu library: '{}'",
            canon_target.display()
        ));
    }
    let meta = fs::metadata(&canon_target)
        .map_err(|e| format!("Failed to inspect '{}': {}", canon_target.display(), e))?;
    if !meta.is_file() {
        return Err(format!(
            "Path is not a regular file: '{}'",
            canon_target.display()
        ));
    }
    if meta.len() > MAX_READ_BYTES {
        return Err(format!(
            "File '{}' exceeds the {} MB size limit.",
            canon_target.display(),
            MAX_READ_BYTES / (1024 * 1024)
        ));
    }
    let bytes = fs::read(&canon_target)
        .map_err(|e| format!("Failed to read '{}': {}", canon_target.display(), e))?;
    Ok(encode_base64(&bytes))
}

pub(crate) fn write_local_file_text_checked(
    library_dir: &Path,
    auth: &AuthorizedPaths,
    path: &str,
    content: &str,
) -> Result<(), String> {
    let trimmed = path.trim();
    if trimmed.is_empty() {
        return Err("Target file path is empty.".into());
    }
    if (content.len() as u64) > MAX_WRITE_BYTES {
        return Err(format!(
            "Score content exceeds the {} MB size limit.",
            MAX_WRITE_BYTES / (1024 * 1024)
        ));
    }
    let canon_target = resolve_write_target_path(Path::new(trimmed))?;
    if !is_allowed_write_score_path(&canon_target) {
        return Err(format!(
            "Refused to write '{}': only .genmu.json and .json score files are allowed.",
            canon_target.display()
        ));
    }
    if !is_within_dir(&canon_target, library_dir) && !auth.contains(&canon_target) {
        return Err(format!(
            "Refused to write unauthorized local file outside the Genmu library: '{}'",
            canon_target.display()
        ));
    }
    write_text_atomic(&canon_target, content)
}

/// Returns the CLI file argument captured when the app was launched, if any.
#[tauri::command]
fn get_launch_file(state: tauri::State<'_, LaunchState>) -> Option<String> {
    state.0.lock().ok().and_then(|guard| guard.clone())
}

/// Reads an authorized or library-managed local score file as a standard Base64
/// string so the web frontend can feed it into alphaTab or the Genmu JSON validator.
#[tauri::command]
fn read_local_file_b64(
    app: tauri::AppHandle,
    auth: tauri::State<'_, AuthorizedPaths>,
    path: String,
) -> Result<String, String> {
    let dir = resolve_library_dir(&app)?;
    read_local_file_b64_checked(&dir, &auth, &path)
}

/// Writes UTF-8 `.genmu.json` / `.json` text atomically in place for files
/// inside the managed library or explicitly authorized by the user.
#[tauri::command]
fn write_local_file_text(
    app: tauri::AppHandle,
    auth: tauri::State<'_, AuthorizedPaths>,
    path: String,
    content: String,
) -> Result<(), String> {
    let dir = resolve_library_dir(&app)?;
    write_local_file_text_checked(&dir, &auth, &path, &content)
}

/// Resolves `<DocumentDir>/Genmu/Scores` (fallback `<AppDataDir>/Scores`),
/// creates it if missing, and returns the directory path string.
#[tauri::command]
fn get_library_dir(app: tauri::AppHandle) -> Result<String, String> {
    let dir = resolve_library_dir(&app)?;
    Ok(dir.to_string_lossy().into_owned())
}

/// Scans `.genmu.json` and `.json` files inside the managed library directory,
/// returning metadata sorted newest-first.
#[tauri::command]
fn list_library_scores(app: tauri::AppHandle) -> Result<Vec<LibraryScoreMeta>, String> {
    let dir = resolve_library_dir(&app)?;
    list_library_scores_in_dir(&dir)
}

/// Sanitizes `file_name` strictly and writes `content` atomically into the
/// managed library directory.
#[tauri::command]
fn save_library_score(
    app: tauri::AppHandle,
    file_name: String,
    content: String,
) -> Result<SaveResult, String> {
    let dir = resolve_library_dir(&app)?;
    save_library_score_in_dir(&dir, &file_name, &content)
}

/// Deletes a score file strictly inside the managed library directory after
/// canonicalizing both the library root and target path.
#[tauri::command]
fn delete_library_score(app: tauri::AppHandle, path: String) -> Result<(), String> {
    let dir = resolve_library_dir(&app)?;
    delete_library_score_in_dir(&dir, &path)
}

/// Opens the managed library directory in the OS file manager without shell injection.
#[tauri::command]
fn open_library_dir(app: tauri::AppHandle) -> Result<(), String> {
    let dir = resolve_library_dir(&app)?;

    #[cfg(target_os = "windows")]
    let spawn_res = Command::new("explorer").arg(&dir).spawn();

    #[cfg(target_os = "macos")]
    let spawn_res = Command::new("open").arg(&dir).spawn();

    #[cfg(all(unix, not(target_os = "macos")))]
    let spawn_res = Command::new("xdg-open").arg(&dir).spawn();

    spawn_res
        .map(|_| ())
        .map_err(|e| format!("Failed to open library directory '{}': {}", dir.display(), e))
}

/// Opens a native OS Save As dialog filtered for `.genmu.json` and atomically
/// writes `content` to the chosen path, registering it in `AuthorizedPaths`.
#[tauri::command]
async fn save_score_as_dialog(
    app: tauri::AppHandle,
    default_name: String,
    content: String,
) -> Result<SaveResult, String> {
    if (content.len() as u64) > MAX_WRITE_BYTES {
        return Err(format!(
            "Score content exceeds the {} MB size limit.",
            MAX_WRITE_BYTES / (1024 * 1024)
        ));
    }
    tauri::async_runtime::spawn_blocking(move || {
        let safe_default = sanitize_library_filename(&default_name);
        let mut builder = app
            .dialog()
            .file()
            .set_file_name(&safe_default)
            .add_filter("Genmu Studio Score", &["genmu.json", "json"]);

        if let Ok(lib_dir) = resolve_library_dir(&app) {
            builder = builder.set_directory(&lib_dir);
        }

        match builder.blocking_save_file() {
            None => Ok(SaveResult {
                saved: false,
                cancelled: Some(true),
                path: String::new(),
                file_name: String::new(),
            }),
            Some(file_path) => {
                let target = file_path.into_path().map_err(|e| {
                    format!("Selected path is not a local filesystem path: {}", e)
                })?;
                if !is_allowed_write_score_path(&target) {
                    return Err(
                        "Only .genmu.json or .json score files can be saved via Save As.".into(),
                    );
                }
                write_text_atomic(&target, &content)?;
                if let Some(auth) = app.try_state::<AuthorizedPaths>() {
                    auth.authorize_score_path(&target);
                }
                let file_name = target
                    .file_name()
                    .and_then(|n| n.to_str())
                    .unwrap_or("untitled.genmu.json")
                    .to_string();
                Ok(SaveResult {
                    saved: true,
                    cancelled: Some(false),
                    path: target.to_string_lossy().into_owned(),
                    file_name,
                })
            }
        }
    })
    .await
    .map_err(|e| format!("Save As dialog task failed: {}", e))?
}

fn default_export_start_dir(app: &tauri::AppHandle, custom: Option<&str>) -> Option<PathBuf> {
    if let Some(raw) = custom.map(str::trim).filter(|s| !s.is_empty()) {
        let p = PathBuf::from(raw);
        if p.is_dir() {
            return Some(p);
        }
    }
    if let Some(exp) = app.try_state::<AuthorizedExportDirs>() {
        if let Some(last) = exp.last_dir() {
            return Some(last);
        }
    }
    if let Ok(doc) = app.path().document_dir() {
        let genmu_dir = doc.join("Genmu");
        if genmu_dir.is_dir() {
            return Some(genmu_dir);
        }
        if doc.is_dir() {
            return Some(doc);
        }
    }
    resolve_library_dir(app).ok()
}

/// Opens a native OS Save File dialog for exporting WAV, Guitar Pro (.gp),
/// MusicXML, MIDI, or Genmu project files to any user-selected directory.
#[tauri::command]
async fn export_file_as_dialog(
    app: tauri::AppHandle,
    default_name: String,
    data_b64: String,
    filter_name: Option<String>,
    extensions: Option<Vec<String>>,
) -> Result<SaveResult, String> {
    let bytes = decode_base64(&data_b64, MAX_EXPORT_BYTES)?;
    tauri::async_runtime::spawn_blocking(move || {
        let safe_default = sanitize_export_filename(&default_name);
        let mut builder = app.dialog().file().set_file_name(&safe_default);

        let allowed_exts: Vec<String> = extensions
            .unwrap_or_default()
            .into_iter()
            .map(|e| e.trim().trim_start_matches('.').to_ascii_lowercase())
            .filter(|e| {
                matches!(
                    e.as_str(),
                    "wav" | "gp" | "musicxml" | "xml" | "mid" | "midi" | "genmu.json" | "json"
                )
            })
            .collect();
        if !allowed_exts.is_empty() {
            let ext_refs: Vec<&str> = allowed_exts.iter().map(|s| s.as_str()).collect();
            let label = filter_name
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .unwrap_or("Export File");
            builder = builder.add_filter(label, &ext_refs);
        }
        if let Some(dir) = default_export_start_dir(&app, None) {
            builder = builder.set_directory(&dir);
        }

        match builder.blocking_save_file() {
            None => Ok(SaveResult {
                saved: false,
                cancelled: Some(true),
                path: String::new(),
                file_name: String::new(),
            }),
            Some(file_path) => {
                let target = file_path.into_path().map_err(|e| {
                    format!("Selected path is not a local filesystem path: {}", e)
                })?;
                if !is_allowed_export_path(&target) {
                    return Err(
                        "Unsupported export extension (allowed: .wav, .gp, .musicxml, .mid, .genmu.json)."
                            .into(),
                    );
                }
                write_bytes_atomic(&target, &bytes)?;
                if let Some(parent) = target.parent() {
                    if let Some(exp) = app.try_state::<AuthorizedExportDirs>() {
                        exp.authorize_dir(parent);
                    }
                }
                let file_name = target
                    .file_name()
                    .and_then(|n| n.to_str())
                    .unwrap_or(&safe_default)
                    .to_string();
                Ok(SaveResult {
                    saved: true,
                    cancelled: Some(false),
                    path: target.to_string_lossy().into_owned(),
                    file_name,
                })
            }
        }
    })
    .await
    .map_err(|e| format!("Export Save As dialog task failed: {}", e))?
}

/// Opens a native OS folder picker dialog for multi-file exports (e.g. WAV stems)
/// and authorizes the chosen directory for subsequent exports in this session.
#[tauri::command]
async fn pick_export_dir_dialog(
    app: tauri::AppHandle,
    default_dir: Option<String>,
) -> Result<Option<String>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let mut builder = app.dialog().file();
        if let Some(dir) = default_export_start_dir(&app, default_dir.as_deref()) {
            builder = builder.set_directory(&dir);
        }
        match builder.blocking_pick_folder() {
            None => Ok(None),
            Some(folder_path) => {
                let dir = folder_path.into_path().map_err(|e| {
                    format!("Selected folder is not a local filesystem path: {}", e)
                })?;
                let canon = app
                    .try_state::<AuthorizedExportDirs>()
                    .and_then(|exp| exp.authorize_dir(&dir))
                    .ok_or_else(|| "Selected export directory is not accessible.".to_string())?;
                Ok(Some(canon.to_string_lossy().into_owned()))
            }
        }
    })
    .await
    .map_err(|e| format!("Folder picker dialog task failed: {}", e))?
}

/// Atomically writes one exported file inside a previously user-authorized export directory.
#[tauri::command]
fn write_export_file_in_dir(
    authorized: tauri::State<'_, AuthorizedExportDirs>,
    dir_path: String,
    file_name: String,
    data_b64: String,
) -> Result<SaveResult, String> {
    let bytes = decode_base64(&data_b64, MAX_EXPORT_BYTES)?;
    write_export_file_in_authorized_dir(&authorized, &dir_path, &file_name, &bytes)
}

/// Opens a previously authorized export directory in the OS file manager.
#[tauri::command]
fn open_export_dir(
    authorized: tauri::State<'_, AuthorizedExportDirs>,
    dir_path: String,
) -> Result<(), String> {
    let canon_dir = fs::canonicalize(Path::new(dir_path.trim()))
        .map_err(|e| format!("Export directory does not exist: {}", e))?;
    if !canon_dir.is_dir() || !authorized.contains(&canon_dir) {
        return Err("Export directory was not authorized.".into());
    }

    #[cfg(target_os = "windows")]
    let spawn_res = Command::new("explorer").arg(&canon_dir).spawn();

    #[cfg(target_os = "macos")]
    let spawn_res = Command::new("open").arg(&canon_dir).spawn();

    #[cfg(all(unix, not(target_os = "macos")))]
    let spawn_res = Command::new("xdg-open").arg(&canon_dir).spawn();

    spawn_res
        .map(|_| ())
        .map_err(|e| format!("Failed to open export directory '{}': {}", canon_dir.display(), e))
}

/// Tracks pending OTA update verified by `tauri-plugin-updater` and prevents
/// concurrent download/install races.
struct UpdaterState {
    pending: Mutex<Option<tauri_plugin_updater::Update>>,
    busy: AtomicBool,
}

impl UpdaterState {
    fn new() -> Self {
        Self {
            pending: Mutex::new(None),
            busy: AtomicBool::new(false),
        }
    }
}

struct BusyGuard<'a>(&'a AtomicBool);

impl Drop for BusyGuard<'_> {
    fn drop(&mut self) {
        self.0.store(false, Ordering::SeqCst);
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdaterInfo {
    pub version: String,
    pub current_channel: String,
    pub platform: String,
    pub arch: String,
    pub install_kind: String,
    pub can_auto_update: bool,
    pub default_endpoint: String,
    pub nightly_endpoint: String,
    pub release_page_url: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateCheckResult {
    pub status: String,
    pub current_version: String,
    pub channel: String,
    pub is_channel_switch: bool,
    pub version: Option<String>,
    pub date: Option<String>,
    pub notes: Option<String>,
    pub install_kind: String,
    pub can_auto_update: bool,
    pub release_url: String,
    pub endpoint_used: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateProgressEvent {
    pub stage: String,
    pub downloaded: u64,
    pub total: Option<u64>,
    pub percent: Option<u8>,
}

pub(crate) fn is_private_or_loopback_ip(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v4) => {
            let [a, b, ..] = v4.octets();
            v4.is_loopback()
                || v4.is_private()
                || v4.is_link_local()
                || v4.is_unspecified()
                || v4.is_broadcast()
                || v4.is_multicast()
                || (a == 100 && (64..=127).contains(&b)) // RFC 6598 CGNAT
        }
        IpAddr::V6(v6) => {
            let seg0 = v6.segments()[0];
            v6.is_loopback()
                || v6.is_unspecified()
                || v6.is_multicast()
                || (seg0 & 0xfe00) == 0xfc00 // Unique local fc00::/7
                || (seg0 & 0xffc0) == 0xfe80 // Link-local fe80::/10
        }
    }
}

/// Validates an optional user-supplied OTA mirror endpoint.
/// Even with a custom mirror URL, `tauri-plugin-updater` still verifies the
/// installer cryptographically against the hardcoded Ed25519 `pubkey`.
pub(crate) fn validate_custom_endpoint(raw: &str) -> Result<Url, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err("Custom update endpoint is empty.".into());
    }
    if trimmed.len() > MAX_CUSTOM_ENDPOINT_LEN {
        return Err("Custom update endpoint URL is too long (max 512 chars).".into());
    }
    if trimmed.chars().any(|c| c.is_control() || c.is_whitespace()) {
        return Err("Custom update endpoint must not contain whitespace or control characters.".into());
    }
    let parsed = Url::parse(trimmed).map_err(|e| format!("Invalid update endpoint URL: {}", e))?;
    if parsed.scheme() != "https" {
        return Err("Custom update endpoint must use HTTPS.".into());
    }
    if !parsed.username().is_empty() || parsed.password().is_some() {
        return Err("Custom update endpoint must not contain embedded credentials.".into());
    }
    match parsed.host() {
        Some(Host::Domain(domain)) => {
            let lower = domain.to_ascii_lowercase();
            if lower == "localhost"
                || lower.ends_with(".localhost")
                || lower.ends_with(".local")
                || lower.ends_with(".internal")
            {
                return Err("Local/internal hostnames are not allowed as update endpoints.".into());
            }
        }
        Some(Host::Ipv4(v4)) => {
            if is_private_or_loopback_ip(IpAddr::V4(v4)) {
                return Err("Private or loopback IP addresses are not allowed as update endpoints.".into());
            }
        }
        Some(Host::Ipv6(v6)) => {
            if is_private_or_loopback_ip(IpAddr::V6(v6)) {
                return Err("Private or loopback IP addresses are not allowed as update endpoints.".into());
            }
        }
        None => return Err("Custom update endpoint must include a valid host.".into()),
    }
    if !parsed.path().to_ascii_lowercase().ends_with(".json") {
        return Err("Custom update endpoint must point to a .json manifest (e.g. latest.json).".into());
    }
    Ok(parsed)
}

/// Strictly validates URLs opened in the OS browser from the Update dialog.
pub(crate) fn validate_release_page_url(raw: &str) -> Result<String, String> {
    let trimmed = raw.trim();
    if trimmed == RELEASE_PAGE_BASE || trimmed == format!("{}/latest", RELEASE_PAGE_BASE) {
        return Ok(trimmed.to_string());
    }
    let tag_prefix = format!("{}/tag/", RELEASE_PAGE_BASE);
    if let Some(tag) = trimmed.strip_prefix(&tag_prefix) {
        if !tag.is_empty()
            && tag.len() <= 64
            && tag
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-'))
        {
            return Ok(trimmed.to_string());
        }
    }
    Err("Only official Genmu GitHub Releases URLs can be opened.".into())
}

/// Detects whether the running binary is an installed build that supports
/// in-place OTA replacement or a portable/package-managed build.
pub(crate) fn detect_install_kind_for_exe(
    exe_path: &Path,
    has_appimage_env: bool,
    target_os: &str,
) -> (&'static str, bool) {
    match target_os {
        "windows" => {
            if let Some(parent) = exe_path.parent() {
                if parent.join("uninstall.exe").is_file() {
                    return ("nsis", true);
                }
            }
            let file_lower = exe_path
                .file_name()
                .and_then(|n| n.to_str())
                .unwrap_or("")
                .to_ascii_lowercase();
            if file_lower.contains("portable") {
                return ("portable", false);
            }
            // MSI installs deploy bundled resources (`LICENSE` + `THIRD_PARTY_NOTICES.md`)
            // alongside the executable on ANY drive or custom install path (C:\, D:\, E:\, etc.).
            if let Some(parent) = exe_path.parent() {
                if parent.join("THIRD_PARTY_NOTICES.md").is_file()
                    && parent.join("LICENSE").is_file()
                {
                    return ("msi", true);
                }
            }
            let full_lower = exe_path.to_string_lossy().to_ascii_lowercase();
            if full_lower.contains("\\program files\\")
                || full_lower.contains("\\program files (x86)\\")
                || full_lower.contains("\\appdata\\local\\programs\\")
                || full_lower.contains("\\appdata\\local\\genmu\\")
            {
                return ("installed", true);
            }
            ("portable", false)
        }
        "macos" => {
            let full = exe_path.to_string_lossy();
            if full.contains(".app/Contents/MacOS") {
                ("app", true)
            } else {
                ("binary", false)
            }
        }
        "linux" => {
            if has_appimage_env {
                ("appimage", true)
            } else {
                ("package", false)
            }
        }
        _ => ("unknown", false),
    }
}

fn current_install_kind() -> (&'static str, bool) {
    let exe = std::env::current_exe().unwrap_or_default();
    let has_appimage = std::env::var_os("APPIMAGE").is_some();
    detect_install_kind_for_exe(&exe, has_appimage, std::env::consts::OS)
}

pub(crate) fn detect_build_channel(version: &str) -> &'static str {
    if version.to_ascii_lowercase().contains("-nightly") {
        "nightly"
    } else {
        "stable"
    }
}

pub(crate) fn normalize_channel(
    raw: Option<&str>,
    fallback: &str,
) -> Result<&'static str, String> {
    let trimmed = raw.map(str::trim).unwrap_or("");
    let candidate = if trimmed.is_empty() {
        fallback.trim()
    } else {
        trimmed
    };
    match candidate.to_ascii_lowercase().as_str() {
        "stable" => Ok("stable"),
        "nightly" => Ok("nightly"),
        other => Err(format!(
            "Unsupported update channel '{}'. Expected 'stable' or 'nightly'.",
            other
        )),
    }
}

pub(crate) fn resolve_updater_endpoint(
    target_channel: &str,
    custom_endpoint: Option<&str>,
) -> Result<(Url, bool), String> {
    if let Some(raw) = custom_endpoint.map(str::trim).filter(|s| !s.is_empty()) {
        let parsed = validate_custom_endpoint(raw)?;
        return Ok((parsed, true));
    }
    let raw_default = if target_channel == "nightly" {
        NIGHTLY_UPDATER_ENDPOINT
    } else {
        DEFAULT_UPDATER_ENDPOINT
    };
    let parsed = Url::parse(raw_default)
        .map_err(|e| format!("Invalid default updater endpoint: {}", e))?;
    Ok((parsed, false))
}

/// Decides whether a remote release version should be offered to the user.
///
/// - Remote release channel (`detect_build_channel(&remote.to_string())`) MUST match
///   `target_channel`. This prevents a stale custom mirror serving a Stable manifest from
///   being accepted while Nightly is selected, or injecting a Nightly prerelease on Stable.
/// - Same channel (`current_channel == target_channel`): strict SemVer upgrade (`remote > current`)
///   so users never silently downgrade.
/// - Explicit cross-channel switch (`current_channel != target_channel`, e.g. `stable <-> nightly`):
///   accepts any differing version (`remote != current`) matching `target_channel`, enabling
///   immediate return from `0.2.5-nightly.*` to `0.2.4` Stable as well as opting from `0.2.4`
///   into `0.2.5-nightly.*`.
pub(crate) fn should_accept_update(
    current: &Version,
    remote: &Version,
    current_channel: &str,
    target_channel: &str,
    has_custom_endpoint: bool,
) -> bool {
    let remote_channel = detect_build_channel(&remote.to_string());
    if remote_channel != target_channel {
        return false;
    }
    let is_channel_switch = current_channel != target_channel;
    if is_channel_switch {
        remote != current
    } else {
        let _ = has_custom_endpoint;
        remote > current
    }
}

pub(crate) fn format_channel_mismatch_error(
    remote_channel: &str,
    remote_version: &str,
    target_channel: &str,
    has_custom_endpoint: bool,
) -> String {
    let clean_ver = remote_version.trim().trim_start_matches('v');
    if has_custom_endpoint {
        format!(
            "Update channel mismatch: the configured custom endpoint returned a {} release (v{}), while the {} channel is selected. Clear or update the custom mirror URL to match the {} channel.",
            remote_channel, clean_ver, target_channel, target_channel
        )
    } else {
        format!(
            "Update channel mismatch: the configured endpoint returned a {} release (v{}), while the {} channel is selected.",
            remote_channel, clean_ver, target_channel
        )
    }
}

fn release_url_for_version(version: &str) -> String {
    let clean = version.trim().trim_start_matches('v');
    let candidate = format!("{}/tag/v{}", RELEASE_PAGE_BASE, clean);
    validate_release_page_url(&candidate).unwrap_or_else(|_| RELEASE_PAGE_BASE.to_string())
}

#[tauri::command]
fn get_updater_info() -> UpdaterInfo {
    let (install_kind, can_auto_update) = current_install_kind();
    let version = env!("CARGO_PKG_VERSION").to_string();
    let current_channel = detect_build_channel(&version).to_string();
    UpdaterInfo {
        version,
        current_channel,
        platform: std::env::consts::OS.to_string(),
        arch: std::env::consts::ARCH.to_string(),
        install_kind: install_kind.to_string(),
        can_auto_update,
        default_endpoint: DEFAULT_UPDATER_ENDPOINT.to_string(),
        nightly_endpoint: NIGHTLY_UPDATER_ENDPOINT.to_string(),
        release_page_url: RELEASE_PAGE_BASE.to_string(),
    }
}

#[tauri::command]
async fn check_for_update(
    app: tauri::AppHandle,
    state: tauri::State<'_, UpdaterState>,
    custom_endpoint: Option<String>,
    channel: Option<String>,
) -> Result<UpdateCheckResult, String> {
    let (install_kind, can_auto_update) = current_install_kind();
    let current_version = env!("CARGO_PKG_VERSION").to_string();
    let current_channel = detect_build_channel(&current_version);
    let target_channel = normalize_channel(channel.as_deref(), current_channel)?;
    let (endpoint_url, has_custom_endpoint) =
        resolve_updater_endpoint(target_channel, custom_endpoint.as_deref())?;
    let endpoint_used = endpoint_url.to_string();
    let is_channel_switch = current_channel != target_channel;

    let channel_mismatch: Arc<Mutex<Option<String>>> = Arc::new(Mutex::new(None));
    let mismatch_tracker = Arc::clone(&channel_mismatch);

    let updater = app
        .updater_builder()
        .timeout(Duration::from_secs(UPDATER_CHECK_TIMEOUT_SECS))
        .endpoints(vec![endpoint_url])
        .map_err(|e| format!("Failed to configure updater endpoint: {}", e))?
        .version_comparator(move |current, remote| {
            let accepted = should_accept_update(
                &current,
                &remote.version,
                current_channel,
                target_channel,
                has_custom_endpoint,
            );
            if !accepted {
                let remote_ver = remote.version.to_string();
                let remote_channel = detect_build_channel(&remote_ver);
                if remote_channel != target_channel {
                    if let Ok(mut slot) = mismatch_tracker.lock() {
                        *slot = Some(format_channel_mismatch_error(
                            remote_channel,
                            &remote_ver,
                            target_channel,
                            has_custom_endpoint,
                        ));
                    }
                }
            }
            accepted
        })
        .build()
        .map_err(|e| format!("Failed to initialize updater: {}", e))?;

    let check_res = updater
        .check()
        .await
        .map_err(|e| format!("Update check failed: {}", e))?;

    if let Some(update) = check_res {
        let next_version = update.version.clone();
        let date = update.date.map(|d| d.to_string());
        let notes = update.body.clone();
        let release_url = release_url_for_version(&next_version);

        if let Ok(mut guard) = state.pending.lock() {
            *guard = if can_auto_update { Some(update) } else { None };
        }

        Ok(UpdateCheckResult {
            status: "available".to_string(),
            current_version,
            channel: target_channel.to_string(),
            is_channel_switch,
            version: Some(next_version),
            date,
            notes,
            install_kind: install_kind.to_string(),
            can_auto_update,
            release_url,
            endpoint_used,
        })
    } else {
        if let Ok(mut guard) = state.pending.lock() {
            *guard = None;
        }
        if let Some(mismatch_err) = channel_mismatch
            .lock()
            .ok()
            .and_then(|mut slot| slot.take())
        {
            return Err(mismatch_err);
        }
        let release_url = if target_channel == "nightly" {
            if current_channel == "nightly" {
                release_url_for_version(&current_version)
            } else {
                format!("{}/tag/nightly", RELEASE_PAGE_BASE)
            }
        } else {
            RELEASE_PAGE_BASE.to_string()
        };
        Ok(UpdateCheckResult {
            status: "up_to_date".to_string(),
            current_version,
            channel: target_channel.to_string(),
            is_channel_switch,
            version: None,
            date: None,
            notes: None,
            install_kind: install_kind.to_string(),
            can_auto_update,
            release_url,
            endpoint_used,
        })
    }
}

#[tauri::command]
async fn download_and_install_update(
    app: tauri::AppHandle,
    state: tauri::State<'_, UpdaterState>,
) -> Result<(), String> {
    let (install_kind, can_auto_update) = current_install_kind();
    if !can_auto_update {
        return Err(format!(
            "In-place auto-update is not supported for '{}' builds. Please download the latest release manually.",
            install_kind
        ));
    }

    if state
        .busy
        .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
        .is_err()
    {
        return Err("An update download is already in progress.".into());
    }
    let _guard = BusyGuard(&state.busy);

    let update = {
        let mut guard = state
            .pending
            .lock()
            .map_err(|_| "Updater state lock poisoned.".to_string())?;
        guard.take()
    }
    .ok_or_else(|| "No verified update is pending. Please check for updates first.".to_string())?;

    let app_progress = app.clone();
    let app_finish = app.clone();
    let mut downloaded: u64 = 0;

    let _ = app.emit(
        "genmu://update-progress",
        UpdateProgressEvent {
            stage: "downloading".to_string(),
            downloaded: 0,
            total: None,
            percent: Some(0),
        },
    );

    update
        .download_and_install(
            move |chunk_len, content_length| {
                downloaded = downloaded.saturating_add(chunk_len as u64);
                let percent = content_length.and_then(|total| {
                    if total > 0 {
                        Some(((downloaded.saturating_mul(100) / total).min(100)) as u8)
                    } else {
                        None
                    }
                });
                let _ = app_progress.emit(
                    "genmu://update-progress",
                    UpdateProgressEvent {
                        stage: "downloading".to_string(),
                        downloaded,
                        total: content_length,
                        percent,
                    },
                );
            },
            move || {
                let _ = app_finish.emit(
                    "genmu://update-progress",
                    UpdateProgressEvent {
                        stage: "installing".to_string(),
                        downloaded,
                        total: Some(downloaded),
                        percent: Some(100),
                    },
                );
            },
        )
        .await
        .map_err(|e| format!("Failed to download or verify update: {}", e))?;

    let _ = app.emit(
        "genmu://update-progress",
        UpdateProgressEvent {
            stage: "restarting".to_string(),
            downloaded,
            total: Some(downloaded),
            percent: Some(100),
        },
    );

    // On Windows NSIS, download_and_install launches the installer and exits the app;
    // on macOS / Linux AppImage, explicitly restart into the updated binary.
    #[cfg(not(target_os = "windows"))]
    app.restart();

    #[cfg(target_os = "windows")]
    Ok(())
}

#[tauri::command]
fn open_release_page(url: Option<String>) -> Result<(), String> {
    let target = match url.as_deref().map(str::trim) {
        Some(s) if !s.is_empty() => validate_release_page_url(s)?,
        _ => RELEASE_PAGE_BASE.to_string(),
    };

    #[cfg(target_os = "windows")]
    {
        Command::new("rundll32")
            .args(["url.dll,FileProtocolHandler", &target])
            .spawn()
            .map_err(|e| format!("Failed to open browser: {}", e))?;
    }
    #[cfg(target_os = "macos")]
    {
        Command::new("open")
            .arg(&target)
            .spawn()
            .map_err(|e| format!("Failed to open browser: {}", e))?;
    }
    #[cfg(target_os = "linux")]
    {
        Command::new("xdg-open")
            .arg(&target)
            .spawn()
            .map_err(|e| format!("Failed to open browser: {}", e))?;
    }

    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let launch_file = extract_launch_arg(std::env::args());
    let authorized = AuthorizedPaths::new();
    if let Some(ref raw) = launch_file {
        authorized.authorize_score_path(Path::new(raw));
    }

    tauri::Builder::default()
        .manage(LaunchState(Mutex::new(launch_file)))
        .manage(authorized)
        .manage(AuthorizedExportDirs::new())
        .manage(UpdaterState::new())
        .on_window_event(|window, event| {
            if let WindowEvent::DragDrop(DragDropEvent::Drop { paths, .. }) = event {
                if let Some(auth) = window.try_state::<AuthorizedPaths>() {
                    for p in paths {
                        auth.authorize_score_path(p);
                    }
                }
            }
        })
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .invoke_handler(tauri::generate_handler![
            get_launch_file,
            read_local_file_b64,
            write_local_file_text,
            get_library_dir,
            list_library_scores,
            save_library_score,
            delete_library_score,
            open_library_dir,
            save_score_as_dialog,
            export_file_as_dialog,
            pick_export_dir_dialog,
            write_export_file_in_dir,
            open_export_dir,
            get_updater_info,
            check_for_update,
            download_and_install_update,
            open_release_page
        ])
        .run(tauri::generate_context!())
        .expect("error while running Genmu desktop application");
}

#[cfg(test)]
mod tests {
    use super::{
        decode_base64, delete_library_score_in_dir, detect_build_channel,
        detect_install_kind_for_exe, encode_base64, extract_launch_arg,
        format_channel_mismatch_error, is_allowed_export_path,
        is_allowed_read_score_path, is_allowed_write_score_path, list_library_scores_in_dir,
        normalize_channel, read_local_file_b64_checked, release_url_for_version,
        resolve_updater_endpoint, sanitize_export_filename, sanitize_library_filename,
        save_library_score_in_dir, should_accept_update, validate_custom_endpoint,
        validate_release_page_url, write_export_file_in_authorized_dir,
        write_local_file_text_checked, write_text_atomic, AuthorizedExportDirs, AuthorizedPaths,
        DEFAULT_UPDATER_ENDPOINT, MAX_EXPORT_BYTES, MAX_WRITE_BYTES, NIGHTLY_UPDATER_ENDPOINT,
    };
    use semver::Version;
    use std::fs;
    use std::path::PathBuf;
    use std::sync::atomic::{AtomicU64, Ordering};
    use std::thread;
    use std::time::Duration;

    static TEST_DIR_SEQ: AtomicU64 = AtomicU64::new(0);

    fn make_temp_dir(label: &str) -> PathBuf {
        let id = TEST_DIR_SEQ.fetch_add(1, Ordering::Relaxed);
        let dir = std::env::temp_dir().join(format!(
            "genmu_storage_test_{}_{}_{}",
            label,
            std::process::id(),
            id
        ));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).expect("create test temp dir");
        dir
    }

    #[test]
    fn base64_rfc4648_vectors() {
        assert_eq!(encode_base64(b""), "");
        assert_eq!(encode_base64(b"f"), "Zg==");
        assert_eq!(encode_base64(b"fo"), "Zm8=");
        assert_eq!(encode_base64(b"foo"), "Zm9v");
        assert_eq!(encode_base64(b"foobar"), "Zm9vYmFy");
        for sample in [b"".as_slice(), b"f", b"fo", b"foo", b"foobar", b"\x00\xff\x7fRIFF"] {
            let enc = encode_base64(sample);
            let dec = decode_base64(&enc, MAX_EXPORT_BYTES).expect("decode roundtrip");
            assert_eq!(dec, sample);
        }
        assert!(decode_base64("not!valid", MAX_EXPORT_BYTES).is_err());
        assert!(decode_base64("Zm9vYmFy", 3).is_err());
    }

    #[test]
    fn export_filename_and_authorized_dir_sandbox() {
        assert!(is_allowed_export_path(PathBuf::from("mix.wav").as_path()));
        assert!(is_allowed_export_path(PathBuf::from("song.gp").as_path()));
        assert!(is_allowed_export_path(PathBuf::from("song.musicxml").as_path()));
        assert!(is_allowed_export_path(PathBuf::from("song.mid").as_path()));
        assert!(is_allowed_export_path(PathBuf::from("song.genmu.json").as_path()));
        assert!(!is_allowed_export_path(PathBuf::from("evil.exe").as_path()));
        assert!(!is_allowed_export_path(PathBuf::from(".wav").as_path()));

        assert_eq!(sanitize_export_filename("../../evil:mix?.wav"), "evil_mix_.wav");
        assert_eq!(sanitize_export_filename("CON.mid"), "_CON.mid");
        assert_eq!(sanitize_export_filename("song.gp"), "song.gp");

        let root = make_temp_dir("export_sandbox");
        let auth = AuthorizedExportDirs::new();
        // Writing before folder authorization must be rejected
        assert!(write_export_file_in_authorized_dir(&auth, &root.to_string_lossy(), "mix.wav", b"RIFF").is_err());

        auth.authorize_dir(&root).expect("authorize export dir");
        let saved = write_export_file_in_authorized_dir(
            &auth,
            &root.to_string_lossy(),
            "../../Track 1.wav",
            b"RIFFWAVE",
        )
        .expect("write inside authorized dir");
        assert!(saved.saved);
        assert_eq!(saved.file_name, "Track 1.wav");
        assert_eq!(fs::read(&saved.path).unwrap(), b"RIFFWAVE");
        assert_eq!(PathBuf::from(&saved.path).parent().unwrap(), fs::canonicalize(&root).unwrap().as_path());

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn launch_arg_skips_binary_and_flags() {
        let args = vec![
            "genmu-desktop.exe".to_string(),
            "--devtools".to_string(),
            r"C:\Scores\Example.gp".to_string(),
        ];
        assert_eq!(
            extract_launch_arg(args),
            Some(r"C:\Scores\Example.gp".to_string())
        );
        assert_eq!(extract_launch_arg(vec!["genmu-desktop.exe".to_string()]), None);
    }

    #[test]
    fn sanitize_filename_strips_separators_traversal_and_enforces_suffix() {
        assert_eq!(
            sanitize_library_filename("Twilight Breeze"),
            "Twilight Breeze.genmu.json"
        );
        assert_eq!(
            sanitize_library_filename("暮色里的风"),
            "暮色里的风.genmu.json"
        );
        assert_eq!(
            sanitize_library_filename("Demo.genmu.json"),
            "Demo.genmu.json"
        );
        assert_eq!(
            sanitize_library_filename("Demo.JSON"),
            "Demo.genmu.json"
        );
        assert_eq!(
            sanitize_library_filename("Song.GENMU.JSON"),
            "Song.genmu.json"
        );

        let traversal = sanitize_library_filename("../../etc/passwd");
        assert!(!traversal.contains('/'));
        assert!(!traversal.contains('\\'));
        assert!(!traversal.contains(".."));
        assert!(traversal.ends_with(".genmu.json"));

        let win_traversal = sanitize_library_filename(r"..\..\secret\file.genmu.json");
        assert!(!win_traversal.contains('/'));
        assert!(!win_traversal.contains('\\'));
        assert!(!win_traversal.contains(".."));
        assert!(win_traversal.ends_with(".genmu.json"));

        assert_eq!(sanitize_library_filename(".."), "untitled.genmu.json");
        assert_eq!(sanitize_library_filename("...."), "untitled.genmu.json");
        assert_eq!(sanitize_library_filename("///\\\\\\"), "untitled.genmu.json");
        assert_eq!(sanitize_library_filename("   "), "untitled.genmu.json");
        assert_eq!(sanitize_library_filename(""), "untitled.genmu.json");

        let illegal = sanitize_library_filename(r#"A:B*C?D<E>F|G"H"#);
        assert_eq!(illegal, "A_B_C_D_E_F_G_H.genmu.json");

        assert_eq!(sanitize_library_filename("CON"), "_CON.genmu.json");
        assert_eq!(sanitize_library_filename("nul.genmu.json"), "_nul.genmu.json");
    }

    #[test]
    fn save_and_list_library_scores_roundtrip_and_sort_newest_first() {
        let dir = make_temp_dir("save_list");
        let older_json = r#"{"format":"genmu2","title":"Older Song","bars":[{},{},{}],"tracks":[{"bars":[{},{},{}]}]}"#;
        let newer_json = r#"{"format":"genmu2","title":"晨光 Duo","bars":[{},{},{},{},{}],"tracks":[{"bars":[{}]},{"bars":[{}]},{"bars":[{}]}]}"#;

        let res1 = save_library_score_in_dir(&dir, "older.genmu.json", older_json).expect("save older");
        assert!(res1.saved);
        assert_eq!(res1.file_name, "older.genmu.json");

        // Ensure distinct filesystem mtime across coarse Windows timers
        thread::sleep(Duration::from_millis(25));

        let res2 = save_library_score_in_dir(&dir, "晨光 Duo", newer_json).expect("save newer");
        assert!(res2.saved);
        assert_eq!(res2.file_name, "晨光 Duo.genmu.json");

        // Add a malformed JSON file (must not abort listing), an unrelated .txt file, and a hidden .tmp file
        fs::write(dir.join("broken.json"), b"{ not valid json").expect("write broken");
        fs::write(dir.join("notes.txt"), b"ignore me").expect("write txt");
        fs::write(dir.join(".orphan.genmu.tmp"), b"{}").expect("write tmp");

        let list = list_library_scores_in_dir(&dir).expect("list scores");
        assert_eq!(list.len(), 3);

        // Verify metadata parsing for valid scores and graceful fallback for broken JSON
        let duo = list.iter().find(|s| s.file_name == "晨光 Duo.genmu.json").expect("find duo");
        assert_eq!(duo.title, "晨光 Duo");
        assert_eq!(duo.bars_count, 5);
        assert_eq!(duo.tracks_count, 3);
        assert_eq!(duo.size_bytes, newer_json.len() as u64);
        assert_eq!(duo.id, duo.path);
        assert!(duo.updated_at > 0);

        let older = list.iter().find(|s| s.file_name == "older.genmu.json").expect("find older");
        assert_eq!(older.title, "Older Song");
        assert_eq!(older.bars_count, 3);
        assert_eq!(older.tracks_count, 1);

        let broken = list.iter().find(|s| s.file_name == "broken.json").expect("find broken");
        assert_eq!(broken.title, "broken");
        assert_eq!(broken.bars_count, 0);
        assert_eq!(broken.tracks_count, 1);

        // Newest-first ordering check: older must come after duo
        let idx_duo = list.iter().position(|s| s.file_name == "晨光 Duo.genmu.json").unwrap();
        let idx_older = list.iter().position(|s| s.file_name == "older.genmu.json").unwrap();
        assert!(idx_duo < idx_older);

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn save_library_score_prevents_same_name_overwrite_and_updates_matching_score_id() {
        let dir = make_temp_dir("same_name_collision");
        let score_a_v1 = r#"{"format":"genmu2","scoreId":"score_aaa","title":"未命名曲谱","bars":[{}],"tracks":[{"bars":[{}]}]}"#;
        let score_b = r#"{"format":"genmu2","scoreId":"score_bbb","title":"未命名曲谱","bars":[{},{}],"tracks":[{"bars":[{},{}]}]}"#;
        let score_a_v2 = r#"{"format":"genmu2","scoreId":"score_aaa","title":"未命名曲谱","bars":[{},{},{}],"tracks":[{"bars":[{},{},{}]}]}"#;
        let legacy_no_id = r#"{"format":"genmu2","title":"未命名曲谱","bars":[{}]}"#;

        let res_a1 = save_library_score_in_dir(&dir, "未命名曲谱.genmu.json", score_a_v1).expect("save A v1");
        assert_eq!(res_a1.file_name, "未命名曲谱.genmu.json");

        // Saving a distinct score with the exact same name MUST allocate a unique file instead of clobbering A
        let res_b = save_library_score_in_dir(&dir, "未命名曲谱.genmu.json", score_b).expect("save B");
        assert_eq!(res_b.file_name, "未命名曲谱 (2).genmu.json");
        assert_ne!(res_a1.path, res_b.path);

        // Saving a legacy score with no scoreId and same name MUST also allocate a unique file
        let res_legacy = save_library_score_in_dir(&dir, "未命名曲谱.genmu.json", legacy_no_id).expect("save legacy");
        assert_eq!(res_legacy.file_name, "未命名曲谱 (3).genmu.json");

        // Re-saving score A with matching scoreId updates score A's file in place without creating (4)
        let res_a2 = save_library_score_in_dir(&dir, "未命名曲谱.genmu.json", score_a_v2).expect("save A v2");
        assert_eq!(res_a2.file_name, "未命名曲谱.genmu.json");
        assert_eq!(res_a2.path, res_a1.path);

        // Re-saving score B with matching scoreId updates score B's numbered file in place
        let res_b2 = save_library_score_in_dir(&dir, "未命名曲谱.genmu.json", score_b).expect("save B v2");
        assert_eq!(res_b2.file_name, "未命名曲谱 (2).genmu.json");
        assert_eq!(res_b2.path, res_b.path);

        let list = list_library_scores_in_dir(&dir).expect("list scores");
        assert_eq!(list.len(), 3);
        let a_meta = list.iter().find(|s| s.score_id.as_deref() == Some("score_aaa")).expect("find A");
        let b_meta = list.iter().find(|s| s.score_id.as_deref() == Some("score_bbb")).expect("find B");
        assert_eq!(a_meta.bars_count, 3);
        assert_eq!(b_meta.bars_count, 2);

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn delete_library_score_enforces_strict_sandbox_boundary() {
        let root = make_temp_dir("delete_sandbox");
        let lib_dir = root.join("Scores");
        fs::create_dir_all(&lib_dir).expect("create Scores dir");

        let outside = root.join("outside.genmu.json");
        fs::write(&outside, b"{}").expect("write outside");

        let saved = save_library_score_in_dir(&lib_dir, "inside.genmu.json", r#"{"title":"Inside"}"#)
            .expect("save inside");

        // 1. Direct outside path must be rejected
        assert!(delete_library_score_in_dir(&lib_dir, &outside.to_string_lossy()).is_err());
        assert!(outside.exists(), "outside file must NOT be deleted");

        // 2. Relative traversal escaping library dir must be rejected
        let traversal = lib_dir.join("..").join("outside.genmu.json");
        assert!(delete_library_score_in_dir(&lib_dir, &traversal.to_string_lossy()).is_err());
        assert!(outside.exists(), "outside file must NOT be deleted via traversal");

        // 3. Library dir itself must be rejected
        assert!(delete_library_score_in_dir(&lib_dir, &lib_dir.to_string_lossy()).is_err());
        assert!(lib_dir.exists());

        // 4. Valid file inside library dir succeeds
        delete_library_score_in_dir(&lib_dir, &saved.path).expect("delete inside score");
        assert!(!PathBuf::from(&saved.path).exists());

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn write_text_atomic_replaces_existing_without_leaving_temp_files() {
        let dir = make_temp_dir("atomic_write");
        let target = dir.join("song.genmu.json");

        write_text_atomic(&target, r#"{"title":"v1"}"#).expect("write v1");
        assert_eq!(fs::read_to_string(&target).unwrap(), r#"{"title":"v1"}"#);

        write_text_atomic(&target, r#"{"title":"v2 · 弦木"}"#).expect("write v2");
        assert_eq!(
            fs::read_to_string(&target).unwrap(),
            r#"{"title":"v2 · 弦木"}"#
        );

        let leftovers: Vec<_> = fs::read_dir(&dir)
            .unwrap()
            .filter_map(|e| e.ok())
            .filter(|e| e.file_name().to_string_lossy().ends_with(".genmu.tmp"))
            .collect();
        assert!(leftovers.is_empty(), "no .genmu.tmp files should remain");

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn score_extension_whitelists_reject_non_score_files() {
        for ok_read in [
            "song.gp",
            "song.gp3",
            "song.gp4",
            "song.gp5",
            "song.gp6",
            "song.gp7",
            "song.gp8",
            "song.gpx",
            "song.GP5",
            "song.musicxml",
            "song.xml",
            "song.mxl",
            "song.json",
            "song.genmu.json",
        ] {
            assert!(
                is_allowed_read_score_path(std::path::Path::new(ok_read)),
                "expected read allow for {}",
                ok_read
            );
        }
        for bad_read in [
            "id_rsa",
            ".env",
            ".json",
            "secret.txt",
            "script.ps1",
            "app.exe",
            "config.toml",
            "bashrc",
        ] {
            assert!(
                !is_allowed_read_score_path(std::path::Path::new(bad_read)),
                "expected read reject for {}",
                bad_read
            );
        }

        assert!(is_allowed_write_score_path(std::path::Path::new("song.genmu.json")));
        assert!(is_allowed_write_score_path(std::path::Path::new("song.json")));
        assert!(is_allowed_write_score_path(std::path::Path::new("SONG.GENMU.JSON")));
        for bad_write in [
            "song.gp",
            "song.musicxml",
            "song.txt",
            "evil.bat",
            ".json",
            ".genmu.json",
            ".hidden.json",
        ] {
            assert!(
                !is_allowed_write_score_path(std::path::Path::new(bad_write)),
                "expected write reject for {}",
                bad_write
            );
        }
    }

    #[test]
    fn read_local_file_b64_enforces_sandbox_and_extension_whitelist() {
        let root = make_temp_dir("read_sandbox");
        let lib_dir = root.join("Scores");
        fs::create_dir_all(&lib_dir).expect("create Scores dir");
        let auth = AuthorizedPaths::new();

        let outside_secret = root.join("secret.txt");
        let outside_score = root.join("outside.gp");
        let outside_json = root.join("outside.genmu.json");
        let lib_bad_ext = lib_dir.join("notes.txt");
        let lib_score = lib_dir.join("inside.genmu.json");

        fs::write(&outside_secret, b"TOP_SECRET").expect("write secret");
        fs::write(&outside_score, b"PK\x03\x04gp").expect("write outside gp");
        fs::write(&outside_json, b"{\"title\":\"Out\"}").expect("write outside json");
        fs::write(&lib_bad_ext, b"not a score").expect("write lib txt");
        fs::write(&lib_score, b"{\"title\":\"In\"}").expect("write lib score");

        // 1. Unauthorized arbitrary path (even valid score extension) MUST fail
        assert!(
            read_local_file_b64_checked(&lib_dir, &auth, &outside_secret.to_string_lossy()).is_err()
        );
        assert!(
            read_local_file_b64_checked(&lib_dir, &auth, &outside_score.to_string_lossy()).is_err()
        );
        assert!(
            read_local_file_b64_checked(&lib_dir, &auth, &outside_json.to_string_lossy()).is_err()
        );

        // 2. Traversal escaping library dir MUST fail
        let traversal = lib_dir.join("..").join("outside.genmu.json");
        assert!(read_local_file_b64_checked(&lib_dir, &auth, &traversal.to_string_lossy()).is_err());

        // 3. Disallowed extension inside library dir MUST fail
        assert!(read_local_file_b64_checked(&lib_dir, &auth, &lib_bad_ext.to_string_lossy()).is_err());

        // 4. Attempting to authorize non-score file MUST be ignored
        assert!(auth.authorize_score_path(&outside_secret).is_none());
        assert!(
            read_local_file_b64_checked(&lib_dir, &auth, &outside_secret.to_string_lossy()).is_err()
        );

        // 5. Valid score inside library dir succeeds
        let lib_b64 = read_local_file_b64_checked(&lib_dir, &auth, &lib_score.to_string_lossy())
            .expect("read inside library score");
        assert_eq!(lib_b64, encode_base64(b"{\"title\":\"In\"}"));

        // 6. Explicitly authorized outside .gp score succeeds
        assert!(auth.authorize_score_path(&outside_score).is_some());
        let gp_b64 = read_local_file_b64_checked(&lib_dir, &auth, &outside_score.to_string_lossy())
            .expect("read authorized gp score");
        assert_eq!(gp_b64, encode_base64(b"PK\x03\x04gp"));

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn write_local_file_text_enforces_sandbox_extension_and_size_limit() {
        let root = make_temp_dir("write_sandbox");
        let lib_dir = root.join("Scores");
        fs::create_dir_all(&lib_dir).expect("create Scores dir");
        let auth = AuthorizedPaths::new();

        let outside_script = root.join("startup.ps1");
        let outside_json = root.join("outside.genmu.json");
        let outside_gp = root.join("outside.gp");
        let lib_txt = lib_dir.join("evil.txt");
        let lib_gp = lib_dir.join("song.gp");
        let lib_json = lib_dir.join("song.genmu.json");

        fs::write(&outside_json, b"{\"title\":\"orig\"}").expect("write outside json");
        fs::write(&outside_gp, b"orig_gp").expect("write outside gp");

        // 1. Unauthorized arbitrary paths MUST be rejected without modifying disk
        assert!(write_local_file_text_checked(
            &lib_dir,
            &auth,
            &outside_script.to_string_lossy(),
            "calc.exe"
        )
        .is_err());
        assert!(!outside_script.exists());

        assert!(write_local_file_text_checked(
            &lib_dir,
            &auth,
            &outside_json.to_string_lossy(),
            "{\"title\":\"pwned\"}"
        )
        .is_err());
        assert_eq!(fs::read_to_string(&outside_json).unwrap(), "{\"title\":\"orig\"}");

        // 2. Traversal escaping library dir MUST be rejected
        let traversal = lib_dir.join("..").join("outside.genmu.json");
        assert!(write_local_file_text_checked(
            &lib_dir,
            &auth,
            &traversal.to_string_lossy(),
            "{\"title\":\"pwned\"}"
        )
        .is_err());
        assert_eq!(fs::read_to_string(&outside_json).unwrap(), "{\"title\":\"orig\"}");

        // 3. Disallowed extensions inside library dir MUST be rejected
        assert!(write_local_file_text_checked(
            &lib_dir,
            &auth,
            &lib_txt.to_string_lossy(),
            "hello"
        )
        .is_err());
        assert!(write_local_file_text_checked(
            &lib_dir,
            &auth,
            &lib_gp.to_string_lossy(),
            "not json"
        )
        .is_err());

        // 4. Authorized outside .gp file still CANNOT be written (write whitelist is .json/.genmu.json only)
        assert!(auth.authorize_score_path(&outside_gp).is_some());
        assert!(write_local_file_text_checked(
            &lib_dir,
            &auth,
            &outside_gp.to_string_lossy(),
            "corrupted"
        )
        .is_err());
        assert_eq!(fs::read_to_string(&outside_gp).unwrap(), "orig_gp");

        // 5. Library .genmu.json write succeeds
        write_local_file_text_checked(
            &lib_dir,
            &auth,
            &lib_json.to_string_lossy(),
            "{\"title\":\"saved\"}"
        )
        .expect("write inside library");
        assert_eq!(fs::read_to_string(&lib_json).unwrap(), "{\"title\":\"saved\"}");

        // 6. Authorized outside .genmu.json write succeeds
        assert!(auth.authorize_score_path(&outside_json).is_some());
        write_local_file_text_checked(
            &lib_dir,
            &auth,
            &outside_json.to_string_lossy(),
            "{\"title\":\"updated\"}"
        )
        .expect("write authorized json");
        assert_eq!(
            fs::read_to_string(&outside_json).unwrap(),
            "{\"title\":\"updated\"}"
        );

        // 7. Oversized (>50 MB) write MUST be rejected
        let oversized = " ".repeat((MAX_WRITE_BYTES as usize) + 1);
        assert!(write_local_file_text_checked(
            &lib_dir,
            &auth,
            &lib_json.to_string_lossy(),
            &oversized
        )
        .is_err());

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn custom_updater_endpoint_enforces_https_public_host_and_json_suffix() {
        assert!(validate_custom_endpoint(
            "https://github.com/g1331/Genmu/releases/latest/download/latest.json"
        )
        .is_ok());
        assert!(validate_custom_endpoint(
            "https://mirror.example.org/genmu/releases/latest.json"
        )
        .is_ok());

        for bad in [
            "",
            "   ",
            "http://github.com/g1331/Genmu/releases/latest/download/latest.json",
            "file:///C:/latest.json",
            "javascript:alert(1)",
            "https://localhost/latest.json",
            "https://sub.localhost/latest.json",
            "https://nas.local/latest.json",
            "https://127.0.0.1/latest.json",
            "https://10.0.0.5/latest.json",
            "https://192.168.1.10/latest.json",
            "https://172.16.0.1/latest.json",
            "https://169.254.169.254/latest.json",
            "https://[::1]/latest.json",
            "https://user:pass@github.com/latest.json",
            "https://github.com/g1331/Genmu/releases/latest/download/evil.exe",
            "https://github.com/g1331/Genmu/latest.json\r\nX-Injected: 1",
        ] {
            assert!(
                validate_custom_endpoint(bad).is_err(),
                "expected reject for custom endpoint: {:?}",
                bad
            );
        }
    }

    #[test]
    fn release_page_url_whitelist_blocks_arbitrary_urls_and_injection() {
        assert!(validate_release_page_url("https://github.com/g1331/Genmu/releases").is_ok());
        assert!(validate_release_page_url("https://github.com/g1331/Genmu/releases/latest").is_ok());
        assert!(validate_release_page_url("https://github.com/g1331/Genmu/releases/tag/v0.2.1").is_ok());
        assert_eq!(
            release_url_for_version("0.2.1"),
            "https://github.com/g1331/Genmu/releases/tag/v0.2.1"
        );
        assert_eq!(
            release_url_for_version("v0.3.0-rc.1"),
            "https://github.com/g1331/Genmu/releases/tag/v0.3.0-rc.1"
        );
        assert_eq!(
            release_url_for_version("0.2.5-nightly.20270102.1"),
            "https://github.com/g1331/Genmu/releases/tag/v0.2.5-nightly.20270102.1"
        );
        assert_eq!(
            release_url_for_version("v0.2.5-nightly.20270102.42"),
            "https://github.com/g1331/Genmu/releases/tag/v0.2.5-nightly.20270102.42"
        );
        assert!(validate_release_page_url("https://github.com/g1331/Genmu/releases/tag/v0.2.5-nightly.20270102.1").is_ok());
        assert!(validate_release_page_url("https://github.com/g1331/Genmu/releases/tag/nightly").is_ok());

        for bad in [
            "https://evil.example/releases",
            "https://github.com/other/repo/releases",
            "https://github.com/g1331/Genmu/releases/tag/v0.2.1&calc.exe",
            "https://github.com/g1331/Genmu/releases/tag/../../evil",
            "file:///C:/Windows/System32/calc.exe",
            "cmd.exe /c calc",
        ] {
            assert!(
                validate_release_page_url(bad).is_err(),
                "expected reject for release url: {:?}",
                bad
            );
        }
    }

    #[test]
    fn install_kind_detection_distinguishes_portable_and_installed_builds() {
        let dir = make_temp_dir("install_kind");
        let nsis_exe = dir.join("genmu-desktop.exe");
        fs::write(&nsis_exe, b"").unwrap();
        fs::write(dir.join("uninstall.exe"), b"").unwrap();
        assert_eq!(
            detect_install_kind_for_exe(&nsis_exe, false, "windows"),
            ("nsis", true)
        );

        // MSI installed on any custom drive/directory (e.g. D:\Apps\Genmu) has bundled resources
        let msi_dir = make_temp_dir("install_kind_msi");
        let msi_exe = msi_dir.join("Genmu.exe");
        fs::write(&msi_exe, b"").unwrap();
        fs::write(msi_dir.join("LICENSE"), b"MIT").unwrap();
        fs::write(msi_dir.join("THIRD_PARTY_NOTICES.md"), b"Notices").unwrap();
        assert_eq!(
            detect_install_kind_for_exe(&msi_exe, false, "windows"),
            ("msi", true)
        );
        let _ = fs::remove_dir_all(&msi_dir);

        let portable = PathBuf::from(r"D:\Downloads\Genmu-0.2.0-portable.exe");
        assert_eq!(
            detect_install_kind_for_exe(&portable, false, "windows"),
            ("portable", false)
        );

        let loose_exe = PathBuf::from(r"D:\Temp\genmu-desktop.exe");
        assert_eq!(
            detect_install_kind_for_exe(&loose_exe, false, "windows"),
            ("portable", false)
        );

        let prog_exe = PathBuf::from(r"C:\Program Files\Genmu\Genmu.exe");
        assert_eq!(
            detect_install_kind_for_exe(&prog_exe, false, "windows"),
            ("installed", true)
        );

        let mac_app = PathBuf::from("/Applications/Genmu.app/Contents/MacOS/genmu-desktop");
        assert_eq!(
            detect_install_kind_for_exe(&mac_app, false, "macos"),
            ("app", true)
        );

        let linux_bin = PathBuf::from("/usr/bin/genmu-desktop");
        assert_eq!(
            detect_install_kind_for_exe(&linux_bin, true, "linux"),
            ("appimage", true)
        );
        assert_eq!(
            detect_install_kind_for_exe(&linux_bin, false, "linux"),
            ("package", false)
        );

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn updater_channel_detection_normalization_and_endpoint_selection() {
        assert_eq!(detect_build_channel("0.2.4"), "stable");
        assert_eq!(detect_build_channel("0.2.5-rc.1"), "stable");
        assert_eq!(detect_build_channel("0.2.5-nightly.20270102.1"), "nightly");
        assert_eq!(detect_build_channel("0.2.5-NIGHTLY.20270102.2"), "nightly");

        assert_eq!(normalize_channel(None, "stable").unwrap(), "stable");
        assert_eq!(normalize_channel(None, "nightly").unwrap(), "nightly");
        assert_eq!(normalize_channel(Some("   "), "nightly").unwrap(), "nightly");
        assert_eq!(normalize_channel(Some("STABLE"), "nightly").unwrap(), "stable");
        assert_eq!(normalize_channel(Some("Nightly"), "stable").unwrap(), "nightly");
        assert!(normalize_channel(Some("beta"), "stable").is_err());
        assert!(normalize_channel(Some("canary"), "nightly").is_err());

        // Endpoint resolution precedence: custom_endpoint > nightly > stable
        let (stable_url, is_custom) = resolve_updater_endpoint("stable", None).unwrap();
        assert_eq!(stable_url.as_str(), DEFAULT_UPDATER_ENDPOINT);
        assert!(!is_custom);

        let (nightly_url, is_custom) = resolve_updater_endpoint("nightly", Some("  ")).unwrap();
        assert_eq!(nightly_url.as_str(), NIGHTLY_UPDATER_ENDPOINT);
        assert_eq!(
            nightly_url.as_str(),
            "https://github.com/g1331/Genmu/releases/download/nightly/latest.json"
        );
        assert!(!is_custom);

        let mirror = "https://mirror.example.org/genmu/nightly/latest.json";
        let (custom_url, is_custom) = resolve_updater_endpoint("nightly", Some(mirror)).unwrap();
        assert_eq!(custom_url.as_str(), mirror);
        assert!(is_custom);

        assert!(resolve_updater_endpoint("stable", Some("http://insecure.example/latest.json")).is_err());
    }

    #[test]
    fn updater_version_comparator_dual_channel_matrix() {
        let stable_024 = Version::parse("0.2.4").unwrap();
        let stable_023 = Version::parse("0.2.3").unwrap();
        let stable_025 = Version::parse("0.2.5").unwrap();
        let nightly_1 = Version::parse("0.2.5-nightly.20270102.1").unwrap();
        let nightly_2 = Version::parse("0.2.5-nightly.20270102.2").unwrap();
        let nightly_next_day = Version::parse("0.2.5-nightly.20270103.1").unwrap();

        // Sanity check SemVer ordering: 0.2.4 < 0.2.5-nightly.20270102.1 < 0.2.5-nightly.20270102.2 < 0.2.5
        assert!(stable_024 < nightly_1);
        assert!(nightly_1 < nightly_2);
        assert!(nightly_2 < nightly_next_day);
        assert!(nightly_next_day < stable_025);

        // 1. Same channel (stable -> stable): strict upgrade only
        assert!(should_accept_update(&stable_024, &stable_025, "stable", "stable", false));
        assert!(!should_accept_update(&stable_024, &stable_024, "stable", "stable", false));
        assert!(!should_accept_update(&stable_024, &stable_023, "stable", "stable", false));

        // 2. Same channel (nightly -> nightly): strict upgrade only
        assert!(should_accept_update(&nightly_1, &nightly_2, "nightly", "nightly", false));
        assert!(should_accept_update(&nightly_2, &nightly_next_day, "nightly", "nightly", false));
        assert!(!should_accept_update(&nightly_2, &nightly_2, "nightly", "nightly", false));
        assert!(!should_accept_update(&nightly_2, &nightly_1, "nightly", "nightly", false));

        // 3. Cross-channel (stable -> nightly): opt-in allowed whenever remote != current
        assert!(should_accept_update(&stable_024, &nightly_1, "stable", "nightly", false));
        assert!(should_accept_update(&stable_025, &nightly_1, "stable", "nightly", false));

        // 4. Cross-channel (nightly -> stable): immediate return to Stable allowed even when remote < current!
        assert!(should_accept_update(&nightly_1, &stable_024, "nightly", "stable", false));
        assert!(should_accept_update(&nightly_1, &stable_025, "nightly", "stable", false));
        assert!(!should_accept_update(&nightly_1, &nightly_1, "nightly", "stable", false));

        // 5. Custom HTTPS mirror endpoint: same channel enforces strict upgrade; explicit cross-channel allows switch
        assert!(should_accept_update(&stable_024, &stable_025, "stable", "stable", true));
        assert!(!should_accept_update(&stable_024, &stable_023, "stable", "stable", true));
        assert!(!should_accept_update(&nightly_2, &nightly_1, "nightly", "nightly", true));
        assert!(should_accept_update(&nightly_1, &stable_024, "nightly", "stable", true));
        assert!(should_accept_update(&stable_024, &nightly_1, "stable", "nightly", true));

        // 6. Target-channel match enforcement (prevents stale mirrors from serving opposite-channel builds)
        // 0.2.4 Stable + target nightly + remote 0.2.3 Stable -> rejected!
        assert!(!should_accept_update(&stable_024, &stable_023, "stable", "nightly", false));
        assert!(!should_accept_update(&stable_024, &stable_023, "stable", "nightly", true));
        // 0.2.4 Stable + target stable + remote 0.2.5-nightly.20270102.1 -> rejected!
        assert!(!should_accept_update(&stable_024, &nightly_1, "stable", "stable", false));
        assert!(!should_accept_update(&stable_024, &nightly_1, "stable", "stable", true));
        // 0.2.5-nightly.20270102.1 + target stable + remote 0.2.5-nightly.20270103.1 -> rejected!
        assert!(!should_accept_update(&nightly_1, &nightly_next_day, "nightly", "stable", false));
        assert!(!should_accept_update(&nightly_1, &nightly_next_day, "nightly", "stable", true));
        // 0.2.5-nightly.20270102.1 + target nightly + remote 0.2.5 Stable -> rejected!
        assert!(!should_accept_update(&nightly_1, &stable_025, "nightly", "nightly", true));
        // 0.2.5-nightly.20270102.1 + target stable + remote 0.2.4 Stable -> allowed!
        assert!(should_accept_update(&nightly_1, &stable_024, "nightly", "stable", false));
        // 0.2.4 Stable + target nightly + remote 0.2.5-nightly.20270102.1 -> allowed!
        assert!(should_accept_update(&stable_024, &nightly_1, "stable", "nightly", false));

        // Channel mismatch diagnostic message mentions remote channel, remote version, and selected channel
        let custom_msg = format_channel_mismatch_error("stable", "0.2.3", "nightly", true);
        assert!(custom_msg.contains("stable"));
        assert!(custom_msg.contains("v0.2.3"));
        assert!(custom_msg.contains("nightly"));
        assert!(custom_msg.contains("custom"));

        let default_msg = format_channel_mismatch_error("nightly", "0.2.5-nightly.20270102.1", "stable", false);
        assert!(default_msg.contains("nightly"));
        assert!(default_msg.contains("v0.2.5-nightly.20270102.1"));
        assert!(default_msg.contains("stable"));
    }
}
