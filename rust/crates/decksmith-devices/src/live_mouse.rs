//! Live cross-platform HID I/O for Logitech HID++ 2.0 and Razer USB/HyperSpeed mice.
//!
//! Unlike passive [`crate::scan_desk_presence`], [`LiveMouseSession`] opens a single
//! vendor HID control collection on demand to read live battery, DPI, polling rate,
//! firmware version, and capabilities, and to apply DPI / polling-rate changes.

use std::sync::Mutex;
use std::thread;
use std::time::{Duration, Instant};

use decksmith_protocol::MouseReading;
use decksmith_protocol::catalog::{DeviceCatalogs, RazerDeviceEntry};
use hidapi::{DeviceInfo, HidApi, HidDevice};
use thiserror::Error;

use crate::{LOGITECH_HIDPP_USAGE_PAGE, LOGITECH_VID, RAZER_VID, hidpp, razer};

/// Non-zero HID++ 2.0 software ID so replies are distinct from unsolicited device events (`0`).
const HIDPP_SW_ID: u8 = 0x0A;
/// Ping payload byte echoed by HID++ 2.0 Root Ping (`0x0000` func `0x01`).
const HIDPP_PING_DATA: u8 = 0xAA;
/// HID++ 2.0 error marker in `report[2]`.
const HIDPP20_ERROR_MARKER: u8 = 0xFF;
/// HID++ 1.0 error marker in `report[2]`.
const HIDPP10_ERROR_MARKER: u8 = 0x8F;

const HIDPP_PING_TIMEOUT_MS: u64 = 250;
const HIDPP_CMD_TIMEOUT_MS: u64 = 400;

/// Post-write settle delay required by Razer firmware before `get_feature_report`.
const RAZER_SETTLE_DELAY: Duration = Duration::from_millis(25);
const RAZER_BUSY_RETRY_DELAY: Duration = Duration::from_millis(20);
const RAZER_MAX_RETRIES: usize = 3;

const DEFAULT_MIN_DPI: u32 = 100;
const DEFAULT_MAX_DPI: u32 = 16_000;
const DEFAULT_DPI_STEP: u32 = 50;

/// Errors returned by live mouse HID sessions.
#[derive(Debug, Error)]
pub enum MouseError {
    #[error("HID error: {0}")]
    Hid(String),
    #[error("no matching mouse found")]
    NotFound,
    #[error("device did not respond before timeout")]
    Timeout,
    #[error("unsupported mouse operation: {0}")]
    Unsupported(String),
    #[error("mouse protocol error: {0}")]
    Protocol(String),
}

/// Discovered HID++ 2.0 feature indices for a single Logitech mouse.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct HidppFeatureTable {
    pub device_name: Option<u8>,
    pub firmware: Option<u8>,
    pub unified_battery: Option<u8>,
    pub battery_status: Option<u8>,
    pub battery_voltage: Option<u8>,
    pub adjustable_dpi: Option<u8>,
    pub report_rate: Option<u8>,
    pub extended_report_rate: Option<u8>,
    pub smartshift: Option<u8>,
    pub smartshift_enhanced: Option<u8>,
    pub change_host: Option<u8>,
    pub onboard_profiles: Option<u8>,
}

/// All HID++ 2.0 feature IDs probed during connection discovery.
const DISCOVERY_FEATURES: [u16; 12] = [
    hidpp::FEAT_DEVICE_NAME,
    hidpp::FEAT_FIRMWARE,
    hidpp::FEAT_UNIFIED_BATTERY,
    hidpp::FEAT_BATTERY,
    hidpp::FEAT_VOLTAGE,
    hidpp::FEAT_ADJUSTABLE_DPI,
    hidpp::FEAT_REPORT_RATE,
    hidpp::FEAT_EXTENDED_REPORT_RATE,
    hidpp::FEAT_SMARTSHIFT,
    hidpp::FEAT_SMARTSHIFT_ENHANCED,
    hidpp::FEAT_CHANGE_HOST,
    hidpp::FEAT_ONBOARD_PROFILES,
];

impl HidppFeatureTable {
    /// Records a discovered non-zero HID++ 2.0 feature index for `feature_id`.
    pub fn insert(&mut self, feature_id: u16, index: u8) {
        if index == 0 {
            return;
        }
        match feature_id {
            hidpp::FEAT_DEVICE_NAME => self.device_name = Some(index),
            hidpp::FEAT_FIRMWARE => self.firmware = Some(index),
            hidpp::FEAT_UNIFIED_BATTERY => self.unified_battery = Some(index),
            hidpp::FEAT_BATTERY => self.battery_status = Some(index),
            hidpp::FEAT_VOLTAGE => self.battery_voltage = Some(index),
            hidpp::FEAT_ADJUSTABLE_DPI => self.adjustable_dpi = Some(index),
            hidpp::FEAT_REPORT_RATE => self.report_rate = Some(index),
            hidpp::FEAT_EXTENDED_REPORT_RATE => self.extended_report_rate = Some(index),
            hidpp::FEAT_SMARTSHIFT => self.smartshift = Some(index),
            hidpp::FEAT_SMARTSHIFT_ENHANCED => self.smartshift_enhanced = Some(index),
            hidpp::FEAT_CHANGE_HOST => self.change_host = Some(index),
            hidpp::FEAT_ONBOARD_PROFILES => self.onboard_profiles = Some(index),
            _ => {}
        }
    }

    /// Looks up the discovered feature index for `feature_id`.
    pub fn get(&self, feature_id: u16) -> Option<u8> {
        match feature_id {
            hidpp::FEAT_DEVICE_NAME => self.device_name,
            hidpp::FEAT_FIRMWARE => self.firmware,
            hidpp::FEAT_UNIFIED_BATTERY => self.unified_battery,
            hidpp::FEAT_BATTERY => self.battery_status,
            hidpp::FEAT_VOLTAGE => self.battery_voltage,
            hidpp::FEAT_ADJUSTABLE_DPI => self.adjustable_dpi,
            hidpp::FEAT_REPORT_RATE => self.report_rate,
            hidpp::FEAT_EXTENDED_REPORT_RATE => self.extended_report_rate,
            hidpp::FEAT_SMARTSHIFT => self.smartshift,
            hidpp::FEAT_SMARTSHIFT_ENHANCED => self.smartshift_enhanced,
            hidpp::FEAT_CHANGE_HOST => self.change_host,
            hidpp::FEAT_ONBOARD_PROFILES => self.onboard_profiles,
            _ => None,
        }
    }

