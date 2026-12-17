//! Pure Logitech HID++ 2.0 wire-protocol builders, CRC-16, and telemetry decoders.

/// HID++ short report ID (7-byte total report).
pub const SHORT_REPORT_ID: u8 = 0x10;
/// HID++ long report ID (20-byte total report).
pub const LONG_REPORT_ID: u8 = 0x11;

/// HID++ 2.0 Feature IDs.
pub const FEAT_ROOT: u16 = 0x0000;
pub const FEAT_FEATURE_SET: u16 = 0x0001;
pub const FEAT_FIRMWARE: u16 = 0x0003;
pub const FEAT_DEVICE_NAME: u16 = 0x0005;
pub const FEAT_BATTERY: u16 = 0x1000;
pub const FEAT_VOLTAGE: u16 = 0x1001;
pub const FEAT_UNIFIED_BATTERY: u16 = 0x1004;
pub const FEAT_CHANGE_HOST: u16 = 0x1814;
pub const FEAT_REPROG_CONTROLS_V4: u16 = 0x1B04;
pub const FEAT_SMARTSHIFT: u16 = 0x2110;
pub const FEAT_SMARTSHIFT_ENHANCED: u16 = 0x2111;
pub const FEAT_HIRES_WHEEL: u16 = 0x2121;
pub const FEAT_THUMB_WHEEL: u16 = 0x2150;
pub const FEAT_ADJUSTABLE_DPI: u16 = 0x2201;
pub const FEAT_REPORT_RATE: u16 = 0x8060;
pub const FEAT_EXTENDED_REPORT_RATE: u16 = 0x8061;
pub const FEAT_ONBOARD_PROFILES: u16 = 0x8100;

/// Piecewise Li-ion discharge curve (millivolts -> percentage) for `0x1001` voltage telemetry.
const VOLTAGE_CURVE: [(u16, u8); 12] = [
    (4180, 100),
    (4067, 90),
    (3989, 80),
    (3922, 70),
    (3859, 60),
    (3811, 50),
    (3778, 40),
    (3751, 30),
    (3717, 20),
    (3671, 10),
    (3646, 5),
    (3500, 0),
];

/// Builds a 7-byte HID++ 2.0 short request (`0x10`).
///
/// Only the first 3 parameter bytes are copied; extra bytes are ignored and missing bytes are zero-padded.
pub fn build_short_request(
    dev_idx: u8,
    feat_idx: u8,
    func: u8,
    sw_id: u8,
    params: &[u8],
) -> [u8; 7] {
    let mut report = [0u8; 7];
    report[0] = SHORT_REPORT_ID;
    report[1] = dev_idx;
    report[2] = feat_idx;
    report[3] = ((func & 0x0F) << 4) | (sw_id & 0x0F);
    let len = params.len().min(3);
    report[4..4 + len].copy_from_slice(&params[..len]);
    report
}

/// Builds a 20-byte HID++ 2.0 long request (`0x11`).
///
/// Only the first 16 parameter bytes are copied; extra bytes are ignored and missing bytes are zero-padded.
pub fn build_long_request(
    dev_idx: u8,
    feat_idx: u8,
    func: u8,
    sw_id: u8,
    params: &[u8],
) -> [u8; 20] {
    let mut report = [0u8; 20];
    report[0] = LONG_REPORT_ID;
    report[1] = dev_idx;
    report[2] = feat_idx;
    report[3] = ((func & 0x0F) << 4) | (sw_id & 0x0F);
    let len = params.len().min(16);
    report[4..4 + len].copy_from_slice(&params[..len]);
    report
}

/// Computes CRC-16/CCITT-FALSE (poly `0x1021`, init `0xFFFF`, no final XOR),
/// used by Logitech HID++ onboard profile sectors (`0x8100`).
pub fn crc16_ccitt_false(data: &[u8]) -> u16 {
    let mut crc: u16 = 0xFFFF;
    for &byte in data {
        crc ^= u16::from(byte) << 8;
        for _ in 0..8 {
            if (crc & 0x8000) != 0 {
                crc = (crc << 1) ^ 0x1021;
            } else {
                crc <<= 1;
            }
        }
    }
    crc
}

/// Decodes a `0x1004` Unified Battery `get_status` parameter payload into `(percent, charging)`.
///
/// `params[0]` is state-of-charge percentage (`0..=100`); `params[2]` charging status values
/// `1` (recharging), `2` (almost full), and `3` (full / slow charge) indicate active charging.
pub fn decode_unified_battery(params: &[u8]) -> Option<(u8, bool)> {
    if params.len() < 3 {
        return None;
    }
    let pct = params[0];
    if pct > 100 {
        return None;
    }
    let charging = matches!(params[2], 1 | 2 | 3);
    Some((pct, charging))
}

/// Converts a single-cell Li-ion battery voltage in millivolts (`3500..=4180`)
/// into an estimated percentage (`0..=100`) using piecewise linear interpolation.
pub fn decode_voltage_mv_to_percent(mv: u16) -> u8 {
    if mv >= VOLTAGE_CURVE[0].0 {
        return 100;
    }
    if mv <= VOLTAGE_CURVE[VOLTAGE_CURVE.len() - 1].0 {
        return 0;
    }
    for window in VOLTAGE_CURVE.windows(2) {
        let (hi_mv, hi_pct) = window[0];
        let (lo_mv, lo_pct) = window[1];
        if mv >= lo_mv {
            let ratio = f64::from(mv - lo_mv) / f64::from(hi_mv - lo_mv);
            let interp = f64::from(lo_pct) + ratio * f64::from(hi_pct - lo_pct);
            return interp.round().clamp(0.0, 100.0) as u8;
        }
    }
    0
}

