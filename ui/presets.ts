import {
  blank,
  newPage,
  palette,
  validStep,
  type Face,
  type Kind,
  type Midi,
  type Page,
  type Step,
} from "./model";

export type PresetCategory =
  | "editing"
  | "coding"
  | "streaming"
  | "audio"
  | "desk";

export type DeckPreset = {
  id: string;
  name: string;
  category: PresetCategory;
  description: string;
  recommendedFor: string[];
  keys: Face[];
  dialSuggestions?: { dial: number; label: string; action: string }[];
};

const key = (
  label: string,
  icon: string,
  color: number,
  kind: Kind,
  value: string,
  extra?: {
    steps?: Step[];
    midi?: Midi;
    widget?: Face["widget"];
  },
): Face => ({
  label,
  icon,
  color: palette[color],
  steps: [{ kind, value }, ...(extra?.steps ?? [])],
  ...(extra?.midi ? { midi: extra.midi } : {}),
  ...(extra?.widget ? { widget: extra.widget } : {}),
});

const tile = (
  label: string,
  icon: string,
  color: number,
  widget: NonNullable<Face["widget"]>,
): Face => ({
  label,
  icon,
  color: palette[color],
  steps: [],
  widget,
});

export const deckPresets: DeckPreset[] = [
  {
    id: "video-editing",
    name: "Video Editing",
    category: "editing",
    description:
      "Timeline cuts, J/K/L shuttle transport, markers, zoom controls, and quick cleanup for video editors.",
    recommendedFor: ["DaVinci Resolve", "Adobe Premiere Pro", "CapCut"],
    dialSuggestions: [
      {
        dial: 1,
        label: "Timeline scrub",
        action: "Step frame left / right (Left / Right arrows)",
      },
      {
        dial: 2,
        label: "Timeline zoom",
        action: "Zoom timeline in / out (Ctrl+Up / Ctrl+Down)",
      },
      {
        dial: 3,
        label: "Monitor volume",
        action: "Adjust speakers (press dial to mute)",
      },
    ],
    keys: [
      // Row 1 — Cuts & range markers
      key("Cut", "Scissors", 3, "hotkey", "Ctrl+B"),
      key("Ripple Delete", "Trash2", 6, "hotkey", "Shift+Delete"),
      key("Marker", "Bookmark", 4, "hotkey", "M"),
      key("Mark In", "ArrowRight", 1, "hotkey", "I"),
      key("Mark Out", "ArrowLeft", 1, "hotkey", "O"),
      // Row 2 — Transport & timeline zoom
      key("Shuttle Back", "SkipBack", 1, "hotkey", "J"),
      key("Play / Pause", "Play", 3, "hotkey", "Space"),
      key("Shuttle Fwd", "SkipForward", 1, "hotkey", "L"),
      key("Zoom Out", "ArrowDown", 7, "hotkey", "Ctrl+Down"),
      key("Zoom In", "ArrowUp", 7, "hotkey", "Ctrl+Up"),
      // Row 3 — History, view, save & mute
      key("Undo", "Undo2", 4, "hotkey", "Ctrl+Z"),
      key("Redo", "Redo2", 4, "hotkey", "Ctrl+Shift+Z"),
      key("Zoom Fit", "Film", 5, "hotkey", "Shift+Z"),
      key("Save", "Save", 5, "hotkey", "Ctrl+S"),
      key("Mute", "VolumeX", 6, "media", "Mute"),
    ],
  },
  {
    id: "coding-dev",
    name: "Coding & Dev",
    category: "coding",
    description:
      "Editor navigation, search, terminal toggle, formatting, build shortcuts, and live CPU/RAM gauges.",
    recommendedFor: ["VS Code", "Cursor", "JetBrains IDEs"],
    dialSuggestions: [
      {
        dial: 1,
        label: "Switch tabs",
        action: "Cycle open editor tabs (Ctrl+Tab / Ctrl+Shift+Tab)",
      },
      {
        dial: 2,
        label: "Volume",
        action: "Adjust focus music volume (press dial to mute)",
      },
    ],
    keys: [
      // Row 1 — Navigation, search & terminal
      key("Commands", "Command", 1, "hotkey", "Ctrl+Shift+P"),
      key("Quick Open", "Search", 1, "hotkey", "Ctrl+P"),
      key("Find in Files", "Files", 1, "hotkey", "Ctrl+Shift+F"),
      key("Terminal", "Terminal", 5, "hotkey", "Ctrl+J"),
      key("GitHub", "Globe", 7, "url", "https://github.com/"),
      // Row 2 — Formatting, build & debugging
      key("Format", "Sparkles", 7, "hotkey", "Alt+Shift+F"),
      key("Build", "Rocket", 3, "hotkey", "Ctrl+Shift+B"),
      key("Run / Debug", "Play", 5, "hotkey", "F5"),
      key("Go to Def", "Code", 1, "hotkey", "F12"),
      key("Save", "Save", 5, "hotkey", "Ctrl+S"),
      // Row 3 — Clipboard, undo & live telemetry
      key("Copy", "Copy", 4, "hotkey", "Ctrl+C"),
      key("Paste", "Clipboard", 4, "hotkey", "Ctrl+V"),
      key("Undo", "Undo2", 4, "hotkey", "Ctrl+Z"),
      tile("CPU", "Activity", 5, "cpu"),
      tile("RAM", "Gauge", 7, "ram"),
    ],
  },
  {
    id: "streaming-studio",
    name: "Streaming & Studio",
    category: "streaming",
    description:
      "One-tap Key Light tuning, live mic and volume status, mouse battery and DPI presets, and a desk clock.",
    recommendedFor: ["OBS Studio", "Elgato Key Light", "Discord", "Gaming Mice"],
    dialSuggestions: [
      {
        dial: 1,
        label: "Key Light brightness",
        action: "MIDI CC 10 mapped to Light 60% for smooth 1–100% dimming",
      },
      {
        dial: 2,
        label: "Color temperature",
        action: "Adjust Key Light warmer / cooler in 200 K steps",
      },
      {
        dial: 3,
        label: "Desktop volume",
        action: "Adjust system volume (press dial to mute)",
      },
    ],
    keys: [
      // Row 1 — Key Light controls
      key("Key Light", "Lightbulb", 4, "light", "toggle", { widget: "light" }),
      key("Brighter", "Sun", 4, "light", "brighter"),
      key("Dimmer", "Moon", 2, "light", "dimmer"),
      key("Warmer", "Flame", 3, "light", "warmer"),
      key("Cooler", "Zap", 1, "light", "cooler"),
      // Row 2 — Mic, speakers & clock
      tile("Mic Mute", "MicOff", 6, "mic"),
      key("Speakers", "VolumeX", 6, "media", "Mute", { widget: "volume" }),
      key("Vol Down", "Volume1", 1, "media", "Volume down"),
      key("Vol Up", "Volume2", 5, "media", "Volume up"),
      tile("Local Time", "Clock", 0, "clock"),
      // Row 3 — Mouse telemetry, DPI presets & fader-ready light level
      tile("Battery", "BatteryCharging", 5, "battery"),
      tile("Mouse DPI", "Mouse", 7, "dpi"),
      key("800 DPI", "Gauge", 1, "dpi", "800"),
      key("1600 DPI", "Gauge", 3, "dpi", "1600"),
      key("Light 60%", "SlidersHorizontal", 4, "light", "brightness:60", {
        midi: { type: "cc", channel: 1, number: 10 },
      }),
    ],
  },
  {
    id: "audio-media",
    name: "Audio & Media",
    category: "audio",
    description:
      "Full playback transport, MIDI CC 7 volume fader, instant volume levels, and web music shortcuts.",
    recommendedFor: ["YouTube Music", "Spotify", "MIDI Faders", "Desk Audio"],
    dialSuggestions: [
      {
        dial: 1,
        label: "Master volume",
        action: "MIDI CC 7 mapped to Level 50% for continuous 0–100% control",
      },
      {
        dial: 2,
        label: "Track skip",
        action: "Previous / Next track (press dial to Play / Pause)",
      },
    ],
    keys: [
      // Row 1 — Transport & live volume gauge
      key("Previous", "SkipBack", 1, "media", "Previous track"),
      key("Play / Pause", "Play", 3, "media", "Play / pause", {
        midi: { type: "note", channel: 1, number: 60 },
      }),
      key("Next", "SkipForward", 1, "media", "Next track"),
      key("Stop", "Square", 6, "media", "Stop"),
      key("Volume", "Speaker", 5, "media", "Mute", { widget: "volume" }),
      // Row 2 — Mute, step volume & MIDI fader level
      key("Mute", "VolumeX", 6, "media", "Mute"),
      key("Vol Down", "Volume1", 1, "media", "Volume down"),
      key("Vol Up", "Volume2", 5, "media", "Volume up"),
      key("Level 50%", "SlidersHorizontal", 7, "volume", "50", {
        midi: { type: "cc", channel: 1, number: 7 },
      }),
      key("Level 25%", "AudioLines", 4, "volume", "25"),
      // Row 3 — Quick level, streaming music & clock
      key("Level 75%", "AudioLines", 5, "volume", "75"),
      key("YT Music", "Music", 6, "url", "https://music.youtube.com/"),
      key("Spotify", "Headphones", 5, "url", "https://open.spotify.com/"),
      key("SoundCloud", "Radio", 3, "url", "https://soundcloud.com/"),
      tile("Local Time", "Clock", 0, "clock"),
    ],
  },
  {
    id: "desk-productivity",
    name: "Desk Productivity",
    category: "desk",
    description:
      "Windows desktop essentials, browser tab controls, built-in utilities, and live clock, CPU, and RAM tiles.",
    recommendedFor: ["Windows 10 / 11", "Web Browsers", "Everyday Desk Work"],
    dialSuggestions: [
      {
        dial: 1,
        label: "Browser tabs",
        action: "Switch tabs (Ctrl+Tab / Ctrl+Shift+Tab)",
      },
      {
        dial: 2,
        label: "System volume",
        action: "Volume up / down (press dial to mute)",
      },
    ],
    keys: [
      // Row 1 — Windows actions & clock
      key("Screenshot", "ScanLine", 5, "hotkey", "Win+Shift+S"),
      key("Search", "Search", 1, "hotkey", "Win+S"),
      key("Desktop", "Monitor", 1, "hotkey", "Win+D"),
      key("Lock PC", "Lock", 6, "app", "Lock PC"),
      tile("Local Time", "Clock", 0, "clock"),
      // Row 2 — Browser tabs & system stats
      key("New Tab", "Plus", 5, "hotkey", "Ctrl+T"),
      key("Close Tab", "X", 6, "hotkey", "Ctrl+W"),
      key("Switch Tab", "PanelsTopLeft", 7, "hotkey", "Ctrl+Tab"),
      tile("CPU", "Activity", 5, "cpu"),
      tile("RAM", "Gauge", 7, "ram"),
      // Row 3 — Built-in Windows apps & quick focus
      key("Calculator", "Calculator", 4, "app", "Calculator"),
      key("Notepad", "NotebookPen", 7, "app", "Notepad"),
      key("Files", "Folder", 4, "app", "File Explorer"),
      key("Task Mgr", "Laptop", 1, "app", "Task Manager"),
      key("Focus Mode", "Moon", 3, "hotkey", "Win+D", {
        steps: [
          { kind: "wait", value: "300" },
          { kind: "app", value: "Notepad" },
        ],
      }),
    ],
  },
];

function cloneFace(face: Face): Face {
  const safeSteps = face.steps
    .filter((step) => validStep(step, []))
    .slice(0, 8)
    .map((step) => ({ kind: step.kind, value: step.value }));
  const cloned: Face = {
    label: face.label.slice(0, 18),
    icon: face.icon,
    color: face.color,
    steps: safeSteps,
  };
  if (face.midi) cloned.midi = { ...face.midi };
  if (face.widget) cloned.widget = face.widget;
  if (face.channel !== undefined) cloned.channel = face.channel;
  return cloned;
}

export function createPageFromPreset(preset: DeckPreset): Page {
  const name = preset.name.trim().slice(0, 24) || "Preset";
  const page = newPage(name);
  const keys = Array.from({ length: 15 }, (_, index) =>
    index < preset.keys.length ? cloneFace(preset.keys[index]) : blank(),
  );
  return { ...page, keys };
}