    /// Returns normalized capability tokens advertised to the UI.
    pub fn capabilities(&self) -> Vec<String> {
        let mut caps = Vec::with_capacity(8);
        if self.unified_battery.is_some()
            || self.battery_status.is_some()
            || self.battery_voltage.is_some()
        {
            caps.push("battery".to_string());
        }
        if self.adjustable_dpi.is_some() {
            caps.push("dpi".to_string());
        }
        if self.report_rate.is_some() || self.extended_report_rate.is_some() {
            caps.push("polling_rate".to_string());
        }
        if self.extended_report_rate.is_some() {
            caps.push("extended_polling_rate".to_string());
        }
        if self.smartshift.is_some() || self.smartshift_enhanced.is_some() {
            caps.push("smartshift".to_string());
        }
        if self.change_host.is_some() {
            caps.push("change_host".to_string());
        }
        if self.onboard_profiles.is_some() {
            caps.push("onboard_profiles".to_string());
        }
        if self.firmware.is_some() {
            caps.push("firmware".to_string());
        }
        caps
    }
}

/// Decoded DPI range and step granularity from a mouse sensor.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct DpiRange {
    pub min_dpi: u32,
    pub max_dpi: u32,
    pub step: u32,
}

impl Default for DpiRange {
    fn default() -> Self {
        Self {
            min_dpi: DEFAULT_MIN_DPI,
            max_dpi: DEFAULT_MAX_DPI,
            step: DEFAULT_DPI_STEP,
        }
    }
}

/// An active live HID session to a Logitech HID++ 2.0 or Razer mouse.
pub struct LiveMouseSession {
    device: Mutex<HidDevice>,
    backend: MouseBackend,
}

enum MouseBackend {
    Logitech(LogitechState),
    Razer(RazerState),
}

struct LogitechState {
    id: String,
    name: String,
    transport: String,
    dev_idx: u8,
    firmware: Option<String>,
    dpi_range: DpiRange,
    supported_polling_hz: Vec<u16>,
    features: HidppFeatureTable,
}

struct RazerState {
    id: String,
    entry: RazerDeviceEntry,
    transport: String,
}

impl LiveMouseSession {
    /// Connects to a Logitech HID++ 2.0 mouse (direct USB, Bluetooth, or Lightspeed/Bolt/Unifying receiver).
    pub fn connect_logitech(preferred_pid: Option<u16>) -> Result<Self, MouseError> {
        let api = HidApi::new().map_err(|e| MouseError::Hid(e.to_string()))?;

        let mut candidates: Vec<&DeviceInfo> = api
            .device_list()
            .filter(|info| {
                info.vendor_id() == LOGITECH_VID
                    && preferred_pid.is_none_or(|pid| info.product_id() == pid)
                    && is_logitech_hidpp_interface(info)
            })
            .collect();

        if candidates.is_empty() {
            return Err(MouseError::NotFound);
        }

        // Prefer HID++ 2.0 long-report vendor collections (usage 0x0002), then short (0x0001).
        candidates.sort_by_key(|info| logitech_interface_priority(info));

        let mut last_err: Option<MouseError> = None;

        for info in candidates {
            let pid = info.product_id();
            let device = match info.open_device(&api) {
                Ok(dev) => dev,
                Err(err) => {
                    last_err = Some(MouseError::Hid(err.to_string()));
                    continue;
                }
            };

            let indices = logitech_probe_indices(pid);
            let mut active_dev_idx = None;
            for &dev_idx in &indices {
                if hidpp_ping(&device, dev_idx).is_ok() {
                    active_dev_idx = Some(dev_idx);
                    break;
                }
            }

            let Some(dev_idx) = active_dev_idx else {
                last_err = Some(MouseError::Timeout);
                continue;
            };

            let features = discover_hidpp_features(&device, dev_idx);
            let fallback_name = info
                .product_string()
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(str::to_owned)
                .unwrap_or_else(|| format!("Logitech Mouse (0x{pid:04X})"));

            let name = features
                .device_name
                .and_then(|feat_idx| read_hidpp_device_name(&device, dev_idx, feat_idx))
                .unwrap_or(fallback_name);

            let firmware = features
                .firmware
                .and_then(|feat_idx| read_hidpp_firmware(&device, dev_idx, feat_idx));

            let dpi_range = features
                .adjustable_dpi
                .and_then(|feat_idx| read_hidpp_dpi_range(&device, dev_idx, feat_idx))
                .unwrap_or_default();

            let supported_polling_hz = read_hidpp_supported_polling(&device, dev_idx, &features);

            let state = LogitechState {
                id: format!("logitech:{pid:04x}:{dev_idx:02x}"),
                name,
                transport: logitech_transport_label(pid, dev_idx).to_string(),
                dev_idx,
                firmware,
                dpi_range,
                supported_polling_hz,
                features,
            };

            return Ok(Self {
                device: Mutex::new(device),
                backend: MouseBackend::Logitech(state),
            });
        }

        Err(last_err.unwrap_or(MouseError::NotFound))
    }

    /// Connects to a Razer mouse (`0x1532`) matching an entry in `catalogs`.
    pub fn connect_razer(
        catalogs: &DeviceCatalogs,
        preferred_pid: Option<u16>,
    ) -> Result<Self, MouseError> {
        let api = HidApi::new().map_err(|e| MouseError::Hid(e.to_string()))?;

        let mut candidates: Vec<(&DeviceInfo, &RazerDeviceEntry)> = api
            .device_list()
            .filter(|info| {
                info.vendor_id() == RAZER_VID
                    && preferred_pid.is_none_or(|pid| info.product_id() == pid)
            })
            .filter_map(|info| {
                catalogs
                    .find_razer(info.product_id())
                    .map(|entry| (info, entry))
            })
            .collect();

        if candidates.is_empty() {
            return Err(MouseError::NotFound);
        }

        // OpenRazer control reports live on interface 0; fall back to any openable collection.
        candidates.sort_by_key(|(info, _)| razer_interface_priority(info));

        let mut last_err: Option<MouseError> = None;

        for (info, entry) in candidates {
            let device = match info.open_device(&api) {
                Ok(dev) => dev,
                Err(err) => {
                    last_err = Some(MouseError::Hid(err.to_string()));
                    continue;
                }
            };

            let state = RazerState {
                id: format!("razer:{:04x}", entry.pid),
                entry: entry.clone(),
                transport: if entry.wireless {
                    "HyperSpeed / USB".to_string()
                } else {
                    "USB".to_string()
                },
            };

            return Ok(Self {
                device: Mutex::new(device),
                backend: MouseBackend::Razer(state),
            });
        }

        Err(last_err.unwrap_or(MouseError::NotFound))
    }

