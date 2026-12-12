# Elgato Key Light

Use a Stream Deck key, a pedal or a MIDI fader to control one light from Windows. The adapter targets the local HTTP interface on port 9123. It has been tested against a simulated light. Physical hardware and firmware compatibility still need verification.

## Try a mapping without a light

1. Select a key. Under **On press**, choose **Key Light** and **Toggle power**.
2. Choose **Test press**. Open **Activity** to see the planned action. A test press never sends a command to your lamp.
3. For a dimmer, map one dial direction to **Brighter** and the other to **Dimmer**. A single step changes brightness by five percentage points. Set the dial click to **Toggle power**.

For a MIDI fader, put just one **Set brightness** or **Set color temperature** step on a key and assign a [MIDI control change](guide.md#midi-notes-and-faders). The fader covers 1–100% or 2900–7000 K. A normal key press uses the value in the editor. Decksmith combines rapid fader movements so the lamp receives the latest setting.

## Connect on a trusted network

1. Set up the lamp on Wi-Fi first. Find its IPv4 address in your router’s device list.
2. In **Devices → Light & mouse → Elgato Key Light**, enter only the address, for example `192.168.1.42`, and choose **Connect**. Connecting reads the model and current settings. It leaves power, brightness and color temperature alone.
3. Select **Live display → Key Light** to show the reading on a key. Check that it matches your lamp before enabling live actions. **Apply to light** in Devices sends a command directly to the physical lamp.

The lamp uses plain HTTP on the local network. Only connect to a light you trust. The adapter accepts private IPv4 addresses in `10.x.x.x`, `172.16.x.x` through `172.31.x.x` and `192.168.x.x`, excluding addresses ending in .0 or .255. It never follows redirects, resolves hostnames or uses the system proxy. The address stays in memory for this session. A shared layout cannot connect to a light.

**Warmer** lowers the temperature by 200 K and **Cooler** raises it by 200 K. The lamp stores whole reciprocal color-temperature units, so the value reported back can differ slightly from the selected Kelvin value. Brightness and temperature steps leave the power setting alone. To turn the light on at a preset, configure separate steps.

## Troubleshooting

- **Can't connect** — Verify the address, Wi-Fi and network isolation settings. No port forwarding is needed. The adapter checks for a Key Light, Key Light Air or Key Light Mini with a single white light. A device that lacks the local HTTP interface is unsupported.
- **Changes seem delayed** — A control request times out after five seconds. The app reads the device state again after writing. A physical transition may still be in progress.
- **Changing lamps** — Disconnect before choosing another address. Disconnecting cancels pending work. It cannot undo a command the first lamp has already received.

The [adapter](../desktop/KeyLights.cs) follows the local API also used by [python-elgato](https://github.com/frenck/python-elgato/blob/main/src/elgato/elgato.py). The [offline tests](../tests/KeyLightTests.cs) use a fake HTTP handler and never contact hardware.
