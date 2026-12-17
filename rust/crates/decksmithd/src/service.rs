//! Core daemon state coordinator for `decksmithd`.
//! Owns the hot-reloadable `DeviceCatalogs`, `OverlayManager`, persistent
//! `ProfileStore` & `BatteryHistoryStore`, live on-demand mouse session,
//! local-LAN Key Light client, passive desk scanner, and runtime telemetry.

use std::path::{Path, PathBuf};
use std::sync::{Mutex, RwLock};
use std::time::{Instant, SystemTime, UNIX_EPOCH};

use decksmith_devices::keylight::{self, DEFAULT_PORT, KeyLightState};
use decksmith_devices::live_mouse::LiveMouseSession;
use decksmith_devices::scan_desk_presence;
use decksmith_protocol::catalog::DeviceCatalogs;
use decksmith_protocol::{
    BatterySample, DaemonRequest, DaemonResponse, DeskPresence, KeyLightReading, MouseReading,
    RuntimeState,
};
use decksmith_updater::{OverlayManager, UpdaterError, default_runtime_dir};

use crate::store::{BatteryHistoryStore, ProfileStore, default_data_dir};

pub struct DaemonService {
    started_at: Instant,
    profiles: ProfileStore,
    state: RwLock<InnerState>,
    mouse: Mutex<Option<LiveMouseSession>>,
    battery_store: Mutex<BatteryHistoryStore>,
}

struct InnerState {
    overlay: OverlayManager,
    catalogs: DeviceCatalogs,
    last_desk: DeskPresence,
}

impl DaemonService {
    pub fn new(
        runtime_dir: Option<PathBuf>,
        data_dir: Option<PathBuf>,
        fallback_ui: PathBuf,
        fallback_devices: PathBuf,
    ) -> Result<Self, UpdaterError> {
        let root = runtime_dir.unwrap_or_else(default_runtime_dir);
        let data = data_dir.unwrap_or_else(default_data_dir);
        let overlay = OverlayManager::new(root, fallback_ui, fallback_devices)?;
        let resolved = overlay.resolve();
        let catalogs = DeviceCatalogs::load_from_dir(&resolved.devices_dir).unwrap_or_default();
        let last_desk = scan_desk_presence(&catalogs);

        Ok(Self {
            started_at: Instant::now(),
            profiles: ProfileStore::new(&data),
            state: RwLock::new(InnerState {
                overlay,
                catalogs,
                last_desk,
            }),
            mouse: Mutex::new(None),
            battery_store: Mutex::new(BatteryHistoryStore::new(&data)),
        })
    }

    pub fn runtime_state(&self) -> RuntimeState {
        let guard = self.state.read().expect("daemon state lock poisoned");
        let resolved = guard.overlay.resolve();
        let active = guard.overlay.active();
        RuntimeState {
            daemon_version: env!("CARGO_PKG_VERSION").to_string(),
            active_slot: resolved.slot,
            ui_version: active.version.clone(),
            catalog_version: active.version.clone(),
            ui_dir: resolved.ui_dir.display().to_string(),
            devices_dir: resolved.devices_dir.display().to_string(),
            catalog_counts: guard.catalogs.counts(),
            uptime_secs: self.started_at.elapsed().as_secs(),
        }
    }

    pub fn scan_desk(&self) -> DeskPresence {
        let catalogs = {
            let guard = self.state.read().expect("daemon state lock poisoned");
            guard.catalogs.clone()
        };
        let desk = scan_desk_presence(&catalogs);
        if let Ok(mut guard) = self.state.write() {
            guard.last_desk = desk.clone();
        }
        desk
    }

    /// Quiet periodic tick run by `BackgroundPoller`: polls connected mouse
    /// battery (if an explicit session is open) and persists new samples to
    /// `battery-history.json` even while `decksmith-ui` is closed.
    pub fn poll_background_tick(&self) {
        let reading = {
            let guard = match self.mouse.lock() {
                Ok(g) => g,
                Err(_) => return,
            };
            match guard.as_ref() {
                Some(session) => session.read().ok(),
                None => None,
            }
        };
        if let Some(r) = reading {
            self.record_mouse_battery(&r);
        }
    }

    fn record_mouse_battery(&self, reading: &MouseReading) {
        if let Some(pct) = reading.battery {
            let ts = SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .map(|d| d.as_secs() as i64)
                .unwrap_or(0);
            if let Ok(mut store) = self.battery_store.lock() {
                store.record(
                    &reading.id,
                    BatterySample {
                        ts,
                        pct,
                        charging: reading.charging,
                    },
                );
            }
        }
    }

    fn mouse_response(&self, reading: MouseReading) -> DaemonResponse {
        self.record_mouse_battery(&reading);
        let history = self
            .battery_store
            .lock()
            .ok()
            .map(|s| s.snapshot(&reading.id));
        DaemonResponse::MouseState {
            mouse: Some(reading),
            battery_history: history,
        }
    }

