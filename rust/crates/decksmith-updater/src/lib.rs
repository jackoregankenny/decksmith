//! Zero-restart A/B hot runtime overlay engine for `decksmithd`.
//!
//! Manages atomic, SHA-256-verified updates for UI bundles (`ui/` or `wwwroot/`)
//! and declarative JSON hardware catalogs (`devices/*.json`) with pre-flip
//! validation and single-call rollback.

#![forbid(unsafe_code)]

pub mod runtime;

use std::fs::File;
use std::io::Read;
use std::path::{Path, PathBuf};

use sha2::{Digest, Sha256};

pub use runtime::{ActivePointer, OverlayManager, ResolvedRuntime, UpdaterError};

const HASH_CHUNK_BYTES: usize = 16 * 1024;

/// Returns the platform-standard directory used to store Decksmith's A/B hot
/// runtime overlay slots and `active.json` pointer.
///
/// - Windows: `%LOCALAPPDATA%\Decksmith\runtime`
/// - macOS: `~/Library/Application Support/Decksmith/runtime`
/// - Linux / other Unix: `$XDG_DATA_HOME/decksmith/runtime` or `~/.local/share/decksmith/runtime`
pub fn default_runtime_dir() -> PathBuf {
    #[cfg(target_os = "windows")]
    {
        if let Some(local_app_data) = std::env::var_os("LOCALAPPDATA").filter(|v| !v.is_empty()) {
            return PathBuf::from(local_app_data)
                .join("Decksmith")
                .join("runtime");
        }
        if let Some(profile) = std::env::var_os("USERPROFILE").filter(|v| !v.is_empty()) {
            return PathBuf::from(profile)
                .join("AppData")
                .join("Local")
                .join("Decksmith")
                .join("runtime");
        }
        std::env::temp_dir().join("Decksmith").join("runtime")
    }

    #[cfg(target_os = "macos")]
    {
        if let Some(home) = std::env::var_os("HOME").filter(|v| !v.is_empty()) {
            return PathBuf::from(home)
                .join("Library")
                .join("Application Support")
                .join("Decksmith")
                .join("runtime");
        }
        std::env::temp_dir().join("Decksmith").join("runtime")
    }

    #[cfg(not(any(target_os = "windows", target_os = "macos")))]
    {
        if let Some(xdg_data) = std::env::var_os("XDG_DATA_HOME").filter(|v| !v.is_empty()) {
            return PathBuf::from(xdg_data).join("decksmith").join("runtime");
        }
        if let Some(home) = std::env::var_os("HOME").filter(|v| !v.is_empty()) {
            return PathBuf::from(home)
                .join(".local")
                .join("share")
                .join("decksmith")
                .join("runtime");
        }
        std::env::temp_dir().join("decksmith").join("runtime")
    }
}

/// Computes the lowercase hexadecimal SHA-256 digest of a file by streaming it
/// in 16 KiB chunks.
pub fn sha256_file(path: &Path) -> Result<String, UpdaterError> {
    let mut file = File::open(path)?;
    let mut hasher = Sha256::new();
    let mut buf = [0u8; HASH_CHUNK_BYTES];
    loop {
        let read = file.read(&mut buf)?;
        if read == 0 {
            break;
        }
        hasher.update(&buf[..read]);
    }
    Ok(hex::encode(hasher.finalize()))
}
