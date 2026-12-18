<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./docs/images/decksmith-dark.png">
    <img src="./docs/images/decksmith-light.png" width="100%" alt="Decksmith — One fast, open-source desk hardware controller without vendor bloatware.">
  </picture>
</p>

<p align="center">
  <strong><a href="#run-from-source">Setup</a></strong> ·
  <a href="#cross-platform-rust-core">Rust Core</a> ·
  <a href="#supported-hardware">Hardware</a> ·
  <a href="docs/architecture.md">Architecture</a> ·
  <a href="docs/guide.md">Guide</a> ·
  <a href="ROADMAP.md">Roadmap</a> ·
  <a href="CONTRIBUTING.md">Contribute</a>
</p>

# Decksmith

**One lightweight, open-source, cross-platform controller for your desk hardware—so you can uninstall gigabytes of vendor bloatware.**

Replace **Logitech G HUB & Options+**, **Razer Synapse**, **Elgato Control Center**, and sketchy OEM macro-pad utilities with a single local-first tool across **Linux, macOS, and Windows**. Manage wireless mice (battery curves, arbitrary DPI, polling rates up to 8,000 Hz, onboard memory), affordable LCD decks and rotary dials, Stream Decks, desk lights, MIDI controllers, and foot pedals from one crafted interface—with **zero kernel drivers**, **zero accounts**, and **zero telemetry**.

