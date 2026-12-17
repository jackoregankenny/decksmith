//! Opt-in live USB HID session for Mirajazz CRT and Ulanzi D200/D200H/D200X decks.
//!
//! Opening a [`LiveDeckSession`] claims the deck's vendor HID interface so callers can
//! wake the display, adjust brightness, upload key imagery, and poll unified [`DeckEvent`]s
//! across Windows, macOS, and Linux.

use std::sync::Mutex;

use decksmith_protocol::catalog::{MirajazzDeviceEntry, UlanziDeviceEntry};
use decksmith_protocol::{DeckEvent, DeckSpec};
use hidapi::{DeviceInfo, HidApi, HidDevice};
use thiserror::Error;

use crate::{mirajazz, ulanzi};

/// Default initial brightness sent when waking a Mirajazz LCD deck.
const INITIAL_MIRAJAZZ_BRIGHTNESS: u8 = 70;
/// Stack read buffer size covering both 512B/1024B Mirajazz and 1024B Ulanzi HID reports (+ 1B report ID).
const READ_BUF_LEN: usize = ulanzi::HID_REPORT_LEN;

/// Errors returned by live deck HID I/O operations.
#[derive(Debug, Error)]
pub enum DeckIoError {
    #[error("HID error: {0}")]
    Hid(String),
    #[error("deck not found: {0}")]
    NotFound(String),
    #[error("invalid deck argument: {0}")]
    InvalidArgument(String),
    #[error("I/O error: {0}")]
    Io(#[from] std::io::Error),
}

/// Protocol dispatch configuration for an active [`LiveDeckSession`].
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum DeckProtocol {
    Mirajazz {
        protocol_version: u8,
        packet_size: usize,
        dial_count: u8,
    },
    Ulanzi,
}

impl DeckProtocol {
    /// Decodes a raw HID input report into a unified [`DeckEvent`].
    pub fn decode_input_report(&self, report: &[u8]) -> Option<DeckEvent> {
        match *self {
            Self::Mirajazz {
                protocol_version,
                dial_count,
                ..
            } => mirajazz::parse_input_report(report, protocol_version, dial_count),
            Self::Ulanzi => ulanzi::parse_input_report(report),
        }
    }

    /// Builds the HID output packet to set display brightness (`0..=100`).
    pub fn build_brightness_packet(&self, percent: u8) -> Vec<u8> {
        match *self {
            Self::Mirajazz { packet_size, .. } => mirajazz::set_brightness(packet_size, percent),
            Self::Ulanzi => ulanzi::set_brightness(percent),
        }
    }

    /// Builds the HID output packet for periodic keep-alive heartbeats.
    pub fn build_keep_alive_packet(&self) -> Vec<u8> {
        match *self {
            Self::Mirajazz { packet_size, .. } => mirajazz::keep_alive(packet_size),
            Self::Ulanzi => ulanzi::keep_alive(),
        }
    }
}

/// Builds a unified [`DeckSpec`] from a catalog [`MirajazzDeviceEntry`].
pub fn spec_from_mirajazz(entry: &MirajazzDeviceEntry) -> DeckSpec {
    DeckSpec {
        id: format!("mirajazz:{:04x}:{:04x}", entry.vid, entry.pid),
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
    }
}

/// Builds a unified [`DeckSpec`] from a catalog [`UlanziDeviceEntry`].
pub fn spec_from_ulanzi(entry: &UlanziDeviceEntry) -> DeckSpec {
    DeckSpec {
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
    }
}

/// An active live HID session to a Mirajazz CRT or Ulanzi D200-series LCD deck.
pub struct LiveDeckSession {
    device: Mutex<HidDevice>,
    protocol: DeckProtocol,
    spec: DeckSpec,
}

impl LiveDeckSession {
    /// Opens the vendor HID interface for a Mirajazz CRT deck, wakes its display,
    /// and sets initial brightness to 70%.
    pub fn connect_mirajazz(entry: &MirajazzDeviceEntry) -> Result<Self, DeckIoError> {
        let packet_size = if entry.packet_size == 0 {
            mirajazz::DEFAULT_PACKET_SIZE
        } else {
            entry.packet_size
        };

        let device = open_vendor_hid(entry.vid, entry.pid, &entry.name)?;

        let wake_pkt = mirajazz::wake(packet_size);
        device
            .write(&wake_pkt)
            .map_err(|e| DeckIoError::Hid(e.to_string()))?;

        let bright_pkt = mirajazz::set_brightness(packet_size, INITIAL_MIRAJAZZ_BRIGHTNESS);
        device
            .write(&bright_pkt)
            .map_err(|e| DeckIoError::Hid(e.to_string()))?;

        Ok(Self {
            device: Mutex::new(device),
            protocol: DeckProtocol::Mirajazz {
                protocol_version: entry.protocol_version,
                packet_size,
                dial_count: entry.dial_count,
            },
            spec: spec_from_mirajazz(entry),
        })
    }

