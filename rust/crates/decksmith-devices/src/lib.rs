//! Cross-platform hardware discovery and pure wire-protocol codecs for Decksmith.
//!
//! Passive discovery ([`scan_desk_presence`]) enumerates USB/Bluetooth HID metadata
//! via `hidapi` without ever opening device handles, keeping background scans safe
//! alongside vendor utilities and zero-impact on battery life.

#![forbid(unsafe_code)]

pub mod battery_history;
pub mod ch57x;
pub mod hidpp;
pub mod keylight;
pub mod live_deck;
pub mod live_mouse;
pub mod mirajazz;
pub mod razer;
pub mod ulanzi;

use std::collections::HashSet;

use decksmith_protocol::catalog::DeviceCatalogs;
use decksmith_protocol::{DeckSpec, DeskPresence, DetectedMouse};
use serde::{Deserialize, Serialize};
use thiserror::Error;

/// Elgato Systems USB Vendor ID.
pub const ELGATO_VID: u16 = 0x0FD9;
/// Elgato Stream Deck MK.2 USB Product ID.
pub const ELGATO_MK2_PID: u16 = 0x0080;
/// Razer Inc. USB Vendor ID.
pub const RAZER_VID: u16 = 0x1532;
/// Logitech Inc. USB Vendor ID.
pub const LOGITECH_VID: u16 = 0x046D;
/// Logitech HID++ vendor usage page.
pub const LOGITECH_HIDPP_USAGE_PAGE: u16 = 0xFF00;

/// Common device-layer errors returned by protocol builders and scanners.
#[derive(Debug, Error)]
pub enum DeviceError {
    #[error("HID enumeration failed: {0}")]
    Hid(String),
    #[error("invalid protocol argument: {0}")]
    InvalidArgument(String),
    #[error("I/O error: {0}")]
    Io(#[from] std::io::Error),
}

/// Passive metadata snapshot of a single HID interface (never requires opening the device).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct HidDeviceSnapshot {
    pub vid: u16,
    pub pid: u16,
    pub product_string: Option<String>,
    pub serial_number: Option<String>,
    pub usage_page: u16,
    pub interface_number: i32,
}

/// Passively scans connected HID devices against the declarative [`DeviceCatalogs`]
/// without opening any device handles.
///
/// If HID initialization fails on the host OS, returns an empty [`DeskPresence`].
pub fn scan_desk_presence(catalogs: &DeviceCatalogs) -> DeskPresence {
    let Ok(api) = hidapi::HidApi::new() else {
        return DeskPresence::default();
    };

    let snapshots: Vec<HidDeviceSnapshot> = api
        .device_list()
        .map(|info| HidDeviceSnapshot {
            vid: info.vendor_id(),
            pid: info.product_id(),
            product_string: info.product_string().map(str::to_owned),
            serial_number: info.serial_number().map(str::to_owned),
            usage_page: info.usage_page(),
            interface_number: info.interface_number(),
        })
        .collect();

    classify_hid_devices(&snapshots, catalogs)
}