    /// Reads a fresh telemetry snapshot from the connected mouse.
    pub fn read(&self) -> Result<MouseReading, MouseError> {
        let device = self
            .device
            .lock()
            .map_err(|_| MouseError::Hid("HID device mutex poisoned".to_string()))?;

        match &self.backend {
            MouseBackend::Logitech(state) => Ok(read_logitech_snapshot(&device, state)),
            MouseBackend::Razer(state) => Ok(read_razer_snapshot(&device, state)),
        }
    }

    /// Sets the mouse DPI (clamped and snapped to the device's supported range/step)
    /// and returns a refreshed [`MouseReading`].
    pub fn set_dpi(&self, dpi: u32) -> Result<MouseReading, MouseError> {
        let device = self
            .device
            .lock()
            .map_err(|_| MouseError::Hid("HID device mutex poisoned".to_string()))?;

        match &self.backend {
            MouseBackend::Logitech(state) => {
                let Some(feat_idx) = state.features.adjustable_dpi else {
                    return Err(MouseError::Unsupported(
                        "device does not expose HID++ 0x2201 Adjustable DPI".to_string(),
                    ));
                };
                let target = clamp_and_snap_dpi(
                    dpi,
                    state.dpi_range.min_dpi,
                    state.dpi_range.max_dpi,
                    state.dpi_range.step,
                );
                let target_u16 = u16::try_from(target).unwrap_or(u16::MAX);
                let [hi, lo] = target_u16.to_be_bytes();
                hidpp_request(
                    &device,
                    state.dev_idx,
                    feat_idx,
                    0x03,
                    &[0x00, hi, lo],
                    HIDPP_CMD_TIMEOUT_MS,
                )?;
                Ok(read_logitech_snapshot(&device, state))
            }
            MouseBackend::Razer(state) => {
                let target = clamp_and_snap_dpi(dpi, 50, state.entry.max_dpi, 50);
                let target_u16 = u16::try_from(target).unwrap_or(u16::MAX);
                let req = razer::build_set_dpi_report(
                    state.entry.transaction_id,
                    target_u16,
                    target_u16,
                );
                let resp = razer_exchange(&device, &req)?;
                if !razer::verify_response(&resp, razer::CLASS_DPI, razer::CMD_SET_DPI_XY) {
                    return Err(MouseError::Protocol(format!(
                        "Razer set_dpi rejected (status=0x{:02X})",
                        resp[0]
                    )));
                }
                Ok(read_razer_snapshot(&device, state))
            }
        }
    }

    /// Sets the mouse USB/wireless polling rate in Hz and returns a refreshed [`MouseReading`].
    pub fn set_polling_hz(&self, hz: u16) -> Result<MouseReading, MouseError> {
        let device = self
            .device
            .lock()
            .map_err(|_| MouseError::Hid("HID device mutex poisoned".to_string()))?;

        match &self.backend {
            MouseBackend::Logitech(state) => {
                if !state.supported_polling_hz.is_empty()
                    && !state.supported_polling_hz.contains(&hz)
                {
                    return Err(MouseError::Unsupported(format!(
                        "{hz} Hz is not supported by {}",
                        state.name
                    )));
                }

                if let Some(feat_idx) = state.features.extended_report_rate {
                    let rate_idx = encode_extended_report_rate_8061(hz).ok_or_else(|| {
                        MouseError::Unsupported(format!(
                            "unsupported extended polling rate {hz} Hz"
                        ))
                    })?;
                    hidpp_request(
                        &device,
                        state.dev_idx,
                        feat_idx,
                        0x03,
                        &[rate_idx],
                        HIDPP_CMD_TIMEOUT_MS,
                    )?;
                } else if let Some(feat_idx) = state.features.report_rate {
                    let interval_ms = encode_report_rate_8060(hz).ok_or_else(|| {
                        MouseError::Unsupported(format!("unsupported polling rate {hz} Hz"))
                    })?;
                    hidpp_request(
                        &device,
                        state.dev_idx,
                        feat_idx,
                        0x02,
                        &[interval_ms],
                        HIDPP_CMD_TIMEOUT_MS,
                    )?;
                } else {
                    return Err(MouseError::Unsupported(
                        "device does not expose HID++ report-rate control".to_string(),
                    ));
                }

                Ok(read_logitech_snapshot(&device, state))
            }
            MouseBackend::Razer(state) => {
                if !state.entry.polling_rates.is_empty()
                    && !state.entry.polling_rates.contains(&hz)
                {
                    return Err(MouseError::Unsupported(format!(
                        "{hz} Hz is not supported by {}",
                        state.entry.name
                    )));
                }

                let (req, expected_cmd) = if state.entry.polling_v2 {
                    let report = razer::build_set_polling_v2_report(
                        state.entry.transaction_id,
                        hz,
                    )
                    .ok_or_else(|| {
                        MouseError::Unsupported(format!("unsupported v2 polling rate {hz} Hz"))
                    })?;
                    (report, razer::CMD_SET_POLLING_V2)
                } else {
                    let report = razer::build_set_polling_v1_report(
                        state.entry.transaction_id,
                        hz,
                    )
                    .ok_or_else(|| {
                        MouseError::Unsupported(format!("unsupported v1 polling rate {hz} Hz"))
                    })?;
                    (report, razer::CMD_SET_POLLING_V1)
                };

                let resp = razer_exchange(&device, &req)?;
                if !razer::verify_response(&resp, razer::CLASS_MISC, expected_cmd) {
                    return Err(MouseError::Protocol(format!(
                        "Razer set_polling_hz rejected (status=0x{:02X})",
                        resp[0]
                    )));
                }
                Ok(read_razer_snapshot(&device, state))
            }
        }
    }
}

// ---------------------------------------------------------------------------
// Logitech HID++ 2.0 I/O helpers
// ---------------------------------------------------------------------------

fn is_logitech_hidpp_interface(info: &DeviceInfo) -> bool {
    if info.usage_page() == LOGITECH_HIDPP_USAGE_PAGE {
        return true;
    }
    // On Linux hidraw, usage_page is often reported as 0; allow vendor/control interfaces.
    #[cfg(target_os = "linux")]
    {
        if info.usage_page() == 0 && info.interface_number() >= 0 {
            return true;
        }
    }
    false
}

fn logitech_interface_priority(info: &DeviceInfo) -> (u8, i32) {
    let usage_rank = if info.usage_page() == LOGITECH_HIDPP_USAGE_PAGE {
        match info.usage() {
            0x0002 => 0, // Long HID++ 2.0 reports (20B)
            0x0001 => 1, // Short HID++ reports (7B)
            _ => 2,
        }
    } else {
        // Linux hidraw fallback: receivers typically expose HID++ on interface 2, direct mice on 1.
        match info.interface_number() {
            2 => 3,
            1 => 4,
            _ => 5,
        }
    };
    (usage_rank, info.interface_number())
}

