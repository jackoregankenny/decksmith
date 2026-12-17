//! Pure 65-byte `ch57x-keyboard-tool` HID packet builders for WCH CH57x mini macro pads.

/// Fixed HID output report length (1-byte report ID + 64-byte zero-padded payload).
pub const REPORT_LEN: usize = 65;
/// Standard CH57x HID report ID (some firmware revisions use `0x00`).
pub const DEFAULT_REPORT_ID: u8 = 0x03;
/// Fallback CH57x HID report ID.
pub const FALLBACK_REPORT_ID: u8 = 0x00;
/// Vendor HID usage page for CH57x programming interface.
pub const VENDOR_USAGE_PAGE: u16 = 0xFF00;

/// CH57x wire command opcodes.
pub const CMD_LAYER: u8 = 0xA1;
pub const CMD_KEY_BINDING: u8 = 0xFE;
pub const CMD_LED_MODE: u8 = 0xB0;
pub const CMD_COMMIT: u8 = 0xAA;

/// Binding type discriminators inside `CMD_KEY_BINDING`.
pub const BINDING_TYPE_KEY: u8 = 0x01;
pub const BINDING_TYPE_MEDIA: u8 = 0x02;
/// LED mode register byte inside `CMD_LED_MODE`.
pub const LED_REGISTER: u8 = 0x18;

/// Builds a 65-byte layer-selection packet (`0xA1`).
pub fn build_layer_packet(report_id: u8, layer: u8) -> [u8; REPORT_LEN] {
    let mut report = [0u8; REPORT_LEN];
    report[0] = report_id;
    report[1] = CMD_LAYER;
    report[2] = layer;
    report
}

/// Builds a 65-byte keyboard chord binding packet (`0xFE`, type `0x01`) targeting
/// `key_id` (1-based key index or knob control ID `13..`) on layer 1.
pub fn build_key_packet(
    report_id: u8,
    key_id: u8,
    modifiers: u8,
    hid_usage: u8,
) -> [u8; REPORT_LEN] {
    build_key_packet_for_layer(report_id, 1, key_id, modifiers, hid_usage)
}

/// Builds a 65-byte keyboard chord binding packet (`0xFE`, type `0x01`) for a specific `layer`.
pub fn build_key_packet_for_layer(
    report_id: u8,
    layer: u8,
    key_id: u8,
    modifiers: u8,
    hid_usage: u8,
) -> [u8; REPORT_LEN] {
    let mut report = [0u8; REPORT_LEN];
    report[0] = report_id;
    report[1] = CMD_KEY_BINDING;
    report[2] = key_id;
    report[3] = layer;
    report[4] = BINDING_TYPE_KEY;
    report[5] = 0x01; // single chord sequence length
    report[6] = 0x00; // step index 0
    report[7] = modifiers;
    report[8] = hid_usage;
    report
}

/// Builds a 65-byte HID Consumer Control media binding packet (`0xFE`, type `0x02`)
/// targeting `key_id` on layer 1 with little-endian `consumer_usage`.
pub fn build_media_packet(report_id: u8, key_id: u8, consumer_usage: u16) -> [u8; REPORT_LEN] {
    build_media_packet_for_layer(report_id, 1, key_id, consumer_usage)
}

/// Builds a 65-byte HID Consumer Control media binding packet (`0xFE`, type `0x02`) for a specific `layer`.
pub fn build_media_packet_for_layer(
    report_id: u8,
    layer: u8,
    key_id: u8,
    consumer_usage: u16,
) -> [u8; REPORT_LEN] {
    let mut report = [0u8; REPORT_LEN];
    report[0] = report_id;
    report[1] = CMD_KEY_BINDING;
    report[2] = key_id;
    report[3] = layer;
    report[4] = BINDING_TYPE_MEDIA;
    report[5..7].copy_from_slice(&consumer_usage.to_le_bytes());
    report
}

/// Builds a 65-byte LED mode configuration packet (`0xB0`, register `0x18`).
pub fn build_led_packet(report_id: u8, mode: u8) -> [u8; REPORT_LEN] {
    let mut report = [0u8; REPORT_LEN];
    report[0] = report_id;
    report[1] = CMD_LED_MODE;
    report[2] = LED_REGISTER;
    report[3] = mode;
    report
}

/// Builds a 65-byte flash commit packet (`0xAA 0xAA`).
pub fn build_commit_packet(report_id: u8) -> [u8; REPORT_LEN] {
    let mut report = [0u8; REPORT_LEN];
    report[0] = report_id;
    report[1] = CMD_COMMIT;
    report[2] = CMD_COMMIT;
    report
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn builds_layer_key_media_led_and_commit_packets() {
        let layer = build_layer_packet(DEFAULT_REPORT_ID, 2);
        assert_eq!(&layer[..4], &[0x03, 0xA1, 0x02, 0x00]);
        assert!(layer[3..].iter().all(|&b| b == 0));

        // Ctrl+C => modifier 0x01, HID usage 0x06
        let key = build_key_packet(DEFAULT_REPORT_ID, 1, 0x01, 0x06);
        assert_eq!(
            &key[..10],
            &[0x03, 0xFE, 0x01, 0x01, 0x01, 0x01, 0x00, 0x01, 0x06, 0x00]
        );
        assert!(key[9..].iter().all(|&b| b == 0));

        // Play/Pause => Consumer Usage 0x00CD (little-endian: 0xCD, 0x00)
        let media = build_media_packet(FALLBACK_REPORT_ID, 3, 0x00CD);
        assert_eq!(&media[..8], &[0x00, 0xFE, 0x03, 0x01, 0x02, 0xCD, 0x00, 0x00]);
        assert!(media[7..].iter().all(|&b| b == 0));

        // Reactive LED mode (2)
        let led = build_led_packet(DEFAULT_REPORT_ID, 2);
        assert_eq!(&led[..5], &[0x03, 0xB0, 0x18, 0x02, 0x00]);
        assert!(led[4..].iter().all(|&b| b == 0));

        // Flash commit
        let commit = build_commit_packet(DEFAULT_REPORT_ID);
        assert_eq!(&commit[..4], &[0x03, 0xAA, 0xAA, 0x00]);
        assert!(commit[3..].iter().all(|&b| b == 0));
    }
}
