import { useState } from "react";
import { createRoot } from "react-dom/client";
import { MousePointerClick, RotateCcw } from "lucide-react";
import { Display } from "../ui/Display";
import { plan, starter, type Face, type Page } from "../ui/model";
import type { Snapshot } from "../ui/Widgets";

// Use the editor's LCD renderer and action descriptions without its host bridge.
const [everyday, media, work, system] = starter().pages;
const keys = everyday.keys;
const nextPage: Face = {
  label: "System",
  icon: "Activity",
  color: "#ff854e",
  steps: [{ kind: "page", value: system.id }],
};
const pages: Page[] = [
  { ...everyday, keys: [...keys.slice(0, 14), nextPage] },
  {
    ...media,
    keys: [
      ...media.keys.slice(0, 9),
      nextPage,
      media.keys[10],
      ...keys.slice(10, 14),
    ],
  },
  {
    ...system,
    keys: [
      ...system.keys.slice(0, 12),
      work.keys[2],
      keys[9],
      {
        label: "Subway",
        widget: "status",
        channel: "subway",
        icon: "None",
        color: "#75e3ad",
        steps: [],
      },
    ],
  },
];
const sample: Snapshot = {
  cpu: 24,
  ram: 63,
  volume: 50,
  muted: false,
  micMuted: false,
  app: null,
  statuses: { subway: { text: "4 min", gauge: 70 } },
};

function Demo() {
  const [page, setPage] = useState(pages[0]);
  const [feedback, setFeedback] = useState("");
  const [snapshot, setSnapshot] = useState(sample);
  const [playing, setPlaying] = useState(false);

  function press(face: Face, index: number) {
    const result = plan(face, { type: "key", index }, pages);
    const step = result.steps[0];
    let text = result.summary;
    if (!step) {
      text =
        face.widget === "clock"
          ? "Your local time"
          : face.label + " · Sample reading";
    } else if (step.kind === "page") {
      setPage(pages.find((p) => p.id === step.value)!);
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
        <div className="deck">
          <div className="engraving" aria-hidden="true">
            <span className="deckmark">DECKSMITH</span>
            <i className="lit" />
          </div>
          {page.keys.map((face, index) => {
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
                key={index}
                aria-label={current.label}
                onClick={() => press(face, index)}
              >
                <Display face={current} snapshot={snapshot} />
              </button>
            );
          })}
        </div>
      </div>
      <div className="response">
        <output>
          {feedback ? (
            <>
              <b>Preview</b> {feedback}
            </>
          ) : (
            <>
              <MousePointerClick size={18} /> Press a key to preview its action.
            </>
          )}
        </output>
        {feedback && (
          <button
            aria-label="Reset demo"
            title="Reset demo"
            onClick={() => {
              setPage(pages[0]);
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
const views = document.querySelectorAll<HTMLButtonElement>(".views button");
for (const button of views) {
  button.onclick = () => {
    for (const view of views) {
      view.setAttribute("aria-pressed", String(view === button));
      document.getElementById(view.getAttribute("aria-controls")!)!.hidden =
        view !== button;
    }
  };
}
