//! Pure Ulanzi D200 / D200H / D200X `0x7C 0x7C` 1024-byte USB HID protocol codecs.

use std::io::{Cursor, Error, ErrorKind, Write};
use std::time::{SystemTime, UNIX_EPOCH};

use decksmith_protocol::DeckEvent;
use serde_json::json;
use zip::write::SimpleFileOptions;
use zip::{CompressionMethod, ZipWriter};

/// Frame magic bytes (`0x7C, 0x7C`).
pub const MAGIC_0: u8 = 0x7C;
pub const MAGIC_1: u8 = 0x7C;
/// Fixed header size inside the 1024-byte HID payload (`magic(2) + cmd_be(2) + len_le(4)`).
pub const HEADER_LEN: usize = 8;
/// HID payload size per USB report.
pub const PACKET_SIZE: usize = 1024;
/// Full HID report buffer length including leading `0x00` report ID.
pub const HID_REPORT_LEN: usize = PACKET_SIZE + 1;

/// Ulanzi command opcodes.
pub const CMD_SET_BUTTONS: u16 = 0x0001;
pub const CMD_KEEP_ALIVE: u16 = 0x0006;
pub const CMD_SET_BRIGHTNESS: u16 = 0x000A;
pub const CMD_SET_LABEL_STYLE: u16 = 0x000B;
pub const CMD_PARTIAL_UPDATE: u16 = 0x000D;
pub const CMD_INPUT_EVENT: u16 = 0x0101;
pub const CMD_INPUT_EVENT_ALT: u16 = 0x0102;

/// Key grid dimensions and hardware input bases for D200 / D200H / D200X.
pub const KEY_COUNT: u8 = 14;
pub const COLUMNS: u8 = 5;
pub const SIDE_BUTTON_BASE: u8 = 15;
pub const SIDE_BUTTON_COUNT: u8 = 2;
pub const DIAL_BASE: u8 = 17;
pub const DIAL_COUNT: u8 = 3;

/// Splits a command and arbitrary payload into 1025-byte HID reports (`0x00` report ID + 1024B).
///
/// The first report begins with `[0x00, 0x7C, 0x7C, cmd_hi, cmd_lo, len_le(4), data...]`;
/// any remaining payload bytes follow in zero-padded 1024-byte continuation reports.
pub fn frame_command(cmd: u16, payload: &[u8]) -> Vec<Vec<u8>> {
    let first_cap = PACKET_SIZE - HEADER_LEN;
    let first_len = payload.len().min(first_cap);

    let mut packets = Vec::new();

    let mut first = vec![0u8; HID_REPORT_LEN];
    first[0] = 0x00;
    first[1] = MAGIC_0;
    first[2] = MAGIC_1;
    first[3..5].copy_from_slice(&cmd.to_be_bytes());
    first[5..9].copy_from_slice(&(payload.len() as u32).to_le_bytes());
    if first_len > 0 {
        first[1 + HEADER_LEN..1 + HEADER_LEN + first_len].copy_from_slice(&payload[..first_len]);
    }
    packets.push(first);

    for chunk in payload[first_len..].chunks(PACKET_SIZE) {
        let mut pkt = vec![0u8; HID_REPORT_LEN];
        pkt[0] = 0x00;
        pkt[1..1 + chunk.len()].copy_from_slice(chunk);
        packets.push(pkt);
    }

    packets
}

/// Builds a brightness packet (`0x000A`), clamping `percent` to `0..=100`.
pub fn set_brightness(percent: u8) -> Vec<u8> {
    let clamped = percent.min(100);
    let ascii = clamped.to_string();
    frame_command(CMD_SET_BRIGHTNESS, ascii.as_bytes())
        .into_iter()
        .next()
        .unwrap_or_else(|| vec![0u8; HID_REPORT_LEN])
}

/// Builds a periodic keep-alive heartbeat packet (`0x0006`) carrying `1|0|0|HH:MM:SS|0`.
pub fn keep_alive() -> Vec<u8> {
    let secs = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs() % 86_400)
        .unwrap_or(0);
    let h = secs / 3600;
    let m = (secs % 3600) / 60;
    let s = secs % 60;
    let payload = format!("1|0|0|{h:02}:{m:02}:{s:02}|0");
    frame_command(CMD_KEEP_ALIVE, payload.as_bytes())
        .into_iter()
        .next()
        .unwrap_or_else(|| vec![0u8; HID_REPORT_LEN])
}

