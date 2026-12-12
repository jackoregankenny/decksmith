# Logitech G502 X LIGHTSPEED

Check the mouse battery or current DPI on a deck key. If the mouse is already in host mode, you can also switch between **800, 1200, 1600 and 2400 DPI**. This Windows adapter is experimental. Its protocol tests use simulated responses. Physical verification is still pending.

## Connect and use it

1. Wake the mouse. Use either the original LIGHTSPEED receiver or a USB data cable. If you plug the mouse in directly, unplug the receiver first.
2. Open **Devices → Light & mouse → G502 X LIGHTSPEED → Connect G502 X**. Check the readings before making a change. The connection lasts until you disconnect or quit Decksmith.
3. Select a key and choose **Live display → Mouse battery** or **Mouse DPI** to show a reading. Choose **On press → Mouse DPI** and pick a preset to assign a sensitivity change.
4. Preview the action before enabling live actions. In Devices, **Apply DPI** changes the mouse immediately, even during preview. Note the previous DPI first so you can restore it.

Disconnecting stops future requests. It does not undo a DPI change. Other utilities, changing profiles or reconnecting the mouse may override a live setting. Decksmith never writes onboard profiles, switches mouse modes, pairs receivers or changes Windows pointer speed.

## If something is missing

- **Read only** means Decksmith could not verify host mode and all four presets. Onboard mode remains read-only. A missing battery or DPI value means the mouse did not advertise a supported reading.
- **No response** can mean the mouse is asleep, another utility has the HID interface busy, or a different receiver is attached. Wake the mouse, check the connection and try Connect again. If necessary, close competing mouse utilities yourself.
- **More than one interface** means Decksmith cannot pick a target safely. Leave just one supported receiver or cable connected.
- **Unconfirmed DPI** means the readback failed or differed. Check the current setting before trying again.

## Hardware and verification

The adapter looks for Logitech USB vendor `046D`, a `C547` receiver at slot 1 with model `409F`, or a directly attached `C098` mouse at slot `FF`. A receiver ID alone cannot authorize a change. The adapter checks the HID++ device identity, keeps the unit ID in memory for the session and checks it again before a write. Other mice, POWERPLAY, other slots and Bluetooth are outside this adapter's scope.

HID++ feature indices are discovered at runtime. The adapter reads Unified Battery (`1004`), Adjustable DPI (`2201`) and the mode reported by Onboard Profiles (`8100`). Its only settings command is Set Sensor DPI on sensor zero. It verifies the result by reading the DPI back.

Run `dotnet test tests --filter FullyQualifiedName~Logitech` to exercise synthetic reports without touching hardware. For an opt-in physical check, compare both readings with a known value, then test a supported preset and restore the previous setting. Verify that onboard mode stays read-only.

Device IDs come from [libratbag's hardware report](https://github.com/libratbag/libratbag/issues/1804) and [the G502 X receiver support notes](https://github.com/leodbc/g502x-onboard/blob/main/SUPPORTED_DEVICES.md). Protocol references include [libratbag's HID++ 2.0 implementation](https://github.com/libratbag/libratbag/blob/master/src/hidpp20.c), [Solaar's device information](https://github.com/pwr-Solaar/Solaar/blob/master/lib/logitech_receiver/hidpp20.py) and [Solaar's DPI settings](https://github.com/pwr-Solaar/Solaar/blob/master/lib/logitech_receiver/settings_templates.py).
