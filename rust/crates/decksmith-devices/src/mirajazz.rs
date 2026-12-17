//! Pure Mirabox / Ajazz (`mirajazz` CRT) USB HID protocol codecs.

use decksmith_protocol::DeckEvent;

/// Standard packet payload size for V1/V2 Mirajazz decks (e.g. AKP153E, AKP03).
pub const DEFAULT_PACKET_SIZE: usize = 512;
/// Extended packet payload size for V3 Mirajazz decks (e.g. AKP05, N3, N4).
pub const LARGE_PACKET_SIZE: usize = 1024;
/// Leading ASCII command header for all Mirajazz CRT packets.
pub const CRT_PREFIX: &[u8; 5] = b"CRT\0\0";
/// Leading ASCII acknowledgment prefix for Mirajazz input reports.
pub const ACK_HEADER: &[u8; 9] = b"ACK\0\0OK\0\0";

/// Builds a single zero-padded HID output report with leading `0x00` report ID
/// followed by `packet_size` payload bytes.
pub fn build_packet(packet_size: usize, payload: &[u8]) -> Vec<u8> {
    let mut packet = vec![0u8; packet_size + 1];
    packet[0] = 0x00;
    let copy_len = payload.len().min(packet_size);
    packet[1..1 + copy_len].copy_from_slice(&payload[..copy_len]);
    packet
}

/// Builds a `CRT\0\0` + 3-byte opcode + arguments HID output report.
pub fn build_crt_command(packet_size: usize, opcode: &[u8; 3], args: &[u8]) -> Vec<u8> {
    let mut payload = Vec::with_capacity(CRT_PREFIX.len() + opcode.len() + args.len());
    payload.extend_from_slice(CRT_PREFIX);
    payload.extend_from_slice(opcode);
    payload.extend_from_slice(args);
    build_packet(packet_size, &payload)
}

/// Builds the display wake command (`DIS`).
pub fn wake(packet_size: usize) -> Vec<u8> {
    build_crt_command(packet_size, b"DIS", &[])
}

/// Builds the periodic keep-alive handshake (`HAN`).
pub fn keep_alive(packet_size: usize) -> Vec<u8> {
    build_crt_command(packet_size, b"HAN", &[])
}

/// Builds a brightness command (`LIG`), clamping `percent` to `0..=100`.
pub fn set_brightness(packet_size: usize, percent: u8) -> Vec<u8> {
    build_crt_command(packet_size, b"LIG", &[0x00, 0x00, percent.min(100)])
}

/// Builds a clear-all-keys command (`CLE` with `0xFF`).
pub fn clear_all(packet_size: usize) -> Vec<u8> {
    build_crt_command(packet_size, b"CLE", &[0x00, 0x00, 0x00, 0xFF])
}

/// Builds a screen refresh/commit command (`STP`).
pub fn refresh(packet_size: usize) -> Vec<u8> {
    build_crt_command(packet_size, b"STP", &[])
}

/// Builds the complete packet sequence to upload a JPEG key image:
/// 1. `BAT` header packet containing big-endian `u32` byte length + 1-based key index
/// 2. Zero-padded raw JPEG data frames of `packet_size` bytes each
/// 3. Trailing `STP` refresh packet
pub fn upload_key_image_packets(
    packet_size: usize,
    key_index_0based: u8,
    jpeg_bytes: &[u8],
) -> Vec<Vec<u8>> {
    if packet_size == 0 || jpeg_bytes.is_empty() {
        return Vec::new();
    }

    let len_be = (jpeg_bytes.len() as u32).to_be_bytes();
    let bat_args = [
        len_be[0],
        len_be[1],
        len_be[2],
        len_be[3],
        key_index_0based.saturating_add(1),
    ];

    let chunk_count = jpeg_bytes.len().div_ceil(packet_size);
    let mut packets = Vec::with_capacity(chunk_count + 2);
    packets.push(build_crt_command(packet_size, b"BAT", &bat_args));

    for chunk in jpeg_bytes.chunks(packet_size) {
        packets.push(build_packet(packet_size, chunk));
    }

    packets.push(refresh(packet_size));
    packets
}

