# Decksmith Rust Core (`decksmithd` + `decksmith-ui`)

Cross-platform, ultra-low-RAM hardware daemon and ephemeral OS WebView shell for **Linux**, **macOS**, and **Windows**.

## Architecture

```
┌─────────────────────────────────────┐         Local IPC          ┌───────────────────────────────┐
│  decksmith-ui (~0.7 MB binary)      │ ◄────────────────────────► │  decksmithd (~0.6 MB binary)  │
│  tao + wry (OS WebView)             │   Unix socket / Named Pipe │  ~1 MB private / ~6 MB WS RAM │
│  Exits to 0 MB RAM when closed      │                            │  Runs 24/7 in background      │
└─────────────────────────────────────┘                            └───────────────────────────────┘
                 ▲                                                                  │
                 │ Serves active A/B overlay (`decksmith://localhost/`)             ▼
                 └────────────────────────── %LOCALAPPDATA%/Decksmith/runtime/ ─────┘
                                              (or ~/.local/share/decksmith/runtime/)
                                              • slot-a / slot-b atomic flip
                                              • SHA-256 verified UI + devices/*.json
                                              • 1-call instant rollback, zero daemon restart
```

### Crates

| Crate | Purpose |
| --- | --- |
| `decksmith-protocol` | Shared NDJSON IPC protocol (`DaemonRequest` / `DaemonResponse`) and loader for the repository's declarative `devices/*.json` catalogs. |
| `decksmith-devices` | `#![forbid(unsafe_code)]` passive HID discovery (`hidapi`: Linux `hidraw`, macOS `IOHIDManager`, Windows HID) + pure protocol codecs for Logitech HID++ 2.0, Razer 90-byte HID, Mirajazz CRT, Ulanzi D200/D200H/D200X, CH57x mini pads, and fixed-cap battery history ring buffers. |
| `decksmith-updater` | `#![forbid(unsafe_code)]` zero-restart A/B runtime overlay manager with constant-time SHA-256 verification, isolated `.staging` extraction, zip-slip/symlink/size guards, pre-flip catalog validation, atomic pointer flips, and instant rollback. |
| `decksmithd` | Tiny 24/7 cross-platform background daemon (~0.6 MB release binary, ~1 MB private RAM / ~6 MB working set) with built-in CLI client (`--scan`, `--client`, `--apply-overlay`). |
| `decksmith-ui` | Thin on-demand OS WebView shell (`WebView2` on Windows, `WKWebView` on macOS, `WebKitGTK` on Linux) that loads the active hot-swappable UI bundle and exits completely when closed. |

## Build & Test

Requires Rust 1.85+ (edition 2024). On Linux, install `libhidapi-dev`, `libudev-dev`, and `libwebkit2gtk-4.1-dev` (for `decksmith-ui`).

```bash
# Run all Rust unit tests (protocol, HID codecs, catalog validation, A/B hot updater)
cargo test --manifest-path rust/Cargo.toml --workspace

# Build size-optimized release binaries
cargo build --manifest-path rust/Cargo.toml --workspace --release

# Passive desk hardware scan (never opens HID handles)
./rust/target/release/decksmithd --scan

# Start background daemon
./rust/target/release/decksmithd

# Query running daemon or apply a verified zero-restart hot overlay
./rust/target/release/decksmithd --client status
./rust/target/release/decksmithd --apply-overlay overlay.zip --sha256 <hex> --version 0.2.1
./rust/target/release/decksmithd --client rollback
```
