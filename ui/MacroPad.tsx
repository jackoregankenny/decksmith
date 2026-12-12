import { useEffect, useRef, useState } from "react";
import { RotateCcw, RotateCw } from "lucide-react";
import { KEY_TYPE } from "./assignment";
import type { Page } from "./model";
import type { Controls, Mapping } from "./useControls";
import "./macropad.css";
import { ControlLabel } from "./ControlLabel";

const positions = ["key1", "key2", "key3", "click", "left", "right"] as const;
type Position = (typeof positions)[number];

function labelFor(
  mapping: Mapping | undefined,
  pages: Page[],
  fallback: string,
) {
  if (!mapping) return fallback;
  const page = pages.find((p) => p.id === mapping.page);
  if (!page) return "Missing page";
  if (mapping.gesture === "layer") return "Hold · " + page.name;
  return page.keys[mapping.index]?.label || "Key " + (mapping.index + 1);
}

export function MacroPad({ c, pages }: { c: Controls; pages: Page[] }) {
  const controls = Array.from(c.controls);
  const [over, hover] = useState("");
  const [angle, rotate] = useState(0);
  const [pulse, flash] = useState("");
  const clearPulse = useRef(0);
  const wheelAt = useRef(-Infinity);
  const left = controls[4]?.[0],
    right = controls[5]?.[0];
  const leftDown = c.pressed(left),
    rightDown = c.pressed(right);

  // Physical edges and held simulator buttons advance the same indicator.
  useEffect(() => {
    if (leftDown) rotate((a) => a - 24);
  }, [leftDown]);
  useEffect(() => {
    if (rightDown) rotate((a) => a + 24);
  }, [rightDown]);
  useEffect(() => () => window.clearTimeout(clearPulse.current), []);

  // Wheel detents have no hold duration. Both edges can land in the same
  // React update, so briefly illuminate their control independently.
  function tap(id: string) {
    if (c.pressed(id)) return;
    c.edge(id, true);
    c.edge(id, false);
    if (id === left || id === right)
      rotate((a) => a + (id === left ? -24 : 24));
    flash(id);
    window.clearTimeout(clearPulse.current);
    clearPulse.current = window.setTimeout(() => flash(""), 115);
  }

  useEffect(() => {
    if (c.source !== "macropad") return;
    const key = (e: KeyboardEvent) => {
      const index = ["KeyZ", "KeyX", "KeyC"].indexOf(e.code);
      if (index === -1 || e.repeat) return;
      if (
        e.type === "keydown" &&
        (e.ctrlKey ||
          e.metaKey ||
          e.altKey ||
          e.shiftKey ||
          document.querySelector("dialog[open]") ||
          (e.target instanceof HTMLElement &&
            e.target.closest("input,textarea,select,[contenteditable]")))
      )
        return;
      if (controls[index]) c.edge(controls[index][0], e.type === "keydown");
    };
    window.addEventListener("keydown", key);
    window.addEventListener("keyup", key);
    return () => {
      window.removeEventListener("keydown", key);
      window.removeEventListener("keyup", key);
    };
  }, [c, controls]);

  function button(position: Position) {
    const index = positions.indexOf(position);
    const item = controls[index];
    if (!item) return null;
    const [id, name] = item;
    const mapping = c.rows.find((b) => b.control === id || b.other === id);
    const dial = position === "click";
    const turn = position === "left" || position === "right";
    const title = labelFor(mapping, pages, c.illustrated ? name : "Unassigned");
    const legend = over === id ? "Link key" : title;
    const Icon = position === "left" ? RotateCcw : RotateCw;
    return (
      <button
        key={id}
        data-pad={position}
        className={
          (dial ? "padDial" : turn ? "padTurn" : "padKey") +
          (over === id ? " linking" : "")
        }
        aria-label={name + " · " + title}
        aria-pressed={c.pressed(id) || pulse === id}
        title={
          name +
          " · " +
          title +
          (dial ? " · Scroll or use arrow keys to turn" : "") +
          " · Preview only"
        }
        onPointerDown={(e) => {
          if (e.button !== 0) return;
          e.preventDefault();
          if (e.isTrusted) e.currentTarget.setPointerCapture(e.pointerId);
          c.edge(id, true);
        }}
        onPointerUp={() => c.edge(id, false)}
        onLostPointerCapture={() => c.edge(id, false)}
        onPointerCancel={() => c.edge(id, false)}
        onBlur={() => c.edge(id, false)}
        onClick={(e) => {
          if (e.detail === 0) tap(id);
        }}
        onContextMenu={(e) => e.preventDefault()}
        onKeyDown={(e) => {
          if (e.key === " " || e.key === "Enter") {
            e.preventDefault();
            if (!e.repeat) c.edge(id, true);
          } else if (
            dial &&
            ["ArrowLeft", "ArrowRight", "ArrowDown", "ArrowUp"].includes(e.key)
          ) {
            e.preventDefault();
            tap(e.key === "ArrowLeft" || e.key === "ArrowDown" ? left : right);
          }
        }}
        onKeyUp={(e) => {
          if (e.key === " " || e.key === "Enter") {
            e.preventDefault();
            c.edge(id, false);
          }
        }}
        onWheel={
          dial
            ? (e) => {
                const delta =
                  Math.abs(e.deltaX) > Math.abs(e.deltaY)
                    ? e.deltaX
                    : -e.deltaY;
                if (!delta || e.ctrlKey || e.timeStamp - wheelAt.current < 40)
                  return;
                wheelAt.current = e.timeStamp;
                tap(delta > 0 ? right : left);
              }
            : undefined
        }
        onDragOver={(e) => {
          if (
            c.setup ||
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
          if (c.setup || c.draft || c.locked || !/^([0-9]|1[0-4])$/.test(value))
            return;
          c.edit({
            id: crypto.randomUUID(),
            device: c.source,
            deviceName: c.info?.name,
            control: id,
            name,
            ...mapping,
            gesture:
              !mapping || mapping.gesture === "layer"
                ? "press"
                : mapping.gesture,
            page: c.page.id,
            index: +value,
          });
        }}
      >
        {!c.illustrated ? (
          <ControlLabel
            name={name}
            action={legend}
            mapping={mapping}
            pages={pages}
          />
        ) : (
          <>
            {dial ? (
              <i style={{ transform: "rotate(" + angle + "deg)" }} />
            ) : turn ? (
              <Icon size={16} />
            ) : (
              <b>
                {c.source === "macropad" ? "ZXC"[index] : "0" + (index + 1)}
                <i />
              </b>
            )}
            <span>{legend}</span>
          </>
        )}
      </button>
    );
  }

  return (
    <div className="shelf padShelf">
      <div
        className={c.illustrated ? "macroPad" : "controlStrip"}
        role="group"
        aria-label="Macropad simulator"
      >
        {button("key1")}
        {button("key2")}
        {button("key3")}
        {c.illustrated ? (
          <div className="padEncoder">
            {button("left")}
            {button("click")}
            {button("right")}
          </div>
        ) : (
          <>
            {button("click")}
            {button("left")}
            {button("right")}
          </>
        )}
      </div>
    </div>
  );
}
