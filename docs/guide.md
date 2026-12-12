# Decksmith user guide

[Run from source](../README.md#run-on-windows) · [Connect hardware](#connect-hardware) · [Map a pedal](#map-a-pedal-or-button) · [Set up a dial](#set-up-three-keys-and-a-dial) · [Back up](#share-a-layout-or-back-up-your-setup)

## Start with the simulator

On first launch, open **Everyday**, select **Focus** and choose **Test press**. **Activity** shows the Windows desktop shortcut, a 500 ms delay and the launch of Notepad. Try removing the delay or moving a step, then test again. No shortcut is sent and no app opens.

| Mode | What to expect |
| --- | --- |
| **Simulator** | Use the on-screen deck and virtual controllers without hardware. |
| **Preview** | Shows the planned actions. A page switch still changes the visible page and any connected deck. |
| **Live** | A mapped physical input can run Windows actions. Choose **Devices → Disable live actions** to stop. |

**Edit** and **Simulate** change how clicking the deck works. They do not disarm a live device. Check **Activity** for **Physical inputs live** and open **Devices** to review connections. On-screen tests always preview actions, skip delays and show the result immediately. Expand **Activity** for the last 50 plans. A live entry shows what Decksmith requested. The receiving app may still ignore it.

## Make a key

- In **Edit**, select a key or move between keys with the arrow keys. Change the label, icon or color. The rainbow swatch opens a custom color picker. On a key with original full-face artwork, choose **Customize** to edit it or **Restore original artwork** to return to the original.
- Drag one key onto another to swap their mappings. Controller assignments follow the moved keys except for mouse bindings set to **Follow active page**, which keep their position. Copying a key omits its MIDI trigger.
- Under **On press**, choose **Add action**. Use **Add step** for a sequence of up to eight actions. Reorder with the arrows and add delays from 1 to 10,000 ms. An invalid step blocks the entire plan. Separate presses can run overlapping sequences.
- With the deck focused, press **Space** to test the selected key. In **Simulate**, click any key to test it.
- Pick a thumbnail to switch pages, or choose **New page**. Open **Page settings** beside the page name to rename, duplicate, export or delete it. You can keep up to 20 pages. Deleting a page removes its controller mappings and app rules. Other keys pointing to that page need a new destination.

The editor and the MK.2 use the same key image. Selection rings, edit hints and mapping badges stay in the editor. Decksmith cannot read the images already on a deck.

### Assign apps, files, folders and links

Drag an item from Explorer onto a key. You can also drag an HTTP or HTTPS link from your browser. For a local item, Decksmith takes the name and icon from Windows. After customizing the icon, choose **Use system icon** in the icon picker to restore it.

Click an empty key or choose **Apps & files** to browse for an item. Under **Taskbar & running apps**, drag an icon over a key to preview it, or click it to assign it to the selected key. Refresh after starting another app. For a sequence, choose **App, file or folder** in the appropriate step and pick the item there.

Drop up to 15 items together. After the first key, Decksmith fills empty keys in reading order, wraps to the start and reports anything that did not fit. If the first key is occupied, you can replace it, fill empty keys instead or cancel. **Undo** reverses the last assignment for eight seconds or until you edit or test the key. Assigning or undoing an item disables live actions.

**If a taskbar drag does nothing**, use the in-app list. Some Windows drags only rearrange pins or open a jump list. Decksmith needs a file-backed drop. Inaccessible windows, some packaged apps and unsupported shortcuts may be absent from the list. On a Mac, use **Dock & running apps** or drag from Finder. Dragging directly out of the Dock can unpin an app. See the [Mac guide](../mac/README.md).

**If a file is rejected**, try the original item. Windows accepts local executables, folders and [supported documents, media, archives and design files](../desktop/LocalTargets.cs). Shortcuts must point directly to a supported local item without arguments. Network paths, symbolic links, junctions and scripts are rejected. Only assign items you trust. Live presses launch apps without parameters and open files through their Windows associations.

### Choose a Windows action

| Action | How it works |
| --- | --- |
| Hotkey | Click the shortcut field to record a combination, or use the modifier buttons and key list. Windows can intercept reserved combinations and block shortcuts to elevated apps. |
| Media control | Play, pause, skip, stop, mute or adjust volume in steps. |
| Set volume | Set the default multimedia playback endpoint to 0–100%. A single volume step can follow a MIDI fader. |
| [Key Light](lights.md) | Toggle a lamp, set power, or adjust brightness and color temperature. |
| [Mouse DPI](logitech.md) | Pick a sensitivity preset for a compatible G502 X LIGHTSPEED in host mode. |
| Built-in app | Open Calculator, Notepad, File Explorer, Paint, Task Manager or Settings. Availability depends on Windows. **Lock PC** locks the current session. |
| App, file or folder | Open a locally selected item. **Test press** shows the destination in Activity. |
| Open URL | Open an HTTP or HTTPS link in the default browser. |
| Switch page | Move to another page, for example from Everyday to Work. |
| Delay | Wait between live steps. Disabling live actions cancels pending delays. |

## Connect hardware

Start with live actions off. Use **Devices** for an MK.2 or MIDI port and **Controllers** for one additional input. Review the mappings and verify the expected keys in Activity before choosing **Devices → Enable live actions** and confirming. Live mode applies to connected physical inputs. Changing connections or starting MIDI learn disarms the session. Reconnect manually after unplugging a device.

### Stream Deck MK.2

1. Quit OpenDeck, Elgato Stream Deck and other deck controllers. Decksmith checks common process names, but Windows can let several programs access the same device.
2. Choose **Devices → Connect MK.2**. **This replaces the key images even in preview.** Check the orientation, colors and all 15 key positions before enabling live actions.
3. Disconnect before reopening another controller. If the deck is unavailable, verify USB, check for other controllers in the tray and try again. The simulator works while the device is busy.

Decksmith uses the first matching MK.2 with USB ID `0FD9:0080`. The 5 × 3 layout sends 72 × 72 pixel images and responds to key presses. The extra controller’s tap and hold gestures do not apply to the deck. Other revisions, animation and a manual brightness control are outside this release.

### MIDI notes and faders

Try **Media → Level → MIDI trigger**. Move the simulated slider and select **Simulate CC**. Activity shows the resulting volume. An ordinary key press uses the fixed level instead.

In **Devices**, refresh the MIDI inputs, select one Windows Multimedia port and choose **Connect MIDI**. Select a key, expand **MIDI trigger** and choose **Learn** or enter a channel (1–16) and note or control number (0–127). Each trigger belongs to one key per page.

- A note-on with positive velocity fires once. Note-off and zero velocity are ignored.
- A control change (CC) on a key with a single absolute setting maps 0–127 to volume (0–100%), light brightness (1–100%) or color temperature (2900–7000 K). Other CC mappings fire when the value crosses from below 64 to 64 or above.
- The starter **Media** page uses channel 1, note 60 for playback and CC 7 for volume. If the selected port name disappears, Decksmith disables live actions. Identically named ports may require a manual reconnect.

## Map a pedal or button

Open **Controllers → Virtual pedals**. On the starter layout, press **Z** for Play / Pause, hold **X** for Media and release to return, or press **C** for Mute. Mouse and touch also work. Switch between **Simple** and **Device** to see the same mappings as a list or a device illustration. Decksmith remembers the view for each source.

![Holding the middle virtual pedal shows the Media page](../assets/pedals.png)

Drag a deck key onto a pedal, choose a gesture and select **Save mapping**. You can also select a mapping and click a deck key. A mapping references a key on a specific page, even when that page is hidden. Editing that key changes what its pedal does.

| Gesture | Behavior |
| --- | --- |
| Press and Release | Trigger separate actions as the control goes down and up. |
| Tap, Double tap and Hold | Combine these on one control instead of Press and Release. A tap lasts under 500 ms. Double tap allows 280 ms between short releases. Hold triggers once after 500 ms. |
| Two buttons | Fires when both buttons are down. Reserves both buttons. |
| Hold for page | Shows a page immediately until release. Reserves one control. |

### Learn a physical control

1. Choose **Scan for controllers**, select an **Input source** and choose **Connect in preview**. After the initial scan, the open picker refreshes when Windows reports device changes.
2. Choose **Add mapping → Learn** and press one button within ten seconds. The host forwards a single learn press or mapped controls to the editor.
3. Pick a gesture and target, then **Save mapping**. Test press and release, including a held page, before enabling live actions.

Selecting a saved source for offline editing leaves the current device connected until you disconnect it or connect another. Disconnecting cancels held pages and pending gestures.

| Source | What to check |
| --- | --- |
| Elgato Stream Deck Pedal | USB `0FD9:0086`, three switches. Quit other deck controllers before connecting. An empty setup offers **Copy virtual pedal mappings**. The copy is independent. Check pedal order before going live. |
| [Mouse](mouse.md) | Middle, Back, Forward, scroll and wheel tilt. Windows still receives these inputs. Use **Follow active page** to change their actions by app. |
| USB keyboard pedals and spare keyboards | Windows Raw Input distinguishes devices. **The original keys still reach the active app, even in preview.** Use unused keys such as F13–F24 where possible. Avoid your main typing keyboard. Device IDs are hashed locally. Changing ports can require relearning. |
| XInput | Buttons and triggers above 30/255 act as switches. Mappings follow the Windows slot. |
| Other HID gamepads and joysticks | Standard Button usages 1–64. Analog axes, proprietary pedal protocols and mouse-only reports are unsupported. |

## Set up three keys and a dial

Choose **Controllers → Input source → Virtual macropad · 3 keys + dial**. Use **Z**, **X** and **C** for the keys. Scroll over **Dial click**, or choose **Turn left** and **Turn right**. In **Device** view, scroll over the illustrated dial and click its center. Drag a key onto any of the six positions. A turn fires **Press** once per reported step. The other four positions support button gestures.

![Virtual macropad with three keys and a rotary encoder](../assets/macropad.png)

For a ZMK, QMK or other pad that reports keyboard or media controls to Windows, connect via USB or pair over Bluetooth.

1. Scan and select the pad by name or device ID. Choose **Connect in preview → Set up 3 keys + dial**.
2. Choose **Learn** for each position and press the key or turn one detent within ten seconds. Each position needs a different signal. Skip missing positions and save the layout.
3. Drag a deck key onto a learned position and select **Save mapping**. If the pad sends F13–F24, you can copy matching virtual actions during setup. **Edit pad inputs** lets you relearn positions while keeping their actions.

A dial that already sends volume commands can double each step if you assign another volume action. For a dedicated pad, try F13–F15 for the keys, F16 for the click, F17 for left and F18 for right. The standard [ZMK rotation behavior](https://zmk.dev/docs/keymaps/behaviors/sensor-rotate) takes clockwise first, so a behavior named `inc_dec_kp` uses `sensor-bindings = <&inc_dec_kp F18 F17>;`. Check the board’s [keycodes](https://zmk.dev/docs/keymaps/list-of-keycodes) and behavior names. Decksmith does not write firmware.

Windows can expose a pad as separate keyboard and media interfaces. Decksmith groups a unique pair in the same Windows device container. Ambiguous interfaces remain separate, with one connection at a time. USB and Bluetooth can have different IDs. A dial that changes onboard lighting, sends mouse scroll or uses a vendor protocol needs a keymap that sends supported keys or media buttons.

## Show live data and follow apps

Choose the **System** page or **New page → Add System page** on an older setup. Under **Live display**, pick a clock, CPU load, memory usage, playback volume or microphone mute state. The display replaces the icon and keeps the press action.

Connect a [Key Light](lights.md) or [G502 X LIGHTSPEED](logitech.md) under **Devices → Light & mouse** for lamp status, mouse battery or DPI. Readings refresh every 15 seconds and after changes. Connecting or disconnecting pauses live actions. **Apply to light** and **Apply DPI** change the device immediately. Use **Test press** to preview a mapping safely.

Windows readings update about once a second while needed. CPU needs two samples. Missing readings show a dash or N/A. The microphone indicator reads the default multimedia recording endpoint’s Windows mute switch. Individual apps may have separate mute controls. Decksmith does not record sound. The Mac simulator supports the local clock only.

Choose **Status file** to show data written by an independent script. The [status guide](status.md) covers progress bars, expiry, disk usage and a Boston subway example.

Open **Auto pages** beside **Controllers**, pair an executable name such as `Code.exe` with a page and enable **Follow the active app**. Up to 50 rules match full names without regard to case. Decksmith checks the foreground process name only while rules are enabled. The feature collects no window titles or history and never launches an app. A held page takes priority. Unmatched apps and Decksmith itself restore the manual page.

## Share a layout or back up your setup

**To share a design**, choose **Page settings → Export visual layout**. The recipient chooses **New page → Import visual layout**. The new page keeps the name, labels, icons and colors. Actions, triggers, identifiers, status channels and full-face PNG artwork stay out of the exchange.

**To back up your setup**, close Decksmith and copy the following files together from `%LOCALAPPDATA%\Decksmith`. Keep them private. Restore only trusted copies while the app is closed.

| File | Contents |
| --- | --- |
| `pages.json` | Pages, mappings, rules and any embedded original key art. Changes are saved locally after the first edit. |
| `pages.json.bak` | Previous revision of the pages file, when available. |
| `targets.json` | Local app and file paths. Pages reference these by ID. |
| `toggles.json` | Optional, separately reviewed app and game destinations for migrated toggle actions. |

Picking or dropping a local item registers its path even if you later cancel replacement or undo the assignment. Reassign moved or missing items in the editor. Removing `targets.json` clears all regular local associations. If the app cannot read the pages file, it leaves it untouched. Save a copy of the damaged file before restoring a known-good backup. Do not replace these private files with downloaded profiles.

## Optional primary startup

Use normal startup while designing and testing. Once you trust your local mappings and have closed any competing controller, you can add `--primary` to a Windows shortcut. **This authorizes a connection to the MK.2 and live actions at launch.** It requests 70% brightness. Adding `--background` to that shortcut starts the editor in the tray.

Double-click the tray icon or launch the ordinary shortcut to show the editor. In background mode, closing the window hides it. To release devices and quit, right-click the tray icon and choose **Exit**.

Primary mode makes one connection attempt. If it fails, a device disconnects or you disable live actions, reconnect or re-enable manually. Reopening an existing editor never rearms it. Check `%LOCALAPPDATA%\Decksmith\primary.log` for diagnostics. An image-write entry means the SDK accepted the frame. Check the physical screen to verify the result.
