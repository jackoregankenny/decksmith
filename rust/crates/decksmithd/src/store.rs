//! Persistent, crash-safe local storage for user profiles (`pages.json`)
//! and per-device battery history (`battery-history.json`).
//!
//! All writes use temporary files + `sync_all` + atomic rename so a sudden
//! crash or invalid payload can never corrupt existing user data.

use std::collections::BTreeMap;
use std::error::Error;
use std::fmt;
use std::fs::{self, File};
use std::io::{self, Write};
use std::path::{Path, PathBuf};

use decksmith_devices::battery_history::BatteryHistory;
use decksmith_protocol::{BatteryHistorySnapshot, BatterySample};
use serde::{Deserialize, Serialize};

/// Maximum accepted profile JSON payload size (2 MB).
pub const MAX_PROFILE_BYTES: usize = 2_000_000;
/// Maximum number of distinct devices retained in persistent battery history.
pub const MAX_HISTORY_DEVICES: usize = 32;

const PROFILE_FILE: &str = "pages.json";
const PROFILE_TMP_FILE: &str = "pages.json.tmp";
const PROFILE_BAK_FILE: &str = "pages.json.bak";

const BATTERY_HISTORY_FILE: &str = "battery-history.json";
const BATTERY_HISTORY_TMP_FILE: &str = "battery-history.json.tmp";
const MAX_HISTORY_BYTES: u64 = 2_000_000;
const BATTERY_HISTORY_VERSION: u8 = 1;

/// Returns the platform-standard directory used to persist Decksmith profiles
/// and background battery history.
///
/// - Windows: `%LOCALAPPDATA%\Decksmith`
/// - macOS: `~/Library/Application Support/Decksmith`
/// - Linux / Unix: `$XDG_CONFIG_HOME/decksmith` or `~/.config/decksmith`
pub fn default_data_dir() -> PathBuf {
    #[cfg(target_os = "windows")]
    {
        if let Some(local_app_data) = std::env::var_os("LOCALAPPDATA").filter(|v| !v.is_empty()) {
            return PathBuf::from(local_app_data).join("Decksmith");
        }
        if let Some(profile) = std::env::var_os("USERPROFILE").filter(|v| !v.is_empty()) {
            return PathBuf::from(profile)
                .join("AppData")
                .join("Local")
                .join("Decksmith");
        }
        std::env::temp_dir().join("Decksmith")
    }

    #[cfg(target_os = "macos")]
    {
        if let Some(home) = std::env::var_os("HOME").filter(|v| !v.is_empty()) {
            return PathBuf::from(home)
                .join("Library")
                .join("Application Support")
                .join("Decksmith");
        }
        std::env::temp_dir().join("Decksmith")
    }

    #[cfg(not(any(target_os = "windows", target_os = "macos")))]
    {
        if let Some(xdg_config) = std::env::var_os("XDG_CONFIG_HOME").filter(|v| !v.is_empty()) {
            return PathBuf::from(xdg_config).join("decksmith");
        }
        if let Some(home) = std::env::var_os("HOME").filter(|v| !v.is_empty()) {
            return PathBuf::from(home).join(".config").join("decksmith");
        }
        std::env::temp_dir().join("decksmith")
    }
}

/// Errors returned by persistent storage operations.
#[derive(Debug)]
pub enum StoreError {
    PayloadTooLarge { size: usize, max: usize },
    InvalidJson(serde_json::Error),
    Io(io::Error),
}

impl fmt::Display for StoreError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::PayloadTooLarge { size, max } => {
                write!(f, "profile payload too large ({size} bytes; max {max} bytes)")
            }
            Self::InvalidJson(err) => write!(f, "invalid JSON payload: {err}"),
            Self::Io(err) => write!(f, "storage I/O error: {err}"),
        }
    }
}

impl Error for StoreError {
    fn source(&self) -> Option<&(dyn Error + 'static)> {
        match self {
            Self::PayloadTooLarge { .. } => None,
            Self::InvalidJson(err) => Some(err),
            Self::Io(err) => Some(err),
        }
    }
}

impl From<io::Error> for StoreError {
    fn from(err: io::Error) -> Self {
        Self::Io(err)
    }
}

impl From<serde_json::Error> for StoreError {
    fn from(err: serde_json::Error) -> Self {
        Self::InvalidJson(err)
    }
}

/// Atomic, backup-protected store for user deck pages (`pages.json`).
#[derive(Debug, Clone)]
pub struct ProfileStore {
    data_dir: PathBuf,
}

impl ProfileStore {
    /// Creates a profile store rooted at `data_dir`.
    pub fn new(data_dir: impl Into<PathBuf>) -> Self {
        Self {
            data_dir: data_dir.into(),
        }
    }

