//! A/B slot runtime overlay management, safe ZIP extraction, pre-flip catalog
//! validation, atomic pointer flips, and instant rollback.

use std::fs::{self, File};
use std::io::{self, Read, Write};
use std::path::{Path, PathBuf};

use decksmith_protocol::catalog::DeviceCatalogs;
use serde::{Deserialize, Serialize};
use thiserror::Error;
use zip::ZipArchive;

/// Slot identifier for overlay slot A.
pub const SLOT_A: &str = "slot-a";
/// Slot identifier for overlay slot B.
pub const SLOT_B: &str = "slot-b";
/// Slot identifier representing the bundled/fallback assets shipped with `decksmithd`.
pub const SLOT_BUNDLED: &str = "bundled";

const ACTIVE_POINTER_FILE: &str = "active.json";
const ACTIVE_POINTER_TMP: &str = "active.json.tmp";
const STAGING_DIR_NAME: &str = ".staging";
const MAX_BUNDLE_FILES: usize = 500;
const MAX_ARCHIVE_ENTRIES: usize = 2_000;
const MAX_BUNDLE_BYTES: u64 = 25 * 1024 * 1024;

/// Errors returned by overlay verification, extraction, validation, or rollback.
#[derive(Debug, Error)]
pub enum UpdaterError {
    #[error("I/O error: {0}")]
    Io(#[from] io::Error),
    #[error("JSON serialization error: {0}")]
    Json(#[from] serde_json::Error),
    #[error("ZIP archive error: {0}")]
    Zip(#[from] zip::result::ZipError),
    #[error("bundle SHA-256 mismatch (expected {expected}, got {actual})")]
    ChecksumMismatch { expected: String, actual: String },
    #[error("unsafe or disallowed path inside bundle archive: {0}")]
    UnsafeArchivePath(String),
    #[error("bundle exceeds maximum uncompressed size of 25 MiB")]
    BundleTooLarge,
    #[error("bundle exceeds maximum file limit of 500 files")]
    TooManyFiles,
    #[error("device catalog validation failed: {0}")]
    InvalidCatalog(String),
    #[error("no previous runtime slot available for rollback")]
    NoPreviousSlot,
    #[error("bundle contains neither UI assets (ui/index.html or wwwroot/index.html) nor device catalogs (devices/*.json)")]
    MissingContent,
}

/// Persistent A/B runtime pointer written atomically to `active.json`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ActivePointer {
    /// Currently active slot: `"slot-a"`, `"slot-b"`, or `"bundled"`.
    pub slot: String,
    /// Previously active slot that [`OverlayManager::rollback`] can restore.
    pub previous_slot: Option<String>,
    /// Version identifier of the active overlay (or `"bundled"`).
    pub version: String,
    /// Version identifier of `previous_slot`, if any.
    pub previous_version: Option<String>,
    /// Verified SHA-256 digest of the active bundle ZIP (empty for `"bundled"`).
    pub bundle_sha256: String,
    /// Whether the active slot supplies UI assets (`ui/` or `wwwroot/`).
    pub has_ui: bool,
    /// Whether the active slot supplies declarative device catalogs (`devices/*.json`).
    pub has_devices: bool,
}

impl ActivePointer {
    /// Returns the default pointer representing bundled fallback assets.
    pub fn bundled() -> Self {
        Self {
            slot: SLOT_BUNDLED.to_string(),
            previous_slot: None,
            version: SLOT_BUNDLED.to_string(),
            previous_version: None,
            bundle_sha256: String::new(),
            has_ui: false,
            has_devices: false,
        }
    }
}

/// Effective runtime directories resolved from the active slot and fallbacks.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ResolvedRuntime {
    pub slot: String,
    pub version: String,
    pub ui_dir: PathBuf,
    pub devices_dir: PathBuf,
}

/// Manages A/B hot-swappable UI and device catalog overlays under a runtime root directory.
#[derive(Debug, Clone)]
pub struct OverlayManager {
    root_dir: PathBuf,
    fallback_ui_dir: PathBuf,
    fallback_devices_dir: PathBuf,
    active: ActivePointer,
}

impl OverlayManager {
    /// Creates or loads an overlay manager rooted at `root_dir`.
    ///
    /// If `active.json` already exists inside `root_dir`, it is loaded; otherwise
    /// the manager starts on the `"bundled"` fallback pointer.
    pub fn new(
        root_dir: PathBuf,
        fallback_ui_dir: PathBuf,
        fallback_devices_dir: PathBuf,
    ) -> Result<Self, UpdaterError> {
        fs::create_dir_all(&root_dir)?;

        let pointer_path = root_dir.join(ACTIVE_POINTER_FILE);
        let active = if pointer_path.is_file() {
            let text = fs::read_to_string(&pointer_path)?;
            let loaded: ActivePointer = serde_json::from_str(&text)?;
            if is_valid_active_pointer(&root_dir, &loaded) {
                loaded
            } else {
                ActivePointer::bundled()
            }
        } else {
            ActivePointer::bundled()
        };

        Ok(Self {
            root_dir,
            fallback_ui_dir,
            fallback_devices_dir,
            active,
        })
    }

