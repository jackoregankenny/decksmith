import { Layers, Plus, Zap } from "lucide-react";
import { Glyph } from "./icons";
import type { Page } from "./model";
import type { Binding } from "./gestures";

export function ControlLabel({
  name,
  action,
  mapping,
  pages,
}: {
  name: string;
  action: string;
  mapping?: Binding;
  pages: Page[];
}) {
  const key =
    mapping && pages.find((p) => p.id === mapping.page)?.keys[mapping.index];
  return (
    <>
      <small>{name}</small>
      {!mapping ? (
        <Plus size={18} />
      ) : mapping.gesture === "layer" ? (
        <Layers size={18} />
      ) : key && key.icon !== "None" ? (
        <Glyph name={key.icon} size={18} />
      ) : (
        <Zap size={18} />
      )}
      <strong>{action}</strong>
    </>
  );
}
