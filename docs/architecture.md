# Decksmith Architecture

Decksmith is engineered to replace multi-gigabyte vendor companion suites (Logitech G HUB, Options+, Razer Synapse, Elgato Control Center, OEM macro-pad tools) with a tiny, local-first, cross-platform architecture that keeps background memory minimal and hardware writes safe.

---

## 1. Two-Process Architecture (`decksmithd` + `decksmith-ui`)

Vendor utilities typically keep an Electron/Chromium runtime and multiple background services resident 24/7 just to poll a mouse battery or route a macro key. Decksmith splits background hardware ownership from UI rendering into two distinct processes:

```
┌──────────────────────────────────────────┐     Local NDJSON IPC     ┌────────────────────────────────────┐
│  decksmith-ui (~0.7 MB release binary)   │ ◄──────────────────────► │  decksmithd (~0.6 MB release bin)  │
│  • tao + wry native OS WebView           │  Named Pipe / Unix Sock  │  • ~1 MB private / ~6 MB WS RAM    │
│  • Serves decksmith://localhost/         │  (zero TCP ports open)   │  • Thread-per-client blocking I/O  │
│  • Exits to 0 MB RAM on window close     │                          │  • Runs 24/7, owns HID & catalogs  │
└──────────────────────────────────────────┘                          └────────────────────────────────────┘
                      ▲                                                                  │
                      │ Reads active slot UI bundle                                      ▼
                      └───────────────────── <runtime_dir>/ ─────────────────────────────┘
                                             ├── active.json   (atomic pointer flip)
                                             ├── slot-a/       (ui/ + devices/*.json)
                                             ├── slot-b/       (ui/ + devices/*.json)
                                             └── .staging/     (ephemeral, cleaned on error)
```

### Process responsibilities

| Component | Binary / Footprint | Responsibilities |
| --- | --- | --- |
| **`decksmithd`** (`rust/crates/decksmithd`) | ~0.6 MB release binary · ~1 MB private / ~6 MB working-set idle RAM | Owns passive desk discovery, hot-reloadable `DeviceCatalogs`, the `OverlayManager`, and local IPC (`Ping`, `Status`, `ScanDesk`, `ReloadCatalogs`, `ApplyOverlay`, `RollbackOverlay`, `Shutdown`). Uses synchronous `std::thread` IPC over OS-native local sockets with zero async-runtime overhead. |
| **`decksmith-ui`** (`rust/crates/decksmith-ui`) | ~0.7 MB release binary · **0 MB RAM when closed** | Thin on-demand window shell (`tao` + `wry`). Connects to `decksmithd` (auto-spawning it if absent), resolves the active `ui_dir`, serves static UI assets through a sandboxed custom protocol (`decksmith://localhost/`) with path-traversal rejection, and terminates completely when the user closes the window. |
| **Shared Rust libraries** | `#![forbid(unsafe_code)]` (`decksmith-devices`, `decksmith-updater`) | `decksmith-protocol` defines the NDJSON IPC schema and `devices/*.json` loader; `decksmith-devices` implements passive HID scanning, wire-protocol codecs, and fixed-cap battery ring buffers; `decksmith-updater` implements A/B overlay verification and atomic flips. |
| **Windows Desktop Host** (`desktop/`) | `.NET 10` + `WebView2` | Current full-featured Windows desktop host sharing the exact same React UI (`ui/`) and `devices/*.json` catalogs while live device backends converge onto `decksmithd`. |

---

## 2. Cross-Platform Hardware & IPC Matrix

Decksmith exposes **zero network/TCP ports** for local control and installs **zero kernel drivers**. All hardware communication runs in user space through standard OS APIs.

| Layer | Windows | Linux | macOS |
| --- | --- | --- | --- |
| **Local IPC transport** | Named Pipe (`\\.\pipe\decksmithd-v1`) | Unix domain socket (`$XDG_RUNTIME_DIR/decksmithd-v1.sock`, fallback `/tmp/decksmithd-v1.sock`) | Unix domain socket (`$TMPDIR/decksmithd-v1.sock`) |
| **IPC framing** | Line-delimited JSON (NDJSON) via `interprocess` | Line-delimited JSON (NDJSON) via `interprocess` | Line-delimited JSON (NDJSON) via `interprocess` |
| **HID transport** | User-mode HID (`hidapi` / `HidSharp`) + Raw Input | `hidraw` via `hidapi` (`libhidapi-dev` / `libudev-dev`) | `IOHIDManager` via `hidapi` |
| **Native WebView** | WebView2 (system runtime) | WebKitGTK (`libwebkit2gtk-4.1-dev`) | WKWebView (system framework) |
| **Runtime overlay dir** | `%LOCALAPPDATA%\Decksmith\runtime` | `$XDG_DATA_HOME/decksmith/runtime` or `~/.local/share/decksmith/runtime` | `~/Library/Application Support/Decksmith/runtime` |
| **Bluetooth battery** | Windows PnP GATT (`0x180F`, passive) | UPower (planned) | IORegistry (planned) |

