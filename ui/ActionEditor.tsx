import { useState, type KeyboardEvent } from "react";
import {
  ArrowDown,
  ArrowUp,
  ChevronRight,
  Clock3,
  Crosshair,
  ExternalLink,
  Globe,
  Keyboard,
  Layers,
  Lightbulb,
  Mouse,
  Music,
  Plus,
  SlidersHorizontal,
  X,
} from "lucide-react";
import { LightAction, DpiAction } from "./Accessories";
import {
  apps,
  keys,
  media,
  modifiers,
  types,
  validStep,
  type Kind,
  type Page,
  type Step,
  type TargetMap,
} from "./model";

export const stepSymbols = {
  hotkey: Keyboard,
  app: ExternalLink,
  local: ExternalLink,
  media: Music,
  page: Layers,
  volume: SlidersHorizontal,
  light: Lightbulb,
  dpi: Mouse,
  dpiShift: Crosshair,
  url: Globe,
  wait: Clock3,
} as const;

export function defaultStep(kind: Kind, pages: Page[]): Step {
  return {
    kind,
    value: {
      hotkey: "Ctrl+C",
      media: media[0],
      app: apps[0],
      local: "",
      page: pages[0]?.id ?? "",
      url: "https://",
      volume: "50",
      light: "toggle",
      dpi: "800",
      dpiShift: "600",
      wait: "500",
    }[kind],
  };
}

export function Hotkey({
  value,
  set,
}: {
  value: string;
  set: (v: string) => void;
}) {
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
        type="button"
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
            type="button"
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

export function StepValue({
  targets,
  pick,
  position,
  step,
  pages,
  set,
}: {
  targets: TargetMap;
  pick?: (index: number) => void;
  position: number;
  step: Step;
  pages: Page[];
  set: (s: string) => void;
}) {
  const { kind, value } = step;
  switch (kind) {
    case "local": {
      const item = targets[value];
      if (pick) {
        return (
          <button
            type="button"
            className="targetRow"
            onClick={() => pick(position)}
          >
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
      const list = Object.values(targets);
      return list.length > 0 ? (
        <select
          aria-label="Local target"
          value={value}
          onChange={(e) => set(e.target.value)}
        >
          {!item && <option value={value}>Choose an app, file or folder</option>}
          {list.map((t) => (
            <option key={t.id} value={t.id}>
              {t.toggle ? "Toggle · " : ""}
              {t.name} ({t.kind})
            </option>
          ))}
        </select>
      ) : (
        <small>
          Add apps, files or folders in the Control Pad library first to pick
          them here.
        </small>
      );
    }
    case "hotkey":
      return <Hotkey value={value} set={set} />;
    case "light":
      return <LightAction value={value} set={set} />;
    case "dpi":
    case "dpiShift":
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

export type StepListEditorProps = {
  targets: TargetMap;
  pick?: (index: number) => void;
  list: Step[];
  pages: Page[];
  set: (steps: Step[]) => void;
};

export function StepListEditor({
  targets,
  pick,
  list,
  pages,
  set,
}: StepListEditorProps) {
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
        const Icon = stepSymbols[step.kind];
        return (
          <div className="step" key={i}>
            <div className="row">
              <Icon size={18} />
              <select
                aria-label={"Action " + (i + 1)}
                className="kind"
                value={step.kind}
                onChange={(e) =>
                  update(i, defaultStep(e.target.value as Kind, pages))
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
                    type="button"
                    title="Move earlier"
                    disabled={i === 0}
                    onClick={() => move(i, i - 1)}
                  >
                    <ArrowUp />
                  </button>
                  <button
                    type="button"
                    title="Move later"
                    disabled={i === list.length - 1}
                    onClick={() => move(i, i + 1)}
                  >
                    <ArrowDown />
                  </button>
                </>
              )}
              <button
                type="button"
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
            {step.kind === "dpiShift" && (
              <small>
                While held, shifts mouse sensitivity to this DPI and restores on
                release.
              </small>
            )}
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
                    : step.kind === "dpi" || step.kind === "dpiShift"
                      ? "Enter 100 to 35,000 DPI."
                      : "Choose a valid value."}
              </small>
            )}
          </div>
        );
      })}
      {choosing ? (
        <div className="choices">
          {Object.entries(types).map(([k, v]) => {
            const Icon = stepSymbols[k as Kind];
            return (
              <button
                type="button"
                key={k}
                onClick={() => {
                  set([...list, defaultStep(k as Kind, pages)]);
                  choose(false);
                }}
              >
                <Icon />
                {v}
              </button>
            );
          })}
          <button type="button" onClick={() => choose(false)}>
            <X />
            Cancel
          </button>
        </div>
      ) : (
        list.length < 8 && (
          <button
            type="button"
            className="add"
            onClick={() => choose(true)}
          >
            <Plus />
            {list.length ? "Add step" : "Add action"}
          </button>
        )
      )}
    </>
  );
}
