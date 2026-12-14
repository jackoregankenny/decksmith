# Logitech HID++ 2.0 Mice (G502 X & More)

Decksmith speaks **Logitech HID++ 2.0** directly over user-mode HID—no G HUB, no Options+, and no kernel drivers required. Verified on real **Logitech G502 X PLUS** hardware over the LIGHTSPEED receiver (`046D:C547`).

## What works

- **Auto-discovery**: Finds Logitech HID++ 2.0 mice over USB, LIGHTSPEED, Bolt, Unifying, or Bluetooth, reads the real model name (`0x0005`), firmware version (`0x0003`), and hardware feature list (`0x0001`).
- **Live battery & lightweight history**: Reads Unified Battery (`0x1004`, including charging and external power state) with fallback to legacy Battery Status (`0x1000`). Records local timestamped changes to `%LOCALAPPDATA%\Decksmith\battery-history.json` (capped at 288 samples per device, ~6 KB) and draws an inline SVG sparkline with drain/charge rate estimates.
- **Any supported DPI**: Queries the mouse’s actual sensor bounds (`0x2201`, e.g., `100–25,600 DPI` in steps of `50` on the HERO 25K sensor) and applies live DPI changes in both onboard and host mode with unit-ID verification and readback confirmation.
- **Onboard memory inspector & profile switcher (`0x8100`)**:
  - Reads all onboard profile slots (e.g., 5 profiles on G502 X PLUS), enabled status, polling rates (`125–1000 Hz`), stored DPI stages (5 stages per profile, default & DPI-Shift markers), and decoded Normal + G-Shift button maps.
  - Switches active onboard profiles in one click without touching flash.
- **Safe onboard DPI & polling rate editor** *(verified G502 X format 5 profiles)*:
  - Edit the 5 stored DPI stages, default stage, DPI-Shift stage, and polling rate, then save directly to mouse memory.
  - Before writing, Decksmith verifies the existing sector’s CRC-16/CCITT-FALSE checksum, saves a timestamped raw backup of the original 255-byte sector to `%LOCALAPPDATA%\Decksmith\mouse-backups\`, preserves all button/G-Shift/lighting bytes untouched, writes the updated sector, and confirms CRC-16 readback.

## Connect and use it

1. Wake the mouse (USB cable or receiver).
2. Click the **Mouse** tab in Decksmith’s header. Decksmith automatically runs a read-only connect and loads your mouse’s battery, DPI, onboard profiles, and button map.
3. Click any **DPI stage card** or use the slider for instant live DPI changes, switch onboard profiles in one click, or edit and save onboard DPI stages & polling rate in the right-hand panel.
4. To show live mouse battery or DPI on a Stream Deck key, open the **Deck** workspace and choose **Live display → Mouse battery** or **Mouse DPI** (or **On press → Mouse DPI**).
5. To bind mouse buttons (Back, Forward, Middle, Scroll, Tilt) to Decksmith actions, click **Controllers → Scan** and pick your mouse.

## Troubleshooting

- **No response**: Wireless mice sleep when idle. Move or click the mouse and click **Refresh** or **Connect**.
- **Busy or unavailable**: Close competing vendor utilities (G HUB, Onboard Memory Manager) if they hold exclusive access to the HID++ interface.
- **Read-only onboard memory**: Onboard editing is currently enabled only for verified format-5 profiles whose existing CRC-16 matches. Live DPI switching still works on any mouse exposing `0x2201`.

## Protocol references & testing

Run `dotnet test tests --filter "FullyQualifiedName~Logitech|FullyQualifiedName~BatteryHistory"` to run synthetic protocol, CRC-16, sector patching, and battery history tests without touching hardware.

Protocol references include [libratbag’s HID++ 2.0 implementation](https://github.com/libratbag/libratbag/blob/master/src/hidpp20.c) and [Solaar’s HID++ 2.0 documentation](https://github.com/pwr-Solaar/Solaar/blob/master/lib/logitech_receiver/hidpp20.py).
