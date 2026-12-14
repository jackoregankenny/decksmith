# Razer Mice (Synapse Replacement)

Decksmith speaks Razer’s 90-byte USB HID feature-report protocol directly in user mode—no Razer Synapse, no background services, no account prompts, and no kernel drivers.

> [!NOTE]
> The Razer HID protocol is implemented from [OpenRazer](https://github.com/openrazer/openrazer) specifications and verified by synthetic protocol tests (`dotnet test tests --filter FullyQualifiedName~Razer`). Physical hardware verification across individual Razer models is welcomed via GitHub issues!

## What it supports

- **Live battery & charging** (wireless HyperSpeed models) + local battery history sparkline.
- **Live DPI read & write** (up to 35,000 DPI on Viper V3 Pro, with readback confirmation).
- **Live polling rate switching**: classic `125 / 500 / 1000 Hz` and HyperPolling v2 up to `2000 / 4000 / 8000 Hz`.
- **Firmware version & serial identification** over standard HID feature reports.

## Supported models (plus generic fallback)

Includes built-in profiles (transaction ID, max DPI, polling tier) for **Viper V3 Pro, Viper V2 Pro, Viper Ultimate, Viper 8KHz, Viper Mini, DeathAdder V3 Pro, DeathAdder V3, DeathAdder V2 Pro, DeathAdder V2, Basilisk V3 Pro, Basilisk V3, Basilisk Ultimate, Orochi V2, Naga V2 Pro, and Cobra Pro**, plus automatic fallback probing (`0x1F` / `0x3F`) for other Razer `VID 0x1532` mice exposing 90-byte feature reports.

## Connect and use it

1. Close Razer Synapse so it does not contend for the HID control interface.
2. Click the **Mouse** tab in Decksmith and click **Connect mouse** (or let it connect automatically).
3. Adjust live DPI or polling rate directly in the Mouse workspace, or trigger DPI changes from any Stream Deck key.
