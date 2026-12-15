# Decksmith Roadmap

Decksmith’s goal is simple: **one fast, tiny, open-source desk controller so you don’t have to install gigabytes of vendor bloatware to use good hardware.**

## Design principles

- **Super lightweight**: low memory, minimal background work, zero telemetry, zero cloud accounts.
- **No kernel drivers**: user-mode HID, Raw Input, and standard OS APIs only—portable and anti-cheat friendly.
- **Adaptive UI**: workspaces adapt to the devices you actually have plugged in (Stream Deck, mouse, lights, MIDI, pedals, macropads).
- **Safe hardware writes**: read-only by default; any onboard memory write requires checksum verification, automatic local backup, and readback confirmation.
- **MIT licensed & community-driven**: easy to inspect, fork, and extend with new device protocols.

---

## Shipped today

- **Elgato Stream Deck MK.2 & Stream Deck Pedal**: 15 live LCD keys, drag/reorder, 20 pages, per-app automatic pages, multi-step macros, local JSON status keys, and hardware-free simulator.
- **Logitech HID++ 2.0 mice (G HUB + Options+ replacement)** (verified on **G502 X PLUS**; self-describing discovery for G / Pro / MX / Ergo over USB, Lightspeed, Bolt, and Unifying):
  - Live battery % (`0x1004` / `0x1000` / `0x1001` voltage curve), charging & external power status, plus lightweight local **battery history sparkline & drain/charge rate estimate**.
  - Dynamic hardware capability discovery (`0x0001`), firmware version, sensor DPI range/steps (`0x2201`), extended polling rates (`0x8060` / `0x8061` up to 8000 Hz), and live arbitrary DPI switching.
  - **Options+ / MX controls**: SmartShift ratchet/free-spin wheel (`0x2110` / `0x2111`), Hi-Res scroll inversion (`0x2121`), thumb wheel inversion (`0x2150`), Easy-Switch multi-host switching (`0x1814`), and reprogrammable button discovery (`0x1B04`).
  - **G HUB onboard memory (`0x8100`)**: profile slots, active profile switching, decoded Normal & G-Shift button maps, and CRC-16 verified onboard DPI stage + polling rate editing with automatic local sector backups.
- **Razer HID mice (Synapse replacement)** *(user-mode OpenRazer 90-byte HID protocol; protocol-tested, awaiting community physical reports)*:
  - 24+ built-in models (Viper V2/V3/Ultimate/Mini, DeathAdder V2/V3/Pro, Basilisk V3/Pro/Ultimate, Orochi V2, Naga V2 Pro, Cobra Pro) plus generic `0x1532` fallback.
  - Wireless battery % + charging + history graph, live DPI up to 35,000, and live polling rates (125–8000 Hz) with zero kernel drivers.
- **Elgato Key Light, Air & Mini**: local network power, brightness, color temperature, studio presets, and MIDI fader control.
- **Generic desk inputs**: Raw Input mouse buttons/scroll/tilt, keyboards/macropads, MIDI notes/CC, foot pedals, XInput/HID gamepads, plus passive Windows PnP Bluetooth battery scanning.
- **Adaptive workspaces**: dedicated **Deck**, **Mouse**, and **Lights** workspaces with live device indicators in the header.

---

## Next up (Near-term)

- **Logitech HID++ `0x1b04` RAM-only button diversion**: bind extra Logitech buttons (Sniper, G-Shift, MX Master thumb/gesture buttons) directly to Decksmith actions with firmware-level suppression—zero OS hooks and zero flash writes.
- **Razer physical verification & Chroma RGB**: confirm live models with community testers and add simple static/off LED brightness control.
- **Low-battery desktop notifications & generic Bluetooth battery LCD widgets**: surface any Bluetooth mouse/keyboard battery (via Windows PnP GATT `0x180F`) and USB HID Power/Battery (`0x84`/`0x85`) directly on Stream Deck keys and battery graphs.
- **Opt-in host-side button suppression**: dedicated-thread `WH_MOUSE_LL` option (completely isolated from the UI thread, ignoring injected events, balanced down/up tracking, and automatic game/anti-cheat passthrough) so Back/Forward/Tilt don’t also trigger browser navigation.
- **Fully adaptive device shelf**: passively detect connected hardware types on startup and show/hide workspace tabs based on what’s actually on your desk.

---

## Vendor software we want to replace

A huge amount of great hardware ships with heavy, buggy, account-gated companion apps. We’re prioritizing protocol families by **real-world user pain** and **protocol cleanliness**:

