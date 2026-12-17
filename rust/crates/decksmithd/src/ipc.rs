//! Cross-platform local IPC server & client using OS-native Named Pipes on
//! Windows and Unix domain sockets on Linux/macOS — zero TCP ports exposed,
//! zero async runtime memory overhead.

use std::io::{self, BufRead, BufReader, Write};
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::thread;

use decksmith_protocol::{DaemonRequest, DaemonResponse};
#[cfg(not(windows))]
use interprocess::local_socket::{GenericFilePath, ToFsName};
#[cfg(windows)]
use interprocess::local_socket::{GenericNamespaced, ToNsName};
use interprocess::local_socket::{ListenerOptions, Name, Stream, prelude::*};

use crate::service::DaemonService;

pub fn socket_name(endpoint: &str) -> io::Result<Name<'_>> {
    #[cfg(windows)]
    {
        let stripped = endpoint
            .strip_prefix(r"\\.\pipe\")
            .unwrap_or(endpoint);
        stripped.to_ns_name::<GenericNamespaced>()
    }
    #[cfg(not(windows))]
    {
        endpoint.to_fs_name::<GenericFilePath>()
    }
}

pub fn run_server(endpoint: &str, service: Arc<DaemonService>) -> io::Result<()> {
    #[cfg(not(windows))]
    {
        let _ = std::fs::remove_file(endpoint);
    }

    let name = socket_name(endpoint)?;
    let listener = ListenerOptions::new().name(name).create_sync()?;
    let shutdown = Arc::new(AtomicBool::new(false));

    for incoming in listener.incoming() {
        let stream = match incoming {
            Ok(s) => s,
            Err(err) => {
                eprintln!("decksmithd: ipc accept error: {err}");
                continue;
            }
        };

        if shutdown.load(Ordering::SeqCst) {
            break;
        }

        let svc = Arc::clone(&service);
        let flag = Arc::clone(&shutdown);
        let endpoint_owned = endpoint.to_string();
        thread::spawn(move || {
            if let Err(err) = handle_client(stream, &svc, &flag) {
                eprintln!("decksmithd: client closed: {err}");
            }
            if flag.load(Ordering::SeqCst) {
                // Wake the blocking `accept()` loop cleanly.
                let _ = send_request(&endpoint_owned, &DaemonRequest::Ping);
            }
        });
    }

    #[cfg(not(windows))]
    {
        let _ = std::fs::remove_file(endpoint);
    }
    Ok(())
}

fn handle_client(
    stream: Stream,
    service: &DaemonService,
    shutdown: &AtomicBool,
) -> io::Result<()> {
    let mut reader = BufReader::new(stream);
    let mut line = String::new();

    loop {
        line.clear();
        let read = reader.read_line(&mut line)?;
        if read == 0 {
            break;
        }
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }

        let (response, should_stop) = match serde_json::from_str::<DaemonRequest>(trimmed) {
            Ok(req) => service.handle_request(req),
            Err(err) => (
                DaemonResponse::Error {
                    message: format!("invalid request: {err}"),
                },
                false,
            ),
        };

        let mut encoded = serde_json::to_string(&response)
            .unwrap_or_else(|_| r#"{"type":"error","message":"serialization failed"}"#.to_string());
        encoded.push('\n');

        let writer = reader.get_mut();
        writer.write_all(encoded.as_bytes())?;
        writer.flush()?;

        if should_stop {
            shutdown.store(true, Ordering::SeqCst);
            break;
        }
    }

    Ok(())
}

pub fn send_request(endpoint: &str, request: &DaemonRequest) -> io::Result<DaemonResponse> {
    let name = socket_name(endpoint)?;
    let mut stream = Stream::connect(name)?;
    let mut line = serde_json::to_string(request)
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