/// Pure classification and deduplication pass over passive HID device snapshots.
pub fn classify_hid_devices(
    devices: &[HidDeviceSnapshot],
    catalogs: &DeviceCatalogs,
) -> DeskPresence {
    let mut decks = Vec::new();
    let mut mice = Vec::new();
    let mut seen_decks: HashSet<(u16, u16, Option<String>)> = HashSet::new();
    let mut seen_mice: HashSet<(u16, u16, Option<String>)> = HashSet::new();

    for dev in devices {
        let _iface = dev.interface_number;
        let serial = normalize_serial(dev.serial_number.as_deref());
        let dedup_key = (dev.vid, dev.pid, serial);

        // 1. Elgato Stream Deck MK.2
        if dev.vid == ELGATO_VID && dev.pid == ELGATO_MK2_PID {
            if seen_decks.insert(dedup_key) {
                decks.push(DeckSpec {
                    id: "elgato:0fd9:0080".to_string(),
                    name: clean_product_name(dev.product_string.as_deref())
                        .unwrap_or_else(|| "Elgato Stream Deck MK.2".to_string()),
                    vendor: "Elgato".to_string(),
                    family: "elgato".to_string(),
                    columns: 5,
                    rows: 3,
                    key_count: 15,
                    key_pixels: 72,
                    dial_count: 0,
                    side_button_count: 0,
                    has_info_strip: false,
                    simulated: false,
                });
            }
            continue;
        }

        // 2. Mirajazz LCD decks (Mirabox / Ajazz / VSDinside / Soomfon / Redragon)
        if let Some(entry) = catalogs.find_mirajazz(dev.vid, dev.pid) {
            if seen_decks.insert(dedup_key) {
                decks.push(DeckSpec {
                    id: format!("mirajazz:{:04x}:{:04x}", dev.vid, dev.pid),
                    name: entry.name.clone(),
                    vendor: entry.vendor.clone(),
                    family: "mirajazz".to_string(),
                    columns: entry.columns,
                    rows: entry.rows,
                    key_count: entry.key_count,
                    key_pixels: entry.key_pixels,
                    dial_count: entry.dial_count,
                    side_button_count: entry.side_button_count,
                    has_info_strip: entry.has_info_strip,
                    simulated: false,
                });
            }
            continue;
        }

        // 3. Ulanzi D200 / D200H / D200X decks
        if let Some(entry) = catalogs.find_ulanzi(dev.vid, dev.pid, dev.product_string.as_deref()) {
            if seen_decks.insert(dedup_key) {
                decks.push(DeckSpec {
                    id: entry.id.clone(),
                    name: entry.name.clone(),
                    vendor: "Ulanzi".to_string(),
                    family: "ulanzi".to_string(),
                    columns: entry.columns,
                    rows: entry.rows,
                    key_count: entry.key_count,
                    key_pixels: entry.key_pixels,
                    dial_count: entry.dial_count,
                    side_button_count: entry.side_button_count,
                    has_info_strip: entry.has_info_strip,
                    simulated: false,
                });
            }
            continue;
        }

        // 4. Programmable macro pads (CH57x / SayoDevice)
        if let Some(entry) = catalogs.find_macropad(dev.vid, dev.pid) {
            if seen_decks.insert(dedup_key) {
                let (columns, rows) = macropad_grid(entry.keys);
                decks.push(DeckSpec {
                    id: format!("{}:{:04x}:{:04x}", entry.protocol, dev.vid, dev.pid),
                    name: entry.name.clone(),
                    vendor: entry.vendor.clone(),
                    family: entry.protocol.clone(),
                    columns,
                    rows,
                    key_count: entry.keys,
                    key_pixels: 0,
                    dial_count: entry.knobs,
                    side_button_count: 0,
                    has_info_strip: false,
                    simulated: false,
                });
            }
            continue;
        }

        // 5. Razer mice
        if dev.vid == RAZER_VID {
            if let Some(entry) = catalogs.find_razer(dev.pid) {
                if seen_mice.insert(dedup_key) {
                    mice.push(DetectedMouse {
                        id: format!("razer:{:04x}", dev.pid),
                        name: entry.name.clone(),
                        vendor: "Razer".to_string(),
                        transport: if entry.wireless {
                            "HyperSpeed / USB".to_string()
                        } else {
                            "USB".to_string()
                        },
                        vid: dev.vid,
                        pid: dev.pid,
                    });
                }
            }
            continue;
        }

        // 6. Logitech mice & wireless receivers
        if dev.vid == LOGITECH_VID {
            if let Some((transport, default_name)) = classify_logitech(dev.pid, dev.usage_page) {
                if seen_mice.insert(dedup_key) {
                    let name = preferred_logitech_name(
                        dev.pid,
                        dev.product_string.as_deref(),
                        default_name,
                    );
                    mice.push(DetectedMouse {
                        id: format!("logitech:{:04x}", dev.pid),
                        name,
                        vendor: "Logitech".to_string(),
                        transport: transport.to_string(),
                        vid: dev.vid,
                        pid: dev.pid,
                    });
                }
            }
        }
    }

    let has_deck = !decks.is_empty();
    DeskPresence {
        has_deck,
        decks,
        mice,
        bluetooth: Vec::new(),
    }
}

fn normalize_serial(serial: Option<&str>) -> Option<String> {
    serial
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_owned)
}

fn clean_product_name(raw: Option<&str>) -> Option<String> {
    let trimmed = raw?.trim();
    if trimmed.is_empty() || trimmed.len() > 64 || trimmed.chars().any(char::is_control) {
        return None;
    }
    Some(trimmed.to_owned())
}

fn macropad_grid(keys: u8) -> (u8, u8) {
    match keys {
        0 => (1, 1),
        1..=4 => (keys, 1),
        6 => (3, 2),
        _ => (4, keys.div_ceil(4)),
    }
}