/// Builds an in-memory ZIP bundle for `CMD_SET_BUTTONS` containing `manifest.json`
/// keyed by `<col>_<row>` and `<key_index>.png`.
pub fn build_button_zip(key_index: u8, png_bytes: &[u8]) -> Result<Vec<u8>, Error> {
    if key_index >= KEY_COUNT {
        return Err(Error::new(
            ErrorKind::InvalidInput,
            format!("key_index {key_index} out of range (0..{KEY_COUNT})"),
        ));
    }
    if png_bytes.is_empty() {
        return Err(Error::new(
            ErrorKind::InvalidInput,
            "PNG payload cannot be empty",
        ));
    }

    let col = key_index % COLUMNS;
    let row = key_index / COLUMNS;
    let coord_key = format!("{col}_{row}");
    let icon_name = format!("{key_index}.png");

    let manifest = json!({
        coord_key: {
            "State": 0,
            "ViewParam": [
                {
                    "Icon": icon_name,
                    "Text": ""
                }
            ]
        }
    });
    let manifest_bytes = serde_json::to_vec(&manifest).map_err(Error::other)?;

    let mut writer = ZipWriter::new(Cursor::new(Vec::new()));
    let deflated = SimpleFileOptions::default().compression_method(CompressionMethod::Deflated);
    let stored = SimpleFileOptions::default().compression_method(CompressionMethod::Stored);

    writer
        .start_file("manifest.json", deflated)
        .map_err(Error::other)?;
    writer.write_all(&manifest_bytes)?;

    writer
        .start_file(format!("{key_index}.png"), stored)
        .map_err(Error::other)?;
    writer.write_all(png_bytes)?;

    let cursor = writer.finish().map_err(Error::other)?;
    Ok(cursor.into_inner())
}