    /// Returns the currently active overlay pointer metadata.
    pub fn active(&self) -> &ActivePointer {
        &self.active
    }

    /// Resolves the active `ui_dir` and `devices_dir`, falling back to the
    /// bundled directories whenever the active slot does not override them.
    pub fn resolve(&self) -> ResolvedRuntime {
        let mut ui_dir = self.fallback_ui_dir.clone();
        let mut devices_dir = self.fallback_devices_dir.clone();

        if self.active.slot == SLOT_A || self.active.slot == SLOT_B {
            let slot_dir = self.slot_dir(&self.active.slot);
            if self.active.has_ui {
                if let Some(slot_ui) = detect_ui_dir(&slot_dir) {
                    ui_dir = slot_ui;
                }
            }
            if self.active.has_devices {
                let slot_devices = slot_dir.join("devices");
                if slot_devices.is_dir() {
                    devices_dir = slot_devices;
                }
            }
        }

        ResolvedRuntime {
            slot: self.active.slot.clone(),
            version: self.active.version.clone(),
            ui_dir,
            devices_dir,
        }
    }

    /// Verifies, safely extracts, validates, and atomically activates a ZIP overlay bundle.
    ///
    /// Any checksum mismatch, unsafe archive path, size/file-count violation, missing
    /// payload, or invalid catalog JSON aborts before flipping `active.json` and leaves
    /// the currently active slot completely untouched.
    pub fn apply_zip_bundle(
        &mut self,
        bundle_path: &Path,
        expected_sha256: &str,
        version: &str,
    ) -> Result<ResolvedRuntime, UpdaterError> {
        // 1. Verify bundle SHA-256 (constant-time, case-insensitive).
        let actual = crate::sha256_file(bundle_path)?;
        let expected = expected_sha256.trim().to_ascii_lowercase();
        if !constant_time_eq(actual.as_bytes(), expected.as_bytes()) {
            return Err(UpdaterError::ChecksumMismatch { expected, actual });
        }

        // 2. Pick the inactive slot and stage extraction into an isolated directory first
        //    so neither the active slot nor any prior rollback slot is harmed on error.
        let target_slot = if self.active.slot == SLOT_A {
            SLOT_B
        } else {
            SLOT_A
        };
        let target_dir = self.slot_dir(target_slot);
        let staging_dir = self.root_dir.join(STAGING_DIR_NAME);
        if staging_dir.exists() {
            fs::remove_dir_all(&staging_dir)?;
        }
        fs::create_dir_all(&staging_dir)?;
        let mut staging_guard = DirCleanupGuard::new(staging_dir.clone());

        // 3. Extract ZIP safely with strict path, symlink, file-count, and byte limits.
        extract_zip_safely(bundle_path, &staging_dir)?;

        // 4. Require at least UI assets or device catalogs.
        let has_ui = detect_ui_dir(&staging_dir).is_some();
        let staged_devices_dir = staging_dir.join("devices");
        let has_devices = dir_has_json_file(&staged_devices_dir)?;
        if !has_ui && !has_devices {
            return Err(UpdaterError::MissingContent);
        }

        // 5. Pre-flip validation of device catalogs before promoting the slot or flipping active.json.
        if staged_devices_dir.is_dir() {
            validate_devices_dir(&staged_devices_dir)?;
        }

        // Promote validated staging directory into the inactive slot directory.
        if target_dir.exists() {
            fs::remove_dir_all(&target_dir)?;
        }
        fs::rename(&staging_dir, &target_dir)?;
        staging_guard.disarm();

        // 6. Atomically write active.json.tmp and replace active.json.
        let next_pointer = ActivePointer {
            slot: target_slot.to_string(),
            previous_slot: Some(self.active.slot.clone()),
            version: version.to_string(),
            previous_version: Some(self.active.version.clone()),
            bundle_sha256: actual,
            has_ui,
            has_devices,
        };
        write_active_pointer_atomic(&self.root_dir, &next_pointer)?;
        self.active = next_pointer;

        Ok(self.resolve())
    }

