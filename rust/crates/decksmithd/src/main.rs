//! `decksmithd` — ultra-low-RAM cross-platform hardware daemon for Decksmith.
//!
//! Runs quietly in the background (~5–10 MB RAM) across Linux, macOS, and
//! Windows, managing passive hardware discovery, HID protocol adapters,
//! hot-reloadable `devices/*.json` catalogs, and A/B hot UI runtime overlays.

mod ipc;
mod service;

use std::path::PathBuf;
use std::process::ExitCode;
use std::sync::Arc;

use decksmith_protocol::{DaemonRequest, default_ipc_endpoint};

use crate::service::{DaemonService, locate_bundled_dirs};

fn main() -> ExitCode {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let endpoint = arg_value(&args, "--endpoint").unwrap_or_else(default_ipc_endpoint);
    let runtime_dir = arg_value(&args, "--runtime-dir").map(PathBuf::from);

    if args.iter().any(|a| a == "--help" || a == "-h") {
        print_usage();
        return ExitCode::SUCCESS;
    }

    if args.iter().any(|a| a == "--scan") {
        let (ui_dir, devices_dir) = locate_bundled_dirs();
        match DaemonService::new(runtime_dir, ui_dir, devices_dir) {
            Ok(svc) => {
                let (resp, _) = svc.handle_request(DaemonRequest::Status);
                println!("{}", serde_json::to_string_pretty(&resp).unwrap());
                return ExitCode::SUCCESS;
            }
            Err(err) => {
                eprintln!("decksmithd: {err}");
                return ExitCode::FAILURE;
            }
        }
    }

    if let Some(cmd) = arg_value(&args, "--client") {
        let req = match cmd.as_str() {
            "ping" => DaemonRequest::Ping,
            "status" => DaemonRequest::Status,
            "scan" => DaemonRequest::ScanDesk,
            "reload" => DaemonRequest::ReloadCatalogs,
            "rollback" => DaemonRequest::RollbackOverlay,
            "shutdown" => DaemonRequest::Shutdown,
            other => {
                eprintln!("decksmithd: unknown client command '{other}'");
                return ExitCode::FAILURE;
            }
        };
        return match ipc::send_request(&endpoint, &req) {
            Ok(resp) => {
                println!("{}", serde_json::to_string_pretty(&resp).unwrap());
                ExitCode::SUCCESS
            }
            Err(err) => {
                eprintln!("decksmithd: IPC request failed ({endpoint}): {err}");
                ExitCode::FAILURE
            }
        };
    }

    if let Some(bundle_path) = arg_value(&args, "--apply-overlay") {
        let Some(expected_sha256) = arg_value(&args, "--sha256") else {
            eprintln!("decksmithd: --apply-overlay requires --sha256 <hex>");
            return ExitCode::FAILURE;
        };
        let version = arg_value(&args, "--version").unwrap_or_else(|| "hot".to_string());
        let req = DaemonRequest::ApplyOverlay {
            bundle_path,
            expected_sha256,
            version,
        };
        return match ipc::send_request(&endpoint, &req) {
            Ok(resp) => {
                println!("{}", serde_json::to_string_pretty(&resp).unwrap());
                ExitCode::SUCCESS
            }
            Err(err) => {
                eprintln!("decksmithd: failed to apply overlay ({endpoint}): {err}");
                ExitCode::FAILURE
            }
        };
    }

    let (ui_dir, devices_dir) = locate_bundled_dirs();
    let svc = match DaemonService::new(runtime_dir, ui_dir, devices_dir) {
        Ok(s) => Arc::new(s),
        Err(err) => {
            eprintln!("decksmithd: failed to initialize runtime overlay: {err}");
            return ExitCode::FAILURE;
        }
    };

    let rt = svc.runtime_state();
    eprintln!(
        "decksmithd v{} listening on {} (slot={}, catalogs: {} razer, {} mirajazz, {} ulanzi, {} pads)",
        rt.daemon_version,
        endpoint,
        rt.active_slot,
        rt.catalog_counts.razer,
        rt.catalog_counts.mirajazz,
        rt.catalog_counts.ulanzi,
        rt.catalog_counts.macropads
    );

    match ipc::run_server(&endpoint, svc) {
        Ok(()) => ExitCode::SUCCESS,
        Err(err) => {
            eprintln!("decksmithd: fatal IPC server error: {err}");
            ExitCode::FAILURE
        }
    }
}

fn arg_value(args: &[String], flag: &str) -> Option<String> {
    args.iter().enumerate().find_map(|(i, a)| {
        if a == flag {
            args.get(i + 1).cloned()
        } else {
            a.strip_prefix(&format!("{flag}=")).map(|v| v.to_string())
        }
    })
}

fn print_usage() {
    println!(
        "decksmithd — Decksmith cross-platform background daemon\n\
         \n\
         USAGE:\n\
           decksmithd [--endpoint <path>] [--runtime-dir <dir>]\n\
           decksmithd --scan\n\
           decksmithd --client <ping|status|scan|reload|rollback|shutdown>\n\
           decksmithd --apply-overlay <bundle.zip> --sha256 <hex> [--version <ver>]"
    );
}
