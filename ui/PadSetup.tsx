import { useState } from "react";
import { Check, Radio, X, RotateCcw, RotateCw, CircleDot } from "lucide-react";
import { copyable, layout } from "./pad";
import type { Config } from "./model";
import type { Controls } from "./useControls";
import "./pad-setup.css";

export function PadSetup({
  c,
  config,
  change,
}: {
  c: Controls;
  config: Config;
  change: (next: Config) => void;
}) {
  const pad = c.setup!;
  const [copy, setCopy] = useState(false);
  const count = pad.inputs.filter(Boolean).length;
  const slot = typeof c.learning === "object" ? c.learning?.slot : undefined;
  const candidates = c.rows.length ? [] : copyable(config, pad);
  const bindings = config.bindings ?? [];
  const canCopy =
    candidates.length > 0 && bindings.length + candidates.length <= 256;
  function save() {
    const pads = (config.pads ?? []).filter((p) => p.device !== pad.device);
    const additions =
      copy && canCopy
        ? candidates.map((b) => ({
            ...b,
            id: crypto.randomUUID(),
            device: pad.device,
            deviceName: pad.name,
          }))
        : [];
    change({
      ...config,
      pads: [...pads, pad],
      bindings: [...bindings, ...additions],
    });
    c.setupPad(null);
  }
  return (
    <>
      <div className="inspectHeader row controlHead">
        <div className="mini">
          <CircleDot size={25} />
        </div>
        <div className="title">
          <small>MACROPAD · {count} / 6</small>
          <h2>Learn your pad</h2>
        </div>
        <div className="spacer" />
        <button title="Cancel setup" onClick={() => c.setupPad(null)}>
          <X />
        </button>
      </div>
      <div className="fields controls">
        <section className="padSetup">
          <p>
            Choose Learn, then press that key or turn the dial one step. Skip
            any controls you don’t have.
          </p>
          {layout.map(({ name, id }, i) => {
            const input = pad.inputs[i];
            const waiting = i === slot;
            const Icon = [null, null, null, CircleDot, RotateCcw, RotateCw][i];
            return (
              <div className="padInput" key={id} data-waiting={waiting}>
                <span className="pedalMark">{Icon ? <Icon /> : i + 1}</span>
                <div>
                  <strong>{name}</strong>
                  <small>
                    {waiting
                      ? "Listening for 10s…"
                      : (input?.name ?? "Unassigned")}
                  </small>
                </div>
                {input && !waiting && (
                  <button
                    title={"Clear " + name}
                    onClick={() =>
                      c.setupPad({
                        ...pad,
                        inputs: pad.inputs.map((v, j) => (i === j ? null : v)),
                      })
                    }
                  >
                    <X />
                  </button>
                )}
                <button
                  className="soft"
                  data-learn={i}
                  aria-pressed={waiting}
                  onClick={() => {
                    c.setupPad(pad);
                    if (!waiting) c.learn({ slot: i });
                  }}
                >
                  {waiting ? <Radio /> : input ? <Check /> : null}
                  {waiting ? "Cancel" : input ? "Redo" : "Learn"}
                </button>
              </div>
            );
          })}
          {c.problem && (
            <p className="error" role="alert">
              {c.problem}
            </p>
          )}
          <p>
            Windows still receives the original input, including volume changes.
            For a dedicated ZMK layout, use F13–F16 for the keys and click, F17
            for left and F18 for right.
          </p>
        </section>
      </div>
      <footer>
        {canCopy && (
          <label className="copyPad">
            <input
              type="checkbox"
              checked={copy}
              onChange={(e) => setCopy(e.target.checked)}
            />
            Copy {candidates.length} virtual mappings to F13–F24
          </label>
        )}
        <button
          className="primary savePad"
          disabled={!count || !!c.learning}
          onClick={save}
        >
          <Check />
          Save pad
        </button>
        <small>
          {c.savedPad
            ? "Existing actions stay linked to their positions."
            : "Drag keys onto your pad after saving."}
        </small>
      </footer>
    </>
  );
}