/// Parses a Mirajazz HID input report (`ACK\0\0OK\0\0`, with or without leading `0x00` report ID)
/// into a unified [`DeckEvent`].
///
/// Protocol versions `< 3` report press-only events; version `>= 3` includes an explicit
/// press/release state byte at offset 10.
pub fn parse_input_report(
    report: &[u8],
    protocol_version: u8,
    dial_count: u8,
) -> Option<DeckEvent> {
    let payload = if report.len() >= ACK_HEADER.len() + 2
        && report[0] == 0x00
        && &report[1..1 + ACK_HEADER.len()] == ACK_HEADER
    {
        &report[1..]
    } else if report.len() >= ACK_HEADER.len() + 1 && &report[..ACK_HEADER.len()] == ACK_HEADER {
        report
    } else {
        return None;
    };

    let code = payload[9];
    if code == 0x00 {
        return None;
    }

    let down = if protocol_version >= 3 {
        payload.get(10).copied().unwrap_or(0) != 0
    } else {
        true
    };

    // Rotary encoders (4-dial AKP05/N4, 3-dial AKP03/N3, and generic 1-2 dial decks)
    if dial_count > 0 {
        if let Some(evt) = decode_dial(code, down, dial_count) {
            return Some(evt);
        }
    }

    // Physical side / bottom buttons (AKP03 / N3)
    match code {
        0x25 => return Some(DeckEvent::Button { index: 0, down }),
        0x30 => return Some(DeckEvent::Button { index: 1, down }),
        0x31 => return Some(DeckEvent::Button { index: 2, down }),
        _ => {}
    }

    // Standard 1-based LCD keys (0x01..=0x20)
    if (1..=32).contains(&code) {
        return Some(DeckEvent::Key {
            index: code - 1,
            down,
        });
    }

    None
}

fn decode_dial(code: u8, down: bool, dial_count: u8) -> Option<DeckEvent> {
    if dial_count >= 4 {
        let twist = match code {
            0xA0 => Some((0, -1)),
            0xA1 => Some((0, 1)),
            0x50 => Some((1, -1)),
            0x51 => Some((1, 1)),
            0x90 => Some((2, -1)),
            0x91 => Some((2, 1)),
            0x70 => Some((3, -1)),
            0x71 => Some((3, 1)),
            _ => None,
        };
        if let Some((index, delta)) = twist {
            if index < dial_count {
                return Some(DeckEvent::Dial { index, delta });
            }
        }

        let press = match code {
            0x37 => Some(0),
            0x35 => Some(1),
            0x33 => Some(2),
            0x36 => Some(3),
            _ => None,
        };
        if let Some(index) = press {
            if index < dial_count {
                return Some(DeckEvent::DialPress { index, down });
            }
        }
        return None;
    }

    if dial_count == 3 {
        let twist = match code {
            0x90 => Some((0, -1)),
            0x91 => Some((0, 1)),
            0x50 => Some((1, -1)),
            0x51 => Some((1, 1)),
            0x60 => Some((2, -1)),
            0x61 => Some((2, 1)),
            _ => None,
        };
        if let Some((index, delta)) = twist {
            return Some(DeckEvent::Dial { index, delta });
        }

        let press = match code {
            0x33 => Some(0),
            0x34 => Some(1),
            0x35 => Some(2),
            _ => None,
        };
        if let Some(index) = press {
            return Some(DeckEvent::DialPress { index, down });
        }
        return None;
    }

    let twist = match code {
        0x50 => Some((0, -1)),
        0x51 => Some((0, 1)),
        0x60 => Some((1, -1)),
        0x61 => Some((1, 1)),
        _ => None,
    };
    if let Some((index, delta)) = twist {
        if index < dial_count {
            return Some(DeckEvent::Dial { index, delta });
        }
    }

    let press = match code {
        0x33 => Some(0),
        0x34 => Some(1),
        _ => None,
    };
    if let Some(index) = press {
        if index < dial_count {
            return Some(DeckEvent::DialPress { index, down });
        }
    }

    None
}

#[cfg(test)]
mod tests {
    use super::*;

    fn make_ack(with_report_id: bool, code: u8, state: Option<u8>) -> Vec<u8> {
        let mut buf = Vec::new();
        if with_report_id {
            buf.push(0x00);
        }
        buf.extend_from_slice(ACK_HEADER);
        buf.push(code);
        if let Some(s) = state {
            buf.push(s);
        }
        buf
    }

