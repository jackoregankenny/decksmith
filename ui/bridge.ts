import type { Accessories, Snapshot } from "./Widgets";
import type { Input, LocalTarget } from "./model";
export type ShelfItem = {
  id: string;
  name: string;
  icon: string | null;
  source: "pinned" | "running";
};
export type ControllerInfo = {
  id: string;
  name: string;
  kind: string;
  detail: string;
};
export type Status = {
  controller?: ControllerInfo | null;
  deck: boolean;
  midi: string | null;
  armed: boolean;
  error?: string;
};
export type DetectedMouse = {
  id: string;
  name: string;
  vendor: string;
  transport: string;
};
export type DetectedDeck = {
  id: string;
  name: string;
  vendor: string;
  family: string;
  columns: number;
  rows: number;
  keyCount: number;
  keyPixels: number;
  dialCount?: number;
  sideButtonCount?: number;
  hasInfoStrip?: boolean;
  simulated?: boolean;
};
export type DeskPresence = {
  hasDeck: boolean;
  mice: DetectedMouse[];
  keyboards: string[];
  bluetooth: { name: string; battery: number }[];
  decks?: DetectedDeck[];
};
export type Message =
  | ({
      type: "accessories";
      device: keyof Accessories;
      activeMouseId?: string | null;
      error?: string;
      completed: boolean;
    } & Accessories)
  | { type: "desk"; desk: DeskPresence }
  | { type: "devicesChanged" }
  | { type: "snapshot"; data: Snapshot }
  | { type: "controllers"; items: ControllerInfo[] }
  | {
      type: "edge";
      device: string;
      control: string;
      name: string;
      down: boolean;
      ticket: string | null;
      learn: boolean;
    }
  | ({ type: "status" } & Status)
  | { type: "shelf"; items: ShelfItem[]; error?: string }
  | {
      type: "targets";
      items: LocalTarget[];
      request?: string;
      errors: string[];
    }
  | { type: "ports"; ports: string[] }
  | { type: "input"; signal: Input; ticket: string | null }
  | { type: "page"; id: string }
  | { type: "load"; data: string | null; smoke: boolean; scenario?: string | null }
  | { type: "storageError"; error: string }
  | { type: "saved" | "captured" };
type Listener = (event: MessageEvent<Message>) => void;
type Webview = {
  postMessageWithAdditionalObjects: (msg: object, files: File[]) => void;
  postMessage: (msg: object) => void;
  addEventListener: (s: string, l: Listener) => void | (() => void);
  removeEventListener: (s: string, l: Listener) => void;
};
export const mac = (window as Window & { decksmithMac?: Webview }).decksmithMac;
export const host =
  mac ??
  (window as Window & { chrome?: { webview?: Webview } }).chrome?.webview;
export function send(type: string, data: object = {}) {
  host?.postMessage({ type, ...data });
}
export function listen(cb: (m: Message) => void) {
  const listener: Listener = (e) => cb(e.data);
  const stop = host?.addEventListener("message", listener);
  if (typeof stop === "function") return stop;
  return () => host?.removeEventListener("message", listener);
}