| Vendor suite | Why replace it | Planned Decksmith approach | Status |
| --- | --- | --- | --- |
| **Logitech G HUB / Options+** | Heavy background processes, broken updates, login nudges | Self-describing **HID++ 2.0** over user-mode HID (G502 X onboard profiles + MX SmartShift, Hi-Res scroll, thumb wheel, Easy-Switch, voltage/unified battery) | **Live (G502 X verified; MX/Options+ ready)** |
| **Elgato Stream Deck & Control Center** | Closed-source, heavy Electron/Qt footprint, separate apps for deck & lights | Native open-source MK.2, Pedal & Key Light control in one app | **Live** |
| **Razer Synapse** | Invasive background services, installer popups, account prompts | User-mode 90-byte HID adapter based on [OpenRazer](https://github.com/openrazer/openrazer) specs (battery, DPI up to 35k, polling up to 8k Hz—no kernel drivers) | **Implemented (protocol-tested; community hardware verification welcome)** |
| **Corsair iCUE** | Multi-gigabyte install for basic mouse/headset settings | Clean HID adapter based on [ckb-next](https://github.com/ckb-next/ckb-next) / Bragi specs (Slipstream & USB mouse DPI/battery, headset status) | Planned |
| **SteelSeries GG** | Bundled Moments/Sonar bloat for basic device controls | User-mode HID adapter based on [libratbag](https://github.com/libratbag/libratbag) specs (DPI, polling rate, battery, headset status) | Planned |
| **ASUS Armoury Crate** | Notoriously heavy system services | User-mode HID adapter for ROG mice (DPI, polling, battery), inspired by libratbag & G-Helper | Planned |
| **CompX / SinoWealth OEM mice** *(Pulsar, Lamzu, VXE/VGN, WLMouse, Glorious, etc.)* | Fragmented per-brand web/desktop configurators | Data-driven declarative JSON device definitions (inspired by libratbag & OpenMouse) so community PRs can add models cleanly | Planned |
| **Local desk lighting** *(Philips Hue, WLED, Govee LAN)* | Cloud apps for simple desk lighting | Local-network-only HTTP/UDP adapters for scenes, dimming & warm/cool control | Planned |

---

## Affordable LCD decks & OEM macro pads (Queued)

Great inexpensive hardware often ships with rough or sketchy vendor configurators—and most rebrands share just a few open-source-documented USB HID protocols, so one clean adapter unlocks dozens of devices:

| Hardware family | Popular models & rebrands | Protocol / open-source reference |
| --- | --- | --- |
| **Mirabox / Ajazz (`mirajazz` family)** | **Ajazz** AKP153 / AKP03 / AKP05, **Mirabox** HSV293S / N1 / N3 / N4 / M18, **Soomfon** Stream Controller / SE / CN003, **VSDinside** N4 / M18, **Fifine** D6, **Redragon** SS-551 / SS-552, **Mars Gaming** MSD-ONE / TWO / Pro, **Womier** D15, **TreasLin** N3 | Single reverse-engineered USB HID protocol family ([`mirajazz`](https://github.com/4ndv/mirajazz) / OpenDeck, 512B & 1024B packets) |
| **Ulanzi Creative Decks** | **Ulanzi** D200, D200H, D200X (14 LCD keys, 3 rotary dials, 5.5" display, USB-C hub) | USB HID `2207:0019` (`0x7C 0x7C` framed 1024B packets + ZIP/PNG icon bundles) |
| **CH57x / AliExpress mini macro pads** | Generic 3-key / 4-key / 6-key / 12-key + rotary knob USB/BLE pads (`1189:8890`, `1189:8840`, etc.) | Open-source [`ch57x-keyboard-tool`](https://github.com/kriomant/ch57x-keyboard-tool) HID protocol (replaces sketchy unsigned vendor `.exe` tools) |
| **SayoDevice mini pads** | SayoDevice O3C / O3C++ (3-key Hall-effect + knob + tiny OLED screen) | USB HID rapid-trigger & keymap protocol |
| **Loupedeck / Razer Stream Controller** | Loupedeck Live, Live S, CT, Razer Stream Controller | Serial / WebSocket / HID open protocol (OpenDeck / Loupedeck community drivers) |

---

## Later down the line ("Not yet")

Ideas we like and want to keep visible, intentionally deferred until core mouse, deck, and lighting support is rock-solid:

- **ZMK / QMK / VIA / Vial editor**: lightweight keymap and encoder editing for enthusiast keyboards and mice (VIA/Vial Raw HID `0xFF60:0x61`, Keychron mice, ZMK Studio over USB/BLE).
- **Wireless headset controls**: battery %, mute state, sidetone, and battery history graphs (Logitech Lightspeed, SteelSeries Arctis, Corsair, HyperX).
- **Full onboard button & macro flashing**: remapping individual onboard mouse buttons and G-Shift layers safely with full profile backup/restore.
- **Per-app Windows audio mixer**: bind MIDI faders, Stream Deck keys, or mouse scroll to individual application volumes (Discord, Spotify, browser, game).
- **Native macOS & Linux hardware backends**: `IOHIDManager` / `IORegistry` on macOS and `evdev` / `hidraw` / `UPower` on Linux.
- **Additional Elgato Stream Deck models**: Mini, XL, Plus (dials + touch strip), Neo.

---

## Want to help add your device?

Open an issue or PR! See [CONTRIBUTING.md](CONTRIBUTING.md) for local build/test instructions. The most helpful device requests include:
1. Exact model name and connection type (USB, 2.4 GHz dongle, or Bluetooth)
2. USB `VID:PID` (from Device Manager or `Get-PnpDevice`)
3. Links to any known open-source protocol references (`libratbag`, `Solaar`, `OpenRazer`, `OpenMouse`, `ckb-next`, etc.)
