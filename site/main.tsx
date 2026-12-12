import { useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { createRoot } from "react-dom/client";
import { ArrowLeftRight, MousePointerClick, RotateCcw, X } from "lucide-react";
import { Display } from "../ui/Display";
import { plan, starter, swap, type Face, type Page } from "../ui/model";
import type { Snapshot } from "../ui/Widgets";
import { animate, initTour } from "./motion";
import "./motion.css";

// Use the editor's LCD renderer and action descriptions without its host bridge.
const [everyday, media, , system] = starter().pages;
const home = { ...everyday, name: "Home" };
const [
  capture,
  files,
  search,
  notes,
  focus,
  previous,
  play,
  next,
  mute,
  ,
  copy,
  paste,
  undo,
] = everyday.keys;
const [, quieter, louder, level, music, , , , stop] = media.keys;
const [clock, cpu, memory, , microphone] = system.keys;
const studio: Face = {
  label: "Studio",
  icon: "Video",
  color: "#ffae61",
  steps: [
    { kind: "light", value: "on" },
    { kind: "volume", value: "35" },
    { kind: "app", value: "Notepad" },
  ],
};
const light: Face = {
  label: "Key Light",
  icon: "Lightbulb",
  color: "#ffca70",
  widget: "light",
  steps: [{ kind: "light", value: "toggle" }],
};
const battery: Face = {
  label: "G502 X",
  icon: "None",
  color: "#75e3ad",
  widget: "battery",
  steps: [],
};
const sensitivity: Face = {
  label: "DPI",
  icon: "None",
  color: "#80c7ff",
  widget: "dpi",
  steps: [{ kind: "dpi", value: "1600" }],
};
const subway: Face = {
  label: "Subway",
  widget: "status",
  channel: "subway",
  icon: "None",
  color: "#75e3ad",
  steps: [],
};
function menuKey(page: Page, icon: string, color: string): Face {
  return {
    label: page.name,
    icon,
    color,
    steps: [{ kind: "page", value: page.id }],
  };
}
const homeKey = menuKey(home, "House", "#75e3ad");
const mediaKey = menuKey(media, "Headphones", "#c1a6ff");
const systemKey = menuKey(system, "Activity", "#ff854e");

// All three pages share the same right-hand menu and playback strip.
type Row = [Face, Face, Face, Face];
function layout(page: Page, top: Row, bottom: Row): Page {
  return {
    ...page,
    keys: [
      ...top,
      homeKey,
      previous,
      play,
      next,
      mute,
      mediaKey,
      ...bottom,
      systemKey,
    ],
  };
}
const pages = [
  layout(home, [capture, files, search, notes], [copy, paste, focus, studio]),
  layout(
    media,
    [music, quieter, louder, { ...level, widget: "volume" }],
    [copy, paste, undo, stop],
  ),
  layout(
    system,
    [clock, cpu, memory, subway],
    [light, battery, sensitivity, microphone],
  ),
];
const isMenu = (face: Face) => face.steps[0]?.kind === "page";
const sample: Snapshot = {
  cpu: 24,
  ram: 63,
  volume: 50,
  muted: false,
  micMuted: false,
  app: null,
  light: { address: "", on: false, brightness: 65, kelvin: 4500 },
  mouse: { battery: 82, dpi: 800, canSetDpi: true },
  statuses: { subway: { text: "4 min", gauge: 70 } },
};

function Demo() {
  const [layouts, setLayouts] = useState(pages);
  const [active, setActive] = useState(pages[0].id);
  const page = layouts.find((p) => p.id === active)!;
  const original = pages.find((p) => p.id === active)!;
  const [feedback, setFeedback] = useState("");
  const [snapshot, setSnapshot] = useState(sample);
  const [playing, setPlaying] = useState(false);
  const [reorder, setReorder] = useState(false);
  const [source, setSource] = useState<number | null>(null);
  const [target, setTarget] = useState<number | null>(null);
  const deck = useRef<HTMLDivElement>(null);
  const message = useRef<HTMLOutputElement>(null);
  const lastPage = useRef<Page>(null);

  useLayoutEffect(() => {
    const before = lastPage.current;
    lastPage.current = page;
    if (before?.id === page.id) return;
    deck.current!.querySelectorAll(".screen").forEach((screen, i) => {
      if (before?.keys[i] === page.keys[i]) return;
      animate(
        screen,
        [
          { opacity: 0.18, scale: 0.91 },
          { opacity: 1, scale: 1 },
        ],
        210,
        ((i % 5) + Math.floor(i / 5)) * 22,
      );
    });
  }, [page]);

  function endSwap() {
    setSource(null);
    setTarget(null);
    setReorder(false);
  }

  function exchange(from: number, to: number) {
    endSwap();
    if (from === to) return;
    const buttons = deck.current!.querySelectorAll<HTMLButtonElement>(".key");
    // Animate in the local coordinate system of the tilted deck.
    const dx = buttons[from].offsetLeft - buttons[to].offsetLeft;
    const dy = buttons[from].offsetTop - buttons[to].offsetTop;
    for (const [button, sign] of [
      [buttons[from], 1],
      [buttons[to], -1],
    ] as const) {
      animate(
        button,
        [
          { translate: `${dx * sign}px ${dy * sign}px`, scale: 0.93 },
          { translate: "0 0", scale: 1 },
        ],
        260,
      );
    }
    setLayouts(layouts.map((p) => (p === page ? swap(p, from, to) : p)));
    setFeedback(
      "Swapped " + page.keys[from].label + " and " + page.keys[to].label,
    );
  }

  function press(face: Face, index: number) {
    if (reorder) {
      if (source === null || source === index)
        setSource(source === null ? index : null);
      else exchange(source, index);
      return;
    }
    const key = deck.current!.querySelectorAll(".key")[index];
    animate(
      key,
      [{ scale: 0.94 }, { scale: 1.025, offset: 0.54 }, { scale: 1 }],
      215,
    );
    animate(
      deck.current!.querySelector(".lit")!,
      [{ scale: 1.8, background: "#fff" }, { scale: 1 }],
      270,
    );
    animate(
      message.current!,
      [
        { opacity: 0.4, translate: "0 4px" },
        { opacity: 1, translate: "0 0" },
      ],
      180,
    );
    const result = plan(face, { type: "key", index }, pages);
    const step = result.steps[0];
    let text = result.summary;
    if (!step) {
      text =
        face.widget === "clock"
          ? "Your local time"
          : face.label + " · Sample reading";
    } else if (face === studio) {
      setSnapshot({
        ...snapshot,
        light: { ...snapshot.light!, on: true },
        volume: 35,
        muted: false,
      });
      text = "Key Light on → Volume 35% → Open Notepad";
    } else if (face === light) {
      const on = !snapshot.light!.on;
      setSnapshot({ ...snapshot, light: { ...snapshot.light!, on } });
      text = on ? "Key Light on · 65% · 4500 K" : "Key Light off";
    } else if (face === sensitivity) {
      setSnapshot({
        ...snapshot,
        mouse: { ...snapshot.mouse!, dpi: Number(step.value) },
      });
    } else if (step.kind === "page") {
      setActive(step.value);
      text =
        step.value === "system" ? "System · Sample readings" : result.summary;
    } else if (
      step.kind === "volume" ||
      step.value === "Volume up" ||
      step.value === "Volume down"
    ) {
      const delta = step.value === "Volume up" ? 5 : -5;
      const volume =
        step.kind === "volume"
          ? Number(step.value)
          : Math.max(0, Math.min(100, snapshot.volume! + delta));
      setSnapshot({ ...snapshot, volume, muted: false });
      text = "Volume · " + volume + "%";
    } else if (step.value === "Mute") {
      setSnapshot({ ...snapshot, muted: !snapshot.muted });
      text = snapshot.muted ? "Sound on" : "Sound muted";
    } else if (step.value === "Play / pause") {
      setPlaying(!playing);
      text = playing ? "Paused" : "Playing";
    } else if (step.value === "Stop") {
      setPlaying(false);
    }
    setFeedback(text);
  }
  return (
    <>
      <div className="canvas">
        <svg className="lead" viewBox="0 0 400 200" aria-hidden="true">
          <defs>
            <linearGradient id="braid">
              <stop stopColor="#151517" />
              <stop offset=".36" stopColor="#515256" />
              <stop offset="1" stopColor="#141417" />
            </linearGradient>
          </defs>
          <path
            d="M200 200C200 77 354 169 354 -25"
            stroke="#212224"
            strokeWidth="11"
            fill="none"
          />
          <path
            d="M198 200C198 77 352 169 352 -25"
            stroke="#515256"
            strokeWidth="3"
            fill="none"
          />
          <rect
            x="190"
            y="174"
            width="20"
            height="32"
            rx="4"
            fill="url(#braid)"
          />
        </svg>
        <div
          className="deck"
          ref={deck}
          onKeyDown={(e) => {
            if (e.key === "Escape") endSwap();
          }}
        >
          <div className="engraving" aria-hidden="true">
            <span className="deckmark">DECKSMITH</span>
            <i className="lit" />
          </div>
          {page.keys.map((face, index) => {
            const menu = isMenu(face);
            const pinned = menu && (reorder || source !== null);
            const current =
              face.icon === "Play"
                ? {
                    ...face,
                    label: playing ? "Pause" : "Play",
                    icon: playing ? "Pause" : "Play",
                  }
                : face.icon === "VolumeX" && !face.widget && snapshot.muted
                  ? { ...face, label: "Unmute", icon: "Volume2" }
                  : face;
            return (
              <button
                className="key"
                key={original.keys.indexOf(face)}
                style={{ "--light": face.color } as CSSProperties}
                aria-label={current.label}
                aria-current={
                  menu && face.steps[0].value === active ? "page" : undefined
                }
                aria-pressed={reorder && !menu ? source === index : undefined}
                disabled={pinned}
                draggable={!menu && !reorder}
                data-source={source === index || undefined}
                data-target={target === index || undefined}
                onDragStart={(e) => {
                  e.dataTransfer.effectAllowed = "move";
                  e.dataTransfer.setData("text/plain", current.label);
                  setSource(index);
                }}
                onDragOver={(e) => {
                  if (menu || source === null || reorder) return;
                  e.preventDefault();
                  e.dataTransfer.dropEffect = "move";
                  setTarget(index === source ? null : index);
                }}
                onDragLeave={() => setTarget(null)}
                onDrop={(e) => {
                  if (menu || source === null || reorder) return;
                  e.preventDefault();
                  exchange(source, index);
                }}
                onDragEnd={endSwap}
                onClick={() => press(face, index)}
              >
                <Display face={current} snapshot={snapshot} />
                {menu && <span className="pageLight" aria-hidden="true" />}
                {playing && face.icon === "Play" && (
                  <span className="eq" aria-hidden="true">
                    <i />
                    <i />
                    <i />
                    <i />
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </div>
      <div className="response">
        <output ref={message} aria-atomic="true">
          {source !== null ? (
            <>
              Swap <b>{page.keys[source].label}</b> with{" "}
              {target === null ? "another key" : page.keys[target].label}
            </>
          ) : reorder ? (
            "Choose two keys to swap."
          ) : feedback ? (
            <>
              <b>{feedback.startsWith("Swapped") ? "Layout" : "Preview"}</b>
              <span>{feedback}</span>
              {feedback.startsWith("Volume ·") && (
                <span className="level" aria-hidden="true">
                  <i style={{ scale: `${snapshot.volume! / 100} 1` }} />
                </span>
              )}
            </>
          ) : (
            <>
              <MousePointerClick size={18} />{" "}
              <span>
                Press a key to try it
                <span className="dragHint"> or drag to swap</span>.
              </span>
            </>
          )}
        </output>
        <button
          aria-label={reorder ? "Cancel swap" : "Swap keys"}
          title={reorder ? "Cancel swap" : "Swap keys"}
          aria-pressed={reorder}
          onClick={() => (reorder ? endSwap() : setReorder(true))}
        >
          {reorder ? <X size={17} /> : <ArrowLeftRight size={17} />}
        </button>
        {feedback && !reorder && (
          <button
            aria-label="Reset demo"
            title="Reset demo"
            onClick={() => {
              endSwap();
              setLayouts(pages);
              setActive(pages[0].id);
              setSnapshot(sample);
              setPlaying(false);
              setFeedback("");
            }}
          >
            <RotateCcw size={16} />
          </button>
        )}
      </div>
    </>
  );
}

createRoot(document.getElementById("simulator")!).render(<Demo />);
initTour();