[Try **Studio** in your browser](https://decksmith.jackoregankenny.com/) or run Decksmith locally with the built-in hardware simulator—no physical gear required.

## Why Decksmith

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./docs/images/workbench-dark.png">
    <img src="./docs/images/workbench-light.png" width="100%" alt="Decksmith Spatial Desk Workbench showing Control Surface, interactive G502 X PLUS button pin blueprint, Key Light bar, and shared Unified Action Inspector">
  </picture>
</p>

- **Spatial Desk Workbench + Native Tray Popover**: Manage every active device on one calm canvas (clicking either a mouse button pin or a Stream Deck key opens the exact same Unified Action Inspector), or left-click the taskbar tray icon for a ~0.2 MB native borderless popover with 1-click Desk Profiles, variable DPI, and live deck pages. Unowned/offline gear stays out of sight until detected.

- **Unified binding engine (Mouse + Control Pad)**: Bind any physical mouse button (via Logitech HID++ `0x1b04` live diversion in Host Mode) using the **exact same action editor** as your Stream Deck keys—arbitrary **Variable Hold-to-DPI** (any custom DPI `100–35,000` while held, instant snap-back on release), Key Light control, Stream Deck page switching, hotkeys, macros, apps, and URLs—with Left/Right click protected and automatic undivert on exit.
- **Always-on system tray & unified Desk Profiles**: Lives quietly in the tray with 1-click **Desk Profiles** (switching Mouse onboard profile/DPI + Stream Deck page + Key Light scene together), Quick DPI, live battery + one-shot `<= 15%` low-battery alerts, and Stream Deck page controls—closing the window never blanks your deck.
- **Minimal RAM footprint**: The cross-platform Rust background daemon (`decksmithd`) is a **~0.8 MB** binary that idles at **~1 MB private / ~6 MB working-set RAM**. The OS WebView UI (`decksmith-ui`) exits completely when closed—**0 MB UI RAM** in the background.
- **Zero kernel drivers**: Pure user-mode HID, Raw Input, and native OS APIs only. Portable, inspectable, and anti-cheat friendly.
- **Local-first privacy**: No cloud accounts, no background telemetry, no auto-installing bundled suites. Your profiles, battery history, and onboard backups stay on disk.
- **Zero-restart hot updates**: The Rust runtime applies **SHA-256 verified A/B overlays** (`slot-a` / `slot-b`) for UI bundles and `devices/*.json` catalogs with pre-flip validation and 1-call rollback—without restarting the daemon or dropping connected hardware.
- **Safe hardware writes**: Passive scanning never opens HID handles. Onboard mouse memory writes (DPI stages, polling rate, normal & G-Shift button remapping, and DPI-Shift) require CRC-16/CCITT-FALSE verification, automatic local sector backup, and full byte-level readback confirmation.
- **Easy community contributions**: Add new mice, LCD decks, or macro pads with a few lines of declarative JSON in `devices/*.json`, or ship a 1-click workflow page in [`ui/presets.ts`](ui/presets.ts).

## Supported hardware

Decksmith's workspaces (**Desk**, **Mouse**, **Lights**, and **Control Pad**) adapt to the gear on your desk—combining self-describing HID protocols with **64 declarative device definitions** across `devices/*.json`.

| Category | Hardware | Capabilities & status |
| --- | --- | --- |
| **Logitech mice** *(replaces G HUB & Options+)* | [Logitech HID++ 2.0 mice](docs/logitech.md) — G / Pro / MX / Ergo over USB, LIGHTSPEED, Bolt, Unifying & Bluetooth | **Live (verified on G502 X PLUS; MX/Options+ ready)**: live battery % & local history sparkline, arbitrary DPI, polling up to 8,000 Hz, Onboard vs Host memory mode switching, **LIGHTSYNC RGB** (`0x8071`/`0x8070` Off / Static / Breathing / Cycle), onboard profile slot management & switching, interactive Normal & G-Shift button remapping + 1-click **DPI-Shift (Hold to slow)** with CRC-16 readback verification, seamless Wireless ↔ Wired & sleep/wake auto-reconnect, MX SmartShift, Hi-Res scroll, thumb wheel, Easy-Switch |
| **Razer mice** *(replaces Synapse)* | [24 models](devices/razer.json) (Viper V2/V3/Pro, DeathAdder V2/V3/Pro, Basilisk V3/Pro, Orochi V2, Naga V2 Pro, Cobra Pro) + generic `0x1532` fallback | **Protocol-tested (user-mode 90-byte HID, no kernel drivers)**: wireless battery % & history graph, live DPI up to 35,000, polling rates 125–8,000 Hz |
| **Affordable LCD decks & rotary controllers** | **[Ulanzi D200 / D200H / D200X](devices/ulanzi.json)** (14 LCD keys, 3 rotary dials, 2 side buttons, status strip) · **[31 Mirabox / Ajazz / OEM models](devices/mirajazz.json)** (Ajazz AKP153/AKP03/AKP05, Mirabox N1/N3/N4/M18/HSV293S, Soomfon, VSDinside, Fifine D6, Redragon, Womier, Mars Gaming) · **[CH57x & SayoDevice mini pads](devices/macropads.json)** | **Implemented + interactive simulator** (hardware verification reports welcome): LCD key rendering, rotary dial events, CH57x 65-byte HID key/knob/LED programming |
| **Elgato decks & lighting** | [Stream Deck MK.2](docs/guide.md#stream-deck-mk2) (`0FD9:0080`), [Stream Deck Pedal](docs/guide.md#map-a-pedal-or-button) (`0FD9:0086`), [Key Light, Air & Mini](docs/lights.md) | **Live (verified on hardware)**: 15 LCD keys (72 × 72), 20 pages, per-app auto-switching, local-network lighting power/brightness/color temp & MIDI fader dimming |
| **Universal desk inputs** | [Raw Input mice](docs/mouse.md), [MIDI notes & faders](docs/guide.md#midi-notes-and-faders), [keyboards & macropads](docs/guide.md#set-up-three-keys-and-a-dial), [USB foot pedals](docs/guide.md#map-a-pedal-or-button), [XInput & HID gamepads](docs/guide.md#learn-a-physical-control) | **Live**: per-app button/scroll/tilt actions, MIDI CC lighting & volume faders, Bluetooth PnP battery scanning, multi-step macros |

> [!IMPORTANT]
> **Hardware safety by default:** Normal startup leaves hardware disconnected, and passive desk scans never open HID handles. Close competing vendor apps (G HUB, Synapse, Elgato Stream Deck) before connecting live hardware. Preview updates physical LCDs immediately and cannot recover another app's images. Review your mappings before enabling live actions.

## Cross-platform Rust core

Decksmith includes a clean-sheet **Linux, macOS, and Windows** Rust workspace in [`rust/`](rust/README.md) split into two minimal processes (see [`docs/architecture.md`](docs/architecture.md) for the full design):

- **`decksmithd`** (~0.6 MB release binary, ~1 MB private / ~6 MB working-set idle RAM): 24/7 background hardware daemon over local OS IPC (Named Pipes on Windows, Unix domain sockets on Linux/macOS — zero TCP ports). Houses `#![forbid(unsafe_code)]` passive HID discovery (`hidapi`), pure protocol codecs, battery history ring buffers, and the A/B hot overlay manager.
- **`decksmith-ui`** (~0.7 MB release binary, 0 MB RAM when closed): Ephemeral OS WebView shell (`WebView2` / `WKWebView` / `WebKitGTK`) that serves the active verified UI overlay from `decksmith://localhost/` and exits completely when the window closes.
- **Zero-restart A/B hot updates (`decksmith-updater`)**: Verifies overlay ZIPs with constant-time SHA-256, extracts into isolated `.staging/` with zip-slip/symlink/size guards, validates `devices/*.json` catalogs before promotion, flips `active.json` atomically between `slot-a` and `slot-b`, and supports instant 1-call rollback.

```bash
# Run all Rust workspace tests (protocol, HID codecs, catalogs, A/B hot updater)
cargo test --manifest-path rust/Cargo.toml --workspace

# Build size-optimized release binaries (decksmithd + decksmith-ui)
cargo build --manifest-path rust/Cargo.toml --workspace --release

# Passive desk hardware scan (never opens HID handles)
./rust/target/release/decksmithd --scan
```

See [`rust/README.md`](rust/README.md) for daemon CLI commands (`--client status`, `--apply-overlay`, `--client rollback`) and [`packaging/linux/README.md`](packaging/linux/README.md) for Linux non-root `udev` rules (`99-decksmith.rules`), `systemd --user` service setup, and macOS notes.

## Run from source

### Windows desktop app (full live hardware host)

On x64 Windows 10 or 11, install [Node.js 24+](https://nodejs.org/en/download), the [.NET 10 SDK](https://dotnet.microsoft.com/en-us/download/dotnet/10.0), and [WebView2](https://developer.microsoft.com/microsoft-edge/webview2/).

```powershell
git clone https://github.com/jackoregankenny/decksmith.git
cd decksmith
npm ci
npm start
```

The first install needs internet access; after that everything runs locally with settings in `%LOCALAPPDATA%\Decksmith`.

#### Test, smoke-check, and package

```powershell
# TypeScript check, UI/routing/catalog tests, and xUnit host tests
npm test

# Offscreen Windows smoke test with synthetic hardware & blocked live actions
npm run smoke

# Self-contained unsigned Windows x64 build -> out\Decksmith\Decksmith.exe
npm run build

# Build deterministic A/B hot overlay bundle + SHA-256 manifest -> out\
npm run overlay:pack

# Live dogfooding watcher: hot-reloads UI & catalogs into your running app in ~2s
npm run dev:live -- --launch
```

<details>
<summary><strong>macOS simulator and local demo site</strong></summary>

- **macOS editor & simulator**: See [`mac/README.md`](mac/README.md) for the optional Electron layout editor, or build [`rust/`](rust/README.md) (`cargo build --manifest-path rust/Cargo.toml --workspace --release`) for native macOS `IOHIDManager` + `WKWebView`.
- **Interactive web demo**: Run `npm run site` after `npm ci` to preview locally, or `npm run site:build` to output `site/dist`.

</details>

## Simulator, starter templates & live status keys

![Decksmith editor showing key actions, multi-page deck switcher, and workspace navigation](assets/editor.png)

- **Hardware-free simulator**: Switch the live canvas between **Stream Deck MK.2**, **Ulanzi D200X**, **Ajazz AKP153**, **Ajazz AKP03 / Mirabox N3**, **Mirabox N4**, and **CH57x Mini Pad** (with scrollable/pressable dials and side buttons), plus virtual pedals and macropads.
- **1-click starter templates**: Spin up **Video Editing**, **Coding & Dev**, **Streaming & Studio**, **Audio & Media**, or **Desk Productivity** pages—validated, portable, and free of local paths or shell scripts. See [`presets/README.md`](presets/README.md).
- **Per-app pages & drag-and-drop**: Drag files or folders onto any key, build up to 20 pages, and switch automatically by active app, pedal hold, or key press.

<p align="center">
  <img src="./docs/images/status-keys.png" width="526" alt="Example key displays showing CPU at 24%, memory at 63%, a subway arriving in 4 minutes and an unmuted microphone">
</p>

Display live system metrics (CPU, RAM, volume, mic, mouse battery, mouse DPI, light status) or any external script reading via local JSON status files:

```powershell
.\examples\Write-DeckStatus.ps1 -Channel subway -Text '4 min' -Gauge 70 -TtlSeconds 60
```

See the [status file specification](docs/status.md), [disk usage example](examples/Show-Usage.ps1), and [transit example](examples/Show-Subway.ps1).

## Documentation & contributing

- **[Architecture](docs/architecture.md)** — Two-process daemon/UI design, cross-platform HID & IPC matrix, A/B hot overlay pipeline, hardware safety model, and extension points.
- **[Roadmap](ROADMAP.md)** — Shipped devices, vendor suites we are replacing (Corsair iCUE, SteelSeries GG, ASUS Armoury Crate, CompX/SinoWealth), and upcoming work.
- **[Contributing Guide](CONTRIBUTING.md)** — Build/test workflow, adding devices via `devices/*.json`, adding new protocol adapters, and hardware smoke scenarios.
- **[Rust Core](rust/README.md)** — Workspace crate overview, daemon IPC commands, and release builds for Linux, macOS, and Windows.
- **[Starter Templates](presets/README.md)** — Format, safety guarantees, and how to submit community workflow presets (Blender, OBS, Lightroom, Ableton, Photoshop).
- **[User Guide](docs/guide.md)** · **[Logitech](docs/logitech.md)** · **[Razer](docs/razer.md)** · **[Lights](docs/lights.md)** · **[Mouse Controls](docs/mouse.md)**

Have a device you want supported or verified? [Open an issue](https://github.com/jackoregankenny/decksmith/issues/new) with the model name, connection type (USB / 2.4 GHz dongle / Bluetooth), and USB `VID:PID`, or browse open [GitHub Issues](https://github.com/jackoregankenny/decksmith/issues).

---

[MIT](LICENSE) · [Third-party notices](THIRD-PARTY.txt) · Independent open-source project; not affiliated with Logitech, Razer, Elgato, Ulanzi, Mirabox, or Ajazz.