    /// Opens the 1024-byte vendor HID interface for an Ulanzi D200/D200H/D200X deck
    /// and sends an initial keep-alive heartbeat.
    pub fn connect_ulanzi(entry: &UlanziDeviceEntry) -> Result<Self, DeckIoError> {
        let device = open_vendor_hid(entry.vid, entry.pid, &entry.name)?;

        let ka_pkt = ulanzi::keep_alive();
        device
            .write(&ka_pkt)
            .map_err(|e| DeckIoError::Hid(e.to_string()))?;

        Ok(Self {
            device: Mutex::new(device),
            protocol: DeckProtocol::Ulanzi,
            spec: spec_from_ulanzi(entry),
        })
    }

    /// Returns the deck's hardware specification metadata.
    pub fn spec(&self) -> &DeckSpec {
        &self.spec
    }

    /// Returns the active wire protocol configuration.
    pub fn protocol(&self) -> DeckProtocol {
        self.protocol
    }

    /// Sets the deck display backlight brightness (`0..=100`, clamped).
    pub fn set_brightness(&self, percent: u8) -> Result<(), DeckIoError> {
        let pkt = self.protocol.build_brightness_packet(percent);
        let device = self
            .device
            .lock()
            .map_err(|_| DeckIoError::Hid("deck HID mutex poisoned".to_string()))?;
        device
            .write(&pkt)
            .map_err(|e| DeckIoError::Hid(e.to_string()))?;
        Ok(())
    }

    /// Sends a keep-alive heartbeat packet to keep the deck display active.
    pub fn keep_alive(&self) -> Result<(), DeckIoError> {
        let pkt = self.protocol.build_keep_alive_packet();
        let device = self
            .device
            .lock()
            .map_err(|_| DeckIoError::Hid("deck HID mutex poisoned".to_string()))?;
        device
            .write(&pkt)
            .map_err(|e| DeckIoError::Hid(e.to_string()))?;
        Ok(())
    }

    /// Clears all LCD keys on Mirajazz decks (no-op on Ulanzi decks).
    pub fn clear_all(&self) -> Result<(), DeckIoError> {
        if let DeckProtocol::Mirajazz { packet_size, .. } = self.protocol {
            let pkt = mirajazz::clear_all(packet_size);
            let device = self
                .device
                .lock()
                .map_err(|_| DeckIoError::Hid("deck HID mutex poisoned".to_string()))?;
            device
                .write(&pkt)
                .map_err(|e| DeckIoError::Hid(e.to_string()))?;
        }
        Ok(())
    }

    /// Uploads an encoded key icon (`JPEG` for Mirajazz, `PNG` for Ulanzi) to a 0-based key slot.
    pub fn upload_key_image(
        &self,
        key_index: u8,
        image_bytes: &[u8],
    ) -> Result<(), DeckIoError> {
        if key_index >= self.spec.key_count {
            return Err(DeckIoError::InvalidArgument(format!(
                "key_index {key_index} out of range (0..{})",
                self.spec.key_count
            )));
        }
        if image_bytes.is_empty() {
            return Err(DeckIoError::InvalidArgument(
                "image payload cannot be empty".to_string(),
            ));
        }

        let packets = match self.protocol {
            DeckProtocol::Mirajazz { packet_size, .. } => {
                mirajazz::upload_key_image_packets(packet_size, key_index, image_bytes)
            }
            DeckProtocol::Ulanzi => {
                let zip_bytes = ulanzi::build_button_zip(key_index, image_bytes)?;
                ulanzi::frame_command(ulanzi::CMD_SET_BUTTONS, &zip_bytes)
            }
        };

        let device = self
            .device
            .lock()
            .map_err(|_| DeckIoError::Hid("deck HID mutex poisoned".to_string()))?;
        for pkt in &packets {
            device
                .write(pkt)
                .map_err(|e| DeckIoError::Hid(e.to_string()))?;
        }
        Ok(())
    }

