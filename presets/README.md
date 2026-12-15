# Decksmith Premade Configs

Starter pages for Decksmith live in [`ui/presets.ts`](../ui/presets.ts). Each preset gives new users a ready-to-use 15-key (5 × 3) page for a specific workflow—like video editing, coding, streaming, audio, or everyday desk work—with zero setup or bloatware.

Community presets for apps like **Blender**, **Adobe Lightroom**, **OBS Studio**, **Ableton Live**, **Photoshop**, **Figma**, or **FL Studio** are very welcome!

## Preset format

Every entry in `deckPresets` implements the `DeckPreset` type in [`ui/presets.ts`](../ui/presets.ts):

```ts
export type PresetCategory =
  | "editing"
  | "coding"
  | "streaming"
  | "audio"
  | "desk";

export type DeckPreset = {
  id: string; // unique lowercase kebab-case ID, e.g. "blender-modeling"
  name: string; // page title shown in Decksmith (1–24 chars)
  category: PresetCategory;
  description: string; // concise one-line summary of the layout
  recommendedFor: string[]; // apps or gear the preset shines with
  keys: Face[]; // exactly 15 keys (5 columns × 3 rows)
  dialSuggestions?: {
    dial: number; // 1-based encoder/dial index
    label: string;
    action: string;
  }[];
};
```

### Key guidelines

- **Layout:** Think in 3 rows of 5 keys—group related actions visually (e.g., transport together, live telemetry in a corner, destructive actions tinted coral).
- **Labels:** Keep labels short (`<= 18` characters) so they read cleanly on 72 × 72 LCD keys.
- **Icons:** Use only icon names registered in [`ui/icons.tsx`](../ui/icons.tsx) (or `"None"` for intentionally blank keys).
- **Colors:** Stick to the built-in `palette` colors in [`ui/model.ts`](../ui/model.ts) for consistent contrast on both light/dark UI and physical LCDs.
- **Widgets & MIDI:** Live tiles (`clock`, `cpu`, `ram`, `volume`, `mic`, `light`, `battery`, `dpi`) and optional MIDI bindings (`note` / `cc`, unique per page) are supported out of the box.

## Safety guarantees

Shared presets are designed to be **100% portable and safe to load without surprises**:

- **No arbitrary shell commands or scripts.** Only Decksmith's built-in validated step kinds are allowed (`hotkey`, `media`, `volume`, `dpi`, `light`, `app`, `url`, `wait`).
- **No personal paths or local targets.** Presets must never use `local` steps or `targetId` references to files on a contributor's machine.
- **No dangling page links.** Presets must not use `page` steps referencing other page IDs that might not exist in a user's profile.
- **No embedded binary artwork.** Keep presets lightweight and icon-based.
- **Validated automatically.** Every step must pass `validStep(step, [])`, every hotkey must use supported Decksmith key names from [`ui/model.ts`](../ui/model.ts), and `createPageFromPreset` deep-clones and sanitizes every page before adding it to a user's config.

## How to submit a community preset PR

1. **Add your preset** to `deckPresets` in [`ui/presets.ts`](../ui/presets.ts) using the `key(...)`, `tile(...)`, and `blank()` helpers.
2. **Run the test suite** to verify schema compliance, icon names, palette colors, MIDI uniqueness, and step validation:
   ```powershell
   npm test
   ```
3. **Preview it locally** (optional, on Windows) with `npm start` to check label wrapping and visual grouping on the 5 × 3 deck.
4. **Open a pull request** noting which app(s) the preset targets and any default shortcuts that users should know about (for example, default keymaps in Blender, Lightroom, OBS, Ableton, or Photoshop).