/// Decodes a `0x2201` Adjustable DPI `getSensorDpi` response payload into `(current_dpi, default_dpi)`.
///
/// Layout: `params[0]` = sensor index, `params[1..3]` = current DPI (BE u16),
/// `params[3..5]` = optional default DPI (BE u16).
pub fn decode_dpi_response(params: &[u8]) -> Option<(u32, Option<u32>)> {
    if params.len() < 3 {
        return None;
    }
    let raw_current = u16::from_be_bytes([params[1], params[2]]);
    let default_dpi = if params.len() >= 5 {
        let raw_default = u16::from_be_bytes([params[3], params[4]]);
        (raw_default > 0 && raw_default < 0xE000).then_some(u32::from(raw_default))
    } else {
        None
    };

    let current = if raw_current > 0 && raw_current < 0xE000 {
        u32::from(raw_current)
    } else if raw_current == 0 {
        default_dpi?
    } else {
        return None;
    };

    Some((current, default_dpi))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn builds_short_and_long_requests() {
        let short = build_short_request(0x01, 0x00, 0x01, 0x0A, &[0x00, 0x00, 0xAA, 0xFF]);
        assert_eq!(short, [0x10, 0x01, 0x00, 0x1A, 0x00, 0x00, 0xAA]);

        let long = build_long_request(0xFF, 0x07, 0x03, 0x05, &[0x00, 0x06, 0x40]);
        assert_eq!(long[0], LONG_REPORT_ID);
        assert_eq!(long[1], 0xFF);
        assert_eq!(long[2], 0x07);
        assert_eq!(long[3], 0x35);
        assert_eq!(&long[4..7], &[0x00, 0x06, 0x40]);
        assert!(long[7..].iter().all(|&b| b == 0));
    }

    #[test]
    fn crc16_ccitt_false_matches_standard_check_vector() {
        assert_eq!(crc16_ccitt_false(b"123456789"), 0x29B1);
        assert_eq!(crc16_ccitt_false(&[]), 0xFFFF);
    }

    #[test]
    fn decodes_unified_battery_status() {
        assert_eq!(decode_unified_battery(&[85, 4, 0, 0]), Some((85, false)));
        assert_eq!(decode_unified_battery(&[42, 4, 1, 1]), Some((42, true)));
        assert_eq!(decode_unified_battery(&[98, 8, 2, 1]), Some((98, true)));
        assert_eq!(decode_unified_battery(&[100, 8, 3, 1]), Some((100, true)));
        assert_eq!(decode_unified_battery(&[101, 8, 0]), None);
        assert_eq!(decode_unified_battery(&[50, 4]), None);
    }

    #[test]
    fn decodes_li_ion_voltage_curve_monotonically() {
        assert_eq!(decode_voltage_mv_to_percent(4250), 100);
        assert_eq!(decode_voltage_mv_to_percent(4180), 100);
        assert_eq!(decode_voltage_mv_to_percent(3811), 50);
        assert_eq!(decode_voltage_mv_to_percent(3500), 0);
        assert_eq!(decode_voltage_mv_to_percent(3200), 0);

        let mut prev = 0;
        for mv in 3500..=4180 {
            let pct = decode_voltage_mv_to_percent(mv);
            assert!(pct >= prev, "non-monotonic at {mv}mV: {pct} < {prev}");
            prev = pct;
        }
    }

    #[test]
    fn decodes_dpi_responses() {
        // Sensor 0, current 1600 (0x0640), default 800 (0x0320)
        assert_eq!(
            decode_dpi_response(&[0x00, 0x06, 0x40, 0x03, 0x20]),
            Some((1600, Some(800)))
        );
        // Current present, no default
        assert_eq!(
            decode_dpi_response(&[0x00, 0x0C, 0x80, 0x00, 0x00]),
            Some((3200, None))
        );
        // Short 3-byte payload
        assert_eq!(decode_dpi_response(&[0x00, 0x03, 0x20]), Some((800, None)));
        // Invalid zero DPI
        assert_eq!(decode_dpi_response(&[0x00, 0x00, 0x00, 0x00, 0x00]), None);
        // Invalid sentinel >= 0xE000
        assert_eq!(decode_dpi_response(&[0x00, 0xE0, 0x32]), None);
    }

    #[test]
    fn feature_id_constants_match_spec() {
        assert_eq!(FEAT_ROOT, 0x0000);
        assert_eq!(FEAT_FEATURE_SET, 0x0001);
        assert_eq!(FEAT_FIRMWARE, 0x0003);
        assert_eq!(FEAT_DEVICE_NAME, 0x0005);
        assert_eq!(FEAT_BATTERY, 0x1000);
        assert_eq!(FEAT_VOLTAGE, 0x1001);
        assert_eq!(FEAT_UNIFIED_BATTERY, 0x1004);
        assert_eq!(FEAT_CHANGE_HOST, 0x1814);
        assert_eq!(FEAT_REPROG_CONTROLS_V4, 0x1B04);
        assert_eq!(FEAT_SMARTSHIFT, 0x2110);
        assert_eq!(FEAT_SMARTSHIFT_ENHANCED, 0x2111);
        assert_eq!(FEAT_HIRES_WHEEL, 0x2121);
        assert_eq!(FEAT_THUMB_WHEEL, 0x2150);
        assert_eq!(FEAT_ADJUSTABLE_DPI, 0x2201);
        assert_eq!(FEAT_REPORT_RATE, 0x8060);
        assert_eq!(FEAT_EXTENDED_REPORT_RATE, 0x8061);
        assert_eq!(FEAT_ONBOARD_PROFILES, 0x8100);
    }
}
