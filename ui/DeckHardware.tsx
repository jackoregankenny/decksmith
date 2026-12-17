import { useState, type ReactNode } from "react";
import { Minus, Plus, RotateCcw } from "lucide-react";
import type { Page } from "./model";

export type DeckModelId =
  | "elgato-mk2"
  | "ulanzi-d200x"
  | "mirajazz-akp153"
  | "mirajazz-akp03"
  | "mirajazz-n4"
  | "ch57x-3k1n";

export interface DeckDialDef {
  id: string;
  label: string;
  role: string;
  unit: string;
  initial: number;
  min: number;
  max: number;
  step: number;
}

export interface DeckSideButtonDef {
  id: string;
  label: string;
  hint: string;
}

export interface DeckHardwareModel {
  id: DeckModelId;
  name: string;
  shortName: string;
  vendor: string;
  family: "elgato" | "ulanzi" | "mirajazz" | "ch57x";
  columns: number;
  rows: number;
  keyCount: number;
  keyPixels: number;
  mark: string;
  infoStrip?: "top" | "side" | "touch";
  dials: DeckDialDef[];
  sideButtons: DeckSideButtonDef[];
  note: string;
}

export const DECK_MODELS: DeckHardwareModel[] = [
  {
    id: "elgato-mk2",
    name: "Elgato Stream Deck MK.2",
    shortName: "Stream Deck MK.2",
    vendor: "Elgato",
    family: "elgato",
    columns: 5,
    rows: 3,
    keyCount: 15,
    keyPixels: 72,
    mark: "DECKSMITH",
    dials: [],
    sideButtons: [],
    note: "5×3 LCD keys (72×72 px) · USB HID",
  },
  {
    id: "ulanzi-d200x",
    name: "Ulanzi D200X Creative Deck",
    shortName: "Ulanzi D200X",
    vendor: "Ulanzi",
    family: "ulanzi",
    columns: 5,
    rows: 3,
    keyCount: 14,
    keyPixels: 196,
    mark: "ULANZI · D200X",
    infoStrip: "top",
    dials: [
      {
        id: "d1",
        label: "Master",
        role: "System volume",
        unit: "%",
        initial: 64,
        min: 0,
        max: 100,
        step: 4,
      },
      {
        id: "d2",
        label: "Timeline",
        role: "Scrub / Zoom",
        unit: "f",
        initial: 24,
        min: -120,
        max: 120,
        step: 5,
      },
      {
        id: "d3",
        label: "Key Light",
        role: "Brightness",
        unit: "%",
        initial: 45,
        min: 0,
        max: 100,
        step: 5,
      },
    ],
    sideButtons: [
      { id: "prev", label: "Prev", hint: "Previous page" },
      { id: "next", label: "Next", hint: "Next page" },
    ],
    note: "14 LCD keys · 5.5″ display strip · 3 pressable dials · 2 side buttons",
  },
  {
    id: "mirajazz-akp153",
    name: "Ajazz AKP153 / Mirabox 293S",
    shortName: "Ajazz AKP153",
    vendor: "Mirabox / Ajazz",
    family: "mirajazz",
    columns: 5,
    rows: 3,
    keyCount: 15,
    keyPixels: 85,
    mark: "AJAZZ · AKP153",
    infoStrip: "side",
    dials: [],
    sideButtons: [],
    note: "5×3 LCD keys (85×85 px) + side info strip · Mirajazz HID",
  },
  {
    id: "mirajazz-akp03",
    name: "Ajazz AKP03 / Mirabox N3",
    shortName: "Ajazz AKP03 · N3",
    vendor: "Mirabox / Ajazz",
    family: "mirajazz",
    columns: 3,
    rows: 2,
    keyCount: 6,
    keyPixels: 60,
    mark: "MIRABOX · N3",
    dials: [
      {
        id: "k1",
        label: "Volume",
        role: "Audio output",
        unit: "%",
        initial: 72,
        min: 0,
        max: 100,
        step: 4,
      },
      {
        id: "k2",
        label: "Mic Gain",
        role: "Input level",
        unit: "%",
        initial: 80,
        min: 0,
        max: 100,
        step: 5,
      },
      {
        id: "k3",
        label: "Scroll",
        role: "Page / Brush",
        unit: "px",
        initial: 16,
        min: 2,
        max: 120,
        step: 4,
      },
    ],
    sideButtons: [
      { id: "m1", label: "M1", hint: "Page 1" },
      { id: "m2", label: "M2", hint: "Page 2" },
      { id: "m3", label: "M3", hint: "Page 3" },
    ],
    note: "6 LCD keys + 3 pressable encoders + 3 tactile bottom keys · Mirajazz HID",
  },
  {
    id: "mirajazz-n4",
    name: "Mirabox N4 / Ajazz AKP05",
    shortName: "Mirabox N4",
    vendor: "Mirabox / VSDinside",
    family: "mirajazz",
    columns: 5,
    rows: 2,
    keyCount: 10,
    keyPixels: 112,
    mark: "VSDINSIDE · N4",
    infoStrip: "touch",
    dials: [
      {
        id: "n1",
        label: "Mix A",
        role: "Music",
        unit: "%",
        initial: 68,
        min: 0,
        max: 100,
        step: 4,
      },
      {
        id: "n2",
        label: "Mix B",
        role: "Voice",
        unit: "%",
        initial: 85,
        min: 0,
        max: 100,
        step: 4,
      },
      {
        id: "n3",
        label: "Exposure",
        role: "Camera",
        unit: "EV",
        initial: 0,
        min: -10,
        max: 10,
        step: 1,
      },
      {
        id: "n4",
        label: "Temp",
        role: "Key Light",
        unit: "K",
        initial: 4600,
        min: 2900,
        max: 7000,
        step: 200,
      },
    ],
    sideButtons: [],
    note: "10 LCD keys (112×112 px) + touch bar + 4 encoders · Mirajazz HID",
  },
  {
    id: "ch57x-3k1n",
    name: "CH57x 3-Key + Knob Mini Pad",
    shortName: "CH57x Mini Pad",
    vendor: "AliExpress OEM (CH57x)",
    family: "ch57x",
    columns: 3,
    rows: 1,
    keyCount: 3,
    keyPixels: 0,
    mark: "CH57X · 3K+1R",
    dials: [
      {
        id: "knob",
        label: "Encoder",
        role: "Volume / Mute",
        unit: "%",
        initial: 58,
        min: 0,
        max: 100,
        step: 4,
      },
    ],
    sideButtons: [],
    note: "3 mechanical switches + 1 pressable knob · CH57x HID (1189:8890)",
  },
];