fn classify_logitech(pid: u16, usage_page: u16) -> Option<(&'static str, &'static str)> {
    match pid {
        // Bolt receiver
        0xC548 => Some(("Bolt Receiver", "Logitech Bolt Receiver")),
        // Lightspeed receivers
        0xC547 | 0xC53F | 0xC545 | 0xC54D => {
            Some(("Lightspeed Receiver", "Logitech Lightspeed Receiver"))
        }
        // Unifying receivers
        0xC52B | 0xC532 => Some(("Unifying Receiver", "Logitech Unifying Receiver")),
        // Known wired / direct USB mice
        0xC095 => Some(("USB", "Logitech G502 X PLUS")),
        0xC098 => Some(("USB", "Logitech G502 X LIGHTSPEED")),
        0xC099 => Some(("USB", "Logitech G502 X")),
        0xC08B => Some(("USB", "Logitech G502 HERO")),
        0xC08D => Some(("USB", "Logitech G502 LIGHTSPEED")),
        0xC088 => Some(("USB", "Logitech PRO Wireless")),
        0xC094 => Some(("USB", "Logitech PRO X SUPERLIGHT")),
        0xC09B => Some(("USB", "Logitech PRO X SUPERLIGHT 2")),
        // Known Bluetooth HID++ mice
        0xB023 => Some(("Bluetooth", "Logitech MX Master 3")),
        0xB034 => Some(("Bluetooth", "Logitech MX Master 3S")),
        0xB028 => Some(("Bluetooth", "Logitech MX Anywhere 3")),
        0xB037 => Some(("Bluetooth", "Logitech MX Anywhere 3S")),
        // Fallback: any other Logitech device exposing HID++ vendor usage page 0xFF00
        _ if usage_page == LOGITECH_HIDPP_USAGE_PAGE => {
            if (pid & 0xFF00) == 0xB000 {
                Some(("Bluetooth", "Logitech Bluetooth Mouse"))
            } else if (pid & 0xFF00) == 0xC500 {
                Some(("Lightspeed Receiver", "Logitech Receiver"))
            } else {
                Some(("USB", "Logitech HID++ Mouse"))
            }
        }
        _ => None,
    }
}

