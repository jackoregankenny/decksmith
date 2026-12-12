import { useLayoutEffect, useRef } from "react";
import { Layers, Piano, Plus } from "lucide-react";
import { Glyph } from "./icons";
import { empty, type Face } from "./model";
import {
  drawReading,
  useReading,
  type Reading,
  type Snapshot,
} from "./Widgets";
import "./deck.css";
import "./widgets.css";

const size = 72;
const scale = 3;
const family = '"Inter Variable", "Segoe UI", sans-serif';

// Keep deep custom colors legible on an unlit screen.
function accent(hex: string) {
  const rgb = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  const lift = Math.max(0, 167 - Math.max(...rgb));
  return "rgb(" + rgb.map((c) => c + lift).join(",") + ")";
}

function decode(src: string) {
  // WebView2 can defer decode() until a visible paint. A tray-only editor
  // still needs pixels for the deck, so load the image and draw it directly.
  return new Promise<HTMLImageElement>((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = src;
  });
}

async function artwork(
  svg: SVGSVGElement | null,
  tint: string,
  image?: string | null,
) {
  // System icons are PNGs provided by the host. Never load remote artwork.
  if (image?.startsWith("data:image/png;base64,")) {
    const icon = await decode(image).catch(() => null);
    if (icon) return icon;
  }
  if (!svg) return null;
  const copy = svg.cloneNode(true) as SVGSVGElement;
  copy.setAttribute("color", tint);
  const source = new XMLSerializer().serializeToString(copy);
  return decode(
    "data:image/svg+xml;charset=utf-8," + encodeURIComponent(source),
  ).catch(() => null);
}

// Prefer whole words on two balanced lines. If a filename has no spaces,
// split at a grapheme boundary so emoji and combining marks stay intact.
function lines(ctx: CanvasRenderingContext2D, text: string) {
  if (!text) return [];
  if (text.includes("\n")) return text.split("\n", 2);
  const width = (s: string) => ctx.measureText(s).width;
  if (width(text) <= 67) return [text];
  let best = [text],
    score = Infinity;
  const segments = new Intl.Segmenter();
  for (const { index } of segments.segment(text)) {
    if (!index) continue;
    const left = text.slice(0, index).trimEnd();
    const right = text.slice(index).trimStart();
    const midWord = left.length + right.length === text.length;
    const cost = Math.max(width(left), width(right)) + (midWord ? 12 : 0);
    if (cost < score) {
      best = [left, right];
      score = cost;
    }
  }
  return best;
}

// The HiDPI preview is the master image. All geometry uses native LCD units.
function draw(
  canvas: HTMLCanvasElement,
  label: string,
  tint: string,
  icon: HTMLImageElement | null,
  reading?: Reading,
) {
  const ctx = canvas.getContext("2d", { alpha: false })!;
  ctx.setTransform(scale, 0, 0, scale, 0, 0);
  ctx.fillStyle = "#040507";
  ctx.fillRect(0, 0, size, size);
  if (!label && !icon && !reading) return;
  const wash = ctx.createRadialGradient(36, 21, 1, 36, 22, 56);
  wash.addColorStop(0, tint);
  wash.addColorStop(1, "#13151c");
  ctx.globalAlpha = 0.16;
  ctx.fillStyle = wash;
  ctx.fillRect(0, 0, size, size);
  ctx.globalAlpha = 1;
  if (reading) return drawReading(ctx, reading, label.trim(), tint, family);
  ctx.font = "600 10.5px " + family;
  const rows = lines(ctx, label.trim());
  if (icon) {
    const side = [44, 32, 28][rows.length];
    const top = [14, 10, 7][rows.length];
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(icon, (size - side) / 2, top, side, side);
  }
  ctx.fillStyle = icon ? "#f8f9fc" : tint;
  if (!icon) ctx.font = "650 14px " + family;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  const middle = icon ? (rows.length === 2 ? 51 : 55) : 36;
  const spacing = icon ? 12 : 16;
  rows.forEach((line, i) =>
    ctx.fillText(line, 36, middle + (i - (rows.length - 1) / 2) * spacing, 63),
  );
}

function hardwareFrame(canvas: HTMLCanvasElement) {
  const lcd = document.createElement("canvas");
  lcd.width = lcd.height = size;
  const ctx = lcd.getContext("2d")!;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(canvas, 0, 0, size, size);
  const bytes = ctx.getImageData(0, 0, size, size).data;
  return btoa(String.fromCharCode(...bytes));
}

type Props = {
  face: Face;
  image?: string | null;
  snapshot?: Snapshot;
  onFrame?: (rgba: string) => void;
};

export function Display({ face, image, onFrame, snapshot }: Props) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const glyph = useRef<HTMLSpanElement>(null);
  const receiver = useRef(onFrame);
  const connected = !!onFrame;
  useLayoutEffect(() => {
    receiver.current = onFrame;
  });
  const { label, color, icon } = face;
  const reading = useReading(face.widget, snapshot, face.channel);
  const full = face.useArtwork ? face.artwork : undefined;
  // Changes to other meters should not redraw or transmit this key.
  useLayoutEffect(() => {
    let stale = false;
    const tint = accent(color);
    const source = glyph.current?.querySelector("svg") ?? null;
    const font =
      full && !reading
        ? null
        : document.fonts
            .load("600 10.5px " + family, label || "A")
            .catch(() => null);
    Promise.all([
      reading ? null : artwork(source, tint, full ?? image),
      font,
    ]).then(([art]) => {
      const screen = canvas.current;
      if (stale || !screen) return;
      if (full && art && !reading) {
        const ctx = screen.getContext("2d", { alpha: false })!;
        ctx.setTransform(scale, 0, 0, scale, 0, 0);
        ctx.fillStyle = "black";
        ctx.fillRect(0, 0, size, size);
        ctx.drawImage(art, 0, 0, size, size);
      } else draw(screen, label, tint, art, reading);
      receiver.current?.(hardwareFrame(screen));
    });
    return () => {
      stale = true;
    };
  }, [
    label,
    color,
    icon,
    image,
    full,
    connected,
    reading?.caption,
    reading?.value,
    reading?.gauge,
    reading?.muted,
    reading?.detail,
  ]);

  return (
    <>
      <canvas
        ref={canvas}
        className="screen"
        width={size * scale}
        height={size * scale}
      >
        {reading
          ? [label || reading.caption, reading.value, reading.detail]
              .filter(Boolean)
              .join(" ")
          : label}
      </canvas>
      <span hidden ref={glyph}>
        <Glyph name={icon} size={size * scale} />
      </span>
      {empty(face) && !image && !reading && <Plus className="empty-mark" />}
      {face.midi ? (
        <Piano className="badge" />
      ) : (
        face.steps.length > 1 && <Layers className="badge" />
      )}
    </>
  );
}