export function getDeckModel(id: DeckModelId): DeckHardwareModel {
  return DECK_MODELS.find((m) => m.id === id) ?? DECK_MODELS[0];
}

export interface DialState {
  value: number;
  muted: boolean;
}

export function DeckHardwareShell({
  model,
  page,
  armed,
  liveReadout,
  renderKey,
  onDialTurn,
  onDialPress,
  onSideButton,
}: {
  model: DeckHardwareModel;
  page: Page;
  armed: boolean;
  liveReadout?: string;
  renderKey: (index: number) => ReactNode;
  onDialTurn: (dial: DeckDialDef, delta: number, nextValue: number) => void;
  onDialPress: (dial: DeckDialDef, muted: boolean) => void;
  onSideButton: (button: DeckSideButtonDef, index: number) => void;
}) {
  const [dials, setDials] = useState<Record<string, DialState>>({});
  const [pressedDial, setPressedDial] = useState<string | null>(null);
  const [pressedSide, setPressedSide] = useState<string | null>(null);

  function readDial(d: DeckDialDef): DialState {
    return (
      dials[d.id] ?? {
        value: d.initial,
        muted: false,
      }
    );
  }

  function turnDial(d: DeckDialDef, delta: number) {
    const cur = readDial(d);
    const nextVal = Math.min(
      d.max,
      Math.max(d.min, cur.value + delta * d.step),
    );
    setDials((prev) => ({
      ...prev,
      [d.id]: { ...cur, value: nextVal, muted: false },
    }));
    onDialTurn(d, delta, nextVal);
  }

  function pressDial(d: DeckDialDef) {
    const cur = readDial(d);
    const nextMuted = !cur.muted;
    setDials((prev) => ({
      ...prev,
      [d.id]: { ...cur, muted: nextMuted },
    }));
    setPressedDial(d.id);
    window.setTimeout(() => setPressedDial(null), 170);
    onDialPress(d, nextMuted);
  }

  function clickSide(btn: DeckSideButtonDef, idx: number) {
    setPressedSide(btn.id);
    window.setTimeout(() => setPressedSide(null), 170);
    onSideButton(btn, idx);
  }

  const keyIndices = Array.from({ length: model.keyCount }, (_, i) => i);

  // Default Elgato Stream Deck MK.2 preserves the exact classic `.deck` DOM & CSS contract
  if (model.id === "elgato-mk2") {
    return (
      <div className="deck" aria-label="15 keys">
        <div className="engraving">
          <span className="deckmark">DECKSMITH</span>
          <div className="spacer" />
          <div className="vents" />
          <i className={armed ? "lit" : ""} />
        </div>
        {keyIndices.map((i) => renderKey(i))}
      </div>
    );
  }

  const nowTime = new Date().toLocaleTimeString("en-GB", {
    hour: "2-digit",
    minute: "2-digit",
  });

  return (
    <div
      className={`deck deckCustom deck-${model.id}`}
      data-deck-model={model.id}
      aria-label={`${model.name} (${model.keyCount} keys)`}
    >
      <div className="engraving">
        <span className="deckmark">{model.mark}</span>
        <div className="spacer" />
        <i className={armed ? "lit" : ""} />
      </div>

      {model.infoStrip === "top" && (
        <div className="deckInfoTop" aria-label="Status display strip">
          <div className="deckInfoCell">
            <span className="deckInfoLabel">Page</span>
            <strong>{page.name}</strong>
          </div>
          <div className="deckInfoCell">
            <span className="deckInfoLabel">Display</span>
            <strong>5.5″ · 14 LCD</strong>
          </div>
          <div className="deckInfoCell deckInfoWide">
            <span className="deckInfoLabel">Live feedback</span>
            <strong>{liveReadout || "Ready · scroll or press dials"}</strong>
          </div>
          <div className="deckInfoCell deckInfoClock">
            <span className="deckInfoLabel">Clock</span>
            <strong>{nowTime}</strong>
          </div>
        </div>
      )}

      <div className="deckBodyRow">
        <div
          className="deckKeyGrid"
          style={{
            gridTemplateColumns: `repeat(${model.columns}, minmax(0, 1fr))`,
          }}
        >
          {keyIndices.map((i) => renderKey(i))}
          {model.id === "ulanzi-d200x" && (
            <div className="deckStatusSlot" aria-hidden>
              <span className="deckStatusTag">D200X</span>
              <strong>{nowTime}</strong>
              <small>{page.name}</small>
            </div>
          )}
        </div>

        {model.infoStrip === "side" && (
          <div className="deckInfoSide" aria-label="Side info display">
            <span className="deckSideBadge">OLED</span>
            <strong>{nowTime}</strong>
            <div className="deckSideBar">
              <i style={{ height: "62%" }} />
              <i style={{ height: "38%" }} />
              <i style={{ height: "84%" }} />
            </div>
            <small>{page.name}</small>
          </div>
        )}

        {model.id === "ulanzi-d200x" && model.sideButtons.length > 0 && (
          <div className="deckEdgeButtons" aria-label="Side buttons">
            {model.sideButtons.map((btn, idx) => (
              <button
                key={btn.id}
                type="button"
                data-side-btn={btn.id}
                className={
                  "deckEdgeBtn " + (pressedSide === btn.id ? "flash" : "")
                }
                title={btn.hint}
                onClick={() => clickSide(btn, idx)}
              >
                {btn.label}
              </button>
            ))}
          </div>
        )}
      </div>

      {model.infoStrip === "touch" && (
        <div className="deckTouchStrip" aria-label="Touch status bar">
          {model.dials.map((d) => {
            const st = readDial(d);
            const pct = ((st.value - d.min) / Math.max(1, d.max - d.min)) * 100;
            return (
              <div key={d.id} className="deckTouchCell">
                <div className="deckTouchMeta">
                  <span>{d.label}</span>
                  <strong>{st.muted ? "MUTE" : `${st.value}${d.unit}`}</strong>
                </div>
                <div className="deckTouchTrack">
                  <i style={{ width: `${st.muted ? 0 : pct}%` }} />
                </div>
              </div>
            );
          })}
        </div>
      )}

      {model.dials.length > 0 && (
        <div
          className="deckDialRow"
          style={{
            gridTemplateColumns: `repeat(${model.dials.length}, minmax(0, 1fr))`,
          }}
        >
          {model.dials.map((d) => {
            const st = readDial(d);
            const angle = ((st.value - d.min) / (d.max - d.min)) * 270 - 135;
            return (
              <div
                key={d.id}
                className="deckDialUnit"
                data-dial={d.id}
                onWheel={(e) => {
                  e.preventDefault();
                  turnDial(d, e.deltaY < 0 ? 1 : -1);
                }}
              >
                <div className="deckDialControlRow">
                  <button
                    type="button"
                    className="deckDialStep"
                    aria-label={`${d.label} decrease`}
                    data-dial-dec={d.id}
                    onClick={() => turnDial(d, -1)}
                  >
                    <Minus />
                  </button>
                  <button
                    type="button"
                    className={
                      "deckKnob " +
                      (pressedDial === d.id ? "pressed " : "") +
                      (st.muted ? "muted" : "")
                    }
                    aria-label={`${d.label} dial (${st.muted ? "muted" : `${st.value}${d.unit}`}) — click to press, scroll to turn`}
                    aria-pressed={st.muted}
                    data-dial-press={d.id}
                    onKeyDown={(event) => {
                      if (
                        event.key === "ArrowLeft" ||
                        event.key === "ArrowDown"
                      ) {
                        event.preventDefault();
                        event.stopPropagation();
                        turnDial(d, -1);
                      } else if (
                        event.key === "ArrowRight" ||
                        event.key === "ArrowUp"
                      ) {
                        event.preventDefault();
                        event.stopPropagation();
                        turnDial(d, 1);
                      }
                    }}
                    onClick={() => pressDial(d)}
                  >
                    <span
                      className="deckKnobCap"
                      style={{ transform: `rotate(${angle}deg)` }}
                    >
                      <i className="deckKnobPip" />
                    </span>
                  </button>
                  <button
                    type="button"
                    className="deckDialStep"
                    aria-label={`${d.label} increase`}
                    data-dial-inc={d.id}
                    onClick={() => turnDial(d, 1)}
                  >
                    <Plus />
                  </button>
                </div>
                <div className="deckDialCaption">
                  <span className="deckDialName">{d.label}</span>
                  <strong className="deckDialVal">
                    {st.muted ? "Muted" : `${st.value}${d.unit}`}
                  </strong>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {model.id !== "ulanzi-d200x" && model.sideButtons.length > 0 && (
        <div className="deckBottomButtons" aria-label="Hardware buttons">
          {model.sideButtons.map((btn, idx) => (
            <button
              key={btn.id}
              type="button"
              data-side-btn={btn.id}
              className={
                "deckBottomBtn " + (pressedSide === btn.id ? "flash" : "")
              }
              title={btn.hint}
              onClick={() => clickSide(btn, idx)}
            >
              <span>{btn.label}</span>
              <small>{btn.hint}</small>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export function DeckModelSelector({
  value,
  onChange,
  detectedFamilies,
}: {
  value: DeckModelId;
  onChange: (id: DeckModelId) => void;
  detectedFamilies: string[];
}) {
  return (
    <div className="deckModelWrap">
      <select
        className="deckModelSelect"
        aria-label="Deck hardware layout"
        data-deck-select
        value={value}
        onChange={(e) => onChange(e.target.value as DeckModelId)}
      >
        {DECK_MODELS.map((m) => {
          const live = detectedFamilies.includes(m.family);
          return (
            <option key={m.id} value={m.id}>
              {m.shortName}
              {live ? " (Detected)" : ""}
            </option>
          );
        })}
      </select>
      {value !== "elgato-mk2" && (
        <button
          type="button"
          className="deckResetBtn"
          title="Return to Stream Deck MK.2 layout"
          onClick={() => onChange("elgato-mk2")}
        >
          <RotateCcw />
        </button>
      )}
    </div>
  );
}