    /// Atomically rolls back to `previous_slot` if available on disk (or `"bundled"`).
    pub fn rollback(&mut self) -> Result<ResolvedRuntime, UpdaterError> {
        let prev_slot = self
            .active
            .previous_slot
            .clone()
            .ok_or(UpdaterError::NoPreviousSlot)?;

        let next_pointer = if prev_slot == SLOT_BUNDLED {
            let prev_version = self
                .active
                .previous_version
                .clone()
                .unwrap_or_else(|| SLOT_BUNDLED.to_string());
            ActivePointer {
                slot: SLOT_BUNDLED.to_string(),
                previous_slot: None,
                version: prev_version,
                previous_version: None,
                bundle_sha256: String::new(),
                has_ui: false,
                has_devices: false,
            }
        } else if prev_slot == SLOT_A || prev_slot == SLOT_B {
            let prev_dir = self.slot_dir(&prev_slot);
            if !prev_dir.is_dir() {
                return Err(UpdaterError::NoPreviousSlot);
            }

            let has_ui = detect_ui_dir(&prev_dir).is_some();
            let prev_devices_dir = prev_dir.join("devices");
            let has_devices = dir_has_json_file(&prev_devices_dir)?;
            if !has_ui && !has_devices {
                return Err(UpdaterError::MissingContent);
            }
            if prev_devices_dir.is_dir() {
                validate_devices_dir(&prev_devices_dir)?;
            }

            let prev_version = self
                .active
                .previous_version
                .clone()
                .unwrap_or_else(|| prev_slot.clone());
            ActivePointer {
                slot: prev_slot,
                previous_slot: Some(SLOT_BUNDLED.to_string()),
                version: prev_version,
                previous_version: Some(SLOT_BUNDLED.to_string()),
                bundle_sha256: String::new(),
                has_ui,
                has_devices,
            }
        } else {
            return Err(UpdaterError::NoPreviousSlot);
        };

        write_active_pointer_atomic(&self.root_dir, &next_pointer)?;
        self.active = next_pointer;

        Ok(self.resolve())
    }

    fn slot_dir(&self, slot: &str) -> PathBuf {
        self.root_dir.join(slot)
    }
}

struct DirCleanupGuard {
    path: PathBuf,
    armed: bool,
}

impl DirCleanupGuard {
    fn new(path: PathBuf) -> Self {
        Self { path, armed: true }
    }