fn logitech_probe_indices(pid: u16) -> [u8; 7] {
    if (pid & 0xFF00) == 0xC500 {
        [0x01, 0x02, 0x03, 0x04, 0x05, 0x06, 0xFF]
    } else {
        [0xFF, 0x01, 0x02, 0x03, 0x04, 0x05, 0x06]
    }
}

fn logitech_transport_label(pid: u16, dev_idx: u8) -> &'static str {
    match pid {
        0xC548 => "Bolt Receiver",
        0xC547 | 0xC53F | 0xC545 | 0xC54D => "Lightspeed Receiver",
        0xC52B | 0xC532 => "Unifying Receiver",
        _ if (pid & 0xFF00) == 0xB000 => "Bluetooth",
        _ if (pid & 0xFF00) == 0xC500 || dev_idx != 0xFF => "Wireless Receiver",
        _ => "USB",
    }
}

fn hidpp_ping(device: &HidDevice, dev_idx: u8) -> Result<(u8, u8), MouseError> {
    let params = hidpp_request(
        device,
        dev_idx,
        0x00,
        0x01,
        &[0x00, 0x00, HIDPP_PING_DATA],
        HIDPP_PING_TIMEOUT_MS,
    )?;
    if params.len() < 3 || params[2] != HIDPP_PING_DATA {
        return Err(MouseError::Protocol(
            "HID++ root ping echoed unexpected payload".to_string(),
        ));
    }
    Ok((params[0], params[1]))
}

fn hidpp_request(
    device: &HidDevice,
    dev_idx: u8,
    feat_idx: u8,
    func: u8,
    params: &[u8],
    timeout_ms: u64,
) -> Result<Vec<u8>, MouseError> {
    let long_report = hidpp::build_long_request(dev_idx, feat_idx, func, HIDPP_SW_ID, params);
    if let Err(long_err) = device.write(&long_report) {
        if params.len() <= 3 {
            let short_report =
                hidpp::build_short_request(dev_idx, feat_idx, func, HIDPP_SW_ID, params);
            device
                .write(&short_report)
                .map_err(|e| MouseError::Hid(format!("{long_err}; short fallback: {e}")))?;
        } else {
            return Err(MouseError::Hid(long_err.to_string()));
        }
    }

    let deadline = Instant::now() + Duration::from_millis(timeout_ms);
    let mut buf = [0u8; 64];

    loop {
        let now = Instant::now();
        if now >= deadline {
            return Err(MouseError::Timeout);
        }
        let remaining_ms = (deadline - now).as_millis().min(i32::MAX as u128) as i32;
        if remaining_ms == 0 {
            return Err(MouseError::Timeout);
        }

        let n = device
            .read_timeout(&mut buf, remaining_ms)
            .map_err(|e| MouseError::Hid(e.to_string()))?;
        if n == 0 {
            return Err(MouseError::Timeout);
        }

        match parse_hidpp_reply(&buf[..n], dev_idx, feat_idx, func, HIDPP_SW_ID) {
            HidppReply::Matched(payload) => return Ok(payload.to_vec()),
            HidppReply::Error { code } => {
                return Err(MouseError::Protocol(format!(
                    "HID++ error 0x{code:02X} on feature 0x{feat_idx:02X} func 0x{func:02X}"
                )));
            }
            HidppReply::Ignore => continue,
        }
    }
}

fn discover_hidpp_features(device: &HidDevice, dev_idx: u8) -> HidppFeatureTable {
    let mut table = HidppFeatureTable::default();
    for &feature_id in &DISCOVERY_FEATURES {
        let [hi, lo] = feature_id.to_be_bytes();
        if let Ok(params) = hidpp_request(
            device,
            dev_idx,
            0x00,
            0x00,
            &[hi, lo, 0x00],
            HIDPP_CMD_TIMEOUT_MS,
        ) {
            if let Some(&idx) = params.first() {
                table.insert(feature_id, idx);
            }
        }
    }
    table
}

fn read_hidpp_device_name(device: &HidDevice, dev_idx: u8, feat_idx: u8) -> Option<String> {
    let count_params =
        hidpp_request(device, dev_idx, feat_idx, 0x00, &[], HIDPP_CMD_TIMEOUT_MS).ok()?;
    let total_len = usize::from(*count_params.first()?).min(64);
    if total_len == 0 {
        return None;
    }

    let mut chunks: Vec<Vec<u8>> = Vec::new();
    let mut offset = 0usize;
    while offset < total_len {
        let chunk = hidpp_request(
            device,
            dev_idx,
            feat_idx,
            0x01,
            &[offset as u8],
            HIDPP_CMD_TIMEOUT_MS,
        )
        .ok()?;
        if chunk.is_empty() {
            break;
        }
        offset += chunk.len();
        chunks.push(chunk);
    }

    let slices: Vec<&[u8]> = chunks.iter().map(Vec::as_slice).collect();
    assemble_device_name(total_len, &slices)
}

fn read_hidpp_firmware(device: &HidDevice, dev_idx: u8, feat_idx: u8) -> Option<String> {
    let count_params =
        hidpp_request(device, dev_idx, feat_idx, 0x00, &[], HIDPP_CMD_TIMEOUT_MS).ok()?;
    let entity_count = (*count_params.first()?).min(8);

    let mut fallback: Option<String> = None;
    for entity in 0..entity_count {
        let Ok(info) = hidpp_request(
            device,
            dev_idx,
            feat_idx,
            0x01,
            &[entity],
            HIDPP_CMD_TIMEOUT_MS,
        ) else {
            continue;
        };
        if let Some((entity_type, version)) = decode_firmware_info(&info) {
            if entity_type == 0 {
                return Some(version);
            }
            if fallback.is_none() {
                fallback = Some(version);
            }
        }
    }
    fallback
}

fn read_hidpp_battery(
    device: &HidDevice,
    dev_idx: u8,
    features: &HidppFeatureTable,
) -> (Option<u8>, bool) {
    if let Some(feat_idx) = features.unified_battery {
        if let Ok(params) =
            hidpp_request(device, dev_idx, feat_idx, 0x01, &[], HIDPP_CMD_TIMEOUT_MS)
        {
            if let Some((pct, charging)) = hidpp::decode_unified_battery(&params) {
                return (Some(pct), charging);
            }
        }
    }

    if let Some(feat_idx) = features.battery_status {
        if let Ok(params) =
            hidpp_request(device, dev_idx, feat_idx, 0x00, &[], HIDPP_CMD_TIMEOUT_MS)
        {
            if let Some((pct, charging)) = decode_legacy_battery(&params) {
                return (Some(pct), charging);
            }
        }
    }

    if let Some(feat_idx) = features.battery_voltage {
        if let Ok(params) =
            hidpp_request(device, dev_idx, feat_idx, 0x00, &[], HIDPP_CMD_TIMEOUT_MS)
        {
            if let Some((pct, charging)) = decode_voltage_battery(&params) {
                return (Some(pct), charging);
            }
        }
    }

    (None, false)
}

