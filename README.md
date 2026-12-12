# Decksmith

Build a page of shortcuts for a Stream Deck MK.2, then use the same actions from a foot pedal, MIDI controller or spare keyboard. Decksmith runs locally on Windows. You can design and test the whole setup without plugging anything in.

[Run from source](#get-started-on-windows) · [User guide](docs/guide.md) · [Status keys](docs/status.md) · [Contributing](CONTRIBUTING.md)

![Decksmith showing a 15-key deck, page thumbnails and a key editor](assets/editor.png)

## Try it in a minute

1. Drag an app, file or folder from Explorer onto a key. For a pinned or running app, open **Apps & files** and drag its icon from there.
2. Choose **Test press**. Expand **Activity** to see each step, including shortcuts, delays and the exact file a key would open.
3. Open **Controllers**. On the starter layout, hold **X** to press the middle virtual pedal. The deck switches to **Media** until you let go.

Use up to 20 pages. Switch by pressing a key, holding a pedal or focusing an app. A key can show the time, CPU load, volume or [data from your own script](docs/status.md) while keeping its press action.

## Get started on Windows

### Run from source

Decksmith is distributed as source. On x64 Windows 10 or 11, install the [.NET 10 SDK](https://dotnet.microsoft.com/en-us/download/dotnet/10.0), [Node.js 24 or newer](https://nodejs.org/en/download) with npm, and the [Evergreen WebView2 Runtime](https://developer.microsoft.com/microsoft-edge/webview2/). From the repository root in PowerShell, run

```powershell
npm ci
npm start
```

The first dependency install and restore need internet access. The editor runs without a server or account. Settings stay in `%LOCALAPPDATA%\Decksmith`. On macOS, you can [edit layouts and simulate actions](mac/README.md) without live hardware access.

### Build a portable Windows folder

```powershell
npm run build
.\out\Decksmith\Decksmith.exe
```

Keep the whole output folder together. This unsigned x64 build includes .NET and uses the system WebView2 runtime.

For the optional project site, `npm run site` opens a local development server and `npm run site:build` generates `site/dist`. See [Contributing](CONTRIBUTING.md) for tests and development notes.

## What works with Decksmith

| Input | Windows support |
| --- | --- |
| Stream Deck MK.2 | 15 LCD keys, 72 × 72 pixels each, USB `0FD9:0080` |
| MIDI | Notes and control changes, including absolute volume from a fader |
| Pedals | Elgato Stream Deck Pedal `0FD9:0086` and USB pedals that send keyboard input |
| Keyboards and macropads | Separate keyboards, media buttons and a three-key pad with a dial |
| Game controllers | XInput buttons and triggers, plus standard HID joystick and gamepad buttons |

Connect one MK.2, one MIDI input and one additional controller at a time. Other Stream Deck models, analog stick movement and proprietary pedal protocols are outside this release. Automated tests use simulated devices. Check your hardware in [preview](docs/guide.md#connect-hardware) before enabling live actions.

## Before connecting hardware

Normal startup leaves devices disconnected. **Quit other deck controllers before connecting.** Preview writes the MK.2 screens immediately. Only enable live actions after checking your mappings. A keyboard or pedal can still send its own keystrokes to Windows during preview.

The editor shows what Decksmith draws. It cannot read back another app’s key images. Use [visual layouts](docs/guide.md#share-a-layout-or-back-up-your-setup) to share labels, icons and colors without actions or local app paths.

## License

[MIT](LICENSE) for original code. Libraries and fonts retain their [third-party notices](THIRD-PARTY.txt). Decksmith is independent of Elgato.
