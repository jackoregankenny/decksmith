import { useEffect, useState } from "react";
import { KEY_TYPE } from "./assignment";
import {
  Check,
  CircleDot,
  LayoutList,
  PanelsTopLeft,
  RotateCcw,
  RotateCw,
  ChevronRight,
  Footprints,
  Mouse,
  Layers,
  Plus,
  Radio,
  RefreshCw,
  Trash2,
  X,
} from "lucide-react";
import { send } from "./bridge";
import { conflict, isWheel, type Gesture } from "./gestures";
import type { Config, Page } from "./model";
import { pickControl, type Controls, type Mapping } from "./useControls";
import "./controls.css";
import { macroDevice, layout, isTurn, sourceControl } from "./pad";
import { PadSetup } from "./PadSetup";
import { ControlLabel } from "./ControlLabel";

const names: Record<Gesture, string> = {
  press: "Press",
  layer: "Hold for page",
  tap: "Tap",
  double: "Double tap",
  hold: "Hold · 0.5s",
  release: "Release",
  chord: "Two buttons",
};
function target(b: Mapping, pages: Page[], active: Page) {
  const p = b.followPage ? active : pages.find((p) => p.id === b.page);
  return !p
    ? "Missing page"
    : b.gesture === "layer"
      ? p.name
      : p.keys[b.index].label || "Key " + (b.index + 1);
}
export function Pedals({ c, pages }: { c: Controls; pages: Page[] }) {
  const [over, hover] = useState("");
  const pedal = c.virtual || c.info?.kind === "pedal";
  useEffect(() => {
    if (!c.virtual) return;
    const keyboard = (e: KeyboardEvent) => {
      const id = (
        { KeyZ: "left", KeyX: "center", KeyC: "right" } as Record<
          string,
          string
        >
      )[e.code];
      if (!id || e.repeat) return;
      if (
        e.type === "keydown" &&
        (e.ctrlKey ||
          e.metaKey ||
          e.altKey ||
          e.shiftKey ||
          document.querySelector("dialog[open]") ||
          e.target instanceof HTMLInputElement ||
          e.target instanceof HTMLSelectElement)
      )
        return;
      c.edge(id, e.type === "keydown");
    };
    window.addEventListener("keydown", keyboard);
    window.addEventListener("keyup", keyboard);
    return () => {
      window.removeEventListener("keydown", keyboard);
      window.removeEventListener("keyup", keyboard);
    };
  }, [c]);
  return (
    <div className="shelf pedalShelf">
      {c.controls.size ? (
        <div
          className={
            !c.illustrated ? "controlStrip" : pedal ? "pedalBase" : "switchBase"
          }
        >
          {Array.from(c.controls).map(([id, name]) => {
            const b = c.rows.find((b) => b.control === id || b.other === id);
            const label = b
              ? (b.gesture === "layer" ? "Hold · " : "") +
                target(b, pages, c.page)
              : c.illustrated
                ? name
                : "Unassigned";
            return (
              <button
                key={id}
                data-pedal={id}
                className={over === id ? "linkTarget" : ""}
                onDragOver={(e) => {
                  if (
                    c.draft ||
                    c.locked ||
                    !e.dataTransfer.types.includes(KEY_TYPE)
                  )
                    return;
                  e.preventDefault();
                  e.dataTransfer.dropEffect = "move";
                  hover(id);
                }}
                onDragLeave={() => hover("")}
                onDrop={(e) => {
                  e.preventDefault();
                  hover("");
                  const value = e.dataTransfer.getData(KEY_TYPE);
                  if (c.draft || c.locked || !/^([0-9]|1[0-4])$/.test(value))
                    return;
                  const mapping = b ?? {
                    id: crypto.randomUUID(),
                    device: c.source,
                    deviceName: c.info?.name,
                    control: id,
                    name,
                    gesture: "press",
                  };
                  c.edit({
                    ...mapping,
                    gesture:
                      mapping.gesture === "layer" ? "press" : mapping.gesture,
                    page: c.page.id,
                    index: +value,
                  });
                }}
                title={name + " · " + label + " · Preview only"}
                aria-pressed={c.pressed(id)}
                aria-label={name + " · " + label}
                onPointerDown={(e) => {
                  if (e.button !== 0) return;
                  e.preventDefault();
                  e.currentTarget.setPointerCapture(e.pointerId);
                  c.edge(id, true);
                }}
                onLostPointerCapture={() => c.edge(id, false)}
                onPointerUp={() => c.edge(id, false)}
                onKeyDown={(e) => {
                  if (e.key === " " || e.key === "Enter") {
                    e.preventDefault();
                    if (!e.repeat) c.edge(id, true);
                  }
                }}
                onKeyUp={(e) => {
                  if (e.key === " " || e.key === "Enter") {
                    e.preventDefault();
                    c.edge(id, false);
                  }
                }}
                onBlur={() => c.edge(id, false)}
                onContextMenu={(e) => e.preventDefault()}
              >
                {!c.illustrated ? (
                  <ControlLabel
                    name={name}
                    action={over === id ? "Link key" : label}
                    mapping={b?.followPage ? { ...b, page: c.page.id } : b}
                    pages={pages}
                  />
                ) : (
                  <>
                    <i />
                    {!pedal && <b>{name}</b>}
                    <span>{over === id ? "Link key" : label}</span>
                  </>
                )}
              </button>
            );
          })}
        </div>
      ) : (
        <p>Learn a button to try it here.</p>
      )}
    </div>
  );
}

