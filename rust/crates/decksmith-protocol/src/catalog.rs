//! Declarative JSON device catalog loader shared by `decksmithd` across
//! Windows, Linux, and macOS. Reads the exact `devices/*.json` files in the
//! repository (and hot-swapped runtime overlay directories) without recompiling.

use std::fs;
use std::path::Path;

use serde::{Deserialize, Serialize};
use thiserror::Error;

use crate::CatalogCounts;

#[derive(Debug, Error)]
pub enum CatalogError {
    #[error("failed to read catalog {path}: {source}")]
    Io {
        path: String,
        #[source]
        source: std::io::Error,
    },
    #[error("invalid JSON in catalog {path}: {source}")]
    Json {
        path: String,
        #[source]
        source: serde_json::Error,
    },
    #[error("invalid hex value '{value}' in catalog {path}")]
    Hex { path: String, value: String },
}

pub fn parse_hex_u16(raw: &str, path: &str) -> Result<u16, CatalogError> {
    let trimmed = raw
        .trim()
        .strip_prefix("0x")
        .or_else(|| raw.trim().strip_prefix("0X"))
        .unwrap_or(raw.trim());
    u16::from_str_radix(trimmed, 16).map_err(|_| CatalogError::Hex {
        path: path.to_string(),
        value: raw.to_string(),
    })
}

