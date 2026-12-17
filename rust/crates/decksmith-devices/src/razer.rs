//! Pure OpenRazer 90-byte HID feature report protocol builders and decoders.

/// Size in bytes of a Razer HID feature report payload (excluding leading OS report ID).
pub const REPORT_LEN: usize = 90;

/// Status bytes at `report[0]`.
pub const STATUS_NEW_COMMAND: u8 = 0x00;
pub const STATUS_BUSY: u8 = 0x01;
pub const STATUS_SUCCESS: u8 = 0x02;
pub const STATUS_FAILURE: u8 = 0x03;
pub const STATUS_TIMEOUT: u8 = 0x04;
pub const STATUS_UNSUPPORTED: u8 = 0x05;

/// Command classes at `report[6]`.
pub const CLASS_MISC: u8 = 0x00;
pub const CLASS_DPI: u8 = 0x04;
pub const CLASS_POWER: u8 = 0x07;

/// Command IDs at `report[7]`.
pub const CMD_SET_POLLING_V1: u8 = 0x05;
pub const CMD_GET_POLLING_V1: u8 = 0x85;
pub const CMD_SET_POLLING_V2: u8 = 0x40;
pub const CMD_GET_POLLING_V2: u8 = 0xC0;
pub const CMD_SET_DPI_XY: u8 = 0x05;
pub const CMD_GET_DPI_XY: u8 = 0x85;
pub const CMD_GET_BATTERY: u8 = 0x80;
pub const CMD_GET_CHARGING: u8 = 0x84;

/// Computes the OpenRazer 1-byte XOR checksum over bytes `2..=87`.
pub fn compute_crc(report: &[u8; REPORT_LEN]) -> u8 {
    let mut crc = 0u8;
    for &b in &report[2..=87] {
        crc ^= b;
    }
    crc
}

/// Builds a 90-byte Razer HID feature report with computed XOR checksum at byte 88.
pub fn build_report(
    tx_id: u8,
    cmd_class: u8,
    cmd_id: u8,
    data_size: u8,
    args: &[u8],
) -> [u8; REPORT_LEN] {
    let mut report = [0u8; REPORT_LEN];
    report[0] = STATUS_NEW_COMMAND;
    report[1] = tx_id;
    report[5] = data_size;
    report[6] = cmd_class;
    report[7] = cmd_id;
    let copy_len = args.len().min(80);
    report[8..8 + copy_len].copy_from_slice(&args[..copy_len]);
    report[88] = compute_crc(&report);
    report[89] = 0x00;
    report
}

/// Verifies that a 90-byte response succeeded, matches the expected command class/ID,
/// and passes its XOR checksum.
pub fn verify_response(report: &[u8; REPORT_LEN], expected_class: u8, expected_id: u8) -> bool {
    report[0] == STATUS_SUCCESS
        && report[6] == expected_class
        && report[7] == expected_id
        && compute_crc(report) == report[88]
}

/// Builds a battery level query (`0x07 / 0x80`).
pub fn build_get_battery_report(tx_id: u8) -> [u8; REPORT_LEN] {
    build_report(tx_id, CLASS_POWER, CMD_GET_BATTERY, 0x02, &[])
}

/// Decodes a battery response (`0x07 / 0x80`), scaling `0..=255` to `0..=100%`.
pub fn decode_battery_response(report: &[u8; REPORT_LEN]) -> Option<u8> {
    if !verify_response(report, CLASS_POWER, CMD_GET_BATTERY) {
        return None;
    }
    let raw = report[9];
    let pct = ((f64::from(raw) * 100.0) / 255.0).round().clamp(0.0, 100.0) as u8;
    Some(pct)
}

/// Builds a charging status query (`0x07 / 0x84`).
pub fn build_get_charging_report(tx_id: u8) -> [u8; REPORT_LEN] {
    build_report(tx_id, CLASS_POWER, CMD_GET_CHARGING, 0x02, &[])
}

/// Decodes a charging status response (`0x07 / 0x84`).
pub fn decode_charging_response(report: &[u8; REPORT_LEN]) -> Option<bool> {
    if !verify_response(report, CLASS_POWER, CMD_GET_CHARGING) {
        return None;
    }
    Some(report[9] != 0)
}

/// Builds a current DPI X/Y query (`0x04 / 0x85`).
pub fn build_get_dpi_report(tx_id: u8) -> [u8; REPORT_LEN] {
    build_report(tx_id, CLASS_DPI, CMD_GET_DPI_XY, 0x07, &[0x01])
}