export function ControlPanel({
  c,
  config,
  change,
  index,
  close,
}: {
  c: Controls;
  config: Config;
  change: (next: Config) => void;
  index: number;
  close: () => void;
}) {
  const { pages, bindings = [] } = config;
  const { source, info, draft: b, rows } = c;
  if (c.setup) return <PadSetup c={c} config={config} change={change} />;
  const devices = new Map([
    ["virtual", "Virtual pedals"],
    [macroDevice, "Virtual macropad · 3 keys + dial"],
  ]);
  for (const p of config.pads ?? []) devices.set(p.device, p.name);
  for (const entry of bindings)
    if (!devices.has(entry.device))
      devices.set(entry.device, entry.deviceName || entry.device.slice(0, 6));
  for (const entry of c.items ?? []) devices.set(entry.id, entry.name);
  if (info) devices.set(source, info.name);
  if (!devices.has(source)) devices.set(source, "Disconnected");
  function save(next: Mapping[]) {
    c.learn(null);
    c.edit(null);
    change({ ...config, bindings: next });
  }
  function setView(illustrated: boolean) {
    if (illustrated === c.illustrated) return;
    const next = (config.illustratedControllers ?? []).filter(
      (id) => id !== source,
    );
    if (illustrated) next.push(source);
    change({ ...config, illustratedControllers: next });
  }
  function patch(data: Partial<Mapping>) {
    if (b) c.edit({ ...b, ...data });
  }
  function add() {
    const [control = "", name = ""] =
      Array.from(c.controls).find(
        ([id]) => !rows.some((x) => x.control === id || x.other === id),
      ) ??
      Array.from(c.controls)[0] ??
      [];
    c.edit({
      id: crypto.randomUUID(),
      device: source,
      deviceName: devices.get(source)?.slice(0, 128),
      control,
      name,
      gesture: "press",
      page: c.page.id,
      index,
    });
  }
  const current = rows.some((r) => r.id === b?.id);
  const wheel = isWheel(b?.control);
  const problem = b
    ? (conflict(b, bindings) ??
      ((isTurn(b.control) || isTurn(b.other ?? "")) && b.gesture !== "press"
        ? "Choose Press to trigger once per dial step."
        : c.savedPad &&
            (!sourceControl(b.control, c.savedPad) ||
              (b.other && !sourceControl(b.other, c.savedPad)))
          ? "Learn this control in pad setup first."
          : null))
    : null;
  const destination = b?.followPage
    ? c.page
    : pages.find((p) => p.id === b?.page);
  function picker(field: "control" | "other") {
    const selected = b?.[field] ?? "";
    return (
      <div className="row">
        <select
          aria-label={field === "control" ? "Control" : "Second control"}
          value={selected}
          onChange={(e) => {
            c.learn(null);
            patch(
              pickControl(
                field,
                e.target.value,
                c.controls.get(e.target.value) ?? e.target.value,
              ),
            );
          }}
        >
          {!selected && <option value="">Select a button</option>}
          {Array.from(c.controls).map(([id, label]) => (
            <option
              key={id}
              value={id}
              disabled={field === "other" && isWheel(id)}
            >
              {label}
            </option>
          ))}
        </select>
        {c.connected && !c.pad && (
          <button
            className="soft learnControl"
            aria-pressed={c.learning === field}
            onClick={() => c.learn(c.learning === field ? null : field)}
          >
            <Radio />
            {c.learning === field ? "Cancel" : "Learn"}
          </button>
        )}
      </div>
    );
  }
  return (
    <>
      <div className="inspectHeader row controlHead">
        <div className="mini">
          {c.mouse ? (
            <Mouse size={24} />
          ) : c.pad ? (
            <CircleDot size={24} />
          ) : (
            <Footprints size={24} />
          )}
        </div>
        <div className="title">
          <small>CONTROLLERS</small>
          <h2>
            {b
              ? current
                ? "Edit mapping"
                : "New mapping"
              : c.mouse
                ? "Mouse controls"
                : c.pad
                  ? "Keys & dial"
                  : "Pedals & buttons"}
          </h2>
        </div>
        <div className="spacer" />
        <button
          title={b ? "Cancel mapping" : "Close controls"}
          onClick={() => {
            if (b) {
              c.edit(null);
              c.learn(null);
            } else close();
          }}
        >
          <X />
        </button>
      </div>
      <div className="fields controls">
        {!b ? (
          <>
            <section>
              <label>
                Input source
                <select
                  aria-label="Input source"
                  value={source}
                  onChange={(e) => c.switchTo(e.target.value)}
                >
                  {Array.from(devices).map(([id, name]) => (
                    <option key={id} value={id}>
                      {name}
                    </option>
                  ))}
                </select>
              </label>
              {(c.controls.size > 0 || c.illustrated) && (
                <div className="row viewChoice">
                  <span>View</span>
                  <div
                    className="mode row"
                    role="group"
                    aria-label="Controller view"
                  >
                    <button
                      data-view="simple"
                      aria-pressed={!c.illustrated}
                      onClick={() => setView(false)}
                    >
                      <LayoutList />
                      Simple
                    </button>
                    <button
                      data-view="device"
                      aria-pressed={c.illustrated}
                      onClick={() => setView(true)}
                    >
                      <PanelsTopLeft />
                      Device
                    </button>
                  </div>
                </div>
              )}
              {source === macroDevice ? (
                <p>
                  Drag a deck key onto any control to link it.{" "}
                  {c.illustrated
                    ? "Scroll over the dial to turn it. Click to press."
                    : "Scroll over Dial click to test either direction."}
                </p>
              ) : c.virtual ? (
                <p>
                  Drag a key onto a control to link it. Preview with Z, X and C
                  or click below the deck.
                </p>
              ) : (
                <>
                  <p>{info?.detail ?? "Scan for this device to reconnect."}</p>
                  {c.mouse && (
                    <p>
                      Apps still receive clicks and scrolling. Decksmith ignores
                      pointer movement and both main buttons.
                    </p>
                  )}
                  {(info?.kind === "keyboard" || info?.kind === "consumer") && (
                    <p>
                      Use a dedicated pad, pedal or spare keyboard. Windows
                      still receives its keys and volume changes.
                    </p>
                  )}
                  {info && (
                    <button
                      className="soft connectController"
                      onClick={() =>
                        send("controller", { id: c.connected ? "" : source })
                      }
                    >
                      {c.connected ? "Disconnect" : "Connect in preview"}
                    </button>
                  )}
                  {c.connected &&
                    info &&
                    ["keyboard", "consumer"].includes(info.kind) && (
                      <button
                        className="soft setupPad"
                        disabled={
                          c.locked ||
                          (!c.savedPad && (config.pads?.length ?? 0) >= 32)
                        }
                        onClick={() =>
                          c.setupPad(
                            c.savedPad ?? {
                              name: info.name,
                              device: source,
                              inputs: Array(6).fill(null),
                            },
                          )
                        }
                      >
                        <CircleDot />
                        {c.savedPad
                          ? "Edit pad inputs"
                          : "Set up 3 keys + dial"}
                      </button>
                    )}
                </>
              )}
              {c.native && (
                <button
                  className="scanControls"
                  onClick={() => send("discover")}
                >
                  <RefreshCw />
                  Scan for controllers
                </button>
              )}
              {c.items && (
                <small>
                  {c.items.length
                    ? c.items.length + " found · Choose an input above."
                    : "No compatible controllers found."}
                </small>
              )}
            </section>
            <section className={c.pad ? "padMappings" : undefined}>
              <div className="row mapHeading">
                <h3>Mappings</h3>
                <span>{rows.length}</span>
              </div>
              {c.connected &&
                info?.kind === "pedal" &&
                !c.locked &&
                !rows.length &&
                bindings.some((r) => r.device === "virtual") &&
                bindings.length +
                  bindings.filter((r) => r.device === "virtual").length <=
                  256 && (
                  <button
                    className="soft"
                    onClick={() =>
                      save([
                        ...bindings,
                        ...bindings
                          .filter((r) => r.device === "virtual")
                          .map((r) => ({
                            ...r,
                            id: crypto.randomUUID(),
                            device: source,
                            deviceName: info.name,
                          })),
                      ])
                    }
                  >
                    Copy virtual pedal mappings
                  </button>
                )}
              {!rows.length && (
                <p>
                  {c.mouse
                    ? "Drag a key onto a mouse control, then click the control to preview it."
                    : c.pad
                      ? "Drag a deck key onto the pad to link an action."
                      : c.connected
                        ? "Add a mapping, choose Learn, then press a button."
                        : "Connect to learn a button or select Virtual pedals."}
                </p>
              )}
              {rows.map((r) => (
                <button
                  className="mapRow"
                  key={r.id}
                  disabled={c.locked}
                  data-mapping={r.id}
                  onClick={() => c.edit(r)}
                >
                  <span
                    className={
                      "pedalMark " + (c.pressed(r.control) ? "down" : "")
                    }
                  >
                    {r.gesture === "layer" ? (
                      <Layers />
                    ) : r.control === "pad-click" ? (
                      <CircleDot />
                    ) : r.control === "pad-left" ? (
                      <RotateCcw />
                    ) : r.control === "pad-right" ? (
                      <RotateCw />
                    ) : r.control.startsWith("pad-key") ? (
                      <span>{r.control.slice(-1)}</span>
                    ) : (
                      <span>{r.name.slice(0, 1)}</span>
                    )}
                  </span>
                  <div>
                    <strong>
                      {r.name}
                      {r.otherName ? " + " + r.otherName : ""} ·{" "}
                      {names[r.gesture]}
                    </strong>
                    <small>
                      {c.savedPad &&
                      layout.some((l) => l.id === r.control) &&
                      !sourceControl(r.control, c.savedPad)
                        ? "Input missing · "
                        : ""}
                      {r.followPage
                        ? "Active page · Key " + (r.index + 1) + " / "
                        : r.gesture !== "layer" &&
                          pages.find((p) => p.id === r.page)?.name + " / "}
                      {target(r, pages, c.page)}
                    </small>
                  </div>
                  <ChevronRight />
                </button>
              ))}
            </section>
          </>
        ) : (
          <>
            <section>
              <div className="label">
                {c.mouse ? "Mouse control" : "Button"}
              </div>
              {picker("control")}
              <label>
                Gesture
                <select
                  aria-label="Gesture"
                  value={b.gesture}
                  disabled={wheel}
                  onChange={(e) => {
                    c.learn(null);
                    patch({
                      gesture: e.target.value as Gesture,
                      followPage:
                        e.target.value === "layer" ? undefined : b.followPage,
                      other: undefined,
                      otherName: undefined,
                    });
                  }}
                >
                  {Object.entries(names).map(([id, n]) => (
                    <option value={id} key={id}>
                      {n}
                    </option>
                  ))}
                </select>
              </label>
              {wheel && (
                <p>Each wheel step runs this key once. Apps still scroll.</p>
              )}
              {b.gesture === "chord" && picker("other")}
              {c.learning && (
                <p className="learning">
                  {c.mouse && c.learning === "control"
                    ? "Press a side button, middle-click, scroll or tilt within 10 seconds."
                    : "Press one button on this device within 10 seconds."}
                </p>
              )}
              {problem &&
                !c.learning &&
                (c.connected && !b.control ? (
                  <p>Choose Learn to capture one button press.</p>
                ) : (
                  <p className="error">{problem}</p>
                ))}
            </section>
            <section>
              <h3>{b.gesture === "layer" ? "While held" : "Run this key"}</h3>
              {c.mouse && b.gesture !== "layer" && (
                <label className="profilesToggle">
                  Follow active page
                  <input
                    type="checkbox"
                    role="switch"
                    aria-label="Follow active page"
                    checked={b.followPage ?? false}
                    onChange={(e) => patch({ followPage: e.target.checked })}
                  />
                </label>
              )}
              <label>
                Page
                <select
                  aria-label="Target page"
                  value={destination?.id ?? b.page}
                  disabled={b.followPage}
                  onChange={(e) => patch({ page: e.target.value })}
                >
                  {pages.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </label>
              {b.gesture === "layer" ? (
                <p>
                  All 15 keys change while held. Release to return to the
                  previous page.
                </p>
              ) : (
                <>
                  <label>
                    Key
                    <select
                      aria-label="Target key"
                      value={b.index}
                      onChange={(e) => patch({ index: +e.target.value })}
                    >
                      {destination?.keys.map((k, i) => (
                        <option key={i} value={i}>
                          {i + 1} · {k.label || "Untitled"}
                          {!k.steps.length ? " (no action)" : ""}
                        </option>
                      ))}
                    </select>
                  </label>
                  <p>
                    {b.followPage
                      ? "This key position follows page changes, including pages selected by app rules."
                      : "Or click any key on the deck. Its actions stay linked when you edit it."}
                  </p>
                </>
              )}
            </section>
          </>
        )}
      </div>
      <footer>
        {c.locked ? (
          <p>Disable live actions in Devices to edit mappings.</p>
        ) : b ? (
          <div className="row">
            {current && (
              <button
                title="Remove mapping"
                className="danger"
                onClick={() => save(bindings.filter((r) => r.id !== b.id))}
              >
                <Trash2 />
              </button>
            )}
            <button
              className="primary saveMap"
              disabled={
                !!problem ||
                !!c.learning ||
                !destination ||
                (!current && bindings.length >= 256)
              }
              onClick={() =>
                save(
                  current
                    ? bindings.map((r) => (r.id === b.id ? b : r))
                    : [...bindings, b],
                )
              }
            >
              <Check />
              Save mapping
            </button>
          </div>
        ) : (
          <button
            className="primary addMap"
            disabled={
              bindings.length >= 256 ||
              (!c.virtual && !c.connected && !c.controls.size)
            }
            onClick={add}
          >
            <Plus />
            Add mapping
          </button>
        )}
        <small>On-screen controls always run in preview.</small>
      </footer>
    </>
  );
}
