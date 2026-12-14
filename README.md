<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./docs/images/decksmith-dark.png">
    <img src="./docs/images/decksmith-light.png" width="100%" alt="Decksmith — Put your desk on speed dial. A 15-key deck with app shortcuts, playback controls and three pages.">
  </picture>
</p>

<p align="center">
  <strong><a href="#run-on-windows">Setup</a></strong> ·
  <a href="docs/guide.md">Guide</a> ·
  <a href="#supported-devices">Devices</a> ·
  <a href="ROADMAP.md">Roadmap</a> ·
  <a href="docs/status.md">Status</a> ·
  <a href="CONTRIBUTING.md">Contribute</a>
</p>

**Decksmith is a free, open-source, lightweight Windows controller for your desk hardware—Stream Deck, mice, lights, pedals, and MIDI—without vendor bloatware.** Drag an app onto a key, adjust your mouse DPI or onboard profiles, and turn on your Key Light from one fast, local-first app.

Give each app its own page of shortcuts. Trigger them from a mouse, pedal or macropad, or use a MIDI fader to dim the light. Your layout stays on your PC. [Try **Studio** on the demo deck](https://decksmith.jackoregankenny.com/) or build the editor to test your own layout without hardware.

## Run on Windows

On x64 Windows 10 or 11, install [Node.js 24+](https://nodejs.org/en/download), the [.NET 10 SDK](https://dotnet.microsoft.com/en-us/download/dotnet/10.0) and [WebView2](https://developer.microsoft.com/microsoft-edge/webview2/). Clone the repo in PowerShell or [download the source](https://github.com/jackoregankenny/decksmith/archive/refs/heads/main.zip) and run the last two commands in the extracted folder.

```powershell
git clone https://github.com/jackoregankenny/decksmith.git
cd decksmith
npm ci
npm start
```

The first install and restore need internet access. After that the editor runs locally, with settings in `%LOCALAPPDATA%\Decksmith`. No account required.

<details>
<summary><strong>Portable build, macOS simulator and local website</strong></summary>

Run `npm run build` to create an unsigned, self-contained Windows build. Open `out\Decksmith\Decksmith.exe` and keep its folder together. The build includes .NET and uses the system WebView2 runtime.

The [macOS editor](mac/README.md) supports layout editing and simulation. Live hardware support is available on Windows.

To try the interactive website locally, run `npm run site` after `npm ci`. Run `npm run site:build` to generate `site/dist`.

</details>

## Try the starter deck

![Decksmith editor with Capture selected, its Win+Shift+S shortcut and thumbnails for Everyday, Media, Work and System](assets/editor.png)

| Try this | What happens |
| --- | --- |
| Select **Focus** and press <kbd>Space</kbd> | **Activity** previews <kbd>Win</kbd> + <kbd>D</kbd>, a half-second wait and a Notepad launch. The test leaves your desktop alone. |
| Drag a folder from Explorer onto a key | The key picks up its name and icon. Open **Apps & files** to pick from pinned and running apps. |
| Open **Controllers** and hold <kbd>X</kbd> | The middle [virtual pedal](docs/guide.md#map-a-pedal-or-button) brings up **Media**. Release it to return. |
| Pick the [virtual macropad](docs/guide.md#set-up-three-keys-and-a-dial) | Scroll over **Dial click** to preview volume changes. Press the dial to try mute. |

Make up to 20 pages and switch between them with a key, a pedal or the [app in focus](docs/guide.md#show-live-data-and-follow-apps).

## Put live data on a key

<p align="center">
  <img src="./docs/images/status-keys.png" width="526" alt="Example key displays showing CPU at 24%, memory at 63%, a subway arriving in 4 minutes and an unmuted microphone">
</p>

A key can show the next train and open the timetable when pressed. Select **Live display → Status file**, enter `subway` as the channel and set the label to **Subway**. Try a sample reading in PowerShell.

```powershell
.\examples\Write-DeckStatus.ps1 -Channel subway -Text '4 min' -Gauge 70 -TtlSeconds 60
```

Decksmith reads local JSON. Your script runs separately, and the key shows **Stale** if the reading expires. See the [status format](docs/status.md), [disk usage script](examples/Show-Usage.ps1) and [Boston subway example](examples/Show-Subway.ps1).

## Supported devices

| Device | Windows support |
| --- | --- |
| [Stream Deck MK.2](docs/guide.md#stream-deck-mk2) | 15 LCD keys at 72 × 72 pixels each · USB `0FD9:0080` |
| [MIDI](docs/guide.md#midi-notes-and-faders) | Notes and control changes, including volume, brightness and color temperature from a fader |
| [Elgato Key Light, Air and Mini](docs/lights.md) | Power, brightness, color temperature and live readings over the local network |
| [Mouse controls](docs/mouse.md) | Side buttons, middle click, scroll and wheel tilt with optional per-app mappings. Windows still receives the input. |
| [Logitech HID++ 2.0 mice](docs/logitech.md) | Replaces G HUB & Options+: live battery + history sparkline, arbitrary DPI, onboard profile switching/editing, MX SmartShift, Hi-Res scroll, thumb wheel, and Easy-Switch (verified on G502 X PLUS) |
| [Razer mice](docs/razer.md) | Replaces Synapse over user-mode HID: wireless battery + history, live DPI up to 35,000, and polling rates up to 8,000 Hz across 24+ models (protocol-tested; no kernel drivers) |
| [Foot pedals](docs/guide.md#map-a-pedal-or-button) | Elgato Stream Deck Pedal `0FD9:0086` and keyboard-style USB pedals |
| [Keyboards and macropads](docs/guide.md#set-up-three-keys-and-a-dial) | Separate keyboards, media buttons and encoders that send distinct key events |
| [Game controllers](docs/guide.md#learn-a-physical-control) | XInput buttons and triggers, plus standard HID joystick and gamepad buttons |

Switch between **Deck**, **Mouse**, and **Lights** workspaces in the header, or open **Devices** to manage connections. Stream Deck MK.2 and Logitech G502 X PLUS are verified on physical hardware; see the **[Roadmap](ROADMAP.md)** for upcoming brand adapters (Razer, Corsair, SteelSeries, ASUS, CompX/SinoWealth, MX Master features, and ZMK/QMK/VIA later down the line).

> [!IMPORTANT]
> Normal startup leaves hardware disconnected. Quit other deck controllers before [connecting in preview](docs/guide.md#connect-hardware). Preview updates the LCDs immediately and cannot recover another app’s images. A keyboard or pedal can still send its own keystrokes to Windows. Check your mappings before enabling live actions.

## Contributing

[Report a device](https://github.com/jackoregankenny/decksmith/issues/new) with its model, connection type and what you saw in **Activity**. To share a design, [export a visual layout](docs/guide.md#share-a-layout-or-back-up-your-setup) without actions or local app paths. To add an adapter or action, start with the [developer guide](CONTRIBUTING.md#add-an-input-or-action).

---

[MIT](LICENSE) · [Third-party notices](THIRD-PARTY.txt) · Decksmith is independent of Elgato.
