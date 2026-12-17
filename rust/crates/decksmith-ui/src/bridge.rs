//! Protocol translation bridge between the React UI (`ui/bridge.ts`) and `decksmithd`.
//!
//! Translates both React host messages (`{ "type": "..." }`) and raw
//! `DaemonRequest` messages (`{ "cmd": "..." }`) into `decksmithd` IPC calls
//! and UI-formatted responses. Designed to be completely pure & unit-testable
//! without a real socket or OS WebView.

use std::io;
use std::path::PathBuf;

use decksmith_protocol::{
    BatteryHistorySnapshot, BluetoothBatteryInfo, DaemonRequest, DaemonResponse, DeskPresence,
    KeyLightReading, MouseReading,
};
use serde_json::{Map, Value, json};

const UNSUPPORTED_MOUSE_SETTING_ERR: &str =
    "That setting is not yet supported on this daemon session.";

/// Stateful session cache mirrored for the active `decksmith-ui` window.
#[derive(Debug, Default, Clone)]
pub struct BridgeState {
    pub last_desk: Option<DeskPresence>,
    pub mouse: Option<MouseReading>,
    pub active_mouse_id: Option<String>,
    pub battery_history: Option<BatteryHistorySnapshot>,
    pub light: Option<KeyLightReading>,
    pub bluetooth: Vec<BluetoothBatteryInfo>,
}

impl BridgeState {
    pub fn from_initial_desk(desk: DeskPresence) -> Self {
        let bluetooth = desk.bluetooth.clone();
        Self {
            last_desk: Some(desk),
            bluetooth,
            ..Self::default()
        }
    }

    fn update_desk(&mut self, desk: &DeskPresence) {
        self.bluetooth = desk.bluetooth.clone();
        self.last_desk = Some(desk.clone());
    }
}

/// Output produced by handling a single UI IPC message.
#[derive(Debug, Default)]
pub struct BridgeOutcome {
    /// Ordered UI messages to deliver to `window.__decksmithReceive`.
    pub messages: Vec<Value>,
    /// Set when a hot overlay update or rollback switches the active UI directory.
    pub hot_reload_dir: Option<PathBuf>,
}

/// Serialize `DeskPresence` for the React UI (including `keyboards: []`).
pub fn desk_to_ui_json(desk: &DeskPresence) -> Value {
    json!({
        "hasDeck": desk.has_deck,
        "mice": desk.mice,
        "keyboards": [],
        "bluetooth": desk.bluetooth,
        "decks": desk.decks,
    })
}

/// Translate a `MouseReading` into the `Accessories["mouse"]` shape expected by `ui/Widgets.tsx`.
pub fn mouse_to_ui_json(reading: &MouseReading) -> Value {
    let can_set_dpi = reading.capabilities.iter().any(|c| c == "dpi");
    let can_set_polling_rate = !reading.supported_polling_hz.is_empty()
        && reading.capabilities.iter().any(|c| c == "polling");

    json!({
        "battery": reading.battery,
        "dpi": reading.dpi,
        "canSetDpi": can_set_dpi,
        "name": reading.name,
        "charging": reading.charging,
        "details": {
            "transport": reading.transport,
            "firmware": reading.firmware,
            "batteryLevel": Value::Null,
            "dpiMin": reading.min_dpi,
            "dpiMax": reading.max_dpi,
            "dpiStep": reading.dpi_step,
            "dpiList": Value::Null,
            "reportRateHz": reading.polling_hz,
            "supportedReportRates": reading.supported_polling_hz,
            "mode": Value::Null,
            "profileCount": Value::Null,
            "buttonCount": Value::Null,
            "activeProfile": Value::Null,
            "canEditOnboard": false,
            "profiles": [],
            "features": reading.capabilities,
            "vendor": reading.vendor,
            "canSetPollingRate": can_set_polling_rate,
        }
    })
}

/// Translate `BatteryHistorySnapshot` (`samples: [{ts, pct, charging}]`) into
/// the UI format (`points: [{at, percent, charging}]`).
pub fn battery_history_to_ui_json(history: &BatteryHistorySnapshot) -> Value {
    let points: Vec<Value> = history
        .samples
        .iter()
        .map(|s| {
            json!({
                "at": s.ts,
                "percent": s.pct,
                "charging": s.charging,
            })
        })
        .collect();

    json!({
        "points": points,
        "ratePerHour": history.rate_per_hour,
        "estimatedMinutes": history.estimated_minutes,
    })
}

/// Translate `KeyLightReading` into the `Accessories["light"]` UI shape.
pub fn light_to_ui_json(light: &KeyLightReading) -> Value {
    json!({
        "address": light.host,
        "on": light.on,
        "brightness": light.brightness,
        "kelvin": light.temperature_kelvin,
    })
}

fn accessories_message(state: &BridgeState, device: &str, error: Option<String>) -> Value {
    let mut map = Map::new();
    map.insert("type".into(), json!("accessories"));
    map.insert("device".into(), json!(device));
    map.insert("completed".into(), json!(true));
    map.insert(
        "light".into(),
        state
            .light
            .as_ref()
            .map(light_to_ui_json)
            .unwrap_or(Value::Null),
    );
    map.insert(
        "mouse".into(),
        state
            .mouse
            .as_ref()
            .map(mouse_to_ui_json)
            .unwrap_or(Value::Null),
    );
    map.insert(
        "activeMouseId".into(),
        state
            .active_mouse_id
            .as_ref()
            .map(|id| json!(id))
            .unwrap_or(Value::Null),
    );
    map.insert(
        "batteryHistory".into(),
        state
            .battery_history
            .as_ref()
            .map(battery_history_to_ui_json)
            .unwrap_or(Value::Null),
    );
    map.insert("bluetooth".into(), json!(state.bluetooth));
    if let Some(err) = error {
        map.insert("error".into(), json!(err));
    }
    Value::Object(map)
}

