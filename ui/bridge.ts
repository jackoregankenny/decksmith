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
export type RuntimeInfo = {
  daemonVersion: string;
  activeSlot: string;
  uiVersion: string;
  catalogVersion: string;
  uiDir?: string;
  devicesDir?: string;
  catalogCounts?: {
    razer: number;
    mirajazz: number;
    ulanzi: number;
    macropads: number;
  };
  uptimeSecs?: number;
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
  | { type: "mouseButtonEdge"; cid: number; down: boolean }
  | { type: "runtime"; runtime: RuntimeInfo }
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
  | { type: "deskProfile"; id: string }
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
export type RustDaemonBridge = {
  request: (cmd: { cmd: string; [key: string]: unknown }) => void;
  postMessage?: (msg: object) => void;
  addEventListener?: (type: string, listener: Listener) => void | (() => void);
  removeEventListener?: (type: string, listener: Listener) => void;
};
type DaemonWindow = Window & {
  decksmithMac?: Webview;
  decksmithDaemon?: RustDaemonBridge;
  ipc?: { postMessage: (msg: string) => void };
  __decksmithListeners?: Listener[];
  __decksmithReceive?: (msg: Message) => void;
  __DECKSMITH_DAEMON_DESK__?: Partial<DeskPresence>;
  __DECKSMITH_DAEMON_RUNTIME__?: RuntimeInfo;
  chrome?: { webview?: Webview };
};
const win = window as DaemonWindow;

function createDaemonWebview(daemon: RustDaemonBridge): Webview {
  const fallbackWrappers = new Map<Listener, EventListener>();
  const post = (msg: object) => {
    if (typeof daemon.postMessage === "function") {
      daemon.postMessage(msg);
    } else if (typeof win.ipc?.postMessage === "function") {
      win.ipc.postMessage(JSON.stringify(msg));
    } else {
      daemon.request(msg as { cmd: string; [key: string]: unknown });
    }
  };
  return {
    postMessage: post,
    postMessageWithAdditionalObjects: (msg) => post(msg),
    addEventListener: (type, listener) => {
      if (type !== "message") return () => {};
      if (typeof daemon.addEventListener === "function") {
        return daemon.addEventListener(type, listener);
      }
      const wrapped: EventListener = (event) => {
        listener(event as MessageEvent<Message>);
      };
      fallbackWrappers.set(listener, wrapped);
      win.addEventListener("message", wrapped);
      return () => {
        fallbackWrappers.delete(listener);
        win.removeEventListener("message", wrapped);
      };
    },
    removeEventListener: (type, listener) => {
      if (type !== "message") return;
      if (typeof daemon.removeEventListener === "function") {
        daemon.removeEventListener(type, listener);
        return;
      }
      const wrapped = fallbackWrappers.get(listener);
      if (wrapped) {
        fallbackWrappers.delete(listener);
        win.removeEventListener("message", wrapped);
      }
    },
  };
}

export const mac = win.decksmithMac;
export const rustDaemon = win.decksmithDaemon;
const daemonWebview = rustDaemon ? createDaemonWebview(rustDaemon) : undefined;
export const host = mac ?? daemonWebview ?? win.chrome?.webview;
export const hasHost = Boolean(host || rustDaemon);
export const initialDaemonDesk: DeskPresence | null =
  win.__DECKSMITH_DAEMON_DESK__
    ? {
        hasDeck: Boolean(win.__DECKSMITH_DAEMON_DESK__.hasDeck),
        mice: win.__DECKSMITH_DAEMON_DESK__.mice ?? [],
        keyboards: win.__DECKSMITH_DAEMON_DESK__.keyboards ?? [],
        bluetooth: win.__DECKSMITH_DAEMON_DESK__.bluetooth ?? [],
        decks: win.__DECKSMITH_DAEMON_DESK__.decks ?? [],
      }
    : null;
export const initialDaemonRuntime: RuntimeInfo | null =
  win.__DECKSMITH_DAEMON_RUNTIME__ ?? null;
export function send(type: string, data: object = {}) {
  host?.postMessage({ type, ...data });
}
export function listen(cb: (m: Message) => void) {
  const listener: Listener = (e) => cb(e.data);
  const stop = host?.addEventListener("message", listener);
  if (typeof stop === "function") return stop;
  return () => host?.removeEventListener("message", listener);
}