    fn disarm(&mut self) {
        self.armed = false;
    }
}

impl Drop for DirCleanupGuard {
    fn drop(&mut self) {
        if self.armed {
            let _ = fs::remove_dir_all(&self.path);
        }
    }
}

fn is_valid_active_pointer(root_dir: &Path, pointer: &ActivePointer) -> bool {
    match pointer.slot.as_str() {
        SLOT_BUNDLED => true,
        SLOT_A | SLOT_B => root_dir.join(&pointer.slot).is_dir(),
        _ => false,
    }
}

fn detect_ui_dir(slot_dir: &Path) -> Option<PathBuf> {
    let ui_dir = slot_dir.join("ui");
    if ui_dir.join("index.html").is_file() {
        return Some(ui_dir);
    }
    let wwwroot_dir = slot_dir.join("wwwroot");
    if wwwroot_dir.join("index.html").is_file() {
        return Some(wwwroot_dir);
    }
    None
}

fn dir_has_json_file(dir: &Path) -> Result<bool, UpdaterError> {
    if !dir.is_dir() {
        return Ok(false);
    }
    for entry in fs::read_dir(dir)? {
        let entry = entry?;
        let path = entry.path();
        if path.is_file() && is_json_path(&path) {
            return Ok(true);
        }
    }
    Ok(false)
}

fn is_json_path(path: &Path) -> bool {
    path.extension()
        .and_then(|ext| ext.to_str())
        .is_some_and(|ext| ext.eq_ignore_ascii_case("json"))
}

fn validate_devices_dir(devices_dir: &Path) -> Result<(), UpdaterError> {
    DeviceCatalogs::load_from_dir(devices_dir)
        .map_err(|err| UpdaterError::InvalidCatalog(err.to_string()))?;

    for entry in fs::read_dir(devices_dir)? {
        let entry = entry?;
        let path = entry.path();
        if path.is_file() && is_json_path(&path) {
            let text = fs::read_to_string(&path)?;
            serde_json::from_str::<serde_json::Value>(&text).map_err(|err| {
                UpdaterError::InvalidCatalog(format!("{}: {err}", path.display()))
            })?;
        }
    }
    Ok(())
}

fn constant_time_eq(a: &[u8], b: &[u8]) -> bool {
    if a.len() != b.len() {
        return false;
    }
    let mut diff = 0u8;
    for (&x, &y) in a.iter().zip(b.iter()) {
        diff |= x ^ y;
    }
    diff == 0
}

fn is_zip_symlink(unix_mode: Option<u32>) -> bool {
    unix_mode.is_some_and(|mode| (mode & 0o170000) == 0o120000)
}

fn validate_archive_path(raw_name: &str, is_dir: bool) -> Result<PathBuf, UpdaterError> {
    if raw_name.is_empty()
        || raw_name.contains('\0')
        || raw_name.starts_with('/')
        || raw_name.starts_with('\\')
        || raw_name.contains(':')
    {
        return Err(UpdaterError::UnsafeArchivePath(raw_name.to_string()));
    }

    let trimmed = if is_dir {
        raw_name
            .strip_suffix('/')
            .or_else(|| raw_name.strip_suffix('\\'))
            .unwrap_or(raw_name)
    } else {
        raw_name
    };

    if trimmed.is_empty() {
        return Err(UpdaterError::UnsafeArchivePath(raw_name.to_string()));
    }

    let segments: Vec<&str> = trimmed.split(['/', '\\']).collect();
    for seg in &segments {
        if seg.is_empty() || *seg == "." || *seg == ".." {
            return Err(UpdaterError::UnsafeArchivePath(raw_name.to_string()));
        }
    }

    let allowed = match segments[0] {
        "ui" | "wwwroot" | "devices" => true,
        "manifest.json" => segments.len() == 1 && !is_dir,
        _ => false,
    };
    if !allowed {
        return Err(UpdaterError::UnsafeArchivePath(raw_name.to_string()));
    }

    let mut rel = PathBuf::new();
    for seg in segments {
        rel.push(seg);
    }
    Ok(rel)
}

fn extract_zip_safely(bundle_path: &Path, dest_dir: &Path) -> Result<(), UpdaterError> {
    let file = File::open(bundle_path)?;
    let mut archive = ZipArchive::new(file)?;

    let entry_count = archive.len();
    if entry_count > MAX_ARCHIVE_ENTRIES {
        return Err(UpdaterError::TooManyFiles);
    }

    let mut file_count: usize = 0;
    let mut total_bytes: u64 = 0;

    for idx in 0..entry_count {
        let entry = archive.by_index(idx)?;
        let raw_name = entry.name().to_string();
        let is_dir = entry.is_dir();
        let unix_mode = entry.unix_mode();
        let declared_size = entry.size();

        if is_zip_symlink(unix_mode) {
            return Err(UpdaterError::UnsafeArchivePath(raw_name));
        }

        let rel_path = validate_archive_path(&raw_name, is_dir)?;
        let out_path = dest_dir.join(&rel_path);
        if !out_path.starts_with(dest_dir) {
            return Err(UpdaterError::UnsafeArchivePath(raw_name));
        }

        if is_dir {
            fs::create_dir_all(&out_path)?;
            continue;
        }

        file_count += 1;
        if file_count > MAX_BUNDLE_FILES {
            return Err(UpdaterError::TooManyFiles);
        }

        if total_bytes.saturating_add(declared_size) > MAX_BUNDLE_BYTES {
            return Err(UpdaterError::BundleTooLarge);
        }

        if let Some(parent) = out_path.parent() {
            fs::create_dir_all(parent)?;
        }

        let mut out_file = File::create(&out_path)?;
        let remaining = MAX_BUNDLE_BYTES.saturating_sub(total_bytes);
        let mut limited = entry.take(remaining.saturating_add(1));
        let copied = io::copy(&mut limited, &mut out_file)?;
        if copied > remaining {
            return Err(UpdaterError::BundleTooLarge);
        }
        total_bytes = total_bytes.saturating_add(copied);
    }

    Ok(())
}

fn write_active_pointer_atomic(
    root_dir: &Path,
    pointer: &ActivePointer,
) -> Result<(), UpdaterError> {
    let tmp_path = root_dir.join(ACTIVE_POINTER_TMP);
    let target_path = root_dir.join(ACTIVE_POINTER_FILE);
    let payload = serde_json::to_vec_pretty(pointer)?;

    {
        let mut tmp_file = File::create(&tmp_path)?;
        tmp_file.write_all(&payload)?;
        tmp_file.sync_all()?;
    }

    replace_file_atomic(&tmp_path, &target_path)?;
    Ok(())
}

fn replace_file_atomic(tmp_path: &Path, target_path: &Path) -> Result<(), io::Error> {
    match fs::rename(tmp_path, target_path) {
        Ok(()) => Ok(()),
        #[cfg(windows)]
        Err(err)
            if target_path.exists()
                && matches!(
                    err.kind(),
                    io::ErrorKind::AlreadyExists | io::ErrorKind::PermissionDenied
                ) =>
        {
            let backup_path = target_path.with_extension("json.bak");
            if backup_path.exists() {
                let _ = fs::remove_file(&backup_path);
            }
            fs::rename(target_path, &backup_path)?;
            if let Err(rename_err) = fs::rename(tmp_path, target_path) {
                let _ = fs::rename(&backup_path, target_path);
                return Err(rename_err);
            }
            let _ = fs::remove_file(&backup_path);
            Ok(())
        }
        Err(err) => Err(err),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicU64, Ordering};
    use std::time::{SystemTime, UNIX_EPOCH};
    use zip::write::SimpleFileOptions;
    use zip::{CompressionMethod, ZipWriter};

    static TEST_COUNTER: AtomicU64 = AtomicU64::new(0);

    struct TestDir {
        path: PathBuf,
    }

    impl TestDir {
        fn new(label: &str) -> Self {
            let n = TEST_COUNTER.fetch_add(1, Ordering::Relaxed);
            let nanos = SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .map(|d| d.as_nanos())
                .unwrap_or(0);
            let path = std::env::temp_dir().join(format!(
                "decksmith-updater-{label}-{}-{n}-{nanos}",
                std::process::id()
            ));
            fs::create_dir_all(&path).expect("create test temp dir");
            Self { path }
        }

        fn path(&self) -> &Path {
            &self.path
        }
    }

    impl Drop for TestDir {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.path);
        }
    }

    fn valid_razer_json(device_name: &str) -> String {
        format!(
            r#"{{
  "devices": [
    {{
      "pid": "0x00C1",
      "name": "{device_name}",
      "transactionId": "0x1F",
      "maxDpi": 35000,
      "wireless": true,
      "pollingV2": true,
      "pollingRates": [125, 500, 1000, 4000, 8000]
    }}
  ]
}}"#
        )
    }

    fn build_zip(path: &Path, entries: &[(&str, &[u8])]) -> String {
        let file = File::create(path).expect("create zip");
        let mut writer = ZipWriter::new(file);
        let options = SimpleFileOptions::default().compression_method(CompressionMethod::Deflated);
        for &(name, bytes) in entries {
            writer.start_file(name, options).expect("start zip entry");
            writer.write_all(bytes).expect("write zip entry");
        }
        writer.finish().expect("finish zip");
        crate::sha256_file(path).expect("hash zip")
    }

    #[test]
    fn clean_fallback_when_no_overlay_exists() {
        let tmp = TestDir::new("fallback");
        let root = tmp.path().join("runtime");
        let fallback_ui = tmp.path().join("bundled-ui");
        let fallback_devices = tmp.path().join("bundled-devices");

        let mgr = OverlayManager::new(root, fallback_ui.clone(), fallback_devices.clone())
            .expect("init manager");

        assert_eq!(mgr.active().slot, SLOT_BUNDLED);
        assert_eq!(mgr.active().version, SLOT_BUNDLED);
        assert_eq!(mgr.active().previous_slot, None);
        assert!(!mgr.active().has_ui);
        assert!(!mgr.active().has_devices);

        let resolved = mgr.resolve();
        assert_eq!(resolved.slot, SLOT_BUNDLED);
        assert_eq!(resolved.version, SLOT_BUNDLED);
        assert_eq!(resolved.ui_dir, fallback_ui);
        assert_eq!(resolved.devices_dir, fallback_devices);
    }

    #[test]
    fn apply_v1_then_v2_then_rollback_to_v1() {
        let tmp = TestDir::new("ab-rollback");
        let root = tmp.path().join("runtime");
        let fallback_ui = tmp.path().join("bundled-ui");
        let fallback_devices = tmp.path().join("bundled-devices");

        let mut mgr = OverlayManager::new(
            root.clone(),
            fallback_ui.clone(),
            fallback_devices.clone(),
        )
        .expect("init manager");

        // Apply v1 -> slot-a
        let v1_zip = tmp.path().join("v1.zip");
        let v1_razer = valid_razer_json("Viper V3 Pro v1");
        let v1_sha = build_zip(
            &v1_zip,
            &[
                ("ui/index.html", b"<h1>Decksmith UI v1</h1>"),
                ("devices/razer.json", v1_razer.as_bytes()),
                ("manifest.json", br#"{"version":"0.2.1"}"#),
            ],
        );

        let r1 = mgr
            .apply_zip_bundle(&v1_zip, &v1_sha.to_uppercase(), "0.2.1")
            .expect("apply v1");
        assert_eq!(r1.slot, SLOT_A);
        assert_eq!(r1.version, "0.2.1");
        assert_eq!(r1.ui_dir, root.join(SLOT_A).join("ui"));
        assert_eq!(r1.devices_dir, root.join(SLOT_A).join("devices"));
        assert_eq!(
            fs::read_to_string(r1.ui_dir.join("index.html")).unwrap(),
            "<h1>Decksmith UI v1</h1>"
        );
        assert_eq!(mgr.active().previous_slot.as_deref(), Some(SLOT_BUNDLED));
        assert_eq!(mgr.active().bundle_sha256, v1_sha);

        // Apply v2 -> slot-b
        let v2_zip = tmp.path().join("v2.zip");
        let v2_razer = valid_razer_json("Viper V3 Pro v2");
        let v2_sha = build_zip(
            &v2_zip,
            &[
                ("ui/index.html", b"<h1>Decksmith UI v2</h1>"),
                ("devices/razer.json", v2_razer.as_bytes()),
            ],
        );

        let r2 = mgr
            .apply_zip_bundle(&v2_zip, &v2_sha, "0.2.2")
            .expect("apply v2");
        assert_eq!(r2.slot, SLOT_B);
        assert_eq!(r2.version, "0.2.2");
        assert_eq!(r2.ui_dir, root.join(SLOT_B).join("ui"));
        assert_eq!(r2.devices_dir, root.join(SLOT_B).join("devices"));
        assert_eq!(mgr.active().previous_slot.as_deref(), Some(SLOT_A));
        assert_eq!(mgr.active().previous_version.as_deref(), Some("0.2.1"));

        // Verify persistence across restarts
        let reloaded = OverlayManager::new(
            root.clone(),
            fallback_ui.clone(),
            fallback_devices.clone(),
        )
        .expect("reload manager");
        assert_eq!(reloaded.active().slot, SLOT_B);
        assert_eq!(reloaded.active().version, "0.2.2");

        // Rollback v2 (slot-b) -> v1 (slot-a)
        let rolled = mgr.rollback().expect("rollback to v1");
        assert_eq!(rolled.slot, SLOT_A);
        assert_eq!(rolled.version, "0.2.1");
        assert_eq!(rolled.ui_dir, root.join(SLOT_A).join("ui"));
        assert_eq!(rolled.devices_dir, root.join(SLOT_A).join("devices"));
        assert_eq!(
            fs::read_to_string(rolled.ui_dir.join("index.html")).unwrap(),
            "<h1>Decksmith UI v1</h1>"
        );
        let catalogs = DeviceCatalogs::load_from_dir(&rolled.devices_dir).unwrap();
        assert_eq!(catalogs.find_razer(0x00C1).unwrap().name, "Viper V3 Pro v1");

        // Second rollback returns to bundled fallback
        let back_to_bundled = mgr.rollback().expect("rollback to bundled");
        assert_eq!(back_to_bundled.slot, SLOT_BUNDLED);
        assert_eq!(back_to_bundled.ui_dir, fallback_ui);
        assert_eq!(back_to_bundled.devices_dir, fallback_devices);

        // Third rollback fails cleanly
        assert!(matches!(mgr.rollback(), Err(UpdaterError::NoPreviousSlot)));
    }

    #[test]
    fn rejects_wrong_sha256_without_touching_active_slot() {
        let tmp = TestDir::new("bad-sha");
        let root = tmp.path().join("runtime");
        let fallback_ui = tmp.path().join("bundled-ui");
        let fallback_devices = tmp.path().join("bundled-devices");

        let mut mgr = OverlayManager::new(root.clone(), fallback_ui, fallback_devices)
            .expect("init manager");

        let v1_zip = tmp.path().join("v1.zip");
        let v1_sha = build_zip(&v1_zip, &[("ui/index.html", b"v1")]);
        mgr.apply_zip_bundle(&v1_zip, &v1_sha, "1.0.0")
            .expect("apply v1");
        let before = mgr.active().clone();

        let v2_zip = tmp.path().join("v2.zip");
        let _v2_sha = build_zip(&v2_zip, &[("ui/index.html", b"v2")]);
        let wrong_sha = "0".repeat(64);

        let err = mgr
            .apply_zip_bundle(&v2_zip, &wrong_sha, "2.0.0")
            .expect_err("must reject wrong checksum");
        assert!(matches!(err, UpdaterError::ChecksumMismatch { .. }));
        assert_eq!(mgr.active(), &before);
        assert!(!root.join(SLOT_B).exists());
    }

    #[test]
    fn rejects_zip_slip_paths() {
        let tmp = TestDir::new("zip-slip");
        let root = tmp.path().join("runtime");
        let fallback_ui = tmp.path().join("bundled-ui");
        let fallback_devices = tmp.path().join("bundled-devices");

        let mut mgr = OverlayManager::new(root.clone(), fallback_ui, fallback_devices)
            .expect("init manager");

        let evil_zip = tmp.path().join("evil.zip");
        let evil_sha = build_zip(
            &evil_zip,
            &[
                ("ui/index.html", b"ok"),
                ("../evil.txt", b"pwned"),
            ],
        );

        let err = mgr
            .apply_zip_bundle(&evil_zip, &evil_sha, "9.9.9")
            .expect_err("must reject zip slip");
        assert!(matches!(err, UpdaterError::UnsafeArchivePath(ref p) if p == "../evil.txt"));
        assert_eq!(mgr.active().slot, SLOT_BUNDLED);
        assert!(!tmp.path().join("evil.txt").exists());
        assert!(!root.join("evil.txt").exists());
    }

    #[test]
    fn rejects_broken_catalog_json_without_flipping_active_pointer() {
        let tmp = TestDir::new("bad-catalog");
        let root = tmp.path().join("runtime");
        let fallback_ui = tmp.path().join("bundled-ui");
        let fallback_devices = tmp.path().join("bundled-devices");

        let mut mgr = OverlayManager::new(root.clone(), fallback_ui, fallback_devices)
            .expect("init manager");

        // Establish a working v1 in slot-a first.
        let v1_zip = tmp.path().join("v1.zip");
        let v1_razer = valid_razer_json("Good Mouse");
        let v1_sha = build_zip(
            &v1_zip,
            &[
                ("ui/index.html", b"good-ui"),
                ("devices/razer.json", v1_razer.as_bytes()),
            ],
        );
        mgr.apply_zip_bundle(&v1_zip, &v1_sha, "1.0.0")
            .expect("apply v1");
        let pointer_before = fs::read_to_string(root.join(ACTIVE_POINTER_FILE)).unwrap();

        // Now try to apply a bundle with broken devices/razer.json.
        let bad_zip = tmp.path().join("bad-catalog.zip");
        let bad_sha = build_zip(
            &bad_zip,
            &[
                ("ui/index.html", b"new-ui"),
                ("devices/razer.json", br#"{ "devices": [ broken json "#),
            ],
        );

        let err = mgr
            .apply_zip_bundle(&bad_zip, &bad_sha, "1.0.1")
            .expect_err("must reject broken catalog");
        assert!(matches!(err, UpdaterError::InvalidCatalog(_)));
        assert_eq!(mgr.active().slot, SLOT_A);
        assert_eq!(mgr.active().version, "1.0.0");
        assert_eq!(
            fs::read_to_string(root.join(ACTIVE_POINTER_FILE)).unwrap(),
            pointer_before
        );
    }

    #[test]
    fn wwwroot_only_bundle_falls_back_for_devices() {
        let tmp = TestDir::new("wwwroot-only");
        let root = tmp.path().join("runtime");
        let fallback_ui = tmp.path().join("bundled-ui");
        let fallback_devices = tmp.path().join("bundled-devices");

        let mut mgr = OverlayManager::new(
            root.clone(),
            fallback_ui,
            fallback_devices.clone(),
        )
        .expect("init manager");

        let zip_path = tmp.path().join("ui-only.zip");
        let sha = build_zip(&zip_path, &[("wwwroot/index.html", b"<h1>wwwroot</h1>")]);

        let resolved = mgr
            .apply_zip_bundle(&zip_path, &sha, "0.3.0")
            .expect("apply wwwroot bundle");
        assert_eq!(resolved.slot, SLOT_A);
        assert_eq!(resolved.ui_dir, root.join(SLOT_A).join("wwwroot"));
        assert_eq!(resolved.devices_dir, fallback_devices);
        assert!(mgr.active().has_ui);
        assert!(!mgr.active().has_devices);
    }

    #[test]
    fn rejects_empty_bundle_and_too_many_files() {
        let tmp = TestDir::new("limits");
        let root = tmp.path().join("runtime");
        let fallback_ui = tmp.path().join("bundled-ui");
        let fallback_devices = tmp.path().join("bundled-devices");

        let mut mgr = OverlayManager::new(root, fallback_ui, fallback_devices)
            .expect("init manager");

        // Manifest-only bundle has neither UI nor devices.
        let empty_zip = tmp.path().join("manifest-only.zip");
        let empty_sha = build_zip(&empty_zip, &[("manifest.json", br#"{"version":"0.1"}"#)]);
        let err = mgr
            .apply_zip_bundle(&empty_zip, &empty_sha, "0.1.0")
            .expect_err("must reject missing content");
        assert!(matches!(err, UpdaterError::MissingContent));

        // Bundle with 501 files exceeds MAX_BUNDLE_FILES.
        let many_zip = tmp.path().join("many.zip");
        let names: Vec<String> = (0..=MAX_BUNDLE_FILES)
            .map(|i| format!("ui/file-{i}.txt"))
            .collect();
        let entries: Vec<(&str, &[u8])> = names.iter().map(|s| (s.as_str(), &b"x"[..])).collect();
        let many_sha = build_zip(&many_zip, &entries);
        let err = mgr
            .apply_zip_bundle(&many_zip, &many_sha, "0.1.1")
            .expect_err("must reject >500 files");
        assert!(matches!(err, UpdaterError::TooManyFiles));
    }
}