fn status_message(error: Option<String>) -> Value {
    let mut map = Map::new();
    map.insert("type".into(), json!("status"));
    map.insert("deck".into(), json!(false));
    map.insert("midi".into(), Value::Null);
    map.insert("armed".into(), json!(false));
    if let Some(err) = error {
        map.insert("error".into(), json!(err));
    }
    Value::Object(map)
}

fn apply_mouse_state(
    state: &mut BridgeState,
    mouse: Option<MouseReading>,
    battery_history: Option<BatteryHistorySnapshot>,
    clear_history_if_missing: bool,
) {
    match mouse {
        Some(reading) => {
            state.active_mouse_id = Some(reading.id.clone());
            state.mouse = Some(reading);
            if battery_history.is_some() || clear_history_if_missing {
                state.battery_history = battery_history;
            }
        }
        None => {
            state.mouse = None;
            state.active_mouse_id = None;
            state.battery_history = None;
        }
    }
}

/// Process one JSON message posted from the WebView (`window.ipc.postMessage`).
///
/// Supports both React host messages (`{ "type": "..." }`) and raw
/// `DaemonRequest` payloads (`{ "cmd": "..." }`).
pub fn handle_ui_message<F>(
    state: &mut BridgeState,
    raw_json: &str,
    mut send_daemon: F,
) -> BridgeOutcome
where
    F: FnMut(&DaemonRequest) -> io::Result<DaemonResponse>,
{
    let Ok(val) = serde_json::from_str::<Value>(raw_json) else {
        return BridgeOutcome::default();
    };
    let Some(obj) = val.as_object() else {
        return BridgeOutcome::default();
    };

    if obj.get("cmd").and_then(Value::as_str).is_some() {
        if let Ok(req) = serde_json::from_value::<DaemonRequest>(val) {
            return handle_raw_daemon_request(state, &req, &mut send_daemon);
        }
        return BridgeOutcome::default();
    }

    let Some(msg_type) = obj.get("type").and_then(Value::as_str) else {
        return BridgeOutcome::default();
    };

    handle_host_message(state, msg_type, obj, &mut send_daemon)
}

fn handle_host_message<F>(
    state: &mut BridgeState,
    msg_type: &str,
    obj: &Map<String, Value>,
    send_daemon: &mut F,
) -> BridgeOutcome
where
    F: FnMut(&DaemonRequest) -> io::Result<DaemonResponse>,
{
    let mut outcome = BridgeOutcome::default();

    match msg_type {
        "init" => {
            match send_daemon(&DaemonRequest::GetProfile) {
                Ok(DaemonResponse::Profile { data }) => {
                    outcome.messages.push(json!({
                        "type": "load",
                        "data": data,
                        "smoke": false,
                        "scenario": Value::Null,
                    }));
                }
                Ok(DaemonResponse::Error { message }) => {
                    outcome.messages.push(json!({
                        "type": "storageError",
                        "error": message,
                    }));
                    return outcome;
                }
                Err(err) => {
                    outcome.messages.push(json!({
                        "type": "storageError",
                        "error": err.to_string(),
                    }));
                    return outcome;
                }
                Ok(_) => {
                    outcome.messages.push(json!({
                        "type": "storageError",
                        "error": "Unexpected daemon response while loading profile.",
                    }));
                    return outcome;
                }
            }

            outcome.messages.push(status_message(None));

            if let Ok(DaemonResponse::Status { runtime, desk }) =
                send_daemon(&DaemonRequest::Status)
            {
                state.update_desk(&desk);
                outcome.messages.push(json!({
                    "type": "desk",
                    "desk": desk_to_ui_json(&desk),
                }));
                outcome.messages.push(json!({
                    "type": "runtime",
                    "runtime": runtime,
                }));
            }
        }

        "save" => {
            let data = match obj.get("config") {
                Some(Value::String(s)) => s.clone(),
                Some(v) if !v.is_null() => match serde_json::to_string(v) {
                    Ok(s) => s,
                    Err(err) => {
                        outcome.messages.push(json!({
                            "type": "storageError",
                            "error": err.to_string(),
                        }));
                        return outcome;
                    }
                },
                _ => {
                    outcome.messages.push(json!({
                        "type": "storageError",
                        "error": "Missing config payload.",
                    }));
                    return outcome;
                }
            };

            match send_daemon(&DaemonRequest::SaveProfile { data }) {
                Ok(DaemonResponse::ProfileSaved) => {
                    outcome.messages.push(json!({ "type": "saved" }));
                }
                Ok(DaemonResponse::Error { message }) => {
                    outcome.messages.push(json!({
                        "type": "storageError",
                        "error": message,
                    }));
                }
                Err(err) => {
                    outcome.messages.push(json!({
                        "type": "storageError",
                        "error": err.to_string(),
                    }));
                }
                Ok(_) => {
                    outcome.messages.push(json!({
                        "type": "storageError",
                        "error": "Unexpected daemon response while saving profile.",
                    }));
                }
            }
        }

        "scan" => {
            match send_daemon(&DaemonRequest::ScanDesk) {
                Ok(DaemonResponse::Desk { desk }) => {
                    state.update_desk(&desk);
                    outcome.messages.push(json!({
                        "type": "desk",
                        "desk": desk_to_ui_json(&desk),
                    }));
                }
                Ok(DaemonResponse::Status { runtime, desk }) => {
                    state.update_desk(&desk);
                    outcome.messages.push(json!({
                        "type": "desk",
                        "desk": desk_to_ui_json(&desk),
                    }));
                    outcome.messages.push(json!({
                        "type": "runtime",
                        "runtime": runtime,
                    }));
                }
                Ok(DaemonResponse::Error { message }) => {
                    outcome.messages.push(status_message(Some(message)));
                }
                Err(err) => {
                    outcome.messages.push(status_message(Some(err.to_string())));
                }
                Ok(_) => {}
            }
            outcome.messages.push(json!({
                "type": "ports",
                "ports": [],
            }));
        }

        "reloadCatalogs" => {
            match send_daemon(&DaemonRequest::ReloadCatalogs) {
                Ok(DaemonResponse::CatalogsReloaded { .. }) => {}
                Ok(DaemonResponse::Error { message }) => {
                    outcome.messages.push(status_message(Some(message)));
                    return outcome;
                }
                Err(err) => {
                    outcome.messages.push(status_message(Some(err.to_string())));
                    return outcome;
                }
                Ok(_) => {}
            }

            if let Ok(DaemonResponse::Status { runtime, desk }) =
                send_daemon(&DaemonRequest::Status)
            {
                state.update_desk(&desk);
                outcome.messages.push(json!({
                    "type": "runtime",
                    "runtime": runtime,
                }));
                outcome.messages.push(json!({
                    "type": "desk",
                    "desk": desk_to_ui_json(&desk),
                }));
            }
        }

        "rollbackOverlay" => match send_daemon(&DaemonRequest::RollbackOverlay) {
            Ok(DaemonResponse::HotUpdateApplied { runtime }) => {
                outcome.hot_reload_dir = Some(PathBuf::from(&runtime.ui_dir));
                outcome.messages.push(json!({
                    "type": "runtime",
                    "runtime": runtime,
                }));
            }
            Ok(DaemonResponse::Error { message }) => {
                outcome.messages.push(status_message(Some(message)));
            }
            Err(err) => {
                outcome.messages.push(status_message(Some(err.to_string())));
            }
            Ok(_) => {}
        },

        "accessory" => {
            let device = obj.get("device").and_then(Value::as_str).unwrap_or("");
            let operation = obj.get("operation").and_then(Value::as_str).unwrap_or("");
            let value_owned = match obj.get("value") {
                Some(Value::String(s)) => s.clone(),
                Some(Value::Number(n)) => n.to_string(),
                _ => String::new(),
            };
            let value = value_owned.trim();

            match device {
                "mouse" => handle_mouse_accessory(state, operation, value, send_daemon, &mut outcome),
                "light" => handle_light_accessory(state, operation, value, send_daemon, &mut outcome),
                other => {
                    outcome.messages.push(accessories_message(
                        state,
                        other,
                        Some(format!("Unknown accessory device: {other}")),
                    ));
                }
            }
        }

        "lookup" => {
            let mut map = Map::new();
            map.insert("type".into(), json!("targets"));
            map.insert("items".into(), json!([]));
            map.insert("errors".into(), json!([]));
            if let Some(req) = obj.get("request").and_then(Value::as_str) {
                map.insert("request".into(), json!(req));
            }
            outcome.messages.push(Value::Object(map));
        }

        "shelf" => {
            outcome.messages.push(json!({
                "type": "shelf",
                "items": [],
            }));
        }

        "discover" => {
            outcome.messages.push(json!({
                "type": "controllers",
                "items": [],
            }));
        }

        "ready" | "monitor" | "listen" | "image" => {}

        _ => {}
    }

    outcome
}