/// Builds a DPI X/Y setter command (`0x04 / 0x05`).
pub fn build_set_dpi_report(tx_id: u8, dpi_x: u16, dpi_y: u16) -> [u8; REPORT_LEN] {
    let [x_hi, x_lo] = dpi_x.to_be_bytes();
    let [y_hi, y_lo] = dpi_y.to_be_bytes();
    build_report(
        tx_id,
        CLASS_DPI,
        CMD_SET_DPI_XY,
        0x07,
        &[0x01, x_hi, x_lo, y_hi, y_lo, 0x00, 0x00],
    )
}

/// Decodes a DPI response (`0x04 / 0x85`) into `(dpi_x, dpi_y)`.
pub fn decode_dpi_response(report: &[u8; REPORT_LEN]) -> Option<(u16, u16)> {
    if !verify_response(report, CLASS_DPI, CMD_GET_DPI_XY) {
        return None;
    }
    let dpi_x = u16::from_be_bytes([report[9], report[10]]);
    if !(50..=40_000).contains(&dpi_x) {
        return None;
    }
    let raw_y = u16::from_be_bytes([report[11], report[12]]);
    let dpi_y = if (50..=40_000).contains(&raw_y) {
        raw_y
    } else {
        dpi_x
    };
    Some((dpi_x, dpi_y))
}

/// Encodes a standard v1 polling rate (`125`, `500`, `1000` Hz) into its wire code.
pub fn encode_polling_v1(hz: u16) -> Option<u8> {
    match hz {
        1000 => Some(0x01),
        500 => Some(0x02),
        125 => Some(0x08),
        _ => None,
    }
}

/// Decodes a standard v1 polling rate wire code into Hz.
pub fn decode_polling_v1_code(code: u8) -> Option<u16> {
    match code {
        0x01 => Some(1000),
        0x02 => Some(500),
        0x08 => Some(125),
        _ => None,
    }
}

/// Builds a v1 polling rate query (`0x00 / 0x85`).
pub fn build_get_polling_v1_report(tx_id: u8) -> [u8; REPORT_LEN] {
    build_report(tx_id, CLASS_MISC, CMD_GET_POLLING_V1, 0x01, &[])
}

/// Builds a v1 polling rate setter (`0x00 / 0x05`) for `125`, `500`, or `1000` Hz.
pub fn build_set_polling_v1_report(tx_id: u8, hz: u16) -> Option<[u8; REPORT_LEN]> {
    let code = encode_polling_v1(hz)?;
    Some(build_report(
        tx_id,
        CLASS_MISC,
        CMD_SET_POLLING_V1,
        0x01,
        &[code],
    ))
}

/// Decodes a v1 polling rate response (`0x00 / 0x85`).
pub fn decode_polling_v1_response(report: &[u8; REPORT_LEN]) -> Option<u16> {
    if !verify_response(report, CLASS_MISC, CMD_GET_POLLING_V1) {
        return None;
    }
    decode_polling_v1_code(report[8])
}

/// Encodes a HyperPolling v2 rate (`125..=8000` Hz) into its wire code.
pub fn encode_polling_v2(hz: u16) -> Option<u8> {
    match hz {
        8000 => Some(0x01),
        4000 => Some(0x02),
        2000 => Some(0x04),
        1000 => Some(0x08),
        500 => Some(0x10),
        250 => Some(0x20),
        125 => Some(0x40),
        _ => None,
    }
}

/// Decodes a HyperPolling v2 wire code into Hz.
pub fn decode_polling_v2_code(code: u8) -> Option<u16> {
    match code {
        0x01 => Some(8000),
        0x02 => Some(4000),
        0x04 => Some(2000),
        0x08 => Some(1000),
        0x10 => Some(500),
        0x20 => Some(250),
        0x40 => Some(125),
        _ => None,
    }
}

/// Builds a v2 polling rate query (`0x00 / 0xC0`).
pub fn build_get_polling_v2_report(tx_id: u8) -> [u8; REPORT_LEN] {
    build_report(tx_id, CLASS_MISC, CMD_GET_POLLING_V2, 0x01, &[])
}

/// Builds a v2 polling rate setter (`0x00 / 0x40`) for `125..=8000` Hz.
pub fn build_set_polling_v2_report(tx_id: u8, hz: u16) -> Option<[u8; REPORT_LEN]> {
    let code = encode_polling_v2(hz)?;
    Some(build_report(
        tx_id,
        CLASS_MISC,
        CMD_SET_POLLING_V2,
        0x02,
        &[0x01, code],
    ))
}

/// Decodes a v2 polling rate response (`0x00 / 0xC0`).
pub fn decode_polling_v2_response(report: &[u8; REPORT_LEN]) -> Option<u16> {
    if !verify_response(report, CLASS_MISC, CMD_GET_POLLING_V2) {
        return None;
    }
    decode_polling_v2_code(report[9])
}

#[cfg(test)]
mod tests {
    use super::*;

