//! Pure-`std::net` HTTP/1.1 client for local-LAN Elgato Key Light / Air / Mini devices.
//!
//! Zero external HTTP dependencies are required. To prevent SSRF abuse, all requests
//! are strictly restricted by [`validate_local_host`] to private, loopback, or
//! link-local IPv4 literals only (no DNS resolution and no public/routable addresses).

use std::io::{Read, Write};
use std::net::{IpAddr, Ipv4Addr, SocketAddr, TcpStream};
use std::time::Duration;

use serde::{Deserialize, Deserializer, Serialize};
use thiserror::Error;

/// Default Elgato Key Light HTTP control port.
pub const DEFAULT_PORT: u16 = 9123;
/// Elgato Key Light REST endpoint path.
pub const LIGHTS_PATH: &str = "/elgato/lights";
/// Minimum supported color temperature in mireds (~7000K cool daylight).
pub const MIN_MIREDS: u16 = 143;
/// Maximum supported color temperature in mireds (~2900K warm tungsten).
pub const MAX_MIREDS: u16 = 344;

const IO_TIMEOUT: Duration = Duration::from_millis(1500);
const MAX_RESPONSE_BYTES: usize = 64 * 1024;

/// Errors returned by local Elgato Key Light HTTP requests.
#[derive(Debug, Error)]
pub enum KeyLightError {
    #[error("host '{0}' is not an allowed local IPv4 address")]
    DisallowedHost(String),
    #[error("invalid TCP port {0}")]
    InvalidPort(u16),
    #[error("network I/O error: {0}")]
    Io(#[from] std::io::Error),
    #[error("HTTP error {status}: {reason}")]
    HttpStatus { status: u16, reason: String },
    #[error("invalid HTTP response: {0}")]
    InvalidResponse(String),
    #[error("JSON parse error: {0}")]
    Json(#[from] serde_json::Error),
}

/// Normalized state of an Elgato Key Light / Air / Mini fixture.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct KeyLightState {
    pub on: bool,
    /// Brightness percentage (`0..=100`).
    pub brightness: u8,
    /// Color temperature in Kelvin (`~2900..=7000`).
    pub temperature_kelvin: u16,
}

/// Converts color temperature in Kelvin to Elgato mireds (`clamp(1_000_000 / kelvin, 143, 344)`).
pub fn kelvin_to_mireds(kelvin: u16) -> u16 {
    if kelvin == 0 {
        return MAX_MIREDS;
    }
    let mireds = (1_000_000.0 / f64::from(kelvin)).round() as u32;
    mireds.clamp(u32::from(MIN_MIREDS), u32::from(MAX_MIREDS)) as u16
}

/// Converts Elgato mireds (`143..=344`) back to color temperature in Kelvin.
pub fn mireds_to_kelvin(mireds: u16) -> u16 {
    let clamped = mireds.clamp(MIN_MIREDS, MAX_MIREDS);
    (1_000_000.0 / f64::from(clamped)).round() as u16
}

/// Validates that `host` is a literal local IPv4 address within private, loopback,
/// or link-local ranges (`127.0.0.0/8`, `10.0.0.0/8`, `172.16.0.0/12`,
/// `192.168.0.0/16`, `169.254.0.0/16`).
///
/// Hostnames, IPv6 addresses, and all public/special IPv4 ranges are rejected to
/// eliminate SSRF and DNS-rebinding risk.
pub fn validate_local_host(host: &str) -> Result<IpAddr, KeyLightError> {
    let trimmed = host.trim();
    let ip: Ipv4Addr = trimmed
        .parse()
        .map_err(|_| KeyLightError::DisallowedHost(host.to_string()))?;

    let [a, b, _, _] = ip.octets();
    let allowed = a == 127
        || a == 10
        || (a == 172 && (16..=31).contains(&b))
        || (a == 192 && b == 168)
        || (a == 169 && b == 254);

    if allowed {
        Ok(IpAddr::V4(ip))
    } else {
        Err(KeyLightError::DisallowedHost(host.to_string()))
    }
}

/// Reads the current light state via `GET /elgato/lights`.
pub fn get_state(host: &str, port: u16) -> Result<KeyLightState, KeyLightError> {
    let ip = validate_local_host(host)?;
    if port == 0 {
        return Err(KeyLightError::InvalidPort(port));
    }

    let request = build_http_request("GET", ip, port, LIGHTS_PATH, None);
    let raw_response = send_http_request(ip, port, &request)?;
    let body = parse_http_response(&raw_response)?;
    parse_lights_json(&body)
}

/// Updates the light state via `PUT /elgato/lights` and returns the confirmed state.
pub fn set_state(
    host: &str,
    port: u16,
    state: KeyLightState,
) -> Result<KeyLightState, KeyLightError> {
    let ip = validate_local_host(host)?;
    if port == 0 {
        return Err(KeyLightError::InvalidPort(port));
    }

    let payload = serialize_lights_json(state);
    let request = build_http_request("PUT", ip, port, LIGHTS_PATH, Some(&payload));
    let raw_response = send_http_request(ip, port, &request)?;
    let body = parse_http_response(&raw_response)?;

    if body.trim().is_empty() {
        let mireds = kelvin_to_mireds(state.temperature_kelvin);
        return Ok(KeyLightState {
            on: state.on,
            brightness: state.brightness.min(100),
            temperature_kelvin: mireds_to_kelvin(mireds),
        });
    }

    parse_lights_json(&body)
}

/// Formats a minimal HTTP/1.1 request targeting an Elgato Key Light endpoint.
pub fn build_http_request(
    method: &str,
    host: IpAddr,
    port: u16,
    path: &str,
    body: Option<&str>,
) -> String {
    match body {
        Some(json_body) => format!(
            "{method} {path} HTTP/1.1\r\nHost: {host}:{port}\r\nAccept: application/json\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{json_body}",
            json_body.len()
        ),
        None => format!(
            "{method} {path} HTTP/1.1\r\nHost: {host}:{port}\r\nAccept: application/json\r\nConnection: close\r\n\r\n"
        ),
    }
}

/// Serializes a [`KeyLightState`] into the Elgato `/elgato/lights` PUT JSON body.
pub fn serialize_lights_json(state: KeyLightState) -> String {
    let on_flag: u8 = u8::from(state.on);
    let brightness = state.brightness.min(100);
    let temperature = kelvin_to_mireds(state.temperature_kelvin);
    format!(
        "{{\"numberOfLights\":1,\"lights\":[{{\"on\":{on_flag},\"brightness\":{brightness},\"temperature\":{temperature}}}]}}"
    )
}

/// Parses an Elgato `/elgato/lights` JSON payload into [`KeyLightState`].
pub fn parse_lights_json(body: &str) -> Result<KeyLightState, KeyLightError> {
    let parsed: ElgatoLightsPayload = serde_json::from_str(body)?;
    let light = parsed.lights.into_iter().next().ok_or_else(|| {
        KeyLightError::InvalidResponse("response contained no lights entries".to_string())
    })?;

    Ok(KeyLightState {
        on: light.on,
        brightness: light.brightness.min(100),
        temperature_kelvin: mireds_to_kelvin(light.temperature),
    })
}

/// Parses a raw HTTP/1.1 response, validates a 2xx status code, and returns the decoded body.
pub fn parse_http_response(raw: &[u8]) -> Result<String, KeyLightError> {
    let header_end = raw
        .windows(4)
        .position(|w| w == b"\r\n\r\n")
        .ok_or_else(|| {
            KeyLightError::InvalidResponse("missing HTTP header terminator".to_string())
        })?;

    let header_text = std::str::from_utf8(&raw[..header_end])
        .map_err(|_| KeyLightError::InvalidResponse("non-UTF-8 HTTP headers".to_string()))?;
    let body_bytes = &raw[header_end + 4..];

    let mut lines = header_text.split("\r\n");
    let status_line = lines
        .next()
        .ok_or_else(|| KeyLightError::InvalidResponse("empty HTTP status line".to_string()))?;

    let mut parts = status_line.splitn(3, ' ');
    let version = parts.next().unwrap_or("");
    let status_str = parts.next().unwrap_or("");
    let reason = parts.next().unwrap_or("").trim().to_string();

    if !version.starts_with("HTTP/1.") {
        return Err(KeyLightError::InvalidResponse(format!(
            "unexpected HTTP version '{version}'"
        )));
    }
    let status: u16 = status_str.parse().map_err(|_| {
        KeyLightError::InvalidResponse(format!("invalid HTTP status '{status_str}'"))
    })?;

    if !(200..300).contains(&status) {
        return Err(KeyLightError::HttpStatus { status, reason });
    }

    let mut is_chunked = false;
    let mut content_length: Option<usize> = None;

    for line in lines {
        if let Some((name, value)) = line.split_once(':') {
            let key = name.trim();
            let val = value.trim();
            if key.eq_ignore_ascii_case("transfer-encoding")
                && val.to_ascii_lowercase().contains("chunked")
            {
                is_chunked = true;
            } else if key.eq_ignore_ascii_case("content-length") {
                if let Ok(len) = val.parse::<usize>() {
                    content_length = Some(len);
                }
            }
        }
    }

    let decoded = if is_chunked {
        decode_chunked_body(body_bytes)?
    } else if let Some(len) = content_length {
        if body_bytes.len() < len {
            return Err(KeyLightError::InvalidResponse(format!(
                "truncated HTTP body: expected {len} bytes, got {}",
                body_bytes.len()
            )));
        }
        body_bytes[..len].to_vec()
    } else {
        body_bytes.to_vec()
    };

    String::from_utf8(decoded)
        .map_err(|_| KeyLightError::InvalidResponse("non-UTF-8 HTTP body".to_string()))
}

fn decode_chunked_body(mut input: &[u8]) -> Result<Vec<u8>, KeyLightError> {
    let mut out = Vec::new();
    loop {
        let Some(crlf) = input.windows(2).position(|w| w == b"\r\n") else {
            return Err(KeyLightError::InvalidResponse(
                "malformed chunked transfer encoding".to_string(),
            ));
        };
        let size_line = std::str::from_utf8(&input[..crlf])
            .map_err(|_| KeyLightError::InvalidResponse("invalid chunk size line".to_string()))?;
        let hex_part = size_line.split(';').next().unwrap_or("").trim();
        let chunk_len = usize::from_str_radix(hex_part, 16).map_err(|_| {
            KeyLightError::InvalidResponse(format!("invalid chunk size '{hex_part}'"))
        })?;

        input = &input[crlf + 2..];
        if chunk_len == 0 {
            break;
        }
        if input.len() < chunk_len + 2 || &input[chunk_len..chunk_len + 2] != b"\r\n" {
            return Err(KeyLightError::InvalidResponse(
                "truncated chunked payload".to_string(),
            ));
        }
        out.extend_from_slice(&input[..chunk_len]);
        input = &input[chunk_len + 2..];
    }
    Ok(out)
}

fn send_http_request(ip: IpAddr, port: u16, request: &str) -> Result<Vec<u8>, KeyLightError> {
    let addr = SocketAddr::new(ip, port);
    let mut stream = TcpStream::connect_timeout(&addr, IO_TIMEOUT)?;
    stream.set_read_timeout(Some(IO_TIMEOUT))?;
    stream.set_write_timeout(Some(IO_TIMEOUT))?;
    stream.write_all(request.as_bytes())?;
    stream.flush()?;

    let mut response = Vec::with_capacity(512);
    let mut chunk = [0u8; 1024];
    loop {
        match stream.read(&mut chunk) {
            Ok(0) => break,
            Ok(n) => {
                if response.len().saturating_add(n) > MAX_RESPONSE_BYTES {
                    return Err(KeyLightError::InvalidResponse(
                        "HTTP response exceeded 64 KiB limit".to_string(),
                    ));
                }
                response.extend_from_slice(&chunk[..n]);
            }
            Err(err)
                if err.kind() == std::io::ErrorKind::WouldBlock
                    || err.kind() == std::io::ErrorKind::TimedOut =>
            {
                if !response.is_empty() {
                    break;
                }
                return Err(KeyLightError::Io(err));
            }
            Err(err) => return Err(KeyLightError::Io(err)),
        }
    }

    Ok(response)
}

#[derive(Deserialize)]
struct ElgatoLightsPayload {
    lights: Vec<ElgatoLightEntry>,
}

#[derive(Deserialize)]
struct ElgatoLightEntry {
    #[serde(deserialize_with = "deserialize_elgato_bool")]
    on: bool,
    brightness: u8,
    temperature: u16,
}

fn deserialize_elgato_bool<'de, D>(deserializer: D) -> Result<bool, D::Error>
where
    D: Deserializer<'de>,
{
    #[derive(Deserialize)]
    #[serde(untagged)]
    enum BoolOrInt {
        Bool(bool),
        Int(u64),
    }

    match BoolOrInt::deserialize(deserializer)? {
        BoolOrInt::Bool(b) => Ok(b),
        BoolOrInt::Int(n) => Ok(n != 0),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validates_only_local_ipv4_hosts() {
        for allowed in [
            "127.0.0.1",
            "127.10.20.30",
            "10.0.0.1",
            "10.255.255.254",
            "172.16.0.1",
            "172.31.255.254",
            "192.168.1.42",
            "169.254.10.20",
            " 192.168.0.10 ",
        ] {
            assert!(
                validate_local_host(allowed).is_ok(),
                "expected local host '{allowed}' to be accepted"
            );
        }

        for rejected in [
            "8.8.8.8",
            "1.1.1.1",
            "172.15.255.255",
            "172.32.0.1",
            "192.169.0.1",
            "100.64.0.1",
            "0.0.0.0",
            "255.255.255.255",
            "224.0.0.1",
            "localhost",
            "keylight.local",
            "example.com",
            "::1",
            "::ffff:127.0.0.1",
            "",
        ] {
            assert!(
                matches!(
                    validate_local_host(rejected),
                    Err(KeyLightError::DisallowedHost(_))
                ),
                "expected host '{rejected}' to be rejected"
            );
        }
    }

    #[test]
    fn converts_mireds_and_kelvin_roundtrip() {
        assert_eq!(kelvin_to_mireds(7000), 143);
        assert_eq!(kelvin_to_mireds(9000), 143);
        assert_eq!(kelvin_to_mireds(5000), 200);
        assert_eq!(kelvin_to_mireds(4000), 250);
        assert_eq!(kelvin_to_mireds(2900), 344);
        assert_eq!(kelvin_to_mireds(1500), 344);
        assert_eq!(kelvin_to_mireds(0), 344);

        // Every mired value in 143..=344 must round-trip losslessly through Kelvin.
        for mireds in MIN_MIREDS..=MAX_MIREDS {
            let kelvin = mireds_to_kelvin(mireds);
            assert_eq!(
                kelvin_to_mireds(kelvin),
                mireds,
                "round-trip failed for {mireds} mireds ({kelvin}K)"
            );
        }

        // Out-of-range mireds clamp cleanly.
        assert_eq!(mireds_to_kelvin(50), mireds_to_kelvin(MIN_MIREDS));
        assert_eq!(mireds_to_kelvin(900), mireds_to_kelvin(MAX_MIREDS));
    }

    #[test]
    fn frames_get_and_put_http_requests() {
        let ip = IpAddr::V4(Ipv4Addr::new(192, 168, 1, 55));

        let get_req = build_http_request("GET", ip, DEFAULT_PORT, LIGHTS_PATH, None);
        assert!(get_req.starts_with("GET /elgato/lights HTTP/1.1\r\n"));
        assert!(get_req.contains("Host: 192.168.1.55:9123\r\n"));
        assert!(get_req.contains("Connection: close\r\n"));
        assert!(get_req.ends_with("\r\n\r\n"));

        let body = serialize_lights_json(KeyLightState {
            on: true,
            brightness: 65,
            temperature_kelvin: 5000,
        });
        assert_eq!(
            body,
            r#"{"numberOfLights":1,"lights":[{"on":1,"brightness":65,"temperature":200}]}"#
        );

        let put_req = build_http_request("PUT", ip, DEFAULT_PORT, LIGHTS_PATH, Some(&body));
        assert!(put_req.starts_with("PUT /elgato/lights HTTP/1.1\r\n"));
        assert!(put_req.contains("Content-Type: application/json\r\n"));
        assert!(put_req.contains(&format!("Content-Length: {}\r\n", body.len())));
        assert!(put_req.ends_with(&format!("\r\n\r\n{body}")));
    }

    #[test]
    fn parses_http_and_elgato_json_responses() {
        let json = r#"{"numberOfLights":1,"lights":[{"on":1,"brightness":42,"temperature":200}]}"#;
        let raw = format!(
            "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\n\r\n{json}",
            json.len()
        );
        let body = parse_http_response(raw.as_bytes()).unwrap();
        let state = parse_lights_json(&body).unwrap();
        assert_eq!(
            state,
            KeyLightState {
                on: true,
                brightness: 42,
                temperature_kelvin: 5000,
            }
        );

        // Chunked response with boolean "on": false and brightness clamping
        let chunk_payload =
            r#"{"numberOfLights":1,"lights":[{"on":0,"brightness":120,"temperature":250}]}"#;
        let chunked = format!(
            "HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n{:X}\r\n{chunk_payload}\r\n0\r\n\r\n",
            chunk_payload.len()
        );
        let chunked_body = parse_http_response(chunked.as_bytes()).unwrap();
        let chunked_state = parse_lights_json(&chunked_body).unwrap();
        assert_eq!(
            chunked_state,
            KeyLightState {
                on: false,
                brightness: 100,
                temperature_kelvin: 4000,
            }
        );

        // Non-2xx status code returns HttpStatus error
        let err_resp = b"HTTP/1.1 503 Service Unavailable\r\nContent-Length: 0\r\n\r\n";
        assert!(matches!(
            parse_http_response(err_resp),
            Err(KeyLightError::HttpStatus { status: 503, .. })
        ));
    }
}
