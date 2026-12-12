import type { Config } from "./model";
export type Binding = NonNullable<Config["bindings"]>[number];
export type Gesture = Binding["gesture"];

export const DOUBLE_MS = 280;
export const HOLD_MS = 500;
const TICKET_MS = 1500;

function uses(binding: Binding, control: string) {
  return (
    binding.control === control ||
    (binding.gesture === "chord" && binding.other === control)
  );
}

function immediate(gesture: Gesture) {
  return gesture === "press" || gesture === "release";
}

export function isWheel(id?: string) {
  return id?.startsWith("wheel-") ?? false;
}

// Don't make a simple press wait for a potential chord or long hold. Pick
// either immediate edges or timed gestures for a control, never both.
export function conflict(
  candidate: Binding,
  bindings: Binding[],
): string | null {
  const { device, control, gesture, other } = candidate;
  if (!device || !control) return "Choose a controller and a control.";
  if (isWheel(other) || (isWheel(control) && gesture !== "press"))
    return "Wheel steps only support Press. Choose a button for other gestures.";
  if (gesture === "chord" && (!other || other === control))
    return "Choose two different controls for a chord.";

  for (const b of bindings) {
    if (b.id === candidate.id || b.device !== device) continue;
    if (!uses(b, control) && !(gesture === "chord" && other && uses(b, other)))
      continue;
    if (gesture === "chord" || b.gesture === "chord")
      return "Both controls in a chord must be free of other mappings.";
    if (gesture === "layer" || b.gesture === "layer")
      return "A page layer needs a control of its own.";
    if (gesture === b.gesture) return "This gesture is already mapped.";
    if (immediate(gesture) !== immediate(b.gesture))
      return "Use press and release together, or combine tap, double tap and hold.";
  }
  return null;
}

type Ticket = string | null | undefined;
type Timeout = ReturnType<typeof setTimeout>;
type Down = {
  bindings: Binding[];
  at: number;
  held: boolean;
  timer?: Timeout;
};
type Pending = {
  at: number;
  timer: Timeout;
  finish: () => void;
};

// Device identifiers are opaque. Avoid ambiguous joins when hardware paths
// and control codes happen to contain the same delimiter.
const key = (device: string, control: string) =>
  JSON.stringify([device, control]);

export class Gestures {
  private readonly down = new Map<string, Down>();
  private readonly pending = new Map<string, Pending>();
  private readonly layers = new Map<string, string>();
  private readonly fire: (binding: Binding, ticket?: string | null) => void;
  private readonly layer: (page: string | null) => void;

  constructor(
    fire: (binding: Binding, ticket?: string | null) => void,
    layer: (page: string | null) => void,
  ) {
    this.fire = fire;
    this.layer = layer;
  }

  // The native session is authoritative for live tickets. Route at most one
  // action per edge and drop delayed callbacks if the event loop was suspended.
  edge(
    device: string,
    control: string,
    down: boolean,
    bindings: Binding[],
    ticket?: string | null,
  ): void {
    const id = key(device, control);
    const active = this.down.get(id);
    if (!down) {
      if (!active) return;
      this.down.delete(id);
      clearTimeout(active.timer);
      if (this.layers.has(id)) {
        const top = Array.from(this.layers.keys()).at(-1);
        this.layers.delete(id);
        if (id === top)
          this.layer(Array.from(this.layers.values()).at(-1) ?? null);
      } else if (!active.held) {
        this.release(id, active, ticket);
      }
      return;
    }

    if (active) return; // keyboard auto-repeat or duplicate HID report
    const matches = bindings.filter(
      (b) => b.device === device && uses(b, control),
    );
    if (!matches.length || matches.some((b) => conflict(b, bindings))) return;
    // Windows reports one pulse per wheel step. There is no release to wait for.
    if (isWheel(control)) return this.fire(matches[0], ticket);
    const state: Down = {
      bindings: matches,
      at: performance.now(),
      held: false,
    };
    this.down.set(id, state);

    const first = matches[0];
    if (first.gesture === "layer") {
      this.layers.set(id, first.page);
      this.layer(first.page);
    } else if (first.gesture === "chord") {
      const partner = control === first.control ? first.other! : first.control;
      const other = this.down.get(key(device, partner));
      if (other?.bindings[0].id === first.id) this.fire(first, ticket);
    } else {
      const press = matches.find((b) => b.gesture === "press");
      if (press) this.fire(press, ticket);
      const hold = matches.find((b) => b.gesture === "hold");
      if (hold) {
        state.timer = setTimeout(() => {
          if (this.down.get(id) !== state) return;
          state.held = true;
          if (performance.now() - state.at < TICKET_MS) this.fire(hold, ticket);
        }, HOLD_MS);
      }
    }
  }

  private release(id: string, state: Down, ticket: Ticket) {
    const find = (gesture: Gesture) =>
      state.bindings.find((b) => b.gesture === gesture);
    const release = find("release");
    if (release) return this.fire(release, ticket);

    const now = performance.now();
    if (now - state.at >= HOLD_MS) {
      // The release may reach us before the queued hold timer.
      const hold = find("hold");
      if (hold && now - state.at < TICKET_MS) this.fire(hold, ticket);
      return;
    }
    const tap = find("tap");
    const double = find("double");
    if (!double) {
      if (tap) this.fire(tap, ticket);
      return;
    }
    const previous = this.pending.get(id);
    if (previous) {
      clearTimeout(previous.timer);
      if (now - previous.at < DOUBLE_MS) {
        this.pending.delete(id);
        this.fire(double, ticket);
        return;
      }
      previous.finish();
    }

    const finish = () => {
      if (this.pending.get(id)?.finish !== finish) return;
      this.pending.delete(id);
      if (tap && performance.now() - now < TICKET_MS) this.fire(tap, ticket);
    };
    this.pending.set(id, {
      at: now,
      finish,
      timer: setTimeout(finish, DOUBLE_MS),
    });
  }

  reset(): void {
    for (const state of this.down.values()) clearTimeout(state.timer);
    for (const tap of this.pending.values()) clearTimeout(tap.timer);
    this.down.clear();
    this.pending.clear();
    if (this.layers.size) {
      this.layers.clear();
      this.layer(null);
    }
  }
}
