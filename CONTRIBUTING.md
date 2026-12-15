# Contributing to Decksmith

A useful first contribution is a reproducible device report. Include the Decksmith version, OS, device model, connection type and the smallest set of steps that shows the problem. For a mapping bug, describe the expected action and what **Activity** showed instead. Try to reproduce it with virtual inputs.

Keep private data out of reports and test fixtures. Remove filenames, personal shortcuts, device identifiers and credentials from screenshots and logs. A [visual layout](docs/guide.md#share-a-layout-or-back-up-your-setup) can share a design. Check its labels before posting. Keep your local profile and app registries private.

## Build and test

Follow the [Windows prerequisites](README.md#run-from-source). Run the following from the repository root in PowerShell.

```powershell
npm ci
npm test
npm run smoke
```

- `npm test` runs the TypeScript checker, UI and routing tests, then xUnit host tests.
- `npm run smoke` builds the editor and runs the Windows app offscreen with a temporary profile. It uses synthetic device reports and blocks live actions. The checks cover editing and persistence, drag and drop, undo, MIDI, controller setup, gestures, app rules and live displays. Inspect captures in `.scratch\`.
- `.\examples\Test-Status.ps1` checks the [status scripts](docs/status.md) with temporary files and simulated transit predictions.
- `npm start` opens the regular editor with your own local profile. Use the smoke suite for isolated checks.
- For the optional Electron editor, see [macOS setup and tests](mac/README.md).

To build a self-contained, unsigned Windows x64 folder and smoke-test that exact executable, run

```powershell
npm run build
$result = Start-Process -FilePath .\out\Decksmith\Decksmith.exe -ArgumentList '--smoke' -WindowStyle Hidden -Wait -PassThru
if ($result.ExitCode -ne 0) { throw "Decksmith smoke check failed ($($result.ExitCode))" }
```

Run this in a writable directory. Keep the entire `out\Decksmith` folder together. The app uses the system WebView2 runtime. The desktop host loads the bundled React frontend inside a WinForms window without a web server.

## Work on the local site

After `npm ci`, run `npm run site` to preview the project site locally. Use `npm run site:build` to type-check it and write the static files to `site/dist`. These commands are separate from the Windows editor build.

## Find the relevant code

| Area | Start here |
| --- | --- |
| Configuration and planning | [model.ts](ui/model.ts) defines the versioned schema, starter pages, routing, validation and action summaries. [main.tsx](ui/main.tsx) coordinates the editor and simulator. [Inspector.tsx](ui/Inspector.tsx) edits actions and triggers. |
| Desktop boundary | [Program.cs](desktop/Program.cs) restricts WebView2 navigation, handles [bridge messages](ui/bridge.ts) and persists pages. [Actions.cs](desktop/Actions.cs) validates every live sequence. |
| Key images | [Display.tsx](ui/Display.tsx) draws the preview and downsamples it to 72 × 72 RGBA frames. [Widgets.tsx](ui/Widgets.tsx) renders readings from [SystemSnapshot.cs](desktop/SystemSnapshot.cs) and [StatusFiles.cs](desktop/StatusFiles.cs). [Profiles.tsx](ui/Profiles.tsx) matches app rules. |
| Local assignments | [useLibrary.tsx](ui/useLibrary.tsx) handles drops, previews and undo. [Drop.cs](desktop/Drop.cs) accepts native file objects, dialog selections and temporary [app list IDs](desktop/AppShelf.cs). [LocalTargets.cs](desktop/LocalTargets.cs) checks and registers destinations. |
| Deck and MIDI | [Devices.cs](desktop/Devices.cs) adapts [StreamDeckSharp](https://github.com/OpenMacroBoard/StreamDeckSharp) and NAudio WinMM. [IDeckAdapter.cs](desktop/IDeckAdapter.cs) defines the multi-deck plugin contract implemented by [MirajazzDeck.cs](desktop/MirajazzDeck.cs) ([devices/mirajazz.json](devices/mirajazz.json)), [UlanziDeck.cs](desktop/UlanziDeck.cs) ([devices/ulanzi.json](devices/ulanzi.json)), and [Ch57xPad.cs](desktop/Ch57xPad.cs) ([devices/macropads.json](devices/macropads.json)). [DeckHardware.tsx](ui/DeckHardware.tsx) renders the interactive hardware simulator. |
| Premade configs | [ui/presets.ts](ui/presets.ts) and [presets/README.md](presets/README.md) define validated 1-click starter page templates (Video Editing, Coding & Dev, Streaming & Studio, Audio & Media, Desk Productivity). |
| Extra controllers | [Controllers.cs](desktop/Controllers.cs) handles the Elgato Pedal through HidSharp and polls XInput. [RawController.cs](desktop/RawController.cs) handles Windows Raw Input. [ControlBridge.cs](desktop/ControlBridge.cs) filters events sent to the editor. [useControls.ts](ui/useControls.ts) keeps separate [gesture handlers](ui/gestures.ts) for physical and simulated inputs. |
| Mice & desk telemetry | [IMouseAdapter.cs](desktop/IMouseAdapter.cs) defines the vendor adapter interface. [MouseManager.cs](desktop/MouseManager.cs) coordinates adapters and passive desk presence. [LogitechMouse.cs](desktop/LogitechMouse.cs) implements HID++ 2.0 (G HUB + Options+), [RazerMouse.cs](desktop/RazerMouse.cs) loads [devices/razer.json](devices/razer.json), [BatteryHistory.cs](desktop/BatteryHistory.cs) tracks local battery curves, and [BluetoothBattery.cs](desktop/BluetoothBattery.cs) reads Windows PnP GATT batteries. |

## Add a mouse or vendor adapter

- **Add a new Razer mouse (JSON only, no C#)**: Append an entry to [devices/razer.json](devices/razer.json) with its USB `pid` (hex), `name`, OpenRazer `transactionId` (`0x1F` or `0x3F`), `maxDpi`, `wireless`, `pollingV2`, and `pollingRates`. Run `npm test` to validate the catalog.
- **Add a new vendor protocol (e.g., Corsair, SteelSeries, ASUS, CompX, SinoWealth)**:
  1. Add a declarative `devices/<brand>.json` file for model IDs and bounds.
  2. Implement [`IMouseAdapter`](desktop/IMouseAdapter.cs) (`ScanCandidates`, `ConnectAsync`, `ReadAsync`, `SetDpiAsync`, `SetPollingRateAsync`, `Disconnect`). Keep `ScanCandidates` passive (never open HID handles during passive scans).
  3. Register your adapter in [`MouseManager`](desktop/MouseManager.cs). The Mouse workspace, multi-mouse switcher, battery history graph, and Stream Deck LCD widgets automatically adapt to whatever capabilities your adapter populates in `MouseDetails`.
  4. Add synthetic protocol unit tests (see [RazerTests.cs](tests/RazerTests.cs) and [LogitechTests.cs](tests/LogitechTests.cs)) so CI can verify packet framing, checksums, and error paths without physical hardware.
- **Add a new deck or macro pad (JSON only, no C#)**: Append an entry to [devices/mirajazz.json](devices/mirajazz.json), [devices/ulanzi.json](devices/ulanzi.json), or [devices/macropads.json](devices/macropads.json) with its USB `vid`/`pid`, layout, and protocol metadata, then run `npm test`. To add a brand-new deck protocol family, implement [`IDeckAdapter`](desktop/IDeckAdapter.cs) and add synthetic protocol unit tests (see [MirajazzTests.cs](tests/MirajazzTests.cs), [UlanziTests.cs](tests/UlanziTests.cs), [Ch57xTests.cs](tests/Ch57xTests.cs)).
- **Add a premade starter page template**: Follow [presets/README.md](presets/README.md) to submit a safe, validated 15-key starter config in [ui/presets.ts](ui/presets.ts) (e.g., Blender, OBS, Ableton, Lightroom, Photoshop).
- **Preview non-Stream-Deck, OEM decks, presets & multi-device layouts without hardware**:
  ```powershell
  npm run ui
  dotnet run --project desktop -- --smoke --scenario=ulanzi
  dotnet run --project desktop -- --smoke --scenario=mirajazz
  dotnet run --project desktop -- --smoke --scenario=presets
  dotnet run --project desktop -- --smoke --scenario=razer
  dotnet run --project desktop -- --smoke --scenario=mx
  dotnet run --project desktop -- --smoke --scenario=multi
  ```
  Each run writes a screenshot to `.scratch/scenario-<name>.png`.

## Add an input or action

For a **new device**, make discovery and connection explicit. Implement disconnect and disposal, cancel pending gestures on loss and disarm live actions. Post events on the UI thread. Reuse the key, note or control-change event when possible. For another switch device, emit stable control IDs, names and down/up transitions through `ControllerEdges`. Send only mapped controls or the single requested learn press to the editor. For a new event shape, update `Input`, `route`, binding validation and the inspector. Add synthetic tests for duplicates, releases, malformed reports and disconnects during a hold.

For a **new action**, extend the action list, defaults, value control, validation and preview text. Add an explicit native validator and execution case. A live physical input issues a single-use ticket valid for 1.5 seconds. Simulated input has no ticket. Test invalid payloads, order and cancellation with fake executors. Keep shared layouts visual only. Never evaluate script text or accept executable paths from a profile.

## Before proposing a change

Describe the user-visible behavior, list checks you ran and say which devices still need verification. Include a screenshot for visual changes. Keep generated output, local settings and device dumps out of the patch.

Automated tests use fixtures. For an optional hardware check, use your own device, close other controllers and keep live actions off initially. Verify key position, orientation and color, button order, keyboard isolation, held-page cancellation, MIDI learn and CC movement as applicable. Compare live meters and foreground matching with Windows. Preview writes physical key images and a keyboard can still send its original keystrokes. Only test live behavior after reviewing the mappings, with a harmless shortcut in a scratch window. Confirm that disabling live actions interrupts a delayed sequence.
