//! Shared cross-platform IPC protocol and declarative JSON catalog types
//! for the Decksmith background daemon (`decksmithd`) and ephemeral UI shells
//! (`decksmith-ui`, CLI, or future GPUI frontend).

pub mod catalog;

use serde::{Deserialize, Serialize};

/// Passive hardware discovery summary for a connected mouse.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DetectedMouse {
    pub id: String,
    pub name: String,
    pub vendor: String,
    pub transport: String,
    pub vid: u16,
    pub pid: u16,
}

/// Passive hardware discovery summary for an LCD deck or programmable macro pad.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DeckSpec {
    pub id: String,
    pub name: String,
    pub vendor: String,
    pub family: String,
    pub columns: u8,
    pub rows: u8,
    pub key_count: u8,
    pub key_pixels: u16,
    #[serde(default)]
    pub dial_count: u8,
    #[serde(default)]
    pub side_button_count: u8,
    #[serde(default)]
    pub has_info_strip: bool,
    #[serde(default)]
    pub simulated: bool,
}

/// Unified hardware event across Elgato, Mirabox/Ajazz, Ulanzi D200/D200X, and CH57x pads.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum DeckEvent {
    Key { index: u8, down: bool },
    Dial { index: u8, delta: i8 },
    DialPress { index: u8, down: bool },
    Button { index: u8, down: bool },
}

/// Bluetooth battery reading (e.g., Windows PnP GATT / Linux UPower / macOS IORegistry).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BluetoothBatteryInfo {
    pub name: String,
    pub battery: u8,
}

/// Passive snapshot of every device detected on the user's desk.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DeskPresence {
    pub has_deck: bool,
    pub decks: Vec<DeckSpec>,
    pub mice: Vec<DetectedMouse>,
    pub bluetooth: Vec<BluetoothBatteryInfo>,
}

/// A single timestamped point in a device's local battery history ring buffer.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BatterySample {
    /// Unix epoch timestamp in seconds.
    pub ts: i64,
    /// Battery percentage (0..=100).
    pub pct: u8,
    pub charging: bool,
}

/// Lightweight battery curve snapshot sent to the UI for inline SVG sparklines.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BatteryHistorySnapshot {
    pub samples: Vec<BatterySample>,
    /// Percentage points per hour (positive while charging, negative while discharging).
    pub rate_per_hour: Option<f64>,
    /// Estimated minutes to full (charging) or empty (discharging).
    pub estimated_minutes: Option<u32>,
}

/// Live mouse telemetry & capability snapshot (shared across Logitech HID++ & Razer HID).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MouseReading {
    pub id: String,
    pub name: String,
    pub vendor: String,
    pub transport: String,
    pub firmware: Option<String>,
    pub battery: Option<u8>,
    pub charging: bool,
    pub dpi: Option<u32>,
    pub min_dpi: u32,
    pub max_dpi: u32,
    pub dpi_step: u32,
    pub polling_hz: Option<u16>,
    pub supported_polling_hz: Vec<u16>,
    pub capabilities: Vec<String>,
}

/// Active hot-swappable runtime overlay versions (UI bundle + `devices/*.json` catalogs).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RuntimeState {
    pub daemon_version: String,
    pub active_slot: String,
    pub ui_version: String,
    pub catalog_version: String,
    pub ui_dir: String,
    pub devices_dir: String,
    pub catalog_counts: CatalogCounts,
    pub uptime_secs: u64,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CatalogCounts {
    pub razer: usize,
    pub mirajazz: usize,
    pub ulanzi: usize,
    pub macropads: usize,
}

/// Client -> `decksmithd` NDJSON IPC requests.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "cmd", rename_all = "camelCase")]
pub enum DaemonRequest {
    Ping,
    Status,
    ScanDesk,
    ReloadCatalogs,
    ApplyOverlay {
        bundle_path: String,
        expected_sha256: String,
        version: String,
    },
    RollbackOverlay,
    Shutdown,
}

/// `decksmithd` -> Client NDJSON IPC responses and push events.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum DaemonResponse {
    Pong {
        version: String,
    },
    Status {
        runtime: RuntimeState,
        desk: DeskPresence,
    },
    Desk {
        desk: DeskPresence,
    },
    CatalogsReloaded {
        counts: CatalogCounts,
    },
    HotUpdateApplied {
        runtime: RuntimeState,
    },
    Error {
        message: String,
    },
}

/// Default local IPC endpoint name (Unix domain socket path on Linux/macOS, Named Pipe on Windows).
pub fn default_ipc_endpoint() -> String {
    #[cfg(windows)]
    {
        r"\\.\pipe\decksmithd-v1".to_string()
    }
    #[cfg(not(windows))]
    {
        if let Ok(xdg) = std::env::var("XDG_RUNTIME_DIR") {
            if !xdg.is_empty() {
                return format!("{xdg}/decksmithd-v1.sock");
            }
        }
        format!(
            "{}/decksmithd-v1.sock",
            std::env::temp_dir().to_string_lossy().trim_end_matches('/')
        )
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ipc_roundtrip_requests_and_responses() {
        let req = DaemonRequest::ApplyOverlay {
            bundle_path: "/tmp/overlay.zip".into(),
            expected_sha256: "deadbeef".into(),
            version: "0.2.1".into(),
        };
        let json = serde_json::to_string(&req).unwrap();
        let parsed: DaemonRequest = serde_json::from_str(&json).unwrap();
        assert_eq!(parsed, req);

        let evt = DeckEvent::Dial {
            index: 1,
            delta: -1,
        };
        let evt_json = serde_json::to_string(&evt).unwrap();
        assert!(evt_json.contains("\"kind\":\"dial\""));
        let parsed_evt: DeckEvent = serde_json::from_str(&evt_json).unwrap();
        assert_eq!(parsed_evt, evt);
    }
}