fn handle_mouse_accessory<F>(
    state: &mut BridgeState,
    operation: &str,
    value: &str,
    send_daemon: &mut F,
    outcome: &mut BridgeOutcome,
) where
    F: FnMut(&DaemonRequest) -> io::Result<DaemonResponse>,
{
    match operation {
        "connect" => {
            let candidate_id = if value.is_empty() {
                None
            } else {
                Some(value.to_string())
            };
            match send_daemon(&DaemonRequest::ConnectMouse { candidate_id }) {
                Ok(DaemonResponse::MouseState {
                    mouse,
                    battery_history,
                }) => {
                    apply_mouse_state(state, mouse, battery_history, true);
                    outcome
                        .messages
                        .push(accessories_message(state, "mouse", None));
                }
                Ok(DaemonResponse::Error { message }) => {
                    outcome
                        .messages
                        .push(accessories_message(state, "mouse", Some(message)));
                }
                Err(err) => {
                    outcome
                        .messages
                        .push(accessories_message(state, "mouse", Some(err.to_string())));
                }
                Ok(_) => {
                    outcome.messages.push(accessories_message(
                        state,
                        "mouse",
                        Some("Unexpected daemon response while connecting mouse.".into()),
                    ));
                }
            }
        }

        "apply" => {
            let Ok(dpi) = value.parse::<u32>() else {
                outcome.messages.push(accessories_message(
                    state,
                    "mouse",
                    Some(format!("Invalid DPI value: {value}")),
                ));
                return;
            };
            match send_daemon(&DaemonRequest::SetMouseDpi { dpi }) {
                Ok(DaemonResponse::MouseState {
                    mouse,
                    battery_history,
                }) => {
                    apply_mouse_state(state, mouse, battery_history, false);
                    outcome
                        .messages
                        .push(accessories_message(state, "mouse", None));
                }
                Ok(DaemonResponse::Error { message }) => {
                    outcome
                        .messages
                        .push(accessories_message(state, "mouse", Some(message)));
                }
                Err(err) => {
                    outcome
                        .messages
                        .push(accessories_message(state, "mouse", Some(err.to_string())));
                }
                Ok(_) => {
                    outcome.messages.push(accessories_message(
                        state,
                        "mouse",
                        Some("Unexpected daemon response while setting DPI.".into()),
                    ));
                }
            }
        }

        "polling" => {
            let Ok(hz) = value.parse::<u16>() else {
                outcome.messages.push(accessories_message(
                    state,
                    "mouse",
                    Some(format!("Invalid polling rate: {value}")),
                ));
                return;
            };
            match send_daemon(&DaemonRequest::SetMousePolling { hz }) {
                Ok(DaemonResponse::MouseState {
                    mouse,
                    battery_history,
                }) => {
                    apply_mouse_state(state, mouse, battery_history, false);
                    outcome
                        .messages
                        .push(accessories_message(state, "mouse", None));
                }
                Ok(DaemonResponse::Error { message }) => {
                    outcome
                        .messages
                        .push(accessories_message(state, "mouse", Some(message)));
                }
                Err(err) => {
                    outcome
                        .messages
                        .push(accessories_message(state, "mouse", Some(err.to_string())));
                }
                Ok(_) => {
                    outcome.messages.push(accessories_message(
                        state,
                        "mouse",
                        Some("Unexpected daemon response while setting polling rate.".into()),
                    ));
                }
            }
        }

        "disconnect" => match send_daemon(&DaemonRequest::DisconnectMouse) {
            Ok(DaemonResponse::Error { message }) => {
                apply_mouse_state(state, None, None, true);
                outcome
                    .messages
                    .push(accessories_message(state, "mouse", Some(message)));
            }
            Err(err) => {
                outcome
                    .messages
                    .push(accessories_message(state, "mouse", Some(err.to_string())));
            }
            Ok(_) => {
                apply_mouse_state(state, None, None, true);
                outcome
                    .messages
                    .push(accessories_message(state, "mouse", None));
            }
        },

        _ => {
            outcome.messages.push(accessories_message(
                state,
                "mouse",
                Some(UNSUPPORTED_MOUSE_SETTING_ERR.into()),
            ));
        }
    }
}