---

## 3. Zero-Restart A/B Hot Runtime Overlays

To ship UI improvements and new `devices/*.json` hardware definitions without forcing daemon restarts, installers, or dropped USB sessions, `decksmith-updater` (`#![forbid(unsafe_code)]`) manages a two-slot A/B overlay directory alongside the binary's bundled fallback assets.

### Update & verification pipeline (`OverlayManager::apply_zip_bundle`)

1. **Constant-time SHA-256 verification**: Streams the candidate `.zip` in 16 KiB chunks (`sha256_file`) and compares the digest against `expected_sha256` using `constant_time_eq`. Mismatches abort immediately before creating or touching any directories.
2. **Isolated staging**: Selects the inactive slot (`slot-a` if `slot-b` is active, or vice versa) and extracts into `<runtime_dir>/.staging/` protected by an RAII `DirCleanupGuard`. Any failure deletes `.staging/` on drop without modifying the active slot or rollback slot.
3. **Hardened ZIP extraction (`extract_zip_safely`)**:
   - Rejects zip-slip segments (`..`, `.`), absolute paths (`/`, `\`), drive letters (`:`), and NUL bytes.
   - Rejects Unix symlinks (`(mode & 0o170000) == 0o120000`).
   - Enforces a strict top-level path allowlist: only `ui/`, `wwwroot/`, `devices/`, and top-level `manifest.json` are permitted.
   - Enforces hard resource bounds: max **2,000** archive entries, **500** extracted files, and **25 MiB** total uncompressed bytes (enforced both against headers and during streaming `io::copy` to defeat zip bombs).
4. **Pre-flip content & catalog validation**:
   - Requires at least UI assets (`ui/index.html` or `wwwroot/index.html`) or device catalogs (`devices/*.json`).
   - Loads and validates all staged `devices/*.json` files via `DeviceCatalogs::load_from_dir` and strict JSON parsing before promotion.
5. **Atomic promotion & pointer flip**:
   - Promotes `.staging/` into the inactive slot directory (`slot-a/` or `slot-b/`).
   - Writes `active.json.tmp`, calls `sync_all()`, and atomically replaces `active.json` (with safe backup-and-rename semantics on Windows).
6. **In-place hot reload**:
   - `decksmithd` reloads `DeviceCatalogs` in memory under its `RwLock` without closing HID connections or restarting.
   - `decksmith-ui` receives `DaemonResponse::HotUpdateApplied`, updates its `active_ui_dir`, and triggers a `UserEvent::HotReload` to reload `decksmith://localhost/index.html`.
7. **1-call instant rollback**:
   - `DaemonRequest::RollbackOverlay` (`decksmithd --client rollback`) validates `previous_slot`, flips `active.json` atomically back to the prior slot (or `bundled` fallback), and hot-reloads catalogs and UI in place.

---

## 4. Passive-First Hardware Safety Model

Hardware bugs can brick onboard mouse flash, drain wireless batteries, or trigger anti-cheat warnings. Decksmith enforces four structural guardrails:

- **Passive discovery never opens HID handles**: `scan_desk_presence` (Rust) and `ScanCandidates` (C#) inspect OS-cached HID enumeration metadata (`VID`, `PID`, `usage_page`, `product_string`, `serial_number`) and deduplicate multi-interface devices without opening device file handles. This prevents waking sleeping wireless mice or fighting competing vendor utilities.
- **Zero kernel drivers**: Every mouse, deck, light, pedal, and macro-pad protocol speaks standard user-mode HID, Raw Input, WinMM MIDI, or local HTTP. Pure Rust wire-protocol codecs and the overlay updater compile with `#![forbid(unsafe_code)]`.
- **Safe onboard flash writes**: Hardware is read-only by default. Writing onboard mouse memory (such as Logitech HID++ 2.0 `0x8100` format-5 profile sectors) requires:
  1. Verifying the existing sector's **CRC-16/CCITT-FALSE** (`poly 0x1021`, `init 0xFFFF`) before editing.
  2. Writing a timestamped raw backup of the original 255-byte sector to `%LOCALAPPDATA%\Decksmith\mouse-backups\`.
  3. Patching only validated fields (DPI stages, default/shift index, polling rate) while preserving all button, G-Shift, and lighting bytes verbatim.
  4. Writing the updated sector and confirming **CRC-16 readback** from the mouse.
- **Execution boundary & sanitized presets**: Normal startup leaves hardware disconnected and live actions disarmed. Physical inputs issue single-use execution tickets (1.5 s TTL); simulated inputs carry no ticket and cannot invoke OS actions. Shared layouts and starter presets cannot contain arbitrary shell commands, scripts, or local filesystem paths.

---

## 5. How Contributors Extend Decksmith (3 Levels)

Decksmith is structured so most community contributions require minimal or zero protocol code:

### Level 1 — Declarative JSON hardware catalogs (`devices/*.json`)

Add new models without writing Rust or C#:

| Catalog file | Entries | Protocol family | Fields |
| --- | --- | --- | --- |
| [`devices/razer.json`](../devices/razer.json) | 24 | OpenRazer 90-byte user-mode HID | `pid`, `name`, `transactionId`, `maxDpi`, `wireless`, `pollingV2`, `pollingRates` |
| [`devices/mirajazz.json`](../devices/mirajazz.json) | 31 | Mirabox / Ajazz / OEM CRT HID (512B/1024B) | `vid`, `pid`, `name`, `vendor`, `protocolVersion`, `packetSize`, grid & key pixels, dials, rotation |
| [`devices/ulanzi.json`](../devices/ulanzi.json) | 3 | Ulanzi `0x7C 0x7C` 1024B HID ZIP/PNG | `id`, `name`, `vid`, `pid`, `packetSize`, grid, dials, side buttons, `hasInfoStrip` |
| [`devices/macropads.json`](../devices/macropads.json) | 6 | CH57x 65-byte HID & SayoDevice | `vid`, `pid`, `name`, `vendor`, `protocol`, `keys`, `knobs`, `layers`, `hasLeds` |

Both `npm test` and `cargo test --manifest-path rust/Cargo.toml --workspace` automatically parse and validate these catalogs.

### Level 2 — Starter workflow templates (`ui/presets.ts`)

Add safe, 1-click 15-key starter pages (such as Blender, OBS, Lightroom, Ableton, or Photoshop) in [`ui/presets.ts`](../ui/presets.ts). Presets use validated built-in step kinds (`hotkey`, `media`, `volume`, `dpi`, `light`, `app`, `url`, `wait`), live telemetry tiles (`clock`, `cpu`, `ram`, `volume`, `mic`, `light`, `battery`, `dpi`), and optional rotary dial suggestions. See [`presets/README.md`](../presets/README.md) for the schema and submission checklist.

### Level 3 — New protocol codecs & host adapters

To add an entirely new vendor protocol family (e.g., Corsair Bragi/Slipstream, SteelSeries HID, ASUS ROG, CompX/SinoWealth, or Loupedeck):

1. **Declarative catalog**: Add `devices/<family>.json` and wire its typed schema into [`rust/crates/decksmith-protocol/src/catalog.rs`](../rust/crates/decksmith-protocol/src/catalog.rs).
2. **Pure Rust codec**: Add a `#![forbid(unsafe_code)]` packet builder/decoder module in [`rust/crates/decksmith-devices/src/`](../rust/crates/decksmith-devices/src/) (mirroring `hidpp.rs`, `razer.rs`, `mirajazz.rs`, `ulanzi.rs`, `ch57x.rs`) with synthetic unit tests covering framing, checksums, and malformed responses.
3. **Host adapter & UI**: For the Windows desktop host, implement [`IMouseAdapter`](../desktop/IMouseAdapter.cs) or [`IDeckAdapter`](../desktop/IDeckAdapter.cs), keep candidate discovery passive, register the adapter, and add synthetic xUnit tests under `tests/`. The UI workspaces, battery sparklines, and live widgets automatically adapt to reported capabilities.
