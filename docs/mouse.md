# Mouse controls on Windows

Use a side button to pause music, hold the middle button to show a page, or tilt the wheel to change tracks. Decksmith uses the standard mouse events Windows exposes, including those from a Logitech G502 X LIGHTSPEED.

1. Open **Controllers → Scan for controllers**. In **Input source**, choose the mouse or its receiver and select **Connect in preview**.
2. Drag a deck key onto **Back**, **Forward**, **Middle click**, **Scroll up**, **Scroll down**, **Tilt left** or **Tilt right**. Alternatively, choose **Add mapping → Learn** and try a control within 10 seconds.
3. Choose a gesture, then **Save mapping**. Click the on-screen control to preview the action. Try the physical control and check **Activity** before enabling live actions in **Devices**.

**Follow active page** keeps the same key position as pages change. For example, assign Back to key 1 and put Play on key 1 of your music page and Undo on key 1 of your editing page. Use **Automatic pages** to switch by app. Leave the switch off to keep a fixed destination.

## What reaches your apps

Windows and other apps still receive clicks and scrolling, even during Learn. A browser may navigate back while Decksmith runs your assigned action. Decksmith ignores pointer movement and both main buttons. It filters [Windows Raw Input](https://learn.microsoft.com/en-us/windows/win32/api/winuser/ns-winuser-rawmouse) by the selected device handle. If a receiver merges several mice into one device, Decksmith cannot distinguish them.

Each wheel step triggers **Press** once. Fractional steps accumulate separately on each axis, with a maximum of eight presses per report. Fast scrolling can run actions repeatedly. Start with a side button for actions you only want to run once.

The seven choices describe possible inputs. A mouse may expose fewer, and vendor software may turn a button into a keyboard shortcut or handle it internally. Tilt requires horizontal wheel events. This connection leaves mouse settings alone. The separate [G502 X battery and DPI adapter](logitech.md) has its own connection in Devices.

Synthetic reports cover the input path. Physical button assignments and tilt still need verification on your receiver and firmware.