fn handle_light_accessory<F>(
    state: &mut BridgeState,
    operation: &str,
    value: &str,
    send_daemon: &mut F,
    outcome: &mut BridgeOutcome,
) where
    F: FnMut(&DaemonRequest) -> io::Result<DaemonResponse>,
{
    match operation {
        "connect" => {
            if value.is_empty() {
                outcome.messages.push(accessories_message(
                    state,
                    "light",
                    Some("Enter the Key Light IP address first.".into()),
                ));
                return;
            }
            match send_daemon(&DaemonRequest::KeyLightRead {
                host: value.to_string(),
            }) {
                Ok(DaemonResponse::KeyLightState { light }) => {
                    state.light = Some(light);
                    outcome
                        .messages
                        .push(accessories_message(state, "light", None));
                }
                Ok(DaemonResponse::Error { message }) => {
                    outcome
                        .messages
                        .push(accessories_message(state, "light", Some(message)));
                }
                Err(err) => {
                    outcome
                        .messages
                        .push(accessories_message(state, "light", Some(err.to_string())));
                }
                Ok(_) => {
                    outcome.messages.push(accessories_message(
                        state,
                        "light",
                        Some("Unexpected daemon response while reading Key Light.".into()),
                    ));
                }
            }
        }

        "apply" => {
            let Some(current) = state.light.clone() else {
                outcome.messages.push(accessories_message(
                    state,
                    "light",
                    Some("Connect a Key Light before applying settings.".into()),
                ));
                return;
            };

            let (on, brightness, temperature_kelvin) = match compute_next_light_state(&current, value) {
                Ok(next) => next,
                Err(err) => {
                    outcome
                        .messages
                        .push(accessories_message(state, "light", Some(err)));
                    return;
                }
            };

            match send_daemon(&DaemonRequest::KeyLightSet {
                host: current.host,
                on,
                brightness,
                temperature_kelvin,
            }) {
                Ok(DaemonResponse::KeyLightState { light }) => {
                    state.light = Some(light);
                    outcome
                        .messages
                        .push(accessories_message(state, "light", None));
                }
                Ok(DaemonResponse::Error { message }) => {
                    outcome
                        .messages
                        .push(accessories_message(state, "light", Some(message)));
                }
                Err(err) => {
                    outcome
                        .messages
                        .push(accessories_message(state, "light", Some(err.to_string())));
                }
                Ok(_) => {
                    outcome.messages.push(accessories_message(
                        state,
                        "light",
                        Some("Unexpected daemon response while updating Key Light.".into()),
                    ));
                }
            }
        }

        "disconnect" => {
            state.light = None;
            outcome
                .messages
                .push(accessories_message(state, "light", None));
        }

        _ => {
            outcome.messages.push(accessories_message(
                state,
                "light",
                Some("Unsupported Key Light operation.".into()),
            ));
        }
    }
}

fn compute_next_light_state(current: &KeyLightReading, command: &str) -> Result<(bool, u8, u16), String> {
    let mut on = current.on;
    let mut brightness = current.brightness;
    let mut kelvin = current.temperature_kelvin;

    if let Some(rest) = command.strip_prefix("brightness:") {
        let parsed = rest
            .trim()
            .parse::<i32>()
            .map_err(|_| format!("Invalid brightness value: {command}"))?;
        brightness = parsed.clamp(1, 100) as u8;
    } else if let Some(rest) = command.strip_prefix("temperature:") {
        let parsed = rest
            .trim()
            .parse::<i32>()
            .map_err(|_| format!("Invalid temperature value: {command}"))?;
        kelvin = parsed.clamp(2900, 7000) as u16;
    } else {
        match command {
            "toggle" => on = !on,
            "on" => on = true,
            "off" => on = false,
            "brighter" => brightness = brightness.saturating_add(10).min(100),
            "dimmer" => brightness = brightness.saturating_sub(10).max(3),
            "warmer" => kelvin = kelvin.saturating_sub(300).max(2900),
            "cooler" => kelvin = kelvin.saturating_add(300).min(7000),
            _ => return Err(format!("Unsupported Key Light command: {command}")),
        }
    }

    Ok((on, brightness, kelvin))
}

