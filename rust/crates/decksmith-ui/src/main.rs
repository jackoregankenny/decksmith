//! `decksmith-ui` — thin, ephemeral cross-platform OS WebView shell (`tao` + `wry`).
//!
//! Uses WebView2 on Windows, WKWebView on macOS, and WebKitGTK on Linux.
//! Connects to `decksmithd` over local IPC, resolves the active hot-swappable
//! UI overlay directory, serves it via a sandboxed custom protocol, bridges
//! runtime & catalog events back into the UI, and EXITS COMPLETELY (0 MB UI
//! RAM) when the window is closed — leaving only the ~1 MB private-RAM
//! `decksmithd` background daemon running.

#![forbid(unsafe_code)]

mod bridge;

use std::fs;
use std::io::{self, BufRead, BufReader, Write};
use std::path::{Component, Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::{Arc, RwLock, mpsc};
use std::thread;
use std::time::Duration;

use decksmith_protocol::{DaemonRequest, DaemonResponse, DeskPresence, default_ipc_endpoint};
#[cfg(not(windows))]
use interprocess::local_socket::{GenericFilePath, ToFsName};
#[cfg(windows)]
use interprocess::local_socket::{GenericNamespaced, ToNsName};
use interprocess::local_socket::{Name, Stream, prelude::*};
use tao::dpi::LogicalSize;
use tao::event::{Event, WindowEvent};
use tao::event_loop::{ControlFlow, EventLoopBuilder};
use tao::window::WindowBuilder;
use wry::WebViewBuilder;
use wry::http::{Response, StatusCode};

enum UserEvent {
    EmitMessage(serde_json::Value),
    HotReload(PathBuf),
}

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let endpoint = default_ipc_endpoint();
    ensure_daemon_running(&endpoint);

    let (initial_ui_dir, initial_desk, initial_runtime) =
        match query_daemon(&endpoint, &DaemonRequest::Status) {
            Ok(DaemonResponse::Status { runtime, desk }) => {
                (PathBuf::from(&runtime.ui_dir), desk, Some(runtime))
            }
            _ => (fallback_ui_dir(), DeskPresence::default(), None),
        };

    let active_ui_dir = Arc::new(RwLock::new(initial_ui_dir));
    let event_loop = EventLoopBuilder::<UserEvent>::with_user_event().build();
    let proxy = event_loop.create_proxy();
    let proxy_watch = event_loop.create_proxy();

    let window = WindowBuilder::new()
        .with_title("Decksmith")
        .with_inner_size(LogicalSize::new(1280.0, 820.0))
        .with_min_inner_size(LogicalSize::new(940.0, 650.0))
        .build(&event_loop)?;

    let ui_dir_proto = Arc::clone(&active_ui_dir);
    let ui_dir_ipc = Arc::clone(&active_ui_dir);
    let ui_dir_watch = Arc::clone(&active_ui_dir);
    let endpoint_ipc = endpoint.clone();
    let endpoint_watch = endpoint.clone();

    // Watch the daemon's active overlay pointer file so external CLI hot updates
    // (e.g. `npm run dev:live` calling `decksmithd --apply-overlay`) automatically
    // hot-reload an open `decksmith-ui` window without restarting or polling HID.
    thread::spawn(move || {
        let active_pointer = default_runtime_pointer_path();
        let mut last_bytes = fs::read(&active_pointer).ok();
        loop {
            thread::sleep(Duration::from_millis(750));
            let current = fs::read(&active_pointer).ok();
            if current != last_bytes && current.is_some() {
                last_bytes = current;
                if let Ok(DaemonResponse::Status { runtime, .. }) =
                    query_daemon(&endpoint_watch, &DaemonRequest::Status)
                {
                    let next_dir = PathBuf::from(&runtime.ui_dir);
                    if let Ok(mut guard) = ui_dir_watch.write() {
                        *guard = next_dir.clone();
                    }
                    let _ = proxy_watch.send_event(UserEvent::EmitMessage(serde_json::json!({
                        "type": "runtime",
                        "runtime": runtime
                    })));
                    let _ = proxy_watch.send_event(UserEvent::HotReload(next_dir));
                }
            }
        }
    });

    let (ipc_tx, ipc_rx) = mpsc::channel::<String>();
    let worker_initial_desk = initial_desk.clone();
    thread::spawn(move || {
        let mut state = bridge::BridgeState::from_initial_desk(worker_initial_desk);
        while let Ok(raw_msg) = ipc_rx.recv() {
            let outcome = bridge::handle_ui_message(&mut state, &raw_msg, |req| {
                query_daemon(&endpoint_ipc, req)
            });
            for msg in outcome.messages {
                let _ = proxy.send_event(UserEvent::EmitMessage(msg));
            }
            if let Some(next_dir) = outcome.hot_reload_dir {
                if let Ok(mut guard) = ui_dir_ipc.write() {
                    *guard = next_dir.clone();
                }
                let _ = proxy.send_event(UserEvent::HotReload(next_dir));
            }
        }
    });

    let desk_json = serde_json::to_string(&bridge::desk_to_ui_json(&initial_desk))
        .unwrap_or_else(|_| "{}".into());
    let runtime_json = match &initial_runtime {
        Some(rt) => serde_json::to_string(rt).unwrap_or_else(|_| "null".into()),
        None => "null".into(),
    };
    let init_script = format!(
        r#"window.__DECKSMITH_DAEMON_DESK__ = {desk_json};
window.__DECKSMITH_DAEMON_RUNTIME__ = {runtime_json};
window.__decksmithListeners = [];
window.__decksmithReceive = function(msg) {{
  if (msg && msg.type === "runtime" && msg.runtime) {{
    window.__DECKSMITH_DAEMON_RUNTIME__ = msg.runtime;
  }}
  if (msg && msg.type === "desk" && msg.desk) {{
    window.__DECKSMITH_DAEMON_DESK__ = msg.desk;
  }}
  var event = {{ data: msg }};
  var listeners = window.__decksmithListeners.slice();
  for (var i = 0; i < listeners.length; i++) {{
    try {{
      listeners[i](event);
    }} catch (err) {{
      console.error("[decksmith-ui] listener error:", err);
    }}
  }}
}};
window.decksmithDaemon = {{
  request: function(cmd) {{ window.ipc.postMessage(JSON.stringify(cmd)); }},
  postMessage: function(msg) {{ window.ipc.postMessage(JSON.stringify(msg)); }},
  addEventListener: function(type, listener) {{
    if (type !== "message" || typeof listener !== "function") return function() {{}};
    window.__decksmithListeners.push(listener);
    return function() {{
      var idx = window.__decksmithListeners.indexOf(listener);
      if (idx >= 0) window.__decksmithListeners.splice(idx, 1);
    }};
  }},
  removeEventListener: function(type, listener) {{
    if (type !== "message") return;
    var idx = window.__decksmithListeners.indexOf(listener);
    if (idx >= 0) window.__decksmithListeners.splice(idx, 1);
  }}
}};"#
    );

    let webview = WebViewBuilder::new()
        .with_initialization_script(&init_script)
        .with_custom_protocol("decksmith".into(), move |_id, request| {
            let root = ui_dir_proto
                .read()
                .map(|g| g.clone())
                .unwrap_or_else(|_| fallback_ui_dir());
            serve_static_asset(&root, request.uri().path())
        })
        .with_ipc_handler(move |msg| {
            let _ = ipc_tx.send(msg.body().to_string());
        })
        .with_url("decksmith://localhost/index.html")
        .build(&window)?;

    event_loop.run(move |event, _, control_flow| {
        *control_flow = ControlFlow::Wait;
        match event {
            Event::WindowEvent {
                event: WindowEvent::CloseRequested,
                ..
            } => {
                // Exit UI process completely so UI RAM drops to 0 MB while `decksmithd` stays live.
                *control_flow = ControlFlow::Exit;
            }
            Event::UserEvent(UserEvent::EmitMessage(val)) => {
                if let Ok(json) = serde_json::to_string(&val) {
                    let safe_json = json
                        .replace('\u{2028}', "\\u2028")
                        .replace('\u{2029}', "\\u2029");
                    let script = format!(
                        "window.__decksmithReceive && window.__decksmithReceive({safe_json});"
                    );
                    let _ = webview.evaluate_script(&script);
                }
            }
            Event::UserEvent(UserEvent::HotReload(_next_dir)) => {
                // Hot-swap UI in-place without restarting `decksmithd` or dropping HID devices.
                let _ = webview.load_url("decksmith://localhost/index.html");
            }
            _ => {}
        }
    });
}