fn read_hidpp_dpi_range(device: &HidDevice, dev_idx: u8, feat_idx: u8) -> Option<DpiRange> {
    let params = hidpp_request(
        device,
        dev_idx,
        feat_idx,
        0x01,
        &[0x00],
        HIDPP_CMD_TIMEOUT_MS,
    )
    .ok()?;
    decode_dpi_list(&params)
}

fn read_hidpp_current_dpi(device: &HidDevice, dev_idx: u8, feat_idx: u8) -> Option<u32> {
    let params = hidpp_request(
        device,
        dev_idx,
        feat_idx,
        0x02,
        &[0x00],
        HIDPP_CMD_TIMEOUT_MS,
    )
    .ok()?;
    hidpp::decode_dpi_response(&params).map(|(current, _)| current)
}

fn read_hidpp_supported_polling(
    device: &HidDevice,
    dev_idx: u8,
    features: &HidppFeatureTable,
) -> Vec<u16> {
    if let Some(feat_idx) = features.extended_report_rate {
        // Prefer actual (current transport) list func 0x01, falling back to device caps func 0x00.
        for func in [0x01u8, 0x00u8] {
            if let Ok(params) =
                hidpp_request(device, dev_idx, feat_idx, func, &[], HIDPP_CMD_TIMEOUT_MS)
            {
                let rates = decode_extended_report_rate_mask_8061(&params);
                if !rates.is_empty() {
                    return rates;
                }
            }
        }
    }

    if let Some(feat_idx) = features.report_rate {
        if let Ok(params) =
            hidpp_request(device, dev_idx, feat_idx, 0x00, &[], HIDPP_CMD_TIMEOUT_MS)
        {
            if let Some(&mask) = params.first() {
                return decode_report_rate_mask_8060(mask);
            }
        }
    }

    Vec::new()
}

fn read_hidpp_current_polling(
    device: &HidDevice,
    dev_idx: u8,
    features: &HidppFeatureTable,
) -> Option<u16> {
    if let Some(feat_idx) = features.extended_report_rate {
        if let Ok(params) =
            hidpp_request(device, dev_idx, feat_idx, 0x02, &[], HIDPP_CMD_TIMEOUT_MS)
        {
            if let Some(&rate_idx) = params.first() {
                if let Some(hz) = decode_extended_report_rate_8061(rate_idx) {
                    return Some(hz);
                }
            }
        }
    }

    if let Some(feat_idx) = features.report_rate {
        if let Ok(params) =
            hidpp_request(device, dev_idx, feat_idx, 0x01, &[], HIDPP_CMD_TIMEOUT_MS)
        {
            if let Some(&interval_ms) = params.first() {
                return decode_report_rate_8060(interval_ms);
            }
        }
    }

    None
}

fn read_logitech_snapshot(device: &HidDevice, state: &LogitechState) -> MouseReading {
    let (battery, charging) = read_hidpp_battery(device, state.dev_idx, &state.features);
    let dpi = state
        .features
        .adjustable_dpi
        .and_then(|feat_idx| read_hidpp_current_dpi(device, state.dev_idx, feat_idx));
    let polling_hz = read_hidpp_current_polling(device, state.dev_idx, &state.features);

    MouseReading {
        id: state.id.clone(),
        name: state.name.clone(),
        vendor: "Logitech".to_string(),
        transport: state.transport.clone(),
        firmware: state.firmware.clone(),
        battery,
        charging,
        dpi,
        min_dpi: state.dpi_range.min_dpi,
        max_dpi: state.dpi_range.max_dpi,
        dpi_step: state.dpi_range.step,
        polling_hz,
        supported_polling_hz: state.supported_polling_hz.clone(),
        capabilities: state.features.capabilities(),
    }
}

// ---------------------------------------------------------------------------
// Razer HID feature-report I/O helpers
// ---------------------------------------------------------------------------

fn razer_interface_priority(info: &DeviceInfo) -> (u8, i32) {
    let rank = match info.interface_number() {
        0 => 0,
        n if n > 0 => 1,
        _ => 2,
    };
    (rank, info.interface_number())
}

fn razer_exchange(
    device: &HidDevice,
    request: &[u8; razer::REPORT_LEN],
) -> Result<[u8; razer::REPORT_LEN], MouseError> {
    let mut out = [0u8; razer::REPORT_LEN + 1];
    out[0] = 0x00;
    out[1..].copy_from_slice(request);

    device
        .send_feature_report(&out)
        .map_err(|e| MouseError::Hid(e.to_string()))?;
    thread::sleep(RAZER_SETTLE_DELAY);

    for attempt in 0..RAZER_MAX_RETRIES {
        let mut resp_buf = [0u8; razer::REPORT_LEN + 1];
        resp_buf[0] = 0x00;
        let n = device
            .get_feature_report(&mut resp_buf)
            .map_err(|e| MouseError::Hid(e.to_string()))?;

        let payload = extract_razer_feature_payload(&resp_buf[..n]).ok_or_else(|| {
            MouseError::Protocol(format!("short Razer feature report ({n} bytes)"))
        })?;

        if razer::compute_crc(&payload) != payload[88] {
            return Err(MouseError::Protocol(
                "Razer feature report CRC mismatch".to_string(),
            ));
        }

        if payload[0] == razer::STATUS_BUSY && attempt + 1 < RAZER_MAX_RETRIES {
            thread::sleep(RAZER_BUSY_RETRY_DELAY);
            continue;
        }

        return Ok(payload);
    }

    Err(MouseError::Timeout)
}