fn handle_raw_daemon_request<F>(
    state: &mut BridgeState,
    req: &DaemonRequest,
    send_daemon: &mut F,
) -> BridgeOutcome
where
    F: FnMut(&DaemonRequest) -> io::Result<DaemonResponse>,
{
    let mut outcome = BridgeOutcome::default();

    match send_daemon(req) {
        Ok(DaemonResponse::HotUpdateApplied { runtime }) => {
            outcome.hot_reload_dir = Some(PathBuf::from(&runtime.ui_dir));
            outcome.messages.push(json!({
                "type": "runtime",
                "runtime": runtime,
            }));
        }
        Ok(DaemonResponse::CatalogsReloaded { .. }) => {
            if let Ok(DaemonResponse::Status { runtime, desk }) =
                send_daemon(&DaemonRequest::Status)
            {
                state.update_desk(&desk);
                outcome.messages.push(json!({
                    "type": "runtime",
                    "runtime": runtime,
                }));
                outcome.messages.push(json!({
                    "type": "desk",
                    "desk": desk_to_ui_json(&desk),
                }));
            }
        }
        Ok(DaemonResponse::Status { runtime, desk }) => {
            state.update_desk(&desk);
            outcome.messages.push(json!({
                "type": "desk",
                "desk": desk_to_ui_json(&desk),
            }));
            outcome.messages.push(json!({
                "type": "runtime",
                "runtime": runtime,
            }));
        }
        Ok(DaemonResponse::Desk { desk }) => {
            state.update_desk(&desk);
            outcome.messages.push(json!({
                "type": "desk",
                "desk": desk_to_ui_json(&desk),
            }));
        }
        Ok(DaemonResponse::Profile { data }) => {
            outcome.messages.push(json!({
                "type": "load",
                "data": data,
                "smoke": false,
                "scenario": Value::Null,
            }));
        }
        Ok(DaemonResponse::ProfileSaved) => {
            outcome.messages.push(json!({ "type": "saved" }));
        }
        Ok(DaemonResponse::MouseState {
            mouse,
            battery_history,
        }) => {
            apply_mouse_state(state, mouse, battery_history, false);
            outcome
                .messages
                .push(accessories_message(state, "mouse", None));
        }
        Ok(DaemonResponse::KeyLightState { light }) => {
            state.light = Some(light);
            outcome
                .messages
                .push(accessories_message(state, "light", None));
        }
        Ok(DaemonResponse::Error { message }) => {
            outcome.messages.push(status_message(Some(message)));
        }
        Err(err) => {
            outcome.messages.push(status_message(Some(err.to_string())));
        }
        Ok(DaemonResponse::Pong { .. } | DaemonResponse::BatteryHistory { .. }) => {}
    }

    outcome
}

#[cfg(test)]
mod tests {
    use super::*;
    use decksmith_protocol::{
        BatterySample, CatalogCounts, DeckSpec, DetectedMouse, RuntimeState,
    };

    fn sample_runtime(ui_dir: &str) -> RuntimeState {
        RuntimeState {
            daemon_version: "0.2.0".into(),
            active_slot: "slot-a".into(),
            ui_version: "0.2.0".into(),
            catalog_version: "2026.1".into(),
            ui_dir: ui_dir.into(),
            devices_dir: "/var/decksmith/devices".into(),
            catalog_counts: CatalogCounts {
                razer: 20,
                mirajazz: 12,
                ulanzi: 4,
                macropads: 8,
            },
            uptime_secs: 42,
        }
    }

    fn sample_desk() -> DeskPresence {
        DeskPresence {
            has_deck: true,
            decks: vec![DeckSpec {
                id: "ulanzi:d200x".into(),
                name: "Ulanzi D200X".into(),
                vendor: "Ulanzi".into(),
                family: "ulanzi".into(),
                columns: 5,
                rows: 3,
                key_count: 13,
                key_pixels: 196,
                dial_count: 0,
                side_button_count: 0,
                has_info_strip: true,
                simulated: false,
            }],
            mice: vec![DetectedMouse {
                id: "logitech:c09b".into(),
                name: "Logitech PRO X SUPERLIGHT 2".into(),
                vendor: "Logitech".into(),
                transport: "Lightspeed Receiver".into(),
                vid: 0x046d,
                pid: 0xc09b,
            }],
            bluetooth: vec![BluetoothBatteryInfo {
                name: "AirPods Pro".into(),
                battery: 92,
            }],
        }
    }

    fn sample_mouse() -> MouseReading {
        MouseReading {
            id: "logitech:c09b".into(),
            name: "Logitech PRO X SUPERLIGHT 2".into(),
            vendor: "Logitech".into(),
            transport: "Lightspeed Receiver".into(),
            firmware: Some("32.1.14".into()),
            battery: Some(80),
            charging: false,
            dpi: Some(1600),
            min_dpi: 100,
            max_dpi: 32_000,
            dpi_step: 50,
            polling_hz: Some(1000),
            supported_polling_hz: vec![125, 250, 500, 1000, 2000, 4000],
            capabilities: vec!["battery".into(), "dpi".into(), "polling".into()],
        }
    }

    fn sample_history() -> BatteryHistorySnapshot {
        BatteryHistorySnapshot {
            samples: vec![
                BatterySample {
                    ts: 1_700_000_000,
                    pct: 84,
                    charging: false,
                },
                BatterySample {
                    ts: 1_700_003_600,
                    pct: 80,
                    charging: false,
                },
            ],
            rate_per_hour: Some(-4.0),
            estimated_minutes: Some(1200),
        }
    }