pub fn parse_hex_u8(raw: &str, path: &str) -> Result<u8, CatalogError> {
    let trimmed = raw
        .trim()
        .strip_prefix("0x")
        .or_else(|| raw.trim().strip_prefix("0X"))
        .unwrap_or(raw.trim());
    u8::from_str_radix(trimmed, 16).map_err(|_| CatalogError::Hex {
        path: path.to_string(),
        value: raw.to_string(),
    })
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RazerDeviceEntry {
    pub pid: u16,
    pub name: String,
    pub transaction_id: u8,
    pub max_dpi: u32,
    pub wireless: bool,
    pub polling_v2: bool,
    pub polling_rates: Vec<u16>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MirajazzDeviceEntry {
    pub vid: u16,
    pub pid: u16,
    pub name: String,
    pub vendor: String,
    pub protocol_version: u8,
    pub packet_size: usize,
    pub columns: u8,
    pub rows: u8,
    pub key_count: u8,
    pub key_pixels: u16,
    pub dial_count: u8,
    pub side_button_count: u8,
    pub has_info_strip: bool,
    pub rotation: u16,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UlanziDeviceEntry {
    pub id: String,
    pub name: String,
    pub vid: u16,
    pub pid: u16,
    pub packet_size: usize,
    pub columns: u8,
    pub rows: u8,
    pub key_count: u8,
    pub key_pixels: u16,
    pub dial_count: u8,
    pub side_button_count: u8,
    pub has_info_strip: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MacroPadEntry {
    pub vid: u16,
    pub pid: u16,
    pub name: String,
    pub vendor: String,
    pub protocol: String,
    pub keys: u8,
    pub knobs: u8,
    pub layers: u8,
    pub has_leds: bool,
}

/// Complete hot-reloadable hardware catalog loaded from `devices/*.json`.
#[derive(Debug, Clone, Default)]
pub struct DeviceCatalogs {
    pub razer: Vec<RazerDeviceEntry>,
    pub mirajazz: Vec<MirajazzDeviceEntry>,
    pub ulanzi: Vec<UlanziDeviceEntry>,
    pub macropads: Vec<MacroPadEntry>,
}

impl DeviceCatalogs {
    pub fn counts(&self) -> CatalogCounts {
        CatalogCounts {
            razer: self.razer.len(),
            mirajazz: self.mirajazz.len(),
            ulanzi: self.ulanzi.len(),
            macropads: self.macropads.len(),
        }
    }

    pub fn load_from_dir(dir: &Path) -> Result<Self, CatalogError> {
        let mut out = Self::default();
        let razer_path = dir.join("razer.json");
        if razer_path.exists() {
            out.razer = load_razer(&razer_path)?;
        }
        let mirajazz_path = dir.join("mirajazz.json");
        if mirajazz_path.exists() {
            out.mirajazz = load_mirajazz(&mirajazz_path)?;
        }
        let ulanzi_path = dir.join("ulanzi.json");
        if ulanzi_path.exists() {
            out.ulanzi = load_ulanzi(&ulanzi_path)?;
        }
        let macropads_path = dir.join("macropads.json");
        if macropads_path.exists() {
            out.macropads = load_macropads(&macropads_path)?;
        }
        Ok(out)
    }

    pub fn find_razer(&self, pid: u16) -> Option<&RazerDeviceEntry> {
        self.razer.iter().find(|d| d.pid == pid)
    }

    pub fn find_mirajazz(&self, vid: u16, pid: u16) -> Option<&MirajazzDeviceEntry> {
        self.mirajazz.iter().find(|d| d.vid == vid && d.pid == pid)
    }

    pub fn find_ulanzi(&self, vid: u16, pid: u16, product_hint: Option<&str>) -> Option<&UlanziDeviceEntry> {
        let matches: Vec<_> = self
            .ulanzi
            .iter()
            .filter(|d| d.vid == vid && d.pid == pid)
            .collect();
        if matches.is_empty() {
            return None;
        }
        if let Some(hint) = product_hint {
            let lower = hint.to_ascii_lowercase();
            if lower.contains("d200x") {
                if let Some(m) = matches.iter().find(|d| d.id == "ulanzi-d200x") {
                    return Some(*m);
                }
            } else if lower.contains("d200h") {
                if let Some(m) = matches.iter().find(|d| d.id == "ulanzi-d200h") {
                    return Some(*m);
                }
            }
        }
        matches
            .iter()
            .find(|d| d.id == "ulanzi-d200x")
            .or_else(|| matches.first())
            .copied()
    }

    pub fn find_macropad(&self, vid: u16, pid: u16) -> Option<&MacroPadEntry> {
        self.macropads.iter().find(|d| d.vid == vid && d.pid == pid)
    }
}

#[derive(Deserialize)]
struct RawRazerFile {
    devices: Vec<RawRazerEntry>,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawRazerEntry {
    pid: String,
    name: String,
    transaction_id: String,
    max_dpi: u32,
    wireless: bool,
    polling_v2: bool,
    polling_rates: Vec<u16>,
}

fn read_json<T: for<'de> Deserialize<'de>>(path: &Path) -> Result<T, CatalogError> {
    let text = fs::read_to_string(path).map_err(|source| CatalogError::Io {
        path: path.display().to_string(),
        source,
    })?;
    serde_json::from_str(&text).map_err(|source| CatalogError::Json {
        path: path.display().to_string(),
        source,
    })
}

fn load_razer(path: &Path) -> Result<Vec<RazerDeviceEntry>, CatalogError> {
    let raw: RawRazerFile = read_json(path)?;
    let p = path.display().to_string();
    raw.devices
        .into_iter()
        .map(|d| {
            Ok(RazerDeviceEntry {
                pid: parse_hex_u16(&d.pid, &p)?,
                name: d.name,
                transaction_id: parse_hex_u8(&d.transaction_id, &p)?,
                max_dpi: d.max_dpi,
                wireless: d.wireless,
                polling_v2: d.polling_v2,
                polling_rates: d.polling_rates,
            })
        })
        .collect()
}

#[derive(Deserialize)]
struct RawMirajazzFile {
    devices: Vec<RawMirajazzEntry>,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawMirajazzEntry {
    vid: String,
    pid: String,
    name: String,
    vendor: String,
    protocol_version: u8,
    packet_size: usize,
    columns: u8,
    rows: u8,
    key_count: u8,
    key_pixels: u16,
    #[serde(default)]
    dial_count: u8,
    #[serde(default)]
    side_button_count: u8,
    #[serde(default)]
    has_info_strip: bool,
    #[serde(default)]
    rotation: u16,
}

fn load_mirajazz(path: &Path) -> Result<Vec<MirajazzDeviceEntry>, CatalogError> {
    let raw: RawMirajazzFile = read_json(path)?;
    let p = path.display().to_string();
    raw.devices
        .into_iter()
        .map(|d| {
            Ok(MirajazzDeviceEntry {
                vid: parse_hex_u16(&d.vid, &p)?,
                pid: parse_hex_u16(&d.pid, &p)?,
                name: d.name,
                vendor: d.vendor,
                protocol_version: d.protocol_version,
                packet_size: d.packet_size,
                columns: d.columns,
                rows: d.rows,
                key_count: d.key_count,
                key_pixels: d.key_pixels,
                dial_count: d.dial_count,
                side_button_count: d.side_button_count,
                has_info_strip: d.has_info_strip,
                rotation: d.rotation,
            })
        })
        .collect()
}

#[derive(Deserialize)]
struct RawUlanziFile {
    devices: Vec<RawUlanziEntry>,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawUlanziEntry {
    id: String,
    name: String,
    vid: String,
    pid: String,
    packet_size: usize,
    columns: u8,
    rows: u8,
    key_count: u8,
    key_pixels: u16,
    #[serde(default)]
    dial_count: u8,
    #[serde(default)]
    side_button_count: u8,
    #[serde(default)]
    has_info_strip: bool,
}

fn load_ulanzi(path: &Path) -> Result<Vec<UlanziDeviceEntry>, CatalogError> {
    let raw: RawUlanziFile = read_json(path)?;
    let p = path.display().to_string();
    raw.devices
        .into_iter()
        .map(|d| {
            Ok(UlanziDeviceEntry {
                id: d.id,
                name: d.name,
                vid: parse_hex_u16(&d.vid, &p)?,
                pid: parse_hex_u16(&d.pid, &p)?,
                packet_size: d.packet_size,
                columns: d.columns,
                rows: d.rows,
                key_count: d.key_count,
                key_pixels: d.key_pixels,
                dial_count: d.dial_count,
                side_button_count: d.side_button_count,
                has_info_strip: d.has_info_strip,
            })
        })
        .collect()
}

#[derive(Deserialize)]
struct RawMacroPadFile {
    devices: Vec<RawMacroPadEntry>,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawMacroPadEntry {
    vid: String,
    pid: String,
    name: String,
    vendor: String,
    protocol: String,
    keys: u8,
    #[serde(default)]
    knobs: u8,
    #[serde(default)]
    layers: u8,
    #[serde(default)]
    has_leds: bool,
}

fn load_macropads(path: &Path) -> Result<Vec<MacroPadEntry>, CatalogError> {
    let raw: RawMacroPadFile = read_json(path)?;
    let p = path.display().to_string();
    raw.devices
        .into_iter()
        .map(|d| {
            Ok(MacroPadEntry {
                vid: parse_hex_u16(&d.vid, &p)?,
                pid: parse_hex_u16(&d.pid, &p)?,
                name: d.name,
                vendor: d.vendor,
                protocol: d.protocol,
                keys: d.keys,
                knobs: d.knobs,
                layers: d.layers,
                has_leds: d.has_leds,
            })
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

    #[test]
    fn loads_all_four_repo_device_catalogs() {
        let repo_devices = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("..")
            .join("..")
            .join("..")
            .join("devices");
        let catalogs = DeviceCatalogs::load_from_dir(&repo_devices).unwrap();
        assert!(catalogs.razer.len() >= 24, "expected >= 24 razer models");
        assert!(catalogs.mirajazz.len() >= 30, "expected >= 30 mirajazz models");
        assert_eq!(catalogs.ulanzi.len(), 3);
        assert!(catalogs.macropads.len() >= 6);

        let viper = catalogs.find_razer(0x00C1).expect("Viper V3 Pro Wireless");
        assert_eq!(viper.max_dpi, 35_000);
        assert_eq!(viper.transaction_id, 0x1F);

        let akp03 = catalogs.find_mirajazz(0x0300, 0x1001).expect("Ajazz AKP03");
        assert_eq!(akp03.dial_count, 3);
        assert_eq!(akp03.key_count, 6);

        let d200x = catalogs
            .find_ulanzi(0x2207, 0x0019, Some("Ulanzi D200X"))
            .expect("Ulanzi D200X");
        assert_eq!(d200x.dial_count, 3);
        assert_eq!(d200x.side_button_count, 2);

        let ch57x = catalogs.find_macropad(0x1189, 0x8890).expect("CH57x 3K+1R");
        assert_eq!(ch57x.keys, 3);
        assert_eq!(ch57x.knobs, 1);
    }
}