fn read_razer_snapshot(device: &HidDevice, state: &RazerState) -> MouseReading {
    let tx_id = state.entry.transaction_id;

    let (battery, charging) = if state.entry.wireless {
        let bat = razer_exchange(device, &razer::build_get_battery_report(tx_id))
            .ok()
            .and_then(|r| razer::decode_battery_response(&r));
        let chg = razer_exchange(device, &razer::build_get_charging_report(tx_id))
            .ok()
            .and_then(|r| razer::decode_charging_response(&r))
            .unwrap_or(false);
        (bat, chg)
    } else {
        (None, false)
    };

    let dpi = razer_exchange(device, &razer::build_get_dpi_report(tx_id))
        .ok()
        .and_then(|r| razer::decode_dpi_response(&r))
        .map(|(x, _y)| u32::from(x));

    let polling_hz = if state.entry.polling_v2 {
        razer_exchange(device, &razer::build_get_polling_v2_report(tx_id))
            .ok()
            .and_then(|r| razer::decode_polling_v2_response(&r))
            .or_else(|| {
                razer_exchange(device, &razer::build_get_polling_v1_report(tx_id))
                    .ok()
                    .and_then(|r| razer::decode_polling_v1_response(&r))
            })
    } else {
        razer_exchange(device, &razer::build_get_polling_v1_report(tx_id))
            .ok()
            .and_then(|r| razer::decode_polling_v1_response(&r))
    };

    let mut capabilities = vec!["dpi".to_string(), "polling_rate".to_string()];
    if state.entry.wireless {
        capabilities.push("battery".to_string());
    }
    if state.entry.polling_v2 {
        capabilities.push("hyperpolling".to_string());
    }

    MouseReading {
        id: state.id.clone(),
        name: state.entry.name.clone(),
        vendor: "Razer".to_string(),
        transport: state.transport.clone(),
        firmware: None,
        battery,
        charging,
        dpi,
        min_dpi: 50,
        max_dpi: state.entry.max_dpi,
        dpi_step: 50,
        polling_hz,
        supported_polling_hz: state.entry.polling_rates.clone(),
        capabilities,
    }
}

// ---------------------------------------------------------------------------
// Pure protocol decoding & assembly helpers (unit-tested without hardware)
// ---------------------------------------------------------------------------

#[derive(Debug, PartialEq, Eq)]
enum HidppReply<'a> {
    Matched(&'a [u8]),
    Error { code: u8 },
    Ignore,
}

fn parse_hidpp_reply(
    report: &[u8],
    expected_dev_idx: u8,
    expected_feat_idx: u8,
    expected_func: u8,
    expected_sw_id: u8,
) -> HidppReply<'_> {
    if report.len() < 7 {
        return HidppReply::Ignore;
    }

    let report_len = match report[0] {
        hidpp::SHORT_REPORT_ID => 7,
        hidpp::LONG_REPORT_ID => 20,
        _ => return HidppReply::Ignore,
    };

    let dev_match = report[1] == expected_dev_idx
        || (expected_dev_idx == 0xFF && report[1] == 0x00);
    if !dev_match {
        return HidppReply::Ignore;
    }

    let expected_fn_sw = ((expected_func & 0x0F) << 4) | (expected_sw_id & 0x0F);

    if report[2] == HIDPP20_ERROR_MARKER
        && report[3] == expected_feat_idx
        && report[4] == expected_fn_sw
    {
        return HidppReply::Error { code: report[5] };
    }

    if report[2] == HIDPP10_ERROR_MARKER && report[3] == expected_feat_idx {
        return HidppReply::Error { code: report[5] };
    }

    if report[2] == expected_feat_idx && report[3] == expected_fn_sw {
        let end = report_len.min(report.len());
        return HidppReply::Matched(&report[4..end]);
    }

    HidppReply::Ignore
}

/// Assembles chunked HID++ `0x0005` DeviceName replies into a clean UTF-8 string.
pub fn assemble_device_name(total_len: usize, chunks: &[&[u8]]) -> Option<String> {
    if total_len == 0 {
        return None;
    }
    let cap = total_len.min(64);
    let mut raw = Vec::with_capacity(cap);
    for chunk in chunks {
        let remaining = cap.saturating_sub(raw.len());
        if remaining == 0 {
            break;
        }
        let take = chunk.len().min(remaining);
        raw.extend_from_slice(&chunk[..take]);
    }
    while raw.last() == Some(&0) {
        raw.pop();
    }
    let text = String::from_utf8_lossy(&raw);
    let cleaned: String = text
        .chars()
        .filter(|c| !c.is_control())
        .collect::<String>()
        .trim()
        .to_string();
    (!cleaned.is_empty()).then_some(cleaned)
}

/// Decodes a HID++ `0x0003` Firmware `getFwInfo` parameter slice into `(entity_type, version)`.
pub fn decode_firmware_info(params: &[u8]) -> Option<(u8, String)> {
    if params.len() < 8 {
        return None;
    }
    let entity_type = params[0];
    let prefix: String = params[1..4]
        .iter()
        .copied()
        .take_while(|&b| b != 0)
        .filter(|b| b.is_ascii_graphic())
        .map(char::from)
        .collect();
    let major = params[4];
    let minor = params[5];
    let build = u16::from_be_bytes([params[6], params[7]]);
    if prefix.is_empty() && major == 0 && minor == 0 && build == 0 {
        return None;
    }
    let formatted = if prefix.is_empty() {
        format!("{major:02X}.{minor:02X}.B{build:04X}")
    } else {
        format!("{prefix} {major:02X}.{minor:02X}.B{build:04X}")
    };
    Some((entity_type, formatted))
}

/// Decodes a HID++ `0x1000` BatteryStatus `getBatteryLevelStatus` response into `(percent, charging)`.
pub fn decode_legacy_battery(params: &[u8]) -> Option<(u8, bool)> {
    if params.len() < 3 {
        return None;
    }
    let pct = params[0];
    if pct > 100 {
        return None;
    }
    let charging = matches!(params[2], 1 | 2 | 3 | 4);
    Some((pct, charging))
}

/// Decodes a HID++ `0x1001` BatteryVoltage `getBatteryVoltage` response into `(percent, charging)`.
pub fn decode_voltage_battery(params: &[u8]) -> Option<(u8, bool)> {
    if params.len() < 3 {
        return None;
    }
    let mv = u16::from_be_bytes([params[0], params[1]]);
    if mv == 0 {
        return None;
    }
    let charging = (params[2] & 0x80) != 0;
    Some((hidpp::decode_voltage_mv_to_percent(mv), charging))
}