    #[test]
    fn init_emits_load_status_desk_and_runtime() {
        let mut state = BridgeState::default();
        let mut seen = Vec::new();
        let outcome = handle_ui_message(&mut state, r#"{"type":"init"}"#, |req| {
            seen.push(req.clone());
            match req {
                DaemonRequest::GetProfile => Ok(DaemonResponse::Profile {
                    data: Some(r#"{"pages":[]}"#.into()),
                }),
                DaemonRequest::Status => Ok(DaemonResponse::Status {
                    runtime: sample_runtime("/opt/ui-a"),
                    desk: sample_desk(),
                }),
                other => panic!("unexpected req: {other:?}"),
            }
        });

        assert_eq!(seen, vec![DaemonRequest::GetProfile, DaemonRequest::Status]);
        assert!(outcome.hot_reload_dir.is_none());
        assert_eq!(outcome.messages.len(), 4);

        assert_eq!(outcome.messages[0]["type"], "load");
        assert_eq!(outcome.messages[0]["data"], r#"{"pages":[]}"#);
        assert_eq!(outcome.messages[0]["smoke"], false);
        assert!(outcome.messages[0]["scenario"].is_null());

        assert_eq!(outcome.messages[1]["type"], "status");
        assert_eq!(outcome.messages[1]["deck"], false);
        assert!(outcome.messages[1]["midi"].is_null());
        assert_eq!(outcome.messages[1]["armed"], false);

        assert_eq!(outcome.messages[2]["type"], "desk");
        assert_eq!(outcome.messages[2]["desk"]["hasDeck"], true);
        assert_eq!(outcome.messages[2]["desk"]["keyboards"], json!([]));
        assert_eq!(outcome.messages[2]["desk"]["mice"][0]["id"], "logitech:c09b");
        assert_eq!(outcome.messages[2]["desk"]["decks"][0]["family"], "ulanzi");
        assert_eq!(
            outcome.messages[2]["desk"]["bluetooth"][0]["name"],
            "AirPods Pro"
        );

        assert_eq!(outcome.messages[3]["type"], "runtime");
        assert_eq!(outcome.messages[3]["runtime"]["daemonVersion"], "0.2.0");
        assert!(state.last_desk.is_some());
        assert_eq!(state.bluetooth.len(), 1);
    }

    #[test]
    fn init_stops_with_storage_error_when_profile_fails() {
        let mut state = BridgeState::default();
        let mut calls = 0;
        let outcome = handle_ui_message(&mut state, r#"{"type":"init"}"#, |_req| {
            calls += 1;
            Ok(DaemonResponse::Error {
                message: "disk read failed".into(),
            })
        });

        assert_eq!(calls, 1);
        assert_eq!(outcome.messages.len(), 1);
        assert_eq!(outcome.messages[0]["type"], "storageError");
        assert_eq!(outcome.messages[0]["error"], "disk read failed");
    }

    #[test]
    fn save_serializes_config_and_reports_saved_or_error() {
        let mut state = BridgeState::default();
        let mut saved_data = None;
        let ok_outcome = handle_ui_message(
            &mut state,
            r#"{"type":"save","config":{"active":"p1","pages":[]}}"#,
            |req| {
                if let DaemonRequest::SaveProfile { data } = req {
                    saved_data = Some(data.clone());
                    Ok(DaemonResponse::ProfileSaved)
                } else {
                    panic!("unexpected req: {req:?}");
                }
            },
        );
        assert_eq!(ok_outcome.messages, vec![json!({ "type": "saved" })]);
        let parsed: Value = serde_json::from_str(saved_data.as_deref().unwrap()).unwrap();
        assert_eq!(parsed["active"], "p1");

        let err_outcome = handle_ui_message(
            &mut state,
            r#"{"type":"save","config":{"active":"p1"}}"#,
            |_req| {
                Ok(DaemonResponse::Error {
                    message: "permission denied".into(),
                })
            },
        );
        assert_eq!(
            err_outcome.messages,
            vec![json!({ "type": "storageError", "error": "permission denied" })]
        );
    }

    #[test]
    fn scan_emits_desk_with_keyboards_and_empty_ports() {
        let mut state = BridgeState::default();
        let outcome = handle_ui_message(&mut state, r#"{"type":"scan"}"#, |req| {
            assert_eq!(req, &DaemonRequest::ScanDesk);
            Ok(DaemonResponse::Desk {
                desk: sample_desk(),
            })
        });