    pub fn handle_request(&self, req: DaemonRequest) -> (DaemonResponse, bool) {
        match req {
            DaemonRequest::Ping => (
                DaemonResponse::Pong {
                    version: env!("CARGO_PKG_VERSION").to_string(),
                },
                false,
            ),
            DaemonRequest::Status => {
                let runtime = self.runtime_state();
                let desk = self.scan_desk();
                (DaemonResponse::Status { runtime, desk }, false)
            }
            DaemonRequest::ScanDesk => {
                let desk = self.scan_desk();
                (DaemonResponse::Desk { desk }, false)
            }
            DaemonRequest::ReloadCatalogs => {
                let mut guard = self.state.write().expect("daemon state lock poisoned");
                let resolved = guard.overlay.resolve();
                match DeviceCatalogs::load_from_dir(&resolved.devices_dir) {
                    Ok(catalogs) => {
                        let counts = catalogs.counts();
                        guard.catalogs = catalogs;
                        (DaemonResponse::CatalogsReloaded { counts }, false)
                    }
                    Err(err) => (
                        DaemonResponse::Error {
                            message: err.to_string(),
                        },
                        false,
                    ),
                }
            }
            DaemonRequest::ApplyOverlay {
                bundle_path,
                expected_sha256,
                version,
            } => {
                let mut guard = self.state.write().expect("daemon state lock poisoned");
                match guard
                    .overlay
                    .apply_zip_bundle(Path::new(&bundle_path), &expected_sha256, &version)
                {
                    Ok(resolved) => {
                        if let Ok(catalogs) = DeviceCatalogs::load_from_dir(&resolved.devices_dir) {
                            guard.catalogs = catalogs;
                        }
                        let active = guard.overlay.active();
                        let runtime = RuntimeState {
                            daemon_version: env!("CARGO_PKG_VERSION").to_string(),
                            active_slot: resolved.slot,
                            ui_version: active.version.clone(),
                            catalog_version: active.version.clone(),
                            ui_dir: resolved.ui_dir.display().to_string(),
                            devices_dir: resolved.devices_dir.display().to_string(),
                            catalog_counts: guard.catalogs.counts(),
                            uptime_secs: self.started_at.elapsed().as_secs(),
                        };
                        (DaemonResponse::HotUpdateApplied { runtime }, false)
                    }
                    Err(err) => (
                        DaemonResponse::Error {
                            message: err.to_string(),
                        },
                        false,
                    ),
                }
            }
            DaemonRequest::RollbackOverlay => {
                let mut guard = self.state.write().expect("daemon state lock poisoned");
                match guard.overlay.rollback() {
                    Ok(resolved) => {
                        if let Ok(catalogs) = DeviceCatalogs::load_from_dir(&resolved.devices_dir) {
                            guard.catalogs = catalogs;
                        }
                        let active = guard.overlay.active();
                        let runtime = RuntimeState {
                            daemon_version: env!("CARGO_PKG_VERSION").to_string(),
                            active_slot: resolved.slot,
                            ui_version: active.version.clone(),
                            catalog_version: active.version.clone(),
                            ui_dir: resolved.ui_dir.display().to_string(),
                            devices_dir: resolved.devices_dir.display().to_string(),
                            catalog_counts: guard.catalogs.counts(),
                            uptime_secs: self.started_at.elapsed().as_secs(),
                        };
                        (DaemonResponse::HotUpdateApplied { runtime }, false)
                    }
                    Err(err) => (
                        DaemonResponse::Error {
                            message: err.to_string(),
                        },
                        false,
                    ),
                }
            }
            DaemonRequest::GetProfile => match self.profiles.load() {
                Ok(data) => (DaemonResponse::Profile { data }, false),
                Err(err) => (
                    DaemonResponse::Error {
                        message: err.to_string(),
                    },
                    false,
                ),
            },
            DaemonRequest::SaveProfile { data } => match self.profiles.save(&data) {
                Ok(()) => (DaemonResponse::ProfileSaved, false),
                Err(err) => (
                    DaemonResponse::Error {
                        message: err.to_string(),
                    },
                    false,
                ),
            },
            DaemonRequest::ConnectMouse { candidate_id } => {
                let catalogs = self
                    .state
                    .read()
                    .expect("daemon state lock poisoned")
                    .catalogs
                    .clone();
                let preferred_pid = candidate_id.as_deref().and_then(parse_candidate_pid);
                let prefer_razer = candidate_id
                    .as_deref()
                    .is_some_and(|c| c.starts_with("razer:"));

                let session_res = if prefer_razer {
                    LiveMouseSession::connect_razer(&catalogs, preferred_pid)
                } else {
                    LiveMouseSession::connect_logitech(preferred_pid)
                        .or_else(|_| LiveMouseSession::connect_razer(&catalogs, preferred_pid))
                };

                match session_res {
                    Ok(session) => match session.read() {
                        Ok(reading) => {
                            if let Ok(mut guard) = self.mouse.lock() {
                                *guard = Some(session);
                            }
                            (self.mouse_response(reading), false)
                        }
                        Err(err) => (
                            DaemonResponse::Error {
                                message: err.to_string(),
                            },
                            false,
                        ),
                    },
                    Err(err) => (
                        DaemonResponse::Error {
                            message: err.to_string(),
                        },
                        false,
                    ),
                }
            }
            DaemonRequest::SetMouseDpi { dpi } => {
                let res = {
                    let guard = self.mouse.lock().expect("mouse lock poisoned");
                    match guard.as_ref() {
                        Some(session) => session.set_dpi(dpi),
                        None => {
                            return (
                                DaemonResponse::Error {
                                    message: "Connect a mouse first.".to_string(),
                                },
                                false,
                            );
                        }
                    }
                };
                match res {
                    Ok(reading) => (self.mouse_response(reading), false),
                    Err(err) => (
                        DaemonResponse::Error {
                            message: err.to_string(),
                        },
                        false,
                    ),
                }
            }
            DaemonRequest::SetMousePolling { hz } => {
                let res = {
                    let guard = self.mouse.lock().expect("mouse lock poisoned");
                    match guard.as_ref() {
                        Some(session) => session.set_polling_hz(hz),
                        None => {
                            return (
                                DaemonResponse::Error {
                                    message: "Connect a mouse first.".to_string(),
                                },
                                false,
                            );
                        }
                    }
                };
                match res {
                    Ok(reading) => (self.mouse_response(reading), false),
                    Err(err) => (
                        DaemonResponse::Error {
                            message: err.to_string(),
                        },
                        false,
                    ),
                }
            }
            DaemonRequest::DisconnectMouse => {
                if let Ok(mut guard) = self.mouse.lock() {
                    *guard = None;
                }
                (
                    DaemonResponse::MouseState {
                        mouse: None,
                        battery_history: None,
                    },
                    false,
                )
            }
            DaemonRequest::GetBatteryHistory { device_id } => {
                let history = self
                    .battery_store
                    .lock()
                    .map(|s| s.snapshot(&device_id))
                    .unwrap_or_default();
                (
                    DaemonResponse::BatteryHistory { device_id, history },
                    false,
                )
            }
            DaemonRequest::KeyLightRead { host } => {
                let (addr, port) = split_host_port(&host);
                match keylight::get_state(addr, port) {
                    Ok(st) => (
                        DaemonResponse::KeyLightState {
                            light: KeyLightReading {
                                host,
                                on: st.on,
                                brightness: st.brightness,
                                temperature_kelvin: st.temperature_kelvin,
                            },
                        },
                        false,
                    ),
                    Err(err) => (
                        DaemonResponse::Error {
                            message: err.to_string(),
                        },
                        false,
                    ),
                }
            }
            DaemonRequest::KeyLightSet {
                host,
                on,
                brightness,
                temperature_kelvin,
            } => {
                let (addr, port) = split_host_port(&host);
                let target = KeyLightState {
                    on,
                    brightness,
                    temperature_kelvin,
                };
                match keylight::set_state(addr, port, target) {
                    Ok(st) => (
                        DaemonResponse::KeyLightState {
                            light: KeyLightReading {
                                host,
                                on: st.on,
                                brightness: st.brightness,
                                temperature_kelvin: st.temperature_kelvin,
                            },
                        },
                        false,
                    ),
                    Err(err) => (
                        DaemonResponse::Error {
                            message: err.to_string(),
                        },
                        false,
                    ),
                }
            }
            DaemonRequest::Shutdown => (
                DaemonResponse::Pong {
                    version: env!("CARGO_PKG_VERSION").to_string(),
                },
                true,
            ),
        }
    }
}

