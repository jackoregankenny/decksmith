import {
  empty,
  palette,
  validStep,
  type Face,
  type LocalTarget,
  type Page,
  type Step,
} from "./model";

export const KEY_TYPE = "application/x-decksmith-key";
export const APP_TYPE = "application/x-decksmith-app";

export function labelFor(name: string) {
  const trimmed = name.trim();
  // Avoid splitting UTF-16 pairs when saving a long filename.
  return trimmed.length <= 18
    ? trimmed
    : trimmed.slice(0, 17).replace(/[\ud800-\udbff]$/, "") + "…";
}
export function localFace(item: LocalTarget, name = item.name): Face {
  const [icon, color] = (
    {
      app: ["PanelsTopLeft", 0],
      file: ["Files", 1],
      folder: ["Folder", 4],
    } as const
  )[item.kind];
  return {
    icon,
    label: labelFor(name),
    color: palette[color],
    targetId: item.id,
    steps: [{ kind: "local", value: item.id }],
  };
}
export function linkFace(text: string): Face | undefined {
  const raw = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find((line) => line && !line.startsWith("#"));
  if (!raw || raw.length > 1024) return;
  const step: Step = { kind: "url", value: raw };
  if (!validStep(step, [])) return;
  const host = new URL(raw).hostname.replace(/^www\./i, "");
  return {
    label: labelFor(host),
    icon: "Globe",
    color: palette[5],
    steps: [step],
  };
}
// Always honor the explicit drop slot first. Extra items wrap once and
// only fill empty keys. The caller confirms replacement of the first slot.
export function place(
  page: Page,
  index: number,
  faces: Face[],
  onlyEmpty = false,
) {
  const slots = page.keys
    .map((_, i) => (index + i) % page.keys.length)
    .filter((i) => (i === index && !onlyEmpty) || empty(page.keys[i]))
    .slice(0, faces.length);
  const keys = page.keys.slice();
  slots.forEach((slot, i) => {
    keys[slot] = faces[i];
  });
  return {
    page: { ...page, keys },
    slots,
    skipped: faces.length - slots.length,
  };
}
export function setLocalStep(face: Face, index: number, target: Face): Face {
  const steps = face.steps.slice();
  steps[index] = target.steps[0];
  return {
    ...(index === 0 && (!face.label || face.targetId)
      ? { ...target, midi: face.midi }
      : face),
    steps,
  };
}