    /// Reads the saved profile JSON from `pages.json`, returning `Ok(None)` if
    /// no profile has been saved yet.
    pub fn load(&self) -> Result<Option<String>, StoreError> {
        let path = self.data_dir.join(PROFILE_FILE);
        match fs::read_to_string(&path) {
            Ok(data) => Ok(Some(data)),
            Err(err) if err.kind() == io::ErrorKind::NotFound => Ok(None),
            Err(err) => Err(StoreError::Io(err)),
        }
    }

    /// Validates and atomically persists `pages.json`:
    /// `pages.json.tmp` -> backup existing `pages.json` to `pages.json.bak` -> replace `pages.json`.
    ///
    /// Payloads larger than [`MAX_PROFILE_BYTES`] (2 MB) or containing invalid
    /// JSON are rejected before touching disk.
    pub fn save(&self, data: &str) -> Result<(), StoreError> {
        if data.len() > MAX_PROFILE_BYTES {
            return Err(StoreError::PayloadTooLarge {
                size: data.len(),
                max: MAX_PROFILE_BYTES,
            });
        }

        // Validate full JSON syntax without allocating a DOM tree.
        serde_json::from_str::<serde::de::IgnoredAny>(data)?;

        fs::create_dir_all(&self.data_dir)?;

        let target = self.data_dir.join(PROFILE_FILE);
        let tmp = self.data_dir.join(PROFILE_TMP_FILE);
        let backup = self.data_dir.join(PROFILE_BAK_FILE);

        write_and_sync(&tmp, data.as_bytes())?;

        if target.exists() {
            if let Err(err) = fs::copy(&target, &backup) {
                let _ = fs::remove_file(&tmp);
                return Err(StoreError::Io(err));
            }
        }

        if let Err(err) = fs::rename(&tmp, &target) {
            let _ = fs::remove_file(&tmp);
            return Err(StoreError::Io(err));
        }

        Ok(())
    }
}

#[derive(Debug, Serialize, Deserialize)]
struct PersistedBatteryHistory {
    version: u8,
    devices: BTreeMap<String, Vec<BatterySample>>,
}

/// Persistent per-device battery history store (`battery-history.json`).
///
/// Retains up to 256 samples per device (via [`BatteryHistory`] 5-minute / 1%
/// deduplication) across up to [`MAX_HISTORY_DEVICES`] (32) devices, writing
/// atomically to disk only when a new sample is actually accepted.
#[derive(Debug, Clone)]
pub struct BatteryHistoryStore {
    data_dir: PathBuf,
    devices: BTreeMap<String, BatteryHistory>,
}

impl BatteryHistoryStore {
    /// Opens the battery history store in `data_dir`, loading any previously
    /// persisted history if present and valid.
    pub fn new(data_dir: impl Into<PathBuf>) -> Self {
        let data_dir = data_dir.into();
        let devices = load_persisted_history(&data_dir);
        Self { data_dir, devices }
    }

    /// Records a battery sample for `device_id` using [`BatteryHistory`]
    /// deduplication (5-minute interval / >= 1% change / charging state flip)
    /// and 256-sample ring buffer cap.
    ///
    /// Persists `battery-history.json` atomically **only** when a new point is
    /// actually accepted. Returns `true` if the sample was recorded.
    pub fn record(&mut self, device_id: &str, sample: BatterySample) -> bool {
        if device_id.trim().is_empty() || sample.pct > 100 {
            return false;
        }

        if let Some(history) = self.devices.get_mut(device_id) {
            if !history.record(sample.ts, sample.pct, sample.charging) {
                return false;
            }
        } else {
            let mut history = BatteryHistory::new();
            if !history.record(sample.ts, sample.pct, sample.charging) {
                return false;
            }
            if self.devices.len() >= MAX_HISTORY_DEVICES {
                evict_stalest_device(&mut self.devices);
            }
            self.devices.insert(device_id.to_string(), history);
        }

        let _ = self.persist_atomic();
        true
    }

    /// Returns a sparkline-ready [`BatteryHistorySnapshot`] for `device_id`.
    pub fn snapshot(&self, device_id: &str) -> BatteryHistorySnapshot {
        self.devices
            .get(device_id)
            .map(BatteryHistory::snapshot)
            .unwrap_or_default()
    }

