//! Core daemon state coordinator for `decksmithd`.
//! Owns the hot-reloadable `DeviceCatalogs`, `OverlayManager`, passive desk
//! scanner, and runtime telemetry. Thread-safe and completely decoupled from UI.

use std::path::{Path, PathBuf};
use std::sync::RwLock;
use std::time::Instant;

use decksmith_devices::scan_desk_presence;
use decksmith_protocol::catalog::DeviceCatalogs;
use decksmith_protocol::{DaemonRequest, DaemonResponse, DeskPresence, RuntimeState};
use decksmith_updater::{OverlayManager, UpdaterError, default_runtime_dir};

pub struct DaemonService {
    started_at: Instant,
    state: RwLock<InnerState>,
}

struct InnerState {
    overlay: OverlayManager,
    catalogs: DeviceCatalogs,
    last_desk: DeskPresence,
}

impl DaemonService {
    pub fn new(
        runtime_dir: Option<PathBuf>,
        fallback_ui: PathBuf,
        fallback_devices: PathBuf,
    ) -> Result<Self, UpdaterError> {
        let root = runtime_dir.unwrap_or_else(default_runtime_dir);
        let overlay = OverlayManager::new(root, fallback_ui, fallback_devices)?;
        let resolved = overlay.resolve();
        let catalogs = DeviceCatalogs::load_from_dir(&resolved.devices_dir).unwrap_or_default();
        let last_desk = scan_desk_presence(&catalogs);

        Ok(Self {
            started_at: Instant::now(),
            state: RwLock::new(InnerState {
                overlay,
                catalogs,
                last_desk,
            }),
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
            DaemonRequest::Shutdown => (
                DaemonResponse::Pong {
                    version: env!("CARGO_PKG_VERSION").to_string(),
                },
                true,
            ),
        }
    }
}

/// Discovers bundled `ui` (`dist/` or `wwwroot/`) and `devices/` folders relative
/// to the executable or working directory so `decksmithd` works identically in
/// source checkouts and packaged installs.
pub fn locate_bundled_dirs() -> (PathBuf, PathBuf) {
    let mut roots = Vec::new();
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            roots.push(dir.to_path_buf());
            // When running inside `rust/target/{debug,release}`, walk up to repo root.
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