/// Decodes a HID++ `0x2201` Adjustable DPI `getSensorDpiList` parameter payload into a [`DpiRange`].
pub fn decode_dpi_list(params: &[u8]) -> Option<DpiRange> {
    if params.len() < 3 {
        return None;
    }
    let mut min_dpi = u32::MAX;
    let mut max_dpi = 0u32;
    let mut step = None;
    let mut discrete = Vec::new();

    for pair in params[1..].chunks_exact(2) {
        let val = u16::from_be_bytes([pair[0], pair[1]]);
        if val == 0 {
            break;
        }
        if val >= 0xE000 {
            let s = u32::from(val - 0xE000);
            if s > 0 {
                step = Some(s);
            }
        } else {
            let d = u32::from(val);
            min_dpi = min_dpi.min(d);
            max_dpi = max_dpi.max(d);
            discrete.push(d);
        }
    }

    if min_dpi == u32::MAX || max_dpi == 0 {
        return None;
    }

    let resolved_step = step.unwrap_or_else(|| {
        discrete
            .windows(2)
            .filter_map(|w| w[1].checked_sub(w[0]).filter(|&diff| diff > 0))
            .min()
            .unwrap_or(DEFAULT_DPI_STEP)
    });

    Some(DpiRange {
        min_dpi,
        max_dpi,
        step: resolved_step.max(1),
    })
}

/// Clamps `dpi` to `[min_dpi, max_dpi]` and snaps to the nearest `step` increment.
pub fn clamp_and_snap_dpi(dpi: u32, min_dpi: u32, max_dpi: u32, step: u32) -> u32 {
    let lo = min_dpi.min(max_dpi);
    let hi = min_dpi.max(max_dpi);
    let clamped = dpi.clamp(lo, hi);
    if step <= 1 {
        return clamped;
    }
    let offset = clamped - lo;
    let snapped = lo.saturating_add(((offset + step / 2) / step) * step);
    snapped.clamp(lo, hi)
}

/// Decodes a HID++ `0x8060` ReportRate `getReportRateList` bitmask into sorted Hz values.
///
/// Bit `i` (`0..=7`) represents polling interval `(i + 1)` ms (`1000 / (i + 1)` Hz).
pub fn decode_report_rate_mask_8060(mask: u8) -> Vec<u16> {
    let mut rates = Vec::new();
    for bit in 0u8..8 {
        if (mask & (1u8 << bit)) != 0 {
            let interval_ms = u16::from(bit) + 1;
            if 1000 % interval_ms == 0 {
                rates.push(1000 / interval_ms);
            }
        }
    }
    rates.sort_unstable();
    rates.dedup();
    rates
}

/// Decodes a HID++ `0x8060` polling interval in milliseconds into Hz.
pub fn decode_report_rate_8060(interval_ms: u8) -> Option<u16> {
    if interval_ms == 0 || 1000 % u16::from(interval_ms) != 0 {
        return None;
    }
    Some(1000 / u16::from(interval_ms))
}

/// Encodes a standard polling rate (`125`, `250`, `500`, `1000` Hz) into a `0x8060` ms interval.
pub fn encode_report_rate_8060(hz: u16) -> Option<u8> {
    match hz {
        1000 => Some(1),
        500 => Some(2),
        250 => Some(4),
        125 => Some(8),
        _ => None,
    }
}

const EXTENDED_POLLING_TABLE: [u16; 7] = [125, 250, 500, 1000, 2000, 4000, 8000];

/// Decodes a HID++ `0x8061` ExtendedReportRate capability bitmask into sorted Hz values.
pub fn decode_extended_report_rate_mask_8061(params: &[u8]) -> Vec<u16> {
    let Some(&first) = params.first() else {
        return Vec::new();
    };
    let mask = if first == 0 && params.len() >= 2 && params[1] != 0 {
        params[1]
    } else {
        first
    };

    let mut rates = Vec::new();
    for (bit, &hz) in EXTENDED_POLLING_TABLE.iter().enumerate() {
        if (mask & (1u8 << bit)) != 0 {
            rates.push(hz);
        }
    }
    rates
}

/// Decodes a HID++ `0x8061` ExtendedReportRate index (`0..=6`) into Hz.
pub fn decode_extended_report_rate_8061(index: u8) -> Option<u16> {
    EXTENDED_POLLING_TABLE.get(usize::from(index)).copied()
}

/// Encodes a polling rate (`125..=8000` Hz) into its HID++ `0x8061` index (`0..=6`).
pub fn encode_extended_report_rate_8061(hz: u16) -> Option<u8> {
    EXTENDED_POLLING_TABLE
        .iter()
        .position(|&candidate| candidate == hz)
        .map(|pos| pos as u8)
}

