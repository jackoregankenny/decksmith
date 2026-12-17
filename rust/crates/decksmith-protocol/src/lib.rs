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

/// Live Elgato Key Light / Key Light Air telemetry & control snapshot.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct KeyLightReading {
    pub host: String,
    pub on: bool,
    pub brightness: u8,
    pub temperature_kelvin: u16,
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
    GetProfile,
    SaveProfile {
        data: String,
    },
    ConnectMouse {
        #[serde(default, alias = "candidateId")]
        candidate_id: Option<String>,
    },
    SetMouseDpi {
        dpi: u32,
    },
    SetMousePolling {
        hz: u16,
    },
    DisconnectMouse,
    GetBatteryHistory {
        #[serde(alias = "deviceId")]
        device_id: String,
    },
    KeyLightRead {
        host: String,
    },
    KeyLightSet {
        host: String,
        on: bool,
        brightness: u8,
        #[serde(alias = "temperatureKelvin")]
        temperature_kelvin: u16,
    },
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
    Profile {
        data: Option<String>,
    },
    ProfileSaved,
    MouseState {
        mouse: Option<MouseReading>,
        #[serde(default, alias = "batteryHistory")]
        battery_history: Option<BatteryHistorySnapshot>,
    },
    BatteryHistory {
        #[serde(alias = "deviceId")]
        device_id: String,
        history: BatteryHistorySnapshot,
    },
    KeyLightState {
        light: KeyLightReading,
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

    #[test]
    fn ipc_roundtrip_profile_mouse_battery_and_keylight_variants() {
        let requests = vec![
            DaemonRequest::GetProfile,
            DaemonRequest::SaveProfile {
                data: r#"{"pages":[]}"#.into(),
            },
            DaemonRequest::ConnectMouse {
                candidate_id: Some("logitech:c09b".into()),
            },
            DaemonRequest::ConnectMouse { candidate_id: None },
            DaemonRequest::SetMouseDpi { dpi: 1600 },
            DaemonRequest::SetMousePolling { hz: 1000 },
            DaemonRequest::DisconnectMouse,
            DaemonRequest::GetBatteryHistory {
                device_id: "logitech:c09b".into(),
            },
            DaemonRequest::KeyLightRead {
                host: "192.168.1.42".into(),
            },
            DaemonRequest::KeyLightSet {
                host: "192.168.1.42".into(),
                on: true,
                brightness: 65,
                temperature_kelvin: 4500,
            },
        ];

        for req in requests {
            let json = serde_json::to_string(&req).unwrap();
            let parsed: DaemonRequest = serde_json::from_str(&json).unwrap();
            assert_eq!(parsed, req);
        }

        // Verify camelCase field aliases on incoming JSON requests also deserialize.
        let camel_connect: DaemonRequest =
            serde_json::from_str(r#"{"cmd":"connectMouse","candidateId":"razer:00c1"}"#).unwrap();
        assert_eq!(
            camel_connect,
            DaemonRequest::ConnectMouse {
                candidate_id: Some("razer:00c1".into()),
            }
        );

        let light = KeyLightReading {
            host: "192.168.1.42".into(),
            on: true,
            brightness: 72,
            temperature_kelvin: 5200,
        };
        let light_json = serde_json::to_string(&light).unwrap();
        assert!(light_json.contains("\"temperatureKelvin\":5200"));
        assert_eq!(
            serde_json::from_str::<KeyLightReading>(&light_json).unwrap(),
            light
        );

        let history = BatteryHistorySnapshot {
            samples: vec![
                BatterySample {
                    ts: 1_700_000_000,
                    pct: 84,
                    charging: false,
                },
                BatterySample {
                    ts: 1_700_003_600,
                    pct: 80,
                    charging: false,
                },
            ],
            rate_per_hour: Some(-4.0),
            estimated_minutes: Some(1200),
        };

        let mouse = MouseReading {
            id: "logitech:c09b".into(),
            name: "Logitech PRO X SUPERLIGHT 2".into(),
            vendor: "Logitech".into(),
            transport: "Lightspeed Receiver".into(),
            firmware: Some("32.1.14".into()),
            battery: Some(80),
            charging: false,
            dpi: Some(1600),
            min_dpi: 100,
            max_dpi: 32_000,
            dpi_step: 50,
            polling_hz: Some(1000),
            supported_polling_hz: vec![125, 250, 500, 1000, 2000, 4000],
            capabilities: vec!["battery".into(), "dpi".into(), "polling".into()],
        };

        let responses = vec![
            DaemonResponse::Profile {
                data: Some(r#"{"pages":[]}"#.into()),
            },
            DaemonResponse::Profile { data: None },
            DaemonResponse::ProfileSaved,
            DaemonResponse::MouseState {
                mouse: Some(mouse),
                battery_history: Some(history.clone()),
            },
            DaemonResponse::MouseState {
                mouse: None,
                battery_history: None,
            },
            DaemonResponse::BatteryHistory {
                device_id: "logitech:c09b".into(),
                history,
            },
            DaemonResponse::KeyLightState { light },
        ];

        for resp in responses {
            let json = serde_json::to_string(&resp).unwrap();
            let parsed: DaemonResponse = serde_json::from_str(&json).unwrap();
            assert_eq!(parsed, resp);
        }
    }
}