/// Parses an Ulanzi HID input report (`0x0101` / `0x0102`, with or without leading `0x00`)
/// into a unified [`DeckEvent`]:
/// - `0..=13`: LCD keys (`0` = release, `1` = press)
/// - `15..=16`: D200X side buttons (`0` = release, `1` = press)
/// - `17..=19`: D200X rotary dials (`0` = release, `1` = press, `2` = turn left, `3` = turn right)
pub fn parse_input_report(report: &[u8]) -> Option<DeckEvent> {
    let frame = if report.len() >= HEADER_LEN + 3
        && report[0] == 0x00
        && report[1] == MAGIC_0
        && report[2] == MAGIC_1
    {
        &report[1..]
    } else if report.len() >= HEADER_LEN + 2 && report[0] == MAGIC_0 && report[1] == MAGIC_1 {
        report
    } else {
        return None;
    };

    let cmd = u16::from_be_bytes([frame[2], frame[3]]);
    if cmd != CMD_INPUT_EVENT && cmd != CMD_INPUT_EVENT_ALT {
        return None;
    }

    let payload_len = u32::from_le_bytes([frame[4], frame[5], frame[6], frame[7]]) as usize;
    if payload_len < 2 || payload_len > frame.len() - HEADER_LEN {
        return None;
    }

    let raw_index = frame[HEADER_LEN];
    let state = frame[HEADER_LEN + 1];

    if raw_index < KEY_COUNT {
        return match state {
            0 => Some(DeckEvent::Key {
                index: raw_index,
                down: false,
            }),
            1 => Some(DeckEvent::Key {
                index: raw_index,
                down: true,
            }),
            _ => None,
        };
    }

    if (SIDE_BUTTON_BASE..SIDE_BUTTON_BASE + SIDE_BUTTON_COUNT).contains(&raw_index) {
        let index = raw_index - SIDE_BUTTON_BASE;
        return match state {
            0 => Some(DeckEvent::Button { index, down: false }),
            1 => Some(DeckEvent::Button { index, down: true }),
            _ => None,
        };
    }

    if (DIAL_BASE..DIAL_BASE + DIAL_COUNT).contains(&raw_index) {
        let index = raw_index - DIAL_BASE;
        return match state {
            0 => Some(DeckEvent::DialPress { index, down: false }),
            1 => Some(DeckEvent::DialPress { index, down: true }),
            2 => Some(DeckEvent::Dial { index, delta: -1 }),
            3 => Some(DeckEvent::Dial { index, delta: 1 }),
            _ => None,
        };
    }

    None
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Read;

    #[test]
    fn frames_single_and_multi_packet_commands() {
        let small = frame_command(CMD_SET_BRIGHTNESS, b"75");
        assert_eq!(small.len(), 1);
        assert_eq!(small[0].len(), HID_REPORT_LEN);
        assert_eq!(&small[0][0..9], &[0x00, 0x7C, 0x7C, 0x00, 0x0A, 0x02, 0x00, 0x00, 0x00]);
        assert_eq!(&small[0][9..11], b"75");

        let large_payload: Vec<u8> = (0..2500u32).map(|i| (i & 0xFF) as u8).collect();
        let packets = frame_command(CMD_SET_BUTTONS, &large_payload);
        // 1016 bytes in first packet + 1024 in second + 460 in third = 3 packets
        assert_eq!(packets.len(), 3);
        assert!(packets.iter().all(|p| p.len() == HID_REPORT_LEN && p[0] == 0x00));
        assert_eq!(u32::from_le_bytes([packets[0][5], packets[0][6], packets[0][7], packets[0][8]]), 2500);
        assert_eq!(&packets[0][9..1025], &large_payload[..1016]);
        assert_eq!(&packets[1][1..1025], &large_payload[1016..2040]);
        assert_eq!(&packets[2][1..461], &large_payload[2040..2500]);
        assert!(packets[2][461..].iter().all(|&b| b == 0));
    }

    #[test]
    fn builds_brightness_and_keepalive_packets() {
        let bright = set_brightness(150);
        assert_eq!(bright.len(), HID_REPORT_LEN);
        assert_eq!(&bright[3..5], &CMD_SET_BRIGHTNESS.to_be_bytes());
        assert_eq!(&bright[9..12], b"100");

        let ka = keep_alive();
        assert_eq!(ka.len(), HID_REPORT_LEN);
        assert_eq!(&ka[3..5], &CMD_KEEP_ALIVE.to_be_bytes());
        let len = u32::from_le_bytes([ka[5], ka[6], ka[7], ka[8]]) as usize;
        let text = std::str::from_utf8(&ka[9..9 + len]).unwrap();
        assert!(text.starts_with("1|0|0|"));
        assert!(text.ends_with("|0"));
    }

    #[test]
    fn builds_valid_button_zip_with_manifest_and_png() {
        let fake_png = b"\x89PNG\r\n\x1a\nfake-image-data";
        let zip_bytes = build_button_zip(7, fake_png).unwrap();

        let mut archive = zip::ZipArchive::new(Cursor::new(zip_bytes)).unwrap();
        let mut manifest_text = String::new();
        archive
            .by_name("manifest.json")
            .unwrap()
            .read_to_string(&mut manifest_text)
            .unwrap();
        let manifest: serde_json::Value = serde_json::from_str(&manifest_text).unwrap();
        // index 7 on 5-column grid => col 2, row 1 => "2_1"
        assert_eq!(manifest["2_1"]["State"], 0);
        assert_eq!(manifest["2_1"]["ViewParam"][0]["Icon"], "7.png");

        let mut extracted_png = Vec::new();
        archive
            .by_name("7.png")
            .unwrap()
            .read_to_end(&mut extracted_png)
            .unwrap();
        assert_eq!(extracted_png, fake_png);

        assert!(build_button_zip(14, fake_png).is_err());
        assert!(build_button_zip(0, &[]).is_err());
    }

    #[test]
    fn parses_keys_side_buttons_and_d200x_dials() {
        let key_down = frame_command(CMD_INPUT_EVENT, &[0, 1]).pop().unwrap();
        assert_eq!(
            parse_input_report(&key_down),
            Some(DeckEvent::Key {
                index: 0,
                down: true
            })
        );

        let key_up = frame_command(CMD_INPUT_EVENT_ALT, &[13, 0]).pop().unwrap();
        // Also test without leading 0x00 report ID
        assert_eq!(
            parse_input_report(&key_up[1..]),
            Some(DeckEvent::Key {
                index: 13,
                down: false
            })
        );

        let side_btn = frame_command(CMD_INPUT_EVENT, &[16, 1]).pop().unwrap();
        assert_eq!(
            parse_input_report(&side_btn),
            Some(DeckEvent::Button {
                index: 1,
                down: true
            })
        );

        let dial_left = frame_command(CMD_INPUT_EVENT, &[17, 2]).pop().unwrap();
        assert_eq!(
            parse_input_report(&dial_left),
            Some(DeckEvent::Dial {
                index: 0,
                delta: -1
            })
        );

        let dial_right = frame_command(CMD_INPUT_EVENT, &[19, 3]).pop().unwrap();
        assert_eq!(
            parse_input_report(&dial_right),
            Some(DeckEvent::Dial { index: 2, delta: 1 })
        );

        let dial_press = frame_command(CMD_INPUT_EVENT, &[18, 1]).pop().unwrap();
        assert_eq!(
            parse_input_report(&dial_press),
            Some(DeckEvent::DialPress {
                index: 1,
                down: true
            })
        );

        // Unmapped gap index 14 and non-input command
        let gap = frame_command(CMD_INPUT_EVENT, &[14, 1]).pop().unwrap();
        assert_eq!(parse_input_report(&gap), None);
        assert_eq!(parse_input_report(&set_brightness(50)), None);
    }
}
