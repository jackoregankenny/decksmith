# Decksmith on macOS

This optional Electron host runs the shared 5×3 editor and simulator. It supports page editing, local assignments, the activity preview and visual layout exchange. All actions, including Windows-specific starter mappings, are previews. It does not open assigned items, access controllers, inject shortcuts or change audio settings.

## Run from source

On a Mac with Node.js 24 or newer and npm, run these commands from the repository root.

```sh
npm ci
npm --prefix mac ci
npm --prefix mac start
```

Start builds the shared frontend and strips TypeScript annotations from the shared mapping schema using Node’s built-in type stripper. Node may print an experimental API warning. Electron downloads its runtime on first use. No web server or .NET SDK is required.

## Add an item

- Drag a regular file, folder or application bundle from Finder onto a key. You can drop up to 15 items at once. You can also browse using the native picker.
- To use a Dock app, open **Apps & files** and drag its in-app icon onto a key. The list combines available pinned applications with running app bundles. This avoids unpinning items from the system Dock. [Apple’s Dock guide](https://support.apple.com/guide/mac-help/mh35859/mac) explains how dragging an icon away can remove it. Command-click a Dock icon to reveal it in Finder if it is missing from the list.
- The [isolated preload](https://www.electronjs.org/docs/latest/api/web-utils) accepts file-backed drops. Direct system Dock drags work only when macOS exposes an actual file to the app. A drag that only reorders Dock icons cannot be converted into an assignment.
- The in-app list reads the current user’s pinned app preferences with `defaults read` and executable names with `ps` when requested. It does not write preferences. This is a best-effort snapshot, limited to 80 entries. Aliases, system helpers, persistent Dock stacks, running apps with nonstandard paths and inaccessible bundles may be absent. macOS may supply a generic icon.

## Local data and checks

Pages and local target paths are saved separately in `pages.json` and `targets.json` in Electron’s user data folder (normally `~/Library/Application Support/Decksmith/`). Pages reference opaque target IDs. Removing a mapping does not automatically remove its local path from the registry. Keep both files private. Visual layout import discards actions, MIDI triggers and target IDs.

The isolated window loads only the compiled local editor through a restricted app protocol. The app checks the main frame and message shape and accepts paths only from native file objects, the picker, or the latest in-app list. No live action handler exists in this host.

Run `npm --prefix mac test` from the repository root after installing dependencies. It checks syntax and exercises Dock parsing, temporary shelf IDs, target assignment, persistence, rejected messages and the preload bridge with fixtures. These tests work on Windows without running Electron. Native macOS launch, Finder and Dock payloads, icons, picker behavior and reachability of the in-app list still need verification on a Mac.