fn parse_candidate_pid(candidate_id: &str) -> Option<u16> {
    let part = candidate_id.split(':').nth(1)?;
    u16::from_str_radix(part.trim_start_matches("0x"), 16).ok()
}

fn split_host_port(raw: &str) -> (&str, u16) {
    if let Some((host, port_str)) = raw.rsplit_once(':') {
        if let Ok(port) = port_str.parse::<u16>() {
            return (host, port);
        }
    }
    (raw, DEFAULT_PORT)
}

/// Discovers bundled `ui` (`dist/` or `wwwroot/`) and `devices/` folders relative
/// to the executable or working directory so `decksmithd` works identically in
/// source checkouts and packaged installs.
pub fn locate_bundled_dirs() -> (PathBuf, PathBuf) {
    let mut roots = Vec::new();
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            roots.push(dir.to_path_buf());
            for ancestor in dir.ancestors().take(5) {
                roots.push(ancestor.to_path_buf());
            }
        }
    }
    if let Ok(cwd) = std::env::current_dir() {
        roots.push(cwd.clone());
        for ancestor in cwd.ancestors().take(4) {
            roots.push(ancestor.to_path_buf());
        }
    }

    let ui_dir = roots
        .iter()
        .flat_map(|r| [r.join("wwwroot"), r.join("dist")])
        .find(|p| p.join("index.html").is_file())
        .unwrap_or_else(|| PathBuf::from("dist"));

    let devices_dir = roots
        .iter()
        .map(|r| r.join("devices"))
        .find(|p| p.is_dir() && p.join("razer.json").is_file())
        .unwrap_or_else(|| PathBuf::from("devices"));

    (ui_dir, devices_dir)
}