    fn make_response(
        tx_id: u8,
        cmd_class: u8,
        cmd_id: u8,
        data_size: u8,
        args: &[u8],
    ) -> [u8; REPORT_LEN] {
        let mut r = build_report(tx_id, cmd_class, cmd_id, data_size, args);
        r[0] = STATUS_SUCCESS;
        r[88] = compute_crc(&r);
        r
    }

    #[test]
    fn builds_and_verifies_crc() {
        let req = build_report(0x1F, CLASS_POWER, CMD_GET_BATTERY, 0x02, &[]);
        assert_eq!(req[0], STATUS_NEW_COMMAND);
        assert_eq!(req[1], 0x1F);
        assert_eq!(req[5], 0x02);
        assert_eq!(req[6], CLASS_POWER);
        assert_eq!(req[7], CMD_GET_BATTERY);
        assert_eq!(req[88], 0x02 ^ 0x07 ^ 0x80);
        assert!(!verify_response(&req, CLASS_POWER, CMD_GET_BATTERY));

        let mut resp = req;
        resp[0] = STATUS_SUCCESS;
        assert!(verify_response(&resp, CLASS_POWER, CMD_GET_BATTERY));
        assert!(!verify_response(&resp, CLASS_POWER, CMD_GET_CHARGING));

        resp[88] ^= 0xFF;
        assert!(!verify_response(&resp, CLASS_POWER, CMD_GET_BATTERY));
    }

    #[test]
    fn battery_and_charging_roundtrip() {
        let bat_req = build_get_battery_report(0x1F);
        assert_eq!((bat_req[6], bat_req[7]), (0x07, 0x80));

        let resp_full = make_response(0x1F, 0x07, 0x80, 0x02, &[0x00, 0xFF]);
        assert_eq!(decode_battery_response(&resp_full), Some(100));

        let resp_half = make_response(0x1F, 0x07, 0x80, 0x02, &[0x00, 128]);
        assert_eq!(decode_battery_response(&resp_half), Some(50));

        let resp_zero = make_response(0x1F, 0x07, 0x80, 0x02, &[0x00, 0]);
        assert_eq!(decode_battery_response(&resp_zero), Some(0));

        let chg_req = build_get_charging_report(0x1F);
        assert_eq!((chg_req[6], chg_req[7]), (0x07, 0x84));
        let chg_yes = make_response(0x1F, 0x07, 0x84, 0x02, &[0x00, 0x01]);
        let chg_no = make_response(0x1F, 0x07, 0x84, 0x02, &[0x00, 0x00]);
        assert_eq!(decode_charging_response(&chg_yes), Some(true));
        assert_eq!(decode_charging_response(&chg_no), Some(false));
    }

    #[test]
    fn dpi_builders_and_decoders() {
        let get_req = build_get_dpi_report(0x1F);
        assert_eq!((get_req[5], get_req[6], get_req[7], get_req[8]), (0x07, 0x04, 0x85, 0x01));

        let set_req = build_set_dpi_report(0x1F, 1600, 1600);
        assert_eq!(&set_req[8..13], &[0x01, 0x06, 0x40, 0x06, 0x40]);

        let resp = make_response(0x1F, 0x04, 0x85, 0x07, &[0x01, 0x0C, 0x80, 0x06, 0x40]);
        assert_eq!(decode_dpi_response(&resp), Some((3200, 1600)));

        let invalid = make_response(0x1F, 0x04, 0x85, 0x07, &[0x01, 0x00, 0x00, 0x00, 0x00]);
        assert_eq!(decode_dpi_response(&invalid), None);
    }

    #[test]
    fn polling_rate_v1_and_v2() {
        for hz in [125u16, 500, 1000] {
            let set = build_set_polling_v1_report(0x1F, hz).unwrap();
            assert_eq!((set[6], set[7]), (0x00, 0x05));
            let resp = make_response(0x1F, 0x00, 0x85, 0x01, &[set[8]]);
            assert_eq!(decode_polling_v1_response(&resp), Some(hz));
        }
        assert!(build_set_polling_v1_report(0x1F, 250).is_none());
        let get_v1 = build_get_polling_v1_report(0x1F);
        assert_eq!((get_v1[6], get_v1[7]), (0x00, 0x85));

        for hz in [125u16, 250, 500, 1000, 2000, 4000, 8000] {
            let set = build_set_polling_v2_report(0x1F, hz).unwrap();
            assert_eq!((set[6], set[7], set[8]), (0x00, 0x40, 0x01));
            let resp = make_response(0x1F, 0x00, 0xC0, 0x01, &[0x00, set[9]]);
            assert_eq!(decode_polling_v2_response(&resp), Some(hz));
        }
        assert!(build_set_polling_v2_report(0x1F, 3000).is_none());
        let get_v2 = build_get_polling_v2_report(0x1F);
        assert_eq!((get_v2[6], get_v2[7]), (0x00, 0xC0));
    }
}