    #[test]
    fn builds_crt_commands_and_clamps_brightness() {
        let w = wake(DEFAULT_PACKET_SIZE);
        assert_eq!(w.len(), DEFAULT_PACKET_SIZE + 1);
        assert_eq!(w[0], 0x00);
        assert_eq!(&w[1..9], b"CRT\0\0DIS");

        let b = set_brightness(DEFAULT_PACKET_SIZE, 180);
        assert_eq!(&b[1..12], b"CRT\0\0LIG\0\0\x64");

        let c = clear_all(LARGE_PACKET_SIZE);
        assert_eq!(c.len(), LARGE_PACKET_SIZE + 1);
        assert_eq!(&c[1..13], b"CRT\0\0CLE\0\0\0\xFF");

        let s = refresh(DEFAULT_PACKET_SIZE);
        assert_eq!(&s[1..9], b"CRT\0\0STP");
    }

    #[test]
    fn uploads_key_image_with_bat_chunks_and_stp() {
        let jpeg = vec![0xAB; 1200];
        let packets = upload_key_image_packets(512, 4, &jpeg);
        // 1 BAT + 3 data chunks (512 + 512 + 176) + 1 STP = 5 packets
        assert_eq!(packets.len(), 5);
        assert!(packets.iter().all(|p| p.len() == 513 && p[0] == 0x00));

        // BAT header: big-endian 1200 (0x000004B0) + 1-based key index 5
        assert_eq!(&packets[0][1..9], b"CRT\0\0BAT");
        assert_eq!(&packets[0][9..14], &[0x00, 0x00, 0x04, 0xB0, 0x05]);

        // Data chunks
        assert!(packets[1][1..513].iter().all(|&b| b == 0xAB));
        assert!(packets[2][1..513].iter().all(|&b| b == 0xAB));
        assert!(packets[3][1..177].iter().all(|&b| b == 0xAB));
        assert!(packets[3][177..].iter().all(|&b| b == 0x00));

        // Trailing STP
        assert_eq!(&packets[4][1..9], b"CRT\0\0STP");

        assert!(upload_key_image_packets(512, 0, &[]).is_empty());
    }

    #[test]
    fn parses_keys_dials_and_side_buttons() {
        // V2 key press with leading 0x00
        let r1 = make_ack(true, 0x01, None);
        assert_eq!(
            parse_input_report(&r1, 2, 3),
            Some(DeckEvent::Key {
                index: 0,
                down: true
            })
        );

        // V3 key release without leading 0x00
        let r2 = make_ack(false, 0x06, Some(0x00));
        assert_eq!(
            parse_input_report(&r2, 3, 4),
            Some(DeckEvent::Key {
                index: 5,
                down: false
            })
        );

        // 3-dial turns and click (AKP03 / N3)
        assert_eq!(
            parse_input_report(&make_ack(true, 0x90, Some(1)), 3, 3),
            Some(DeckEvent::Dial {
                index: 0,
                delta: -1
            })
        );
        assert_eq!(
            parse_input_report(&make_ack(true, 0x61, Some(1)), 3, 3),
            Some(DeckEvent::Dial { index: 2, delta: 1 })
        );
        assert_eq!(
            parse_input_report(&make_ack(true, 0x34, Some(0)), 3, 3),
            Some(DeckEvent::DialPress {
                index: 1,
                down: false
            })
        );

        // 4-dial turns and click (AKP05 / N4)
        assert_eq!(
            parse_input_report(&make_ack(false, 0xA1, Some(1)), 3, 4),
            Some(DeckEvent::Dial { index: 0, delta: 1 })
        );
        assert_eq!(
            parse_input_report(&make_ack(false, 0x70, Some(1)), 3, 4),
            Some(DeckEvent::Dial {
                index: 3,
                delta: -1
            })
        );
        assert_eq!(
            parse_input_report(&make_ack(false, 0x36, Some(1)), 3, 4),
            Some(DeckEvent::DialPress {
                index: 3,
                down: true
            })
        );

        // Side buttons
        assert_eq!(
            parse_input_report(&make_ack(true, 0x25, Some(1)), 3, 3),
            Some(DeckEvent::Button {
                index: 0,
                down: true
            })
        );
        assert_eq!(
            parse_input_report(&make_ack(true, 0x31, Some(0)), 3, 3),
            Some(DeckEvent::Button {
                index: 2,
                down: false
            })
        );

        // Invalid header or zero code
        assert_eq!(parse_input_report(b"NOPE000000000", 3, 3), None);
        assert_eq!(parse_input_report(&make_ack(true, 0x00, Some(1)), 3, 3), None);
    }
}