fn preferred_logitech_name(
    pid: u16,
    product_string: Option<&str>,
    default_name: &'static str,
) -> String {
    // Receivers often report generic OS strings like "USB Receiver"; prefer our descriptive label.
    if (pid & 0xFF00) == 0xC500 {
        return default_name.to_string();
    }
    clean_product_name(product_string).unwrap_or_else(|| default_name.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use decksmith_protocol::catalog::{
        MacroPadEntry, MirajazzDeviceEntry, RazerDeviceEntry, UlanziDeviceEntry,
    };

    fn sample_catalogs() -> DeviceCatalogs {
        DeviceCatalogs {
            razer: vec![RazerDeviceEntry {
                pid: 0x00C1,
                name: "Razer Viper V3 Pro (Wireless)".into(),
                transaction_id: 0x1F,
                max_dpi: 35_000,
                wireless: true,
                polling_v2: true,
                polling_rates: vec![125, 250, 500, 1000, 2000, 4000, 8000],
            }],
            mirajazz: vec![MirajazzDeviceEntry {
                vid: 0x0300,
                pid: 0x1001,
                name: "Ajazz AKP03".into(),
                vendor: "Ajazz".into(),
                protocol_version: 2,
                packet_size: 512,
                columns: 3,
                rows: 2,
                key_count: 6,
                key_pixels: 60,
                dial_count: 3,
                side_button_count: 3,
                has_info_strip: false,
                rotation: 90,
            }],
            ulanzi: vec![
                UlanziDeviceEntry {
                    id: "ulanzi-d200".into(),
                    name: "Ulanzi D200".into(),
                    vid: 0x2207,
                    pid: 0x0019,
                    packet_size: 1024,
                    columns: 5,
                    rows: 3,
                    key_count: 14,
                    key_pixels: 196,
                    dial_count: 0,
                    side_button_count: 0,
                    has_info_strip: true,
                },
                UlanziDeviceEntry {
                    id: "ulanzi-d200x".into(),
                    name: "Ulanzi D200X Creative Deck".into(),
                    vid: 0x2207,
                    pid: 0x0019,
                    packet_size: 1024,
                    columns: 5,
                    rows: 3,
                    key_count: 14,
                    key_pixels: 196,
                    dial_count: 3,
                    side_button_count: 2,
                    has_info_strip: true,
                },
            ],
            macropads: vec![MacroPadEntry {
                vid: 0x1189,
                pid: 0x8890,
                name: "CH57x 3-Key + 1 Knob".into(),
                vendor: "WCH / Generic".into(),
                protocol: "ch57x".into(),
                keys: 3,
                knobs: 1,
                layers: 3,
                has_leds: true,
            }],
        }
    }

    #[test]
    fn classifies_and_deduplicates_multi_interface_devices() {
        let catalogs = sample_catalogs();
        let snapshots = vec![
            // Duplicate Elgato MK.2 interfaces
            HidDeviceSnapshot {
                vid: 0x0FD9,
                pid: 0x0080,
                product_string: Some("Stream Deck MK.2".into()),
                serial_number: Some("DL12345".into()),
                usage_page: 0x000C,
                interface_number: 0,
            },
            HidDeviceSnapshot {
                vid: 0x0FD9,
                pid: 0x0080,
                product_string: Some("Stream Deck MK.2".into()),
                serial_number: Some("DL12345".into()),
                usage_page: 0xFF00,
                interface_number: 1,
            },
            // Mirajazz
            HidDeviceSnapshot {
                vid: 0x0300,
                pid: 0x1001,
                product_string: Some("AKP03".into()),
                serial_number: None,
                usage_page: 0xFFA0,
                interface_number: 0,
            },
            // Ulanzi D200X
            HidDeviceSnapshot {
                vid: 0x2207,
                pid: 0x0019,
                product_string: Some("Ulanzi D200X".into()),
                serial_number: None,
                usage_page: 0xFF00,
                interface_number: 0,
            },
            // CH57x macro pad (2 interfaces)
            HidDeviceSnapshot {
                vid: 0x1189,
                pid: 0x8890,
                product_string: None,
                serial_number: None,
                usage_page: 0x0001,
                interface_number: 0,
            },
            HidDeviceSnapshot {
                vid: 0x1189,
                pid: 0x8890,
                product_string: None,
                serial_number: None,
                usage_page: 0xFF00,
                interface_number: 1,
            },
            // Razer mouse (2 interfaces)
            HidDeviceSnapshot {
                vid: 0x1532,
                pid: 0x00C1,
                product_string: Some("Razer Viper V3 Pro".into()),
                serial_number: Some("RZ99".into()),
                usage_page: 0x0001,
                interface_number: 0,
            },
            HidDeviceSnapshot {
                vid: 0x1532,
                pid: 0x00C1,
                product_string: Some("Razer Viper V3 Pro".into()),
                serial_number: Some("RZ99".into()),
                usage_page: 0xFF00,
                interface_number: 2,
            },
            // Logitech Bolt receiver (3 interfaces) + generic HID++ device
            HidDeviceSnapshot {
                vid: 0x046D,
                pid: 0xC548,
                product_string: Some("USB Receiver".into()),
                serial_number: None,
                usage_page: 0x0001,
                interface_number: 0,
            },
            HidDeviceSnapshot {
                vid: 0x046D,
                pid: 0xC548,
                product_string: Some("USB Receiver".into()),
                serial_number: None,
                usage_page: 0xFF00,
                interface_number: 2,
            },
            HidDeviceSnapshot {
                vid: 0x046D,
                pid: 0xC099,
                product_string: None,
                serial_number: Some("G502X".into()),
                usage_page: 0xFF00,
                interface_number: 1,
            },
            // Non-HID++ Logitech webcam/keyboard without vendor page should be ignored
            HidDeviceSnapshot {
                vid: 0x046D,
                pid: 0x082D,
                product_string: Some("HD Pro Webcam C920".into()),
                serial_number: None,
                usage_page: 0x000C,
                interface_number: 0,
            },
        ];

        let presence = classify_hid_devices(&snapshots, &catalogs);
        assert!(presence.has_deck);
        assert_eq!(presence.decks.len(), 4);

        let elgato = &presence.decks[0];
        assert_eq!(elgato.id, "elgato:0fd9:0080");
        assert_eq!(elgato.family, "elgato");
        assert_eq!((elgato.columns, elgato.rows, elgato.key_count, elgato.key_pixels), (5, 3, 15, 72));

        assert_eq!(presence.decks[1].family, "mirajazz");
        assert_eq!(presence.decks[2].family, "ulanzi");
        assert_eq!(presence.decks[2].id, "ulanzi-d200x");
        assert_eq!(presence.decks[3].family, "ch57x");

        assert_eq!(presence.mice.len(), 3);
        assert_eq!(presence.mice[0].vendor, "Razer");
        assert_eq!(presence.mice[0].transport, "HyperSpeed / USB");
        assert_eq!(presence.mice[1].vendor, "Logitech");
        assert_eq!(presence.mice[1].transport, "Bolt Receiver");
        assert_eq!(presence.mice[1].name, "Logitech Bolt Receiver");
        assert_eq!(presence.mice[2].name, "Logitech G502 X");
    }

    #[test]
    fn empty_scan_sets_has_deck_false() {
        let presence = classify_hid_devices(&[], &DeviceCatalogs::default());
        assert!(!presence.has_deck);
        assert!(presence.decks.is_empty());
        assert!(presence.mice.is_empty());
    }
}
