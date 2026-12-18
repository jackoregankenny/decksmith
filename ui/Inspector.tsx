import { WidgetPicker } from "./Widgets";
import { StepListEditor } from "./ActionEditor";
import { QuickActionGrid } from "./QuickActionPalette";
import { useState } from "react";
import {
  Check,
  ChevronDown,
  ChevronRight,
  ClipboardPaste,
  Copy,
  Piano,
  Play,
  Plus,
  Trash2,
} from "lucide-react";
import {
  fader,
  ink,
  palette,
  plan,
  type Face,
  type Midi,
  type TargetMap,
  type Page,
} from "./model";
import { Glyph, names } from "./icons";
type Picker = { targets: TargetMap; pick: (index: number) => void };
type Props = Picker & {
  index: number;
  face: Face;
  pages: Page[];
  update: (patch: Partial<Face>) => void;
  openIcons: () => void;
  copy: () => void;
  paste: () => void;
  canPaste: boolean;
  clear: () => void;
  test: () => void;
  midiConnected: boolean;
  learn: boolean;
  toggleLearn: () => void;
  bind: (m?: Midi) => void;
  testMidi: (v: number) => void;
};
export function Inspector(p: Props) {
  const { face: f, update, index, bind } = p,
    m = f.midi;
  const [expanded, expand] = useState(!!m);
  const [cc, level] = useState(96);
  const range = f.steps.length === 1 && fader(f.steps[0]);
  const { summary } = plan(f, { type: "key", index }, p.pages, p.targets);
  const nativeIcon = f.useArtwork
    ? f.artwork
    : f.targetId
      ? p.targets[f.targetId]?.icon
      : null;
  return (
    <>
      <div className="inspectHeader row">
        <div
          className="mini"
          style={{ color: f.color === "#36373b" ? "#bfc1c9" : f.color }}
        >
          {nativeIcon ? (
            <img alt="" src={nativeIcon} />
          ) : (
            <Glyph name={f.icon} size={25} />
          )}
        </div>
        <div className="title">
          <small>KEY {String(index + 1).padStart(2, "0")}</small>
          <h2>{f.label || "Untitled"}</h2>
        </div>
        <div className="spacer" />
        <button title="Copy key" onClick={p.copy}>
          <Copy />
        </button>
        <button title="Paste key" disabled={!p.canPaste} onClick={p.paste}>
          <ClipboardPaste />
        </button>
        <button title="Clear key" onClick={p.clear}>
          <Trash2 />
        </button>
      </div>
      <div className="fields">
        <section>
          <h3>Appearance</h3>
          {f.artwork && (
            <button
              className="soft"
              style={{ marginBottom: 12 }}
              aria-pressed={!!f.useArtwork}
              onClick={() => update({ useArtwork: !f.useArtwork })}
            >
              {f.useArtwork ? (
                <>
                  <Check />
                  Original artwork · Customize
                </>
              ) : (
                "Restore original artwork"
              )}
            </button>
          )}
          <div className="row appearance">
            <label>
              Label
              <input
                aria-label="Label"
                maxLength={18}
                value={f.label}
                placeholder="Key label"
                onChange={(e) => update({ label: e.target.value })}
              />
            </label>
            <label>
              Icon
              <button
                className="pick"
                title={names(f.icon)}
                onClick={p.openIcons}
                aria-label="Choose icon"
              >
                <span>
                  {nativeIcon ? (
                    <img alt="" src={nativeIcon} />
                  ) : f.icon === "None" ? (
                    <Plus />
                  ) : (
                    <Glyph name={f.icon} size={21} />
                  )}
                </span>
                <ChevronDown size={14} />
              </button>
            </label>
          </div>
          <div className="label">Color</div>
          <div className="swatches">
            {palette.map((color) => (
              <button
                key={color}
                aria-label={color}
                aria-pressed={f.color === color}
                style={{ background: color, color: ink(color) }}
                onClick={() => update({ color })}
              >
                {color === f.color && <Check size={15} strokeWidth={3} />}
              </button>
            ))}
            <label
              className="custom"
              title="Custom color"
              style={
                !palette.includes(f.color)
                  ? { background: f.color, outline: "2px solid white" }
                  : {}
              }
            >
              <Plus size={14} />
              <input
                aria-label="Custom color"
                type="color"
                value={f.color}
                onChange={(e) => update({ color: e.target.value })}
              />
            </label>
          </div>
          <WidgetPicker face={f} update={update} />
        </section>
        <section>
          <h3>On press</h3>
          <QuickActionGrid
            currentSteps={f.steps}
            pages={p.pages}
            onPickStep={(step) => update({ steps: [step] })}
          />
          <div style={{ marginTop: 10 }}>
            <StepListEditor
              targets={p.targets}
              pick={p.pick}
              list={f.steps}
              pages={p.pages}
              set={(steps) => update({ steps })}
            />
          </div>
        </section>
        <section className="midi">
          <button
            className="row"
            onClick={() => {
              expand(!expanded);
              if (p.learn) p.toggleLearn();
            }}
          >
            <Piano />
            MIDI trigger
            <div className="spacer" />
            <small>
              {m ? (m.type === "note" ? "Note " : "CC ") + m.number : "Off"}
            </small>
            {expanded ? <ChevronDown /> : <ChevronRight />}
          </button>
          {expanded && (
            <div className="binding">
              <div className="row">
                <select
                  aria-label="Trigger"
                  value={m?.type ?? ""}
                  onChange={(e) =>
                    bind(
                      e.target.value
                        ? {
                            type: e.target.value as Midi["type"],
                            channel: m?.channel ?? 1,
                            number: m?.number ?? 60,
                          }
                        : undefined,
                    )
                  }
                >
                  <option value="">No trigger</option>
                  <option value="note">Note</option>
                  <option value="cc">Control change</option>
                </select>
                <button
                  className="soft"
                  disabled={!p.midiConnected}
                  title={
                    p.midiConnected
                      ? "Capture the next MIDI event"
                      : "Connect MIDI in Devices first"
                  }
                  onClick={p.toggleLearn}
                >
                  {p.learn ? "Listening…" : "Learn"}
                </button>
              </div>
              {m && (
                <>
                  <div className="row">
                    {(["channel", "number"] as const).map((k) => (
                      <label key={k}>
                        {k === "number" ? "Number" : "Channel"}
                        <select
                          value={m[k]}
                          onChange={(e) => bind({ ...m, [k]: +e.target.value })}
                        >
                          {Array.from(
                            { length: k === "number" ? 128 : 16 },
                            (_, i) => (
                              <option key={i}>
                                {k === "number" ? i : i + 1}
                              </option>
                            ),
                          )}
                        </select>
                      </label>
                    ))}
                  </div>
                  {m.type === "cc" && (
                    <>
                      <small>
                        {range
                          ? `Tracks ${range.label} from ${range.min} to ${range.max}${range.unit}.`
                          : "Fires when the value rises to 64 or higher."}
                      </small>
                      <div className="row">
                        <input
                          aria-label="Simulated CC"
                          type="range"
                          min={0}
                          max={127}
                          value={cc}
                          onChange={(e) => level(+e.target.value)}
                        />
                        {cc}
                      </div>
                    </>
                  )}
                  <button
                    className="soft"
                    onClick={() => p.testMidi(m.type === "cc" ? cc : 127)}
                  >
                    Simulate {m.type === "cc" ? "CC" : "note"}
                  </button>
                </>
              )}
            </div>
          )}
        </section>
      </div>
      <footer>
        <button className="primary" onClick={p.test}>
          <Play size={16} fill="currentColor" />
          Test press<kbd>Space</kbd>
        </button>
        <small title={summary}>Preview only · {summary}</small>
      </footer>
    </>
  );
}