/// Extracts the 90-byte Razer payload from a `hidapi::HidDevice::get_feature_report` buffer,
/// supporting both 91-byte responses (leading `0x00` report ID) and raw 90-byte responses.
pub fn extract_razer_feature_payload(raw: &[u8]) -> Option<[u8; razer::REPORT_LEN]> {
    let slice = if raw.len() >= razer::REPORT_LEN + 1 {
        &raw[1..1 + razer::REPORT_LEN]
    } else if raw.len() == razer::REPORT_LEN {
        raw
    } else {
        return None;
    };

    let mut out = [0u8; razer::REPORT_LEN];
    out.copy_from_slice(slice);
    Some(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn maps_hidpp_feature_table_and_capabilities() {
        let mut table = HidppFeatureTable::default();
        // Zero index means unsupported and must be ignored.
        table.insert(hidpp::FEAT_UNIFIED_BATTERY, 0);
        assert_eq!(table.get(hidpp::FEAT_UNIFIED_BATTERY), None);

        table.insert(hidpp::FEAT_DEVICE_NAME, 0x02);
        table.insert(hidpp::FEAT_FIRMWARE, 0x03);
        table.insert(hidpp::FEAT_UNIFIED_BATTERY, 0x05);
        table.insert(hidpp::FEAT_ADJUSTABLE_DPI, 0x0A);
        table.insert(hidpp::FEAT_EXTENDED_REPORT_RATE, 0x0C);
        table.insert(hidpp::FEAT_SMARTSHIFT_ENHANCED, 0x0E);
        table.insert(hidpp::FEAT_CHANGE_HOST, 0x0F);
        table.insert(hidpp::FEAT_ONBOARD_PROFILES, 0x11);

        assert_eq!(table.get(hidpp::FEAT_DEVICE_NAME), Some(0x02));
        assert_eq!(table.get(hidpp::FEAT_FIRMWARE), Some(0x03));
        assert_eq!(table.get(hidpp::FEAT_UNIFIED_BATTERY), Some(0x05));
        assert_eq!(table.get(hidpp::FEAT_ADJUSTABLE_DPI), Some(0x0A));
        assert_eq!(table.get(hidpp::FEAT_EXTENDED_REPORT_RATE), Some(0x0C));
        assert_eq!(table.get(hidpp::FEAT_SMARTSHIFT_ENHANCED), Some(0x0E));
        assert_eq!(table.get(hidpp::FEAT_CHANGE_HOST), Some(0x0F));
        assert_eq!(table.get(hidpp::FEAT_ONBOARD_PROFILES), Some(0x11));

        let caps = table.capabilities();
        assert!(caps.contains(&"battery".to_string()));
        assert!(caps.contains(&"dpi".to_string()));
        assert!(caps.contains(&"polling_rate".to_string()));
        assert!(caps.contains(&"extended_polling_rate".to_string()));
        assert!(caps.contains(&"smartshift".to_string()));
        assert!(caps.contains(&"change_host".to_string()));
        assert!(caps.contains(&"onboard_profiles".to_string()));
        assert!(caps.contains(&"firmware".to_string()));
    }

    #[test]
    fn assembles_chunked_hidpp_device_names() {
        let full = assemble_device_name(21, &[b"PRO X SUPERLIGHT".as_slice(), b" 2\0\0\0".as_slice()]);
        assert_eq!(full.as_deref(), Some("PRO X SUPERLIGHT 2"));

        let short_chunks = assemble_device_name(
            11,
            &[
                b"MX ".as_slice(),
                b"Mas".as_slice(),
                b"ter".as_slice(),
                b" 3S".as_slice(),
            ],
        );
        assert_eq!(short_chunks.as_deref(), Some("MX Master 3"));

        assert_eq!(assemble_device_name(0, &[b"Ignored".as_slice()]), None);
        assert_eq!(assemble_device_name(4, &[b"\0\0\0\0".as_slice()]), None);
    }

    #[test]
    fn decodes_firmware_and_dpi_lists_and_clamps_steps() {
        let fw = decode_firmware_info(&[0x00, b'M', b'P', b'M', 0x19, 0x01, 0x00, 0x15]);
        assert_eq!(fw, Some((0x00, "MPM 19.01.B0015".to_string())));

        // Range encoding: min=100 (0x0064), step=50 (0xE032), max=25600 (0x6400)
        let range =
            decode_dpi_list(&[0x00, 0x00, 0x64, 0xE0, 0x32, 0x64, 0x00, 0x00, 0x00]).unwrap();
        assert_eq!(
            range,
            DpiRange {
                min_dpi: 100,
                max_dpi: 25_600,
                step: 50,
            }
        );

        // Discrete list: 400, 800, 1600, 3200
        let discrete = decode_dpi_list(&[
            0x00, 0x01, 0x90, 0x03, 0x20, 0x06, 0x40, 0x0C, 0x80, 0x00, 0x00,
        ])
        .unwrap();
        assert_eq!(
            discrete,
            DpiRange {
                min_dpi: 400,
                max_dpi: 3200,
                step: 400,
            }
        );

        assert_eq!(clamp_and_snap_dpi(1620, 100, 25_600, 50), 1600);
        assert_eq!(clamp_and_snap_dpi(1630, 100, 25_600, 50), 1650);
        assert_eq!(clamp_and_snap_dpi(10, 100, 25_600, 50), 100);
        assert_eq!(clamp_and_snap_dpi(99_999, 100, 25_600, 50), 25_600);
    }

    #[test]
    fn decodes_polling_rate_bitmasks_and_indices() {
        // 0x8060: bits 0 (1ms=1000Hz), 1 (2ms=500Hz), 3 (4ms=250Hz), 7 (8ms=125Hz) => 0x8B
        assert_eq!(
            decode_report_rate_mask_8060(0x8B),
            vec![125, 250, 500, 1000]
        );
        assert_eq!(decode_report_rate_8060(1), Some(1000));
        assert_eq!(decode_report_rate_8060(8), Some(125));
        assert_eq!(encode_report_rate_8060(500), Some(2));
        assert_eq!(encode_report_rate_8060(2000), None);

        // 0x8061: bits 0..=6 => 125..=8000 Hz (0x7F)
        assert_eq!(
            decode_extended_report_rate_mask_8061(&[0x7F]),
            vec![125, 250, 500, 1000, 2000, 4000, 8000]
        );
        // Also supports 2-byte BE representation [0x00, 0x1F]
        assert_eq!(
            decode_extended_report_rate_mask_8061(&[0x00, 0x1F]),
            vec![125, 250, 500, 1000, 2000]
        );
        for hz in [125u16, 250, 500, 1000, 2000, 4000, 8000] {
            let idx = encode_extended_report_rate_8061(hz).unwrap();
            assert_eq!(decode_extended_report_rate_8061(idx), Some(hz));
        }
        assert_eq!(encode_extended_report_rate_8061(3000), None);
    }

    #[test]
    fn parses_hidpp_and_razer_feature_responses() {
        let mut hidpp_ok = [0u8; 20];
        hidpp_ok[0] = hidpp::LONG_REPORT_ID;
        hidpp_ok[1] = 0x01;
        hidpp_ok[2] = 0x05;
        hidpp_ok[3] = (0x01 << 4) | HIDPP_SW_ID;
        hidpp_ok[4] = 88;
        hidpp_ok[5] = 0x04;
        hidpp_ok[6] = 0x01;
        assert_eq!(
            parse_hidpp_reply(&hidpp_ok, 0x01, 0x05, 0x01, HIDPP_SW_ID),
            HidppReply::Matched(&hidpp_ok[4..20])
        );

        let mut hidpp_err = [0u8; 7];
        hidpp_err[0] = hidpp::SHORT_REPORT_ID;
        hidpp_err[1] = 0x01;
        hidpp_err[2] = HIDPP20_ERROR_MARKER;
        hidpp_err[3] = 0x05;
        hidpp_err[4] = (0x01 << 4) | HIDPP_SW_ID;
        hidpp_err[5] = 0x02;
        assert_eq!(
            parse_hidpp_reply(&hidpp_err, 0x01, 0x05, 0x01, HIDPP_SW_ID),
            HidppReply::Error { code: 0x02 }
        );

        // Razer 91-byte (with report ID 0x00) and 90-byte response extraction + decoding
        let mut razer_resp =
            razer::build_report(0x1F, razer::CLASS_POWER, razer::CMD_GET_BATTERY, 0x02, &[0x00, 204]);
        razer_resp[0] = razer::STATUS_SUCCESS;
        razer_resp[88] = razer::compute_crc(&razer_resp);

        let mut with_id = [0u8; razer::REPORT_LEN + 1];
        with_id[1..].copy_from_slice(&razer_resp);

        let extracted_91 = extract_razer_feature_payload(&with_id).unwrap();
        assert_eq!(razer::decode_battery_response(&extracted_91), Some(80));

        let extracted_90 = extract_razer_feature_payload(&razer_resp).unwrap();
        assert_eq!(razer::decode_battery_response(&extracted_90), Some(80));

        assert!(extract_razer_feature_payload(&[0u8; 32]).is_none());
    }
}