fn serve_static_asset(root: &Path, raw_path: &str) -> Response<std::borrow::Cow<'static, [u8]>> {
    let trimmed = raw_path.trim_start_matches('/');
    let rel_str = if trimmed.is_empty() {
        "index.html"
    } else {
        trimmed
    };

    let mut clean = PathBuf::new();
    for comp in Path::new(rel_str).components() {
        match comp {
            Component::Normal(part) => clean.push(part),
            _ => {
                return Response::builder()
                    .status(StatusCode::FORBIDDEN)
                    .body(std::borrow::Cow::Borrowed(b"Forbidden".as_slice()))
                    .unwrap();
            }
        }
    }

    let target = root.join(clean);
    match fs::read(&target) {
        Ok(bytes) => Response::builder()
            .status(StatusCode::OK)
            .header("Content-Type", mime_type_for(&target))
            .header("Cache-Control", "no-store")
            .body(std::borrow::Cow::Owned(bytes))
            .unwrap(),
        Err(_) => Response::builder()
            .status(StatusCode::NOT_FOUND)
            .body(std::borrow::Cow::Borrowed(b"Not found".as_slice()))
            .unwrap(),
    }
}

fn default_runtime_pointer_path() -> PathBuf {
    #[cfg(target_os = "windows")]
    {
        if let Some(local_app_data) = std::env::var_os("LOCALAPPDATA").filter(|v| !v.is_empty()) {
            return PathBuf::from(local_app_data)
                .join("Decksmith")
                .join("runtime")
                .join("active.json");
        }
    }
    #[cfg(target_os = "macos")]
    {
        if let Some(home) = std::env::var_os("HOME").filter(|v| !v.is_empty()) {
            return PathBuf::from(home)
                .join("Library")
                .join("Application Support")
                .join("Decksmith")
                .join("runtime")
                .join("active.json");
        }
    }
    #[cfg(not(any(target_os = "windows", target_os = "macos")))]
    {
        if let Some(xdg_data) = std::env::var_os("XDG_DATA_HOME").filter(|v| !v.is_empty()) {
            return PathBuf::from(xdg_data)
                .join("decksmith")
                .join("runtime")
                .join("active.json");
        }
        if let Some(home) = std::env::var_os("HOME").filter(|v| !v.is_empty()) {
            return PathBuf::from(home)
                .join(".local")
                .join("share")
                .join("decksmith")
                .join("runtime")
                .join("active.json");
        }
    }
    std::env::temp_dir()
        .join("Decksmith")
        .join("runtime")
        .join("active.json")
}

