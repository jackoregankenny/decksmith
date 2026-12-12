import { WidgetPicker } from "./Widgets";
import { LightAction, DpiAction } from "./Accessories";
import { useState, type KeyboardEvent } from "react";
import {
  ArrowDown,
  ArrowUp,
  Check,
  ChevronDown,
  ChevronRight,
  ClipboardPaste,
  Clock3,
  Copy,
  ExternalLink,
  Globe,
  Keyboard,
  Lightbulb,
  Mouse,
  Layers,
  Music,
  Piano,
  Play,
  Plus,
  SlidersHorizontal,
  Trash2,
  X,
} from "lucide-react";
import {
  apps,
  fader,
  ink,
  keys,
  media,
  modifiers,
  palette,
  plan,
  types,
  validStep,
  type Face,
  type Kind,
  type Midi,
  type TargetMap,
  type Page,
  type Step,
} from "./model";
import { Glyph, names } from "./icons";
const symbols = {
  hotkey: Keyboard,
  app: ExternalLink,
  local: ExternalLink,
  media: Music,
  page: Layers,
  volume: SlidersHorizontal,
  light: Lightbulb,
  dpi: Mouse,
  url: Globe,
  wait: Clock3,
};
function defaults(kind: Kind, pages: Page[]): Step {
  return {
    kind,
    value: {
      hotkey: "Ctrl+C",
      media: media[0],
      app: apps[0],
      local: "",
      page: pages[0].id,
      url: "https://",
      volume: "50",
      light: "toggle",
      dpi: "800",
      wait: "500",
    }[kind],
  };
}
function Hotkey({ value, set }: { value: string; set: (v: string) => void }) {
  const [recording, record] = useState(false);
  const parts = value.split("+");
  function read(e: KeyboardEvent) {
    if (!recording) return;
    e.preventDefault();
    e.stopPropagation();
    const key =
      (
        {
          Escape: "Esc",
          " ": "Space",
          ArrowDown: "Down",
          ArrowUp: "Up",
          ArrowLeft: "Left",
          ArrowRight: "Right",
        } as Record<string, string>
      )[e.key] ?? (e.key.length === 1 ? e.key.toUpperCase() : e.key);
    if (!keys.includes(key)) return;
    set(
      [
        e.ctrlKey && "Ctrl",
        e.altKey && "Alt",
        e.shiftKey && "Shift",
        e.metaKey && "Win",
        key,
      ]
        .filter(Boolean)
        .join("+"),
    );
    record(false);
  }
  return (
    <div className="hotkey">
      <button
        onClick={() => record(!recording)}
        onKeyDown={read}
        onBlur={() => record(false)}
        title="Click to record a shortcut"
        className="shortcut"
      >
        {recording
          ? "Press a shortcut…"
          : parts.map((p, i) => <kbd key={i}>{p}</kbd>)}
        <Keyboard size={16} />
      </button>
      <div className="row mods">
        {modifiers.map((m) => (
          <button
            key={m}
            aria-pressed={parts.includes(m)}
            onClick={() =>
              set(
                (parts.includes(m)
                  ? parts.filter((p) => p !== m)
                  : [m, ...parts]
                ).join("+"),
              )
            }
          >
            {m}
          </button>
        ))}
        <select
          aria-label="Shortcut key"
          value={parts.at(-1)}
          onChange={(e) =>
            set([...parts.slice(0, -1), e.target.value].join("+"))
          }
        >
          {keys.map((k) => (
            <option key={k}>{k}</option>
          ))}
        </select>
      </div>
    </div>
  );
}
type Picker = { targets: TargetMap; pick: (index: number) => void };
function StepValue({
  targets,
  pick,
  position,
  step,
  pages,
  set,
}: Picker & {
  position: number;
  step: Step;
  pages: Page[];
  set: (s: string) => void;
}) {
  const { kind, value } = step;
  switch (kind) {
    case "local": {
      const item = targets[value];
      return (
        <button className="targetRow" onClick={() => pick(position)}>
          {item?.icon && <img alt="" src={item.icon} />}
          <span>
            {item ? (
              <>
                <strong>
                  {item.toggle ? "Toggle · " : ""}
                  {item.name}
                </strong>
                <small>{item.path}</small>
              </>
            ) : value ? (
              "Missing item · choose again"
            ) : (
              "Choose an app, file or folder"
            )}
          </span>
          <ChevronRight />
        </button>
      );
    }
    case "hotkey":
      return <Hotkey value={value} set={set} />;
    case "light":
      return <LightAction value={value} set={set} />;
    case "dpi":
      return <DpiAction value={value} set={set} />;
    case "volume":
      return (
        <div className="row">
          <input
            aria-label="Volume"
            type="range"
            min="0"
            max="100"
            value={value}
            onChange={(e) => set(e.target.value)}
          />
          {value}%
        </div>
      );
    case "wait":
      return (
        <div className="row">
          <input
            aria-label="Milliseconds"
            type="number"
            min="1"
            max="10000"
            value={value}
            onChange={(e) => set(e.target.value.slice(0, 5))}
          />{" "}
          ms
        </div>
      );
    case "url":
      return (
        <input
          aria-label="Web address"
          value={value}
          maxLength={1024}
          placeholder="https://example.com"
          onChange={(e) => set(e.target.value)}
        />
      );
    case "page":
      return (
        <select
          aria-label="Destination"
          value={value}
          onChange={(e) => set(e.target.value)}
        >
          {!pages.some((p) => p.id === value) && (
            <option value={value}>Choose a page</option>
          )}
          {pages.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
      );
    default:
      return (
        <select
          aria-label="Command"
          value={value}
          onChange={(e) => set(e.target.value)}
        >
          {(kind === "media" ? media : apps).map((v) => (
            <option key={v}>{v}</option>
          ))}
        </select>
      );
  }
}
function Steps({
  targets,
  pick,
  list,
  pages,
  set,
}: Picker & {
  list: Step[];
  pages: Page[];
  set: (s: Step[]) => void;
}) {
  const [choosing, choose] = useState(false);
  function update(index: number, step: Step) {
    set(list.map((s, i) => (index === i ? step : s)));
  }
  function move(a: number, b: number) {
    const next = list.slice();
    [next[a], next[b]] = [next[b], next[a]];
    set(next);
  }
  return (
    <>
      {list.map((step, i) => {
        const Icon = symbols[step.kind];
        return (
          <div className="step" key={i}>
            <div className="row">
              <Icon size={18} />
              <select
                aria-label={"Action " + (i + 1)}
                className="kind"
                value={step.kind}
                onChange={(e) =>
                  update(i, defaults(e.target.value as Kind, pages))
                }
              >
                {Object.entries(types).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </select>
              {list.length > 1 && (
                <>
                  <button
                    title="Move earlier"
                    disabled={i === 0}
                    onClick={() => move(i, i - 1)}
                  >
                    <ArrowUp />
                  </button>
                  <button
                    title="Move later"
                    disabled={i === list.length - 1}
                    onClick={() => move(i, i + 1)}
                  >
                    <ArrowDown />
                  </button>
                </>
              )}
              <button
                title="Remove action"
                onClick={() => set(list.filter((_, j) => j !== i))}
              >
                <X />
              </button>
            </div>
            <StepValue
              position={i}
              targets={targets}
              pick={pick}
              step={step}
              pages={pages}
              set={(value) => update(i, { ...step, value })}
            />
            {(step.kind === "light" || step.kind === "dpi") && (
              <small>
                Connect in Devices → Light &amp; mouse before going live.
              </small>
            )}
            {step.kind !== "local" && !validStep(step, pages, targets) && (
              <small className="error">
                {step.kind === "url"
                  ? "Use a full HTTP or HTTPS address."
                  : step.kind === "wait"
                    ? "Enter 1 to 10,000 ms."
                    : "Choose a valid value."}
              </small>
            )}
          </div>
        );
      })}
      {choosing ? (
        <div className="choices">
          {Object.entries(types).map(([k, v]) => {
            const Icon = symbols[k as Kind];
            return (
              <button
                key={k}
                onClick={() => {
                  set([...list, defaults(k as Kind, pages)]);
                  choose(false);
                }}
              >
                <Icon />
                {v}
              </button>
            );
          })}
          <button onClick={() => choose(false)}>
            <X />
            Cancel
          </button>
        </div>
      ) : (
        list.length < 8 && (
          <button className="add" onClick={() => choose(true)}>
            <Plus />
            {list.length ? "Add step" : "Add action"}
          </button>
        )
      )}
    </>
  );
}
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
          <Steps
            targets={p.targets}
            pick={p.pick}
            list={f.steps}
            pages={p.pages}
            set={(steps) => update({ steps })}
          />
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