    fn persist_atomic(&self) -> io::Result<()> {
        fs::create_dir_all(&self.data_dir)?;

        let mut persisted_devices = BTreeMap::new();
        for (id, history) in &self.devices {
            let samples = history.snapshot().samples;
            if !samples.is_empty() {
                persisted_devices.insert(id.clone(), samples);
            }
        }

        let payload = PersistedBatteryHistory {
            version: BATTERY_HISTORY_VERSION,
            devices: persisted_devices,
        };
        let bytes = serde_json::to_vec(&payload)
            .map_err(|err| io::Error::new(io::ErrorKind::InvalidData, err))?;

        let target = self.data_dir.join(BATTERY_HISTORY_FILE);
        let tmp = self.data_dir.join(BATTERY_HISTORY_TMP_FILE);

        write_and_sync(&tmp, &bytes)?;
        if let Err(err) = fs::rename(&tmp, &target) {
            let _ = fs::remove_file(&tmp);
            return Err(err);
        }

        Ok(())
    }
}

fn load_persisted_history(data_dir: &Path) -> BTreeMap<String, BatteryHistory> {
    let path = data_dir.join(BATTERY_HISTORY_FILE);
    let Ok(meta) = fs::metadata(&path) else {
        return BTreeMap::new();
    };
    if meta.len() > MAX_HISTORY_BYTES {
        return BTreeMap::new();
    }
    let Ok(bytes) = fs::read(&path) else {
        return BTreeMap::new();
    };
    let Ok(persisted) = serde_json::from_slice::<PersistedBatteryHistory>(&bytes) else {
        return BTreeMap::new();
    };
    if persisted.version != BATTERY_HISTORY_VERSION {
        return BTreeMap::new();
    }

    let mut devices = BTreeMap::new();
    for (id, samples) in persisted.devices {
        if id.trim().is_empty() {
            continue;
        }
        let mut history = BatteryHistory::new();
        for sample in samples {
            history.record(sample.ts, sample.pct, sample.charging);
        }
        if !history.is_empty() {
            devices.insert(id, history);
        }
    }

    while devices.len() > MAX_HISTORY_DEVICES {
        evict_stalest_device(&mut devices);
    }

    devices
}

fn evict_stalest_device(devices: &mut BTreeMap<String, BatteryHistory>) {
    let stalest_key = devices
        .iter()
        .min_by_key(|(_, history)| history.latest().map(|s| s.ts).unwrap_or(i64::MIN))
        .map(|(id, _)| id.clone());

    if let Some(key) = stalest_key {
        devices.remove(&key);
    }
}