    /// Performs a non-blocking (`timeout_ms == 0`) or timed HID read and decodes any
    /// key, dial, dial-press, or side-button report into a unified [`DeckEvent`].
    pub fn poll_event(&self, timeout_ms: i32) -> Result<Option<DeckEvent>, DeckIoError> {
        let mut buf = [0u8; READ_BUF_LEN];
        let device = self
            .device
            .lock()
            .map_err(|_| DeckIoError::Hid("deck HID mutex poisoned".to_string()))?;
        let n = device
            .read_timeout(&mut buf, timeout_ms)
            .map_err(|e| DeckIoError::Hid(e.to_string()))?;
        if n == 0 {
            return Ok(None);
        }
        Ok(self.protocol.decode_input_report(&buf[..n]))
    }
}

fn open_vendor_hid(vid: u16, pid: u16, label: &str) -> Result<HidDevice, DeckIoError> {
    let api = HidApi::new().map_err(|e| DeckIoError::Hid(e.to_string()))?;

    let mut candidates: Vec<&DeviceInfo> = api
        .device_list()
        .filter(|info| info.vendor_id() == vid && info.product_id() == pid)
        .collect();

    if candidates.is_empty() {
        return Err(DeckIoError::NotFound(format!(
            "{label} ({vid:04x}:{pid:04x})"
        )));
    }

    // Prefer vendor-defined usage pages (>= 0xFF00), then interface 0.
    candidates.sort_by_key(|info| vendor_interface_priority(info));

    let mut last_err: Option<String> = None;
    for info in candidates {
        match info.open_device(&api) {
            Ok(device) => return Ok(device),
            Err(err) => last_err = Some(err.to_string()),
        }
    }

    Err(DeckIoError::Hid(last_err.unwrap_or_else(|| {
        format!("unable to open {label} ({vid:04x}:{pid:04x})")
    })))
}

fn vendor_interface_priority(info: &DeviceInfo) -> (u8, i32) {
    let page_rank = if info.usage_page() >= 0xFF00 {
        0
    } else if info.usage_page() == 0 {
        // Linux hidraw often leaves usage_page as 0.
        1
    } else {
        2
    };
    (page_rank, info.interface_number())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample_mirajazz_entry() -> MirajazzDeviceEntry {
        MirajazzDeviceEntry {
            vid: 0x0300,
            pid: 0x1001,
            name: "Ajazz AKP03".into(),
            vendor: "Ajazz".into(),
            protocol_version: 3,
            packet_size: 512,
            columns: 3,
            rows: 2,
            key_count: 6,
            key_pixels: 60,
            dial_count: 3,
            side_button_count: 3,
            has_info_strip: false,
            rotation: 90,
        }
    }

    fn sample_ulanzi_entry() -> UlanziDeviceEntry {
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
        }
    }

    #[test]
    fn builds_deck_specs_from_catalog_entries() {
        let mj = spec_from_mirajazz(&sample_mirajazz_entry());
        assert_eq!(mj.id, "mirajazz:0300:1001");
        assert_eq!(mj.family, "mirajazz");
        assert_eq!(mj.vendor, "Ajazz");
        assert_eq!((mj.columns, mj.rows, mj.key_count, mj.key_pixels), (3, 2, 6, 60));
        assert_eq!((mj.dial_count, mj.side_button_count), (3, 3));
        assert!(!mj.simulated);

        let ul = spec_from_ulanzi(&sample_ulanzi_entry());
        assert_eq!(ul.id, "ulanzi-d200x");
        assert_eq!(ul.family, "ulanzi");
        assert_eq!(ul.vendor, "Ulanzi");
        assert_eq!((ul.columns, ul.rows, ul.key_count, ul.key_pixels), (5, 3, 14, 196));
        assert_eq!((ul.dial_count, ul.side_button_count, ul.has_info_strip), (3, 2, true));
        assert!(!ul.simulated);
    }

    #[test]
    fn routes_mirajazz_and_ulanzi_events_and_control_packets() {
        let mj_proto = DeckProtocol::Mirajazz {
            protocol_version: 3,
            packet_size: 512,
            dial_count: 3,
        };

        let mut mj_report = vec![0x00];
        mj_report.extend_from_slice(mirajazz::ACK_HEADER);
        mj_report.push(0x91); // Dial 0 clockwise
        mj_report.push(0x01);
        assert_eq!(
            mj_proto.decode_input_report(&mj_report),
            Some(DeckEvent::Dial { index: 0, delta: 1 })
        );

        let mj_bright = mj_proto.build_brightness_packet(120);
        assert_eq!(mj_bright.len(), 513);
        assert_eq!(&mj_bright[1..12], b"CRT\0\0LIG\0\0\x64");

        let mj_ka = mj_proto.build_keep_alive_packet();
        assert_eq!(&mj_ka[1..9], b"CRT\0\0HAN");

        let ul_proto = DeckProtocol::Ulanzi;
        let ul_report = ulanzi::frame_command(ulanzi::CMD_INPUT_EVENT, &[17, 2])
            .pop()
            .unwrap();
        assert_eq!(
            ul_proto.decode_input_report(&ul_report),
            Some(DeckEvent::Dial {
                index: 0,
                delta: -1,
            })
        );

        let ul_btn = ulanzi::frame_command(ulanzi::CMD_INPUT_EVENT, &[15, 1])
            .pop()
            .unwrap();
        assert_eq!(
            ul_proto.decode_input_report(&ul_btn),
            Some(DeckEvent::Button {
                index: 0,
                down: true,
            })
        );

        let ul_bright = ul_proto.build_brightness_packet(80);
        assert_eq!(ul_bright.len(), ulanzi::HID_REPORT_LEN);
        assert_eq!(&ul_bright[9..11], b"80");

        let ul_ka = ul_proto.build_keep_alive_packet();
        assert_eq!(ul_ka.len(), ulanzi::HID_REPORT_LEN);
        assert_eq!(&ul_ka[3..5], &ulanzi::CMD_KEEP_ALIVE.to_be_bytes());
    }
}