        assert_eq!(outcome.messages.len(), 2);
        assert_eq!(outcome.messages[0]["type"], "desk");
        assert_eq!(outcome.messages[0]["desk"]["keyboards"], json!([]));
        assert_eq!(
            outcome.messages[1],
            json!({ "type": "ports", "ports": [] })
        );
    }

    #[test]
    fn reload_catalogs_and_rollback_overlay_work() {
        let mut state = BridgeState::default();
        let mut seen = Vec::new();
        let reload = handle_ui_message(&mut state, r#"{"type":"reloadCatalogs"}"#, |req| {
            seen.push(req.clone());
            match req {
                DaemonRequest::ReloadCatalogs => Ok(DaemonResponse::CatalogsReloaded {
                    counts: CatalogCounts::default(),
                }),
                DaemonRequest::Status => Ok(DaemonResponse::Status {
                    runtime: sample_runtime("/opt/ui-a"),
                    desk: sample_desk(),
                }),
                other => panic!("unexpected req: {other:?}"),
            }
        });
        assert_eq!(
            seen,
            vec![DaemonRequest::ReloadCatalogs, DaemonRequest::Status]
        );
        assert_eq!(reload.messages.len(), 2);
        assert_eq!(reload.messages[0]["type"], "runtime");
        assert_eq!(reload.messages[1]["type"], "desk");

        let rb = handle_ui_message(&mut state, r#"{"type":"rollbackOverlay"}"#, |req| {
            assert_eq!(req, &DaemonRequest::RollbackOverlay);
            Ok(DaemonResponse::HotUpdateApplied {
                runtime: sample_runtime("/opt/ui-prev"),
            })
        });
        assert_eq!(rb.hot_reload_dir, Some(PathBuf::from("/opt/ui-prev")));
        assert_eq!(rb.messages.len(), 1);
        assert_eq!(rb.messages[0]["type"], "runtime");

        let rb_err = handle_ui_message(&mut state, r#"{"type":"rollbackOverlay"}"#, |_req| {
            Ok(DaemonResponse::Error {
                message: "no previous slot".into(),
            })
        });
        assert!(rb_err.hot_reload_dir.is_none());
        assert_eq!(rb_err.messages[0]["type"], "status");
        assert_eq!(rb_err.messages[0]["error"], "no previous slot");
    }

    #[test]
    fn mouse_connect_dpi_polling_unsupported_and_disconnect() {
        let mut state = BridgeState::from_initial_desk(sample_desk());

        // 1. Connect
        let connect = handle_ui_message(
            &mut state,
            r#"{"type":"accessory","device":"mouse","operation":"connect","value":"logitech:c09b"}"#,
            |req| {
                assert_eq!(
                    req,
                    &DaemonRequest::ConnectMouse {
                        candidate_id: Some("logitech:c09b".into()),
                    }
                );
                Ok(DaemonResponse::MouseState {
                    mouse: Some(sample_mouse()),
                    battery_history: Some(sample_history()),
                })
            },
        );
        assert_eq!(connect.messages.len(), 1);
        let msg = &connect.messages[0];
        assert_eq!(msg["type"], "accessories");
        assert_eq!(msg["device"], "mouse");
        assert_eq!(msg["completed"], true);
        assert_eq!(msg["activeMouseId"], "logitech:c09b");
        assert!(msg.get("error").is_none());
        assert_eq!(msg["mouse"]["battery"], 80);
        assert_eq!(msg["mouse"]["dpi"], 1600);
        assert_eq!(msg["mouse"]["canSetDpi"], true);
        assert_eq!(msg["mouse"]["name"], "Logitech PRO X SUPERLIGHT 2");
        assert_eq!(msg["mouse"]["charging"], false);
        assert_eq!(msg["mouse"]["details"]["transport"], "Lightspeed Receiver");
        assert_eq!(msg["mouse"]["details"]["firmware"], "32.1.14");
        assert_eq!(msg["mouse"]["details"]["dpiMin"], 100);
        assert_eq!(msg["mouse"]["details"]["dpiMax"], 32_000);
        assert_eq!(msg["mouse"]["details"]["dpiStep"], 50);
        assert_eq!(msg["mouse"]["details"]["reportRateHz"], 1000);
        assert_eq!(msg["mouse"]["details"]["canSetPollingRate"], true);
        assert_eq!(msg["mouse"]["details"]["canEditOnboard"], false);
        assert_eq!(msg["mouse"]["details"]["vendor"], "Logitech");
        assert_eq!(msg["batteryHistory"]["points"][0]["at"], 1_700_000_000);
        assert_eq!(msg["batteryHistory"]["points"][0]["percent"], 84);
        assert_eq!(msg["batteryHistory"]["ratePerHour"], -4.0);
        assert_eq!(msg["batteryHistory"]["estimatedMinutes"], 1200);
        assert_eq!(msg["bluetooth"][0]["name"], "AirPods Pro");

        // 2. Apply DPI
        let dpi_out = handle_ui_message(
            &mut state,
            r#"{"type":"accessory","device":"mouse","operation":"apply","value":"2400"}"#,
            |req| {
                assert_eq!(req, &DaemonRequest::SetMouseDpi { dpi: 2400 });
                let mut m = sample_mouse();
                m.dpi = Some(2400);
                Ok(DaemonResponse::MouseState {
                    mouse: Some(m),
                    battery_history: None,
                })
            },
        );
        assert_eq!(dpi_out.messages[0]["mouse"]["dpi"], 2400);
        // Existing battery history is preserved when SetMouseDpi omits it.
        assert_eq!(
            dpi_out.messages[0]["batteryHistory"]["points"][1]["percent"],
            80
        );

        // 3. Polling rate
        let poll_out = handle_ui_message(
            &mut state,
            r#"{"type":"accessory","device":"mouse","operation":"polling","value":"2000"}"#,
            |req| {
                assert_eq!(req, &DaemonRequest::SetMousePolling { hz: 2000 });
                let mut m = sample_mouse();
                m.polling_hz = Some(2000);
                Ok(DaemonResponse::MouseState {
                    mouse: Some(m),
                    battery_history: None,
                })
            },
        );
        assert_eq!(poll_out.messages[0]["mouse"]["details"]["reportRateHz"], 2000);

        // 4. Unsupported mouse operation clears pending state cleanly
        let unsup = handle_ui_message(
            &mut state,
            r#"{"type":"accessory","device":"mouse","operation":"smartShift","value":"on"}"#,
            |_req| panic!("should not call daemon for unsupported op"),
        );
        assert_eq!(unsup.messages[0]["completed"], true);
        assert_eq!(unsup.messages[0]["error"], UNSUPPORTED_MOUSE_SETTING_ERR);
        assert_eq!(unsup.messages[0]["device"], "mouse");

        // 5. Disconnect
        let disc = handle_ui_message(
            &mut state,
            r#"{"type":"accessory","device":"mouse","operation":"disconnect","value":""}"#,
            |req| {
                assert_eq!(req, &DaemonRequest::DisconnectMouse);
                Ok(DaemonResponse::MouseState {
                    mouse: None,
                    battery_history: None,
                })
            },
        );
        assert!(disc.messages[0]["mouse"].is_null());
        assert!(disc.messages[0]["activeMouseId"].is_null());
        assert!(disc.messages[0]["batteryHistory"].is_null());
        assert_eq!(disc.messages[0]["completed"], true);
    }

    #[test]
    fn key_light_connect_apply_commands_and_disconnect() {
        let mut state = BridgeState::default();

        // Apply before connect returns clean error
        let before = handle_ui_message(
            &mut state,
            r#"{"type":"accessory","device":"light","operation":"apply","value":"toggle"}"#,
            |_req| panic!("should not call daemon without light"),
        );
        assert_eq!(before.messages[0]["completed"], true);
        assert!(before.messages[0]["error"].is_string());

        // Connect
        let conn = handle_ui_message(
            &mut state,
            r#"{"type":"accessory","device":"light","operation":"connect","value":"192.168.1.42"}"#,
            |req| {
                assert_eq!(
                    req,
                    &DaemonRequest::KeyLightRead {
                        host: "192.168.1.42".into(),
                    }
                );
                Ok(DaemonResponse::KeyLightState {
                    light: KeyLightReading {
                        host: "192.168.1.42".into(),
                        on: true,
                        brightness: 50,
                        temperature_kelvin: 4500,
                    },
                })
            },
        );
        assert_eq!(
            conn.messages[0]["light"],
            json!({
                "address": "192.168.1.42",
                "on": true,
                "brightness": 50,
                "kelvin": 4500,
            })
        );

        // Check every Key Light command
        let cases = [
            ("toggle", false, 50u8, 4500u16),
            ("on", true, 50, 4500),
            ("brighter", true, 60, 4500),
            ("dimmer", true, 50, 4500),
            ("warmer", true, 50, 4200),
            ("cooler", true, 50, 4500),
            ("brightness:85", true, 85, 4500),
            ("brightness:0", true, 1, 4500),
            ("temperature:6200", true, 1, 6200),
            ("temperature:9000", true, 1, 7000),
            ("off", false, 1, 7000),
        ];

        for (cmd, exp_on, exp_b, exp_k) in cases {
            let payload = json!({
                "type": "accessory",
                "device": "light",
                "operation": "apply",
                "value": cmd,
            })
            .to_string();
            let out = handle_ui_message(&mut state, &payload, |req| {
                assert_eq!(
                    req,
                    &DaemonRequest::KeyLightSet {
                        host: "192.168.1.42".into(),
                        on: exp_on,
                        brightness: exp_b,
                        temperature_kelvin: exp_k,
                    }
                );
                Ok(DaemonResponse::KeyLightState {
                    light: KeyLightReading {
                        host: "192.168.1.42".into(),
                        on: exp_on,
                        brightness: exp_b,
                        temperature_kelvin: exp_k,
                    },
                })
            });
            assert_eq!(out.messages[0]["light"]["on"], exp_on);
            assert_eq!(out.messages[0]["light"]["brightness"], exp_b);
            assert_eq!(out.messages[0]["light"]["kelvin"], exp_k);
        }

        // Disconnect
        let disc = handle_ui_message(
            &mut state,
            r#"{"type":"accessory","device":"light","operation":"disconnect","value":""}"#,
            |_req| panic!("disconnect light is local"),
        );
        assert!(disc.messages[0]["light"].is_null());
        assert_eq!(disc.messages[0]["completed"], true);
    }

    #[test]
    fn benign_host_messages_and_raw_daemon_requests() {
        let mut state = BridgeState::default();

        let lookup = handle_ui_message(&mut state, r#"{"type":"lookup"}"#, |_| {
            panic!("no daemon call")
        });
        assert_eq!(
            lookup.messages,
            vec![json!({ "type": "targets", "items": [], "errors": [] })]
        );

        let shelf = handle_ui_message(&mut state, r#"{"type":"shelf"}"#, |_| {
            panic!("no daemon call")
        });
        assert_eq!(shelf.messages, vec![json!({ "type": "shelf", "items": [] })]);

        let discover = handle_ui_message(&mut state, r#"{"type":"discover"}"#, |_| {
            panic!("no daemon call")
        });
        assert_eq!(
            discover.messages,
            vec![json!({ "type": "controllers", "items": [] })]
        );

        for noop in ["ready", "monitor", "listen", "image"] {
            let payload = json!({ "type": noop }).to_string();
            let out = handle_ui_message(&mut state, &payload, |_| panic!("no daemon call"));
            assert!(out.messages.is_empty());
        }

        // Raw DaemonRequest: applyOverlay -> HotReload
        let apply = handle_ui_message(
            &mut state,
            r#"{"cmd":"applyOverlay","bundle_path":"/tmp/u.zip","expected_sha256":"abc","version":"0.3.0"}"#,
            |req| {
                assert!(matches!(req, DaemonRequest::ApplyOverlay { .. }));
                Ok(DaemonResponse::HotUpdateApplied {
                    runtime: sample_runtime("/opt/ui-next"),
                })
            },
        );
        assert_eq!(apply.hot_reload_dir, Some(PathBuf::from("/opt/ui-next")));
        assert_eq!(apply.messages[0]["type"], "runtime");

        // Raw DaemonRequest: scanDesk
        let scan = handle_ui_message(&mut state, r#"{"cmd":"scanDesk"}"#, |req| {
            assert_eq!(req, &DaemonRequest::ScanDesk);
            Ok(DaemonResponse::Desk {
                desk: sample_desk(),
            })
        });
        assert_eq!(scan.messages[0]["type"], "desk");
        assert_eq!(scan.messages[0]["desk"]["keyboards"], json!([]));

        // Raw DaemonRequest: reloadCatalogs
        let reload = handle_ui_message(&mut state, r#"{"cmd":"reloadCatalogs"}"#, |req| match req {
            DaemonRequest::ReloadCatalogs => Ok(DaemonResponse::CatalogsReloaded {
                counts: CatalogCounts::default(),
            }),
            DaemonRequest::Status => Ok(DaemonResponse::Status {
                runtime: sample_runtime("/opt/ui-next"),
                desk: sample_desk(),
            }),
            other => panic!("unexpected req: {other:?}"),
        });
        assert_eq!(reload.messages.len(), 2);
        assert_eq!(reload.messages[0]["type"], "runtime");
        assert_eq!(reload.messages[1]["type"], "desk");
    }
}