fn write_and_sync(path: &Path, bytes: &[u8]) -> io::Result<()> {
    let mut file = File::create(path)?;
    file.write_all(bytes)?;
    file.sync_all()?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicU64, Ordering};

    static TEST_DIR_COUNTER: AtomicU64 = AtomicU64::new(0);

    struct TestDir {
        path: PathBuf,
    }

    impl TestDir {
        fn new(label: &str) -> Self {
            let n = TEST_DIR_COUNTER.fetch_add(1, Ordering::Relaxed);
            let path = std::env::temp_dir().join(format!(
                "decksmithd-store-{}-{}-{}",
                std::process::id(),
                n,
                label
            ));
            let _ = fs::remove_dir_all(&path);
            fs::create_dir_all(&path).expect("create temp test dir");
            Self { path }
        }
    }

    impl Drop for TestDir {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.path);
        }
    }

    #[test]
    fn default_data_dir_resolves_platform_folder() {
        let dir = default_data_dir();
        let name = dir
            .file_name()
            .and_then(|n| n.to_str())
            .expect("data dir has leaf name");
        #[cfg(any(target_os = "windows", target_os = "macos"))]
        assert_eq!(name, "Decksmith");
        #[cfg(not(any(target_os = "windows", target_os = "macos")))]
        assert_eq!(name, "decksmith");
    }

    #[test]
    fn profile_store_atomic_save_and_backup() {
        let tmp = TestDir::new("profile-atomic");
        let store = ProfileStore::new(&tmp.path);

        assert_eq!(store.load().unwrap(), None);

        let v1 = r#"{"version":1,"pages":[{"name":"Main"}]}"#;
        store.save(v1).unwrap();
        assert_eq!(store.load().unwrap().as_deref(), Some(v1));
        assert!(!tmp.path.join(PROFILE_TMP_FILE).exists());
        assert!(!tmp.path.join(PROFILE_BAK_FILE).exists());

        let v2 = r#"{"version":2,"pages":[{"name":"Main"},{"name":"Stream"}]}"#;
        store.save(v2).unwrap();
        assert_eq!(store.load().unwrap().as_deref(), Some(v2));
        assert!(!tmp.path.join(PROFILE_TMP_FILE).exists());

        let bak = fs::read_to_string(tmp.path.join(PROFILE_BAK_FILE)).unwrap();
        assert_eq!(bak, v1);
    }

    #[test]
    fn profile_store_rejects_corrupt_json_without_wiping_existing_data() {
        let tmp = TestDir::new("profile-corrupt");
        let store = ProfileStore::new(&tmp.path);

        let good = r#"{"pages":[{"name":"Safe"}]}"#;
        store.save(good).unwrap();

        let err = store.save(r#"{"pages": [broken"#).unwrap_err();
        assert!(matches!(err, StoreError::InvalidJson(_)));

        // Trailing garbage must also be rejected.
        let trailing_err = store.save(r#"{"pages":[]} trailing"#).unwrap_err();
        assert!(matches!(trailing_err, StoreError::InvalidJson(_)));

        // Original profile remains intact and no temp file was left behind.
        assert_eq!(store.load().unwrap().as_deref(), Some(good));
        assert!(!tmp.path.join(PROFILE_TMP_FILE).exists());
    }

    #[test]
    fn profile_store_rejects_payloads_over_2mb_cap() {
        let tmp = TestDir::new("profile-cap");
        let store = ProfileStore::new(&tmp.path);

        let initial = r#"{"pages":[]}"#;
        store.save(initial).unwrap();

        let mut oversized = String::with_capacity(MAX_PROFILE_BYTES + 16);
        oversized.push('"');
        oversized.extend(std::iter::repeat_n('a', MAX_PROFILE_BYTES));
        oversized.push('"');
        assert!(oversized.len() > MAX_PROFILE_BYTES);

        let err = store.save(&oversized).unwrap_err();
        assert!(matches!(
            err,
            StoreError::PayloadTooLarge {
                size,
                max: MAX_PROFILE_BYTES
            } if size == oversized.len()
        ));

        assert_eq!(store.load().unwrap().as_deref(), Some(initial));
    }

    #[test]
    fn battery_history_store_dedups_saves_atomically_and_reloads() {
        let tmp = TestDir::new("battery-roundtrip");
        let history_path = tmp.path.join(BATTERY_HISTORY_FILE);

        {
            let mut store = BatteryHistoryStore::new(&tmp.path);
            assert!(store.snapshot("logitech:c09b").samples.is_empty());

            // Initial sample recorded and written to disk.
            assert!(store.record(
                "logitech:c09b",
                BatterySample {
                    ts: 1_000,
                    pct: 80,
                    charging: false,
                }
            ));
            assert!(history_path.is_file());
            assert!(!tmp.path.join(BATTERY_HISTORY_TMP_FILE).exists());

            // Delete the file to verify a deduplicated sample performs zero disk writes.
            fs::remove_file(&history_path).unwrap();
            assert!(!store.record(
                "logitech:c09b",
                BatterySample {
                    ts: 1_120,
                    pct: 80,
                    charging: false,
                }
            ));
            assert!(!history_path.exists());

            // Percentage drop triggers recording and atomic persistence.
            assert!(store.record(
                "logitech:c09b",
                BatterySample {
                    ts: 2_800,
                    pct: 75,
                    charging: false,
                }
            ));
            assert!(store.record(
                "logitech:c09b",
                BatterySample {
                    ts: 4_600,
                    pct: 70,
                    charging: false,
                }
            ));
            assert!(history_path.is_file());
        }

        // Reload in a fresh store instance and verify samples + rate/ETA survive restart.
        let reloaded = BatteryHistoryStore::new(&tmp.path);
        let snap = reloaded.snapshot("logitech:c09b");
        assert_eq!(snap.samples.len(), 3);
        assert_eq!(snap.samples[0].pct, 80);
        assert_eq!(snap.samples[2].pct, 70);
        assert_eq!(snap.rate_per_hour, Some(-10.0));
        assert_eq!(snap.estimated_minutes, Some(420));
    }

    #[test]
    fn battery_history_store_enforces_32_device_cap() {
        let tmp = TestDir::new("battery-cap");
        let mut store = BatteryHistoryStore::new(&tmp.path);

        for i in 0..(MAX_HISTORY_DEVICES + 5) {
            let id = format!("mouse:{i:02}");
            assert!(store.record(
                &id,
                BatterySample {
                    ts: 1_000 + (i as i64) * 10,
                    pct: 90,
                    charging: false,
                }
            ));
        }

        // The 5 stalest devices (0..5) should have been evicted.
        assert!(store.snapshot("mouse:00").samples.is_empty());
        assert!(store.snapshot("mouse:04").samples.is_empty());
        assert_eq!(store.snapshot("mouse:05").samples.len(), 1);
        assert_eq!(
            store
                .snapshot(&format!("mouse:{:02}", MAX_HISTORY_DEVICES + 4))
                .samples
                .len(),
            1
        );

        let reloaded = BatteryHistoryStore::new(&tmp.path);
        assert!(reloaded.snapshot("mouse:00").samples.is_empty());
        assert_eq!(reloaded.snapshot("mouse:05").samples.len(), 1);
    }
}