fn mime_type_for(path: &Path) -> &'static str {
    match path.extension().and_then(|e| e.to_str()).unwrap_or("") {
        "html" => "text/html; charset=utf-8",
        "js" | "mjs" => "application/javascript; charset=utf-8",
        "css" => "text/css; charset=utf-8",
        "json" => "application/json; charset=utf-8",
        "svg" => "image/svg+xml",
        "png" => "image/png",
        "woff2" => "font/woff2",
        "ico" => "image/x-icon",
        _ => "application/octet-stream",
    }
}

fn fallback_ui_dir() -> PathBuf {
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            for ancestor in dir.ancestors().take(5) {
                for sub in ["wwwroot", "dist"] {
                    let p = ancestor.join(sub);
                    if p.join("index.html").is_file() {
                        return p;
                    }
                }
            }
        }
    }
    PathBuf::from("dist")
}

fn ensure_daemon_running(endpoint: &str) {
    if query_daemon(endpoint, &DaemonRequest::Ping).is_ok() {
        return;
    }
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            let daemon_bin = dir.join(if cfg!(windows) {
                "decksmithd.exe"
            } else {
                "decksmithd"
            });
            if daemon_bin.is_file() {
                let _ = Command::new(daemon_bin)
                    .stdin(Stdio::null())
                    .stdout(Stdio::null())
                    .stderr(Stdio::null())
                    .spawn();
                for _ in 0..15 {
                    thread::sleep(Duration::from_millis(60));
                    if query_daemon(endpoint, &DaemonRequest::Ping).is_ok() {
                        break;
                    }
                }
            }
        }
    }
}

fn socket_name(endpoint: &str) -> io::Result<Name<'_>> {
    #[cfg(windows)]
    {
        let stripped = endpoint.strip_prefix(r"\\.\pipe\").unwrap_or(endpoint);
        stripped.to_ns_name::<GenericNamespaced>()
    }
    #[cfg(not(windows))]
    {
        endpoint.to_fs_name::<GenericFilePath>()
    }
}

fn query_daemon(endpoint: &str, req: &DaemonRequest) -> io::Result<DaemonResponse> {
    let name = socket_name(endpoint)?;
    let mut stream = Stream::connect(name)?;
    let mut line = serde_json::to_string(req)
        .map_err(|e| io::Error::new(io::ErrorKind::InvalidData, e))?;
    line.push('\n');
    stream.write_all(line.as_bytes())?;
    stream.flush()?;

    let mut reader = BufReader::new(stream);
    let mut reply = String::new();
    reader.read_line(&mut reply)?;
    serde_json::from_str(reply.trim())
        .map_err(|e| io::Error::new(io::ErrorKind::InvalidData, e))
}
