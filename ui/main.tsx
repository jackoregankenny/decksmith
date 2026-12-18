import { createRoot } from "react-dom/client";
import { DeviceTabs, useAccessories } from "./Accessories";
import { MouseWorkspace, shortMouseName } from "./MouseWorkspace";
import { LightsWorkspace } from "./LightsWorkspace";
import { DeskWorkspace } from "./DeskWorkspace";
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  Activity,
  ArrowRight,
  Check,
  ChevronDown,
  ChevronUp,
  CircleAlert,
  Grid2X2,
  Copy,
  Download,
  Ellipsis,
  Keyboard,
  LayoutGrid,
  SlidersHorizontal,
  Lightbulb,
  Moon,
  Mouse,
  PenLine,
  Footprints,
  AppWindow,
  Piano,
  Play,
  Plug,
  Plus,
  RefreshCw,
  Sun,
  Trash2,
  Upload,
  X,
  Zap,
} from "lucide-react";
import {
  configSchema,
  defaultDeskProfiles,
  empty,
  importLayout,
  midiId,
  newPage,
  plan,
  route,
  starter,
  moveKey,
  blank,
  type Config,
  type DeskProfile,
  type Input,
  type Face,
  type Page,
  type Midi,
} from "./model";
import {
  mac,
  host,
  rustDaemon,
  initialDaemonDesk,
  initialDaemonRuntime,
  listen,
  send,
  type Status,
  type Message,
  type RuntimeInfo,
} from "./bridge";
import { DeskOverviewStrip, EmptyDeckBanner } from "./DeskHome";
import { IconPicker } from "./icons";
import { Display } from "./Display";
import { useLibrary, canDrop } from "./useLibrary";
import { localFace, KEY_TYPE } from "./assignment";
import { Inspector } from "./Inspector";
import "@fontsource-variable/inter/index.css";
import "./style.css";
import "./workspaces.css";
import "./library.css";
import "./theme.css";
import {
  DeckHardwareShell,
  DeckModelSelector,
  getDeckModel,
  type DeckModelId,
} from "./DeckHardware";
import { createPageFromPreset, deckPresets } from "./presets";
import { Profiles, appDeskProfile } from "./Profiles";
import "./profiles.css";
import { useControls } from "./useControls";
import { Pedals, ControlPanel } from "./Controls";
import { MacroPad } from "./MacroPad";
import { withVirtualPad } from "./pad";

function Dialog({
  title,
  close,
  children,
}: {
  title: string;
  close: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    ref.current?.showModal();
  }, []);
  return (
    <dialog
      ref={ref}
      onCancel={close}
      onClick={(e) => {
        if (e.target === ref.current) close();
      }}
    >
      <div className="dialogBody">
        <div className="row">
          <h2>{title}</h2>
          <div className="spacer" />
          <button title="Close" onClick={close}>
            <X />
          </button>
        </div>
        {children}
      </div>
    </dialog>
  );
}
type WorkspaceView = "desk" | "deck" | "mouse" | "lights";
type Entry = { source: string; summary: string; time: string; live: boolean };
type Modal =
  | "profiles"
  | "devices"
  | "icons"
  | "new"
  | "manage"
  | "delete"
  | "clear"
  | "paste"
  | "arm"
  | null;
const labels = {
  profiles: "Automatic pages",
  devices: "Devices",
  icons: "Choose icon",
  new: "New page",
  manage: "Page settings",
  delete: "Delete page?",
  clear: "Clear this key?",
  paste: "Replace this key?",
  arm: "Enable live actions?",
};

function App({ initial, smoke }: { initial: Config; smoke: boolean }) {
  const [config, setConfig] = useState(initial);
  const [view, setView] = useState<WorkspaceView>(
    smoke || mac ? "deck" : "desk",
  );
  const [theme, setTheme] = useState<"light" | "dark">(() => {
    if (smoke) return "light";
    try {
      return localStorage.getItem("decksmith-theme") === "dark"
        ? "dark"
        : "light";
    } catch {
      return "light";
    }
  });
  useLayoutEffect(() => {
    document.documentElement.dataset.theme = theme;
    if (!smoke) {
      try {
        localStorage.setItem("decksmith-theme", theme);
      } catch {}
    }
  }, [theme, smoke]);
  const [deckModelId, setDeckModelId] = useState<DeckModelId>("elgato-mk2");
  const [pickedDeckModel, setPickedDeckModel] = useState(false);
  const [runtime, setRuntime] = useState<RuntimeInfo | null>(
    () => initialDaemonRuntime,
  );
  const [dialReadout, setDialReadout] = useState<string>("");
  const [activeMouseCid, setActiveMouseCid] = useState<number | null>(null);
  const autoMouseTried = useRef(false);
  const adaptedDesk = useRef(false);
  const lastAutoDeskApp = useRef<string | null>(null);
  const [saved, save] = useState("Saved locally");
  const [index, select] = useState(0);
  const [clipboard, copy] = useState<Face>();
  const [modal, open] = useState<Modal>(null);
  const [name, rename] = useState("");
  const [sim, simulate] = useState(false);
  const [pressed, press] = useState(-1);
  const [over, hover] = useState(-1);
  const [swapping, swapFrom] = useState(-1);
  const [log, logEvents] = useState<Entry[]>([]);
  const [detailed, detail] = useState(false);
  const [status, setStatus] = useState<Status>({
    deck: false,
    midi: null,
    armed: false,
  });
  const [ports, setPorts] = useState<string[]>([]);
  const [port, choose] = useState(0);
  const [learn, learning] = useState(false);
  const [notice, notify] = useState("");
  const levels = useRef(new Map<string, number>());
  const blink = useRef(0);
  const frames = useRef(new Set<number>());
  const { pages } = config;
  const deskProfiles = config.deskProfiles?.length
    ? config.deskProfiles
    : defaultDeskProfiles(pages);
  const c = useControls(config, status, (binding, ticket) => {
    const from = pages.find((p) => p.id === binding.page);
    if (from)
      trigger(
        { type: "key", index: binding.index },
        binding.name + " · " + binding.gesture,
        ticket,
        binding.followPage ? undefined : from,
      );
  });
  const accessories = useAccessories(c.snapshot);
  const page = c.page,
    active = page.id;
  function controls(on: boolean) {
    if (on) setView("deck");
    simulate(false);
    learning(false);
    lib.panel(false);
    c.toggle(on);
  }
  function openWorkspace(next: WorkspaceView) {
    setView(next);
    if (next !== "deck") {
      simulate(false);
      learning(false);
      lib.panel(false);
      c.toggle(false);
    }
    if (
      next === "mouse" &&
      !smoke &&
      !mac &&
      !accessories.data.mouse &&
      !accessories.feedback.mouse.pending &&
      !autoMouseTried.current
    ) {
      autoMouseTried.current = true;
      accessories.request("mouse", "connect");
    }
  }
  const face = page.keys[index];
  const lib = useLibrary({
    config,
    page,
    index,
    select,
    replace,
    notify,
    blocked: !!modal,
    armed: status.armed,
    showEditor: () => {
      c.toggle(false);
      simulate(false);
      learning(false);
    },
  });
  const { targets } = lib;
  function frame(i: number, data: string) {
    if (smoke) {
      if (data.length === 27648) frames.current.add(i);
      document.body.dataset.frames = String(frames.current.size);
    } else send("image", { index: i, pixels: data });
  }
  function change(next: Config) {
    setConfig(next);
    save("Saving…");
    send("save", { config: next });
  }
  function replace(next: Page) {
    change({
      ...config,
      pages: pages.map((p) => (p.id === next.id ? next : p)),
    });
  }
  function edit(patch: Partial<Face>) {
    if (
      face.useArtwork &&
      !("useArtwork" in patch) &&
      ["icon", "label", "color", "targetId"].some((k) => k in patch)
    )
      patch = { ...patch, useArtwork: false };
    replace({
      ...page,
      keys: page.keys.map((k, i) => (i === index ? { ...k, ...patch } : k)),
    });
  }
  function selectPage(id: string) {
    if (!pages.some((p) => p.id === id)) return;
    select(0);
    press(-1);
    change({ ...config, active: id });
  }
  function applyDeskProfile(profile: DeskProfile) {
    const nextPage =
      profile.pageId && pages.some((p) => p.id === profile.pageId)
        ? profile.pageId
        : config.active;
    if (nextPage !== config.active) {
      select(0);
      press(-1);
    }
    change({
      ...config,
      activeDeskProfile: profile.id,
      active: nextPage,
    });
    send("deskProfile", {
      id: profile.id,
      pageId: profile.pageId,
      mouseProfile: profile.mouseProfile,
      mouseDpi: profile.mouseDpi,
      light: profile.light,
    });
    if (rustDaemon && accessories.data.mouse && profile.mouseDpi != null) {
      accessories.request("mouse", "apply", String(profile.mouseDpi));
    }
    notify(`Switched to ${profile.name}`);
  }
  function add(p: Page) {
    const original = p.name;
    let suffix = 2;
    while (
      pages.some((other) => other.name.toLowerCase() === p.name.toLowerCase())
    ) {
      p = { ...p, name: original.slice(0, 20) + " " + suffix++ };
    }
    select(0);
    change({ ...config, active: p.id, pages: [...pages, p] });
    open(null);
  }
  function bind(m?: Midi) {
    const other = page.keys.findIndex(
      (k, i) => i !== index && m && k.midi && midiId(m) === midiId(k.midi),
    );
    if (other >= 0) {
      notify("Already assigned to key " + (other + 1));
      return;
    }
    edit({ midi: m });
  }
  function logEvent(source: string, summary: string, live = false) {
    const time = new Date().toLocaleTimeString("en-GB");
    logEvents((old) => [{ source, summary, time, live }, ...old.slice(0, 49)]);
  }
  function trigger(
    signal: Input,
    source: string,
    ticket?: string | null,
    from: Page = page,
  ) {
    lib.dismiss();
    const target = route(
      from,
      signal,
      source === "Test" ? new Map() : levels.current,
    );
    if (target < 0 || target >= 15) {
      if (source === "Test") logEvent(source, "Below CC threshold · no action");
      return;
    }
    const key = from.keys[target],
      result = plan(key, signal, pages, targets);
    const live = !!ticket && status.armed && result.valid;
    if (from.id === active) press(target);
    window.clearTimeout(blink.current);
    blink.current = window.setTimeout(() => press(-1), 240);
    logEvent(
      source + " · " + (key.label || "Key " + (target + 1)),
      result.summary,
      live,
    );
    if (!result.valid) return;
    if (live) send("execute", { ticket, steps: result.steps });
    else {
      const dest = result.steps.findLast((s) => s.kind === "page");
      if (dest) selectPage(dest.value);
    }
  }
  function test(i: number) {
    trigger({ type: "key", index: i }, "Test");
  }
  function message(m: Message) {
    switch (m.type) {
      case "input":
        if (learn && m.signal.type !== "key") {
          const { type, number, channel } = m.signal;
          bind({ type, number, channel });
          learning(false);
          return;
        }
        trigger(
          m.signal,
          m.signal.type === "key"
            ? "MK.2"
            : m.signal.type.toUpperCase() + " " + m.signal.number,
          m.ticket,
        );
        break;
      case "page":
        selectPage(m.id);
        break;
      case "deskProfile": {
        const match = deskProfiles.find((p) => p.id === m.id);
        const nextPage =
          match?.pageId && pages.some((p) => p.id === match.pageId)
            ? match.pageId
            : config.active;
        if (nextPage !== config.active) {
          select(0);
          press(-1);
        }
        if (config.activeDeskProfile !== m.id || nextPage !== config.active) {
          change({
            ...config,
            activeDeskProfile: m.id,
            active: nextPage,
          });
        }
        if (match) notify(`Switched to ${match.name}`);
        break;
      }
      case "ports":
        setPorts(m.ports);
        choose(0);
        break;
      case "status":
        setStatus(m);
        if (!m.midi) learning(false);
        if (m.error) {
          notify(m.error);
          logEvent("Device", m.error);
        }
        break;
      case "storageError":
        save("Save failed");
        notify(m.error);
        break;
      case "saved":
        save("Saved locally");
        break;
      case "runtime":
        setRuntime(m.runtime);
        break;
      case "mouseButtonEdge":
        setActiveMouseCid((cur) =>
          m.down ? m.cid : cur === m.cid ? null : cur,
        );
        break;
    }
  }
  const effectiveDesk = accessories.desk ?? initialDaemonDesk;
  const deckModel = getDeckModel(deckModelId);
  useLayoutEffect(() => listen(message));
  useEffect(() => {
    if (!smoke) send("ready");
  }, [smoke]);
  useEffect(() => {
    const desk = effectiveDesk;
    if (!desk || adaptedDesk.current) return;
    adaptedDesk.current = true;
    const firstDeck = desk.decks?.[0];
    if (firstDeck) {
      const fam = firstDeck.family.toLowerCase();
      if (fam === "ulanzi") setDeckModelId("ulanzi-d200x");
      else if (fam === "mirajazz")
        setDeckModelId(
          firstDeck.dialCount === 3
            ? "mirajazz-akp03"
            : firstDeck.dialCount === 4
              ? "mirajazz-n4"
              : "mirajazz-akp153",
        );
      else if (fam === "ch57x") setDeckModelId("ch57x-3k1n");
    } else if (
      !smoke &&
      !desk.hasDeck &&
      !status.deck &&
      desk.mice.length === 0
    ) {
      setDeckModelId("ulanzi-d200x");
    }
    if (!desk.hasDeck && !status.deck && desk.mice.length > 0) {
      setView("mouse");
    }
  }, [effectiveDesk, status.deck, smoke]);
  useEffect(() => {
    if (
      !smoke &&
      !mac &&
      (effectiveDesk?.mice.length ?? 0) > 0 &&
      !accessories.data.mouse &&
      !accessories.feedback.mouse.pending &&
      !autoMouseTried.current
    ) {
      autoMouseTried.current = true;
      accessories.request("mouse", "connect");
    }
  }, [
    smoke,
    effectiveDesk,
    accessories.data.mouse,
    accessories.feedback.mouse.pending,
  ]);
  const hasDeskProfileApps = deskProfiles.some((p) => Boolean(p.app));
  useEffect(() => {
    if (
      mac ||
      !config.followApps ||
      !hasDeskProfileApps ||
      config.profiles?.length
    )
      return;
    const channels = page.keys
      .filter((k) => k.widget === "status" && k.channel)
      .map((k) => k.channel!);
    const audio = page.keys.some(
      (k) => k.widget === "volume" || k.widget === "mic",
    );
    send("monitor", {
      enabled: true,
      audio,
      foreground: true,
      channels,
    });
  }, [config.followApps, hasDeskProfileApps, config.profiles?.length, page]);
  useEffect(() => {
    if (!config.followApps) {
      lastAutoDeskApp.current = null;
      return;
    }
    const currentApp = c.snapshot?.app ?? null;
    const normalized = currentApp?.toLowerCase() ?? null;
    if (!normalized || normalized === lastAutoDeskApp.current) return;
    const matched = appDeskProfile(config, deskProfiles, currentApp);
    lastAutoDeskApp.current = normalized;
    if (matched && config.activeDeskProfile !== matched.id) {
      applyDeskProfile(matched);
    }
  }, [
    config.followApps,
    c.snapshot?.app,
    deskProfiles,
    config.activeDeskProfile,
  ]);
  useEffect(() => {
    learning(false);
  }, [index, active, status.midi]);
  // A temporary page change must never retarget a pending edit or deletion.
  useLayoutEffect(() => {
    open((current) =>
      current &&
      ["clear", "paste", "icons", "manage", "delete"].includes(current)
        ? null
        : current,
    );
  }, [active, index]);
  useEffect(() => {
    levels.current.clear();
  }, [status.midi]);
  useEffect(() => {
    document
      .querySelector(".tabs [aria-pressed=true]")
      ?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [active]);
  useEffect(() => {
    if (notice) {
      const t = setTimeout(() => notify(""), 5000);
      return () => clearTimeout(t);
    }
  }, [notice]);
  useEffect(() => {
    const prevent = (event: DragEvent) => {
      event.preventDefault();
      if (event.type === "drop") hover(-1);
    };
    window.addEventListener("dragover", prevent);
    window.addEventListener("drop", prevent);
    return () => {
      window.removeEventListener("dragover", prevent);
      window.removeEventListener("drop", prevent);
    };
  }, []);
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (
        view !== "deck" ||
        modal ||
        lib.dialog ||
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLSelectElement ||
        (e.target instanceof HTMLButtonElement &&
          !e.target.hasAttribute("data-key"))
      )
        return;
      if (e.code === "Space") {
        e.preventDefault();
        if (!e.repeat) test(index);
      }
      if (!sim && e.key.startsWith("Arrow")) {
        e.preventDefault();
        const cols = deckModel.columns;
        const next =
          index +
          ({
            ArrowDown: cols,
            ArrowUp: -cols,
            ArrowLeft: -1,
            ArrowRight: 1,
          }[e.key] ?? 0);
        if (next >= 0 && next < deckModel.keyCount) {
          select(next);
          document
            .querySelector<HTMLButtonElement>('[data-key="' + next + '"]')
            ?.focus();
        }
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  });
  const connected = status.deck || status.midi || status.controller;
  const state = status.armed ? "Live" : connected ? "Preview" : "Simulator";
  function devices() {
    notify("");
    c.learn(null);
    open("devices");
    if (!mac) send("scan");
  }
  function paste() {
    if (clipboard)
      edit({
        widget: undefined,
        channel: undefined,
        artwork: undefined,
        useArtwork: undefined,
        targetId: undefined,
        ...clipboard,
        midi: undefined,
      });
    open(null);
  }
  const duplicate = pages.some(
    (p) =>
      p.name.toLowerCase() === name.trim().toLowerCase() &&
      (modal === "new" || p.id !== active),
  );
  const canAdd = pages.length < 20;
  const close = () => {
    open(null);
    notify("");
  };
  const detectedDeckFamilies = (effectiveDesk?.decks ?? []).map((d) =>
    d.family.toLowerCase(),
  );
  const noPhysicalDeck = effectiveDesk?.hasDeck === false && !status.deck;
  const activeDeckLabel =
    effectiveDesk?.decks?.[0]?.name ||
    (noPhysicalDeck
      ? pickedDeckModel
        ? deckModel.shortName
        : "Control Pad"
      : deckModelId !== "elgato-mk2"
        ? deckModel.shortName
        : "Control Pad");
  function selectDeckModel(nextId: DeckModelId, userPicked = true) {
    setDeckModelId(nextId);
    if (userPicked) setPickedDeckModel(true);
    setDialReadout("");
    const nextModel = getDeckModel(nextId);
    if (index >= nextModel.keyCount) select(0);
  }
  function reloadCatalogs() {
    if (host) send("reloadCatalogs");
    else if (rustDaemon) rustDaemon.request({ cmd: "reloadCatalogs" });
    notify("Device catalogs reloaded");
  }
  function rollbackOverlay() {
    if (host) send("rollbackOverlay");
    else if (rustDaemon) rustDaemon.request({ cmd: "rollbackOverlay" });
    notify("Rolling back runtime overlay…");
  }
  const deskTab = !mac && (
    <button
      key="desk"
      role="tab"
      data-ws="desk"
      aria-selected={view === "desk"}
      aria-pressed={view === "desk"}
      onClick={() => openWorkspace("desk")}
    >
      <LayoutGrid size={15} />
      Desk
    </button>
  );
  const deckTab = (
    <button
      key="deck"
      role="tab"
      data-ws="deck"
      aria-selected={view === "deck"}
      aria-pressed={view === "deck"}
      onClick={() => openWorkspace("deck")}
    >
      <Grid2X2 size={15} />
      <span className="wsCompact">Control Pad</span>
      <span>{activeDeckLabel}</span>
      {(status.deck || (effectiveDesk?.decks?.length ?? 0) > 0) && (
        <i className="wsDot" />
      )}
    </button>
  );
  const mouseTab = !mac && (
    <button
      key="mouse"
      role="tab"
      data-ws="mouse"
      aria-selected={view === "mouse"}
      aria-pressed={view === "mouse"}
      onClick={() => openWorkspace("mouse")}
    >
      <Mouse size={15} />
      <span className="wsCompact">Mouse</span>
      <span>
        {accessories.data.mouse?.name
          ? shortMouseName(accessories.data.mouse.name)
          : effectiveDesk && effectiveDesk.mice.length > 1
            ? `Mice (${effectiveDesk.mice.length})`
            : effectiveDesk?.mice[0]?.name
              ? shortMouseName(effectiveDesk.mice[0].name)
              : "Mouse"}
      </span>
      {accessories.data.mouse && (
        <i
          className={
            "wsDot" +
            (accessories.data.mouse.battery != null &&
            accessories.data.mouse.battery <= 15 &&
            !accessories.data.mouse.charging
              ? " warn"
              : "")
          }
        />
      )}
    </button>
  );
  const lightsTab = !mac &&
    (smoke || Boolean(accessories.data.light) || view === "lights") && (
      <button
        key="lights"
        role="tab"
        data-ws="lights"
        aria-selected={view === "lights"}
        aria-pressed={view === "lights"}
        onClick={() => openWorkspace("lights")}
      >
        <Lightbulb size={15} />
        <span className="wsCompact">Lights</span>
        <span>
          {accessories.data.light
            ? accessories.data.light.on
              ? `Light · ${accessories.data.light.brightness}%`
              : "Light · Off"
            : "Lights"}
        </span>
        {accessories.data.light?.on && <i className="wsDot" />}
      </button>
    );
  return (
    <>
      <header className="row">
        <div className="brand">
          <svg
            width="31"
            height="30"
            viewBox="0 0 32 30"
            fill="currentColor"
            aria-hidden
          >
            <path d="M0 10 9 1H32L23 10ZM0 20 8 12H31L23 20ZM0 30 8 22H31L23 30Z" />
          </svg>
          Decksmith
        </div>
        <span className="divider" aria-hidden />
        <div className="wsTabs row" role="tablist" aria-label="Devices">
          {deskTab}
          {mouseTab}
          {lightsTab}
          {deckTab}
        </div>
        <div className="spacer" />
        {view !== "desk" && deskProfiles.length > 0 && (
          <select
            className="wsProfileSelect"
            aria-label="Active Desk Profile"
            title="Switch Desk Profile"
            value={config.activeDeskProfile ?? deskProfiles[0]?.id ?? ""}
            onChange={(e) => {
              const target = deskProfiles.find((p) => p.id === e.target.value);
              if (target) applyDeskProfile(target);
            }}
          >
            {deskProfiles.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        )}
        <span className={"saved " + (saved === "Save failed" ? "error" : "")}>
          {saved === "Save failed" ? <CircleAlert /> : <Check />}
          {saved}
        </span>
        {!mac && view === "deck" && (
          <button
            title="Automatic pages"
            aria-label="Automatic pages"
            className={config.followApps ? "following" : ""}
            onClick={() => open("profiles")}
          >
            <AppWindow />
            <span className="autoLabel">Auto pages</span>
          </button>
        )}
        <button
          className="soft controllerToggle"
          aria-pressed={view === "deck" && c.visible}
          onClick={() => controls(view !== "deck" ? true : !c.visible)}
        >
          <SlidersHorizontal />
          Controllers
        </button>
        <button
          data-theme-toggle
          title={
            theme === "dark"
              ? "Switch to warm stone theme"
              : "Switch to obsidian dark theme"
          }
          aria-label={
            theme === "dark"
              ? "Switch to warm stone theme"
              : "Switch to obsidian dark theme"
          }
          onClick={() => setTheme((t) => (t === "dark" ? "light" : "dark"))}
        >
          {theme === "dark" ? <Sun size={16} /> : <Moon size={16} />}
        </button>
        <button className="soft deviceName" onClick={devices}>
          <Plug />
          Devices
          {(view === "deck" || connected || status.armed) && (
            <span className={"status " + (status.armed ? "live" : "")}>
              <i />
              {state}
            </span>
          )}
        </button>
      </header>
      <main className={view === "deck" ? "" : "wsHidden"}>
        <div className="workspace">
          <nav className="row">
            <h1>{page.name}</h1>
            {(c.overlay || c.auto) && (
              <span className="layerTag">{c.overlay ? "Held" : "Auto"}</span>
            )}
            {c.visible ? (
              <select
                className="pageJump"
                aria-label="Show page"
                disabled={!!c.overlay}
                value={active}
                onChange={(e) => selectPage(e.target.value)}
              >
                {pages.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            ) : (
              <>
                <button
                  title="Page settings"
                  onClick={() => {
                    rename(page.name);
                    open("manage");
                  }}
                >
                  <Ellipsis />
                </button>
              </>
            )}
            <div className="spacer" />
            {!c.visible && (
              <DeckModelSelector
                value={deckModelId}
                onChange={(nextId) => selectDeckModel(nextId, true)}
                detectedFamilies={detectedDeckFamilies}
              />
            )}
            <div className="mode row">
              <button aria-pressed={!sim} onClick={() => simulate(false)}>
                <PenLine />
                Edit
              </button>
              <button
                aria-pressed={sim}
                onClick={() => {
                  lib.panel(false);
                  simulate(true);
                }}
              >
                <Play />
                Simulate
              </button>
            </div>
          </nav>
          {noPhysicalDeck && !smoke && !c.visible && (
            <EmptyDeckBanner
              model={deckModel}
              onSelectModel={(nextId) => selectDeckModel(nextId, true)}
            />
          )}
          <div
            className="canvas"
            onDragLeave={(e) => {
              if (!e.currentTarget.contains(e.relatedTarget as Node | null))
                hover(-1);
            }}
          >
            <DeckHardwareShell
              model={deckModel}
              page={page}
              armed={status.armed}
              liveReadout={dialReadout}
              onDialTurn={(dial, delta, nextVal) => {
                const msg = `${dial.label} ${delta > 0 ? "+" : "−"} → ${nextVal}${dial.unit} (${dial.role})`;
                setDialReadout(`${dial.label} · ${nextVal}${dial.unit}`);
                logEvent(`${deckModel.shortName} · ${dial.label}`, msg);
              }}
              onDialPress={(dial, muted) => {
                const msg = muted
                  ? `${dial.label} pressed → Mute / Reset`
                  : `${dial.label} pressed → Active`;
                setDialReadout(`${dial.label} · ${muted ? "Muted" : "Active"}`);
                logEvent(`${deckModel.shortName} · ${dial.label}`, msg);
              }}
              onSideButton={(btn, idx) => {
                if (btn.id === "prev" || btn.id === "next") {
                  const curIdx = pages.findIndex((p) => p.id === active);
                  if (curIdx >= 0 && pages.length > 1) {
                    const nextIdx =
                      (curIdx + (btn.id === "next" ? 1 : -1) + pages.length) %
                      pages.length;
                    selectPage(pages[nextIdx].id);
                    const msg = `${btn.label} → Switched to ${pages[nextIdx].name}`;
                    setDialReadout(msg);
                    logEvent(`${deckModel.shortName} · ${btn.label}`, msg);
                    return;
                  }
                }
                const targetPage = pages[idx];
                if (targetPage) {
                  selectPage(targetPage.id);
                  const msg = `${btn.label} → Page ${targetPage.name}`;
                  setDialReadout(msg);
                  logEvent(`${deckModel.shortName} · ${btn.label}`, msg);
                } else {
                  const msg = `${btn.label} pressed (${btn.hint})`;
                  setDialReadout(msg);
                  logEvent(`${deckModel.shortName} · ${btn.label}`, msg);
                }
              }}
              renderKey={(i) => {
                const k = page.keys[i];
                return (
                  <button
                    data-key={i}
                    key={i}
                    aria-label={"Key " + (i + 1) + " " + k.label}
                    aria-pressed={
                      !sim &&
                      (c.visible
                        ? !!c.draft &&
                          c.draft.gesture !== "layer" &&
                          (c.draft.followPage || c.draft.page === active) &&
                          c.draft.index === i
                        : i === index)
                    }
                    draggable={
                      !sim &&
                      (!c.visible || (!c.locked && !c.draft && !c.setup))
                    }
                    className={
                      "key " +
                      (empty(k) ? "empty " : "") +
                      (pressed === i ? "flash " : "") +
                      (over === i ? "over" : "")
                    }
                    title={
                      empty(k)
                        ? "Add an app, file, folder or action"
                        : plan(k, { type: "key", index: i }, pages, targets)
                            .summary
                    }
                    onDragStart={(e) => {
                      e.dataTransfer.setData(KEY_TYPE, String(i));
                      e.dataTransfer.effectAllowed = "move";
                      swapFrom(i);
                    }}
                    onDragOver={(e) => {
                      if (!sim && !c.visible && canDrop(e)) {
                        e.preventDefault();
                        e.dataTransfer.dropEffect =
                          e.dataTransfer.types.includes(KEY_TYPE)
                            ? "move"
                            : "copy";
                        hover(i);
                      }
                    }}
                    onDragLeave={() => hover(-1)}
                    onDragEnd={() => {
                      hover(-1);
                      swapFrom(-1);
                    }}
                    onDrop={(e) => {
                      e.preventDefault();
                      hover(-1);
                      swapFrom(-1);
                      if (sim || c.visible) {
                        notify("Open the key editor to assign items.");
                        return;
                      }
                      const data = e.dataTransfer.getData(KEY_TYPE);
                      if (!data) {
                        lib.drop(e, i);
                        return;
                      }
                      if (/^(\d|1[0-4])$/.test(data)) {
                        change(moveKey(config, page, +data, i));
                        select(i);
                      }
                    }}
                    onClick={() => {
                      select(i);
                      if (sim) test(i);
                      else if (c.visible) {
                        if (c.draft && c.draft.gesture !== "layer")
                          c.edit({ ...c.draft, page: active, index: i });
                        else test(i);
                      } else if (empty(k)) lib.panel(true);
                      else lib.panel(false);
                    }}
                  >
                    <Display
                      face={k}
                      snapshot={accessories.data}
                      image={k.targetId ? targets[k.targetId]?.icon : null}
                      onFrame={
                        status.deck || smoke
                          ? (data) => frame(i, data)
                          : undefined
                      }
                    />
                    {over === i && swapping !== i && (
                      <>
                        {lib.dragged && (
                          <span className="dragPreview" aria-hidden>
                            <Display
                              face={localFace({
                                ...lib.dragged,
                                kind: "app",
                                path: "",
                              })}
                              image={lib.dragged.icon}
                            />
                          </span>
                        )}
                        <span className="dropHint">
                          {swapping >= 0
                            ? empty(k)
                              ? "Move"
                              : "Swap"
                            : empty(k)
                              ? "Add here"
                              : "Replace…"}
                        </span>
                      </>
                    )}
                  </button>
                );
              }}
            />
          </div>
          {c.visible ? (
            c.pad ? (
              <MacroPad c={c} pages={pages} />
            ) : (
              <Pedals c={c} pages={pages} />
            )
          ) : (
            <div className="shelf">
              <div
                className="tabs row"
                onWheel={(e) => {
                  e.currentTarget.scrollLeft += e.deltaY;
                }}
              >
                {pages.map((p) => (
                  <button
                    key={p.id}
                    aria-pressed={p.id === active}
                    onClick={() => selectPage(p.id)}
                    title={p.name}
                  >
                    <div
                      className="thumbnail"
                      style={{
                        gridTemplateColumns: `repeat(${deckModel.columns}, 1fr)`,
                      }}
                    >
                      {p.keys.slice(0, deckModel.keyCount).map((key, i) => (
                        <i
                          key={i}
                          style={{
                            color: empty(key) ? undefined : key.color,
                          }}
                        />
                      ))}
                    </div>
                    <span>{p.name}</span>
                  </button>
                ))}
                <button
                  className="newPage"
                  title="New page"
                  disabled={!canAdd}
                  onClick={() => {
                    rename("");
                    open("new");
                  }}
                >
                  <div>
                    <Plus />
                  </div>
                  <span>New page</span>
                </button>
              </div>
            </div>
          )}
          <section className={"activity " + (detailed ? "expanded" : "")}>
            <div className="row">
              <button
                onClick={() => detail(!detailed)}
                aria-expanded={detailed}
              >
                <Activity />
                Activity{detailed ? <ChevronDown /> : <ChevronUp />}
              </button>
              {lib.undo ||
                (!log.length ? (
                  <p>Drag an app, file, folder or link onto a key.</p>
                ) : null)}
              <div className="spacer" />
              {!!log.length && (
                <button onClick={() => logEvents([])}>Clear</button>
              )}
              {status.armed && (
                <small className="error">Physical inputs live</small>
              )}
            </div>
            <div className="entries" aria-live="polite">
              {lib.undo && !detailed
                ? null
                : !log.length
                  ? detailed && <p>Test a key to see what it does.</p>
                  : (detailed ? log : log.slice(0, 1)).map((item, i) => (
                      <div className="entry" key={i}>
                        <time>{item.time}</time>
                        <b>
                          {item.live ? "Live · " : ""}
                          {item.source}
                        </b>
                        <ArrowRight />
                        <span title={item.summary}>{item.summary}</span>
                      </div>
                    ))}
            </div>
          </section>
        </div>
        <aside>
          {c.visible ? (
            <ControlPanel
              c={c}
              config={config}
              change={change}
              index={index}
              close={() => controls(false)}
            />
          ) : (
            <>
              {lib.tabs}
              {lib.library || (
                <Inspector
                  targets={targets}
                  pick={(position) => lib.panel(true, position)}
                  key={active + "/" + index}
                  index={index}
                  face={face}
                  pages={pages}
                  update={edit}
                  openIcons={() => open("icons")}
                  copy={() => {
                    copy(face);
                    notify("Key copied without MIDI trigger");
                  }}
                  canPaste={!!clipboard}
                  paste={() => (empty(face) ? paste() : open("paste"))}
                  clear={() => open("clear")}
                  test={() => test(index)}
                  midiConnected={!!status.midi}
                  learn={learn}
                  toggleLearn={() => {
                    if (!learn && status.armed) {
                      send("arm", { enabled: false });
                      notify("Live actions disabled for MIDI learn");
                    }
                    learning(!learn);
                  }}
                  bind={bind}
                  testMidi={(value) =>
                    face.midi && trigger({ ...face.midi, value }, "Test")
                  }
                />
              )}
            </>
          )}
        </aside>
      </main>
      {view === "desk" && (
        <DeskWorkspace
          accessories={accessories}
          desk={effectiveDesk}
          runtime={runtime}
          activePage={page}
          pages={pages}
          targets={targets}
          mouseBindings={config.mouseBindings ?? []}
          activeMouseCid={activeMouseCid}
          onSelectPage={selectPage}
          onUpdateKey={(keyIndex, patch) =>
            replace({
              ...page,
              keys: page.keys.map((k, i) =>
                i === keyIndex ? { ...k, ...patch } : k,
              ),
            })
          }
          onSaveMouseBindings={(next) =>
            change({ ...config, mouseBindings: next })
          }
          deskProfiles={deskProfiles}
          activeDeskProfile={config.activeDeskProfile}
          followApps={Boolean(config.followApps)}
          onApplyDeskProfile={applyDeskProfile}
          onSaveDeskProfiles={(next) =>
            change({ ...config, deskProfiles: next })
          }
          onToggleFollowApps={(enabled) =>
            change({ ...config, followApps: enabled })
          }
          deckConnected={status.deck}
          deckModel={deckModel}
          onOpenWorkspace={openWorkspace}
          onOpenControllers={() => controls(true)}
          onOpenDevices={devices}
          onReloadCatalogs={reloadCatalogs}
          onRollbackOverlay={rollbackOverlay}
        />
      )}
      {view === "mouse" && (
        <MouseWorkspace
          state={accessories}
          config={config}
          pages={pages}
          targets={targets}
          mouseBindings={config.mouseBindings ?? []}
          onSaveMouseBindings={(next) =>
            change({ ...config, mouseBindings: next })
          }
          activeMouseCid={activeMouseCid}
          openControllers={() => controls(true)}
        />
      )}
      {view === "lights" && <LightsWorkspace state={accessories} />}
      {lib.dialog && (
        <Dialog title="Key already assigned" close={lib.cancel}>
          {lib.dialog}
        </Dialog>
      )}
      {notice && !modal && (
        <button className="toast" onClick={() => notify("")}>
          {notice}
          <X />
        </button>
      )}
      {modal && (
        <Dialog title={labels[modal]} close={close}>
          {modal === "profiles" && <Profiles config={config} change={change} />}
          {modal === "icons" &&
            face.steps[0]?.kind === "local" &&
            targets[face.steps[0].value]?.icon && (
              <button
                className="soft"
                onClick={() => {
                  edit({ targetId: face.steps[0].value });
                  close();
                }}
              >
                Use system icon
              </button>
            )}
          {modal === "icons" && (
            <IconPicker
              face={face}
              choose={(icon) => {
                edit({ icon, targetId: undefined });
                close();
              }}
            />
          )}
          {(modal === "new" || modal === "manage") && (
            <>
              <label>
                Page name
                <input
                  autoFocus
                  value={name}
                  maxLength={24}
                  onChange={(e) => rename(e.target.value)}
                />
              </label>
              {duplicate && (
                <small className="error">That name is in use.</small>
              )}
              <button
                className="primary"
                disabled={!name.trim() || duplicate}
                onClick={() => {
                  if (modal === "new") add(newPage(name.trim()));
                  else {
                    replace({ ...page, name: name.trim() });
                    close();
                  }
                }}
              >
                <Check />
                {modal === "new" ? "Create page" : "Save name"}
              </button>
              {modal === "manage" && (
                <>
                  <button
                    className="soft"
                    disabled={!canAdd}
                    onClick={() => {
                      const next = newPage(page.name.slice(0, 16) + " copy");
                      add({ ...next, keys: page.keys });
                    }}
                  >
                    <Copy />
                    Duplicate page
                  </button>
                  <button
                    className="soft"
                    onClick={() => {
                      const a = document.createElement("a");
                      a.href = URL.createObjectURL(
                        new Blob(
                          [JSON.stringify(importLayout(page), null, 2)],
                          { type: "application/json" },
                        ),
                      );
                      a.download = "Decksmith-layout.json";
                      a.click();
                      setTimeout(() => URL.revokeObjectURL(a.href), 10000);
                    }}
                  >
                    <Download />
                    Export visual layout
                  </button>
                  <button
                    className="danger"
                    disabled={pages.length === 1}
                    onClick={() => open("delete")}
                  >
                    <Trash2 />
                    Delete page
                  </button>
                </>
              )}
              {modal === "new" && (
                <>
                  <div className="presetSection">
                    <span className="presetHeading">Starter templates</span>
                    <div className="presetList">
                      {deckPresets.map((preset) => (
                        <button
                          key={preset.id}
                          type="button"
                          className="presetCard"
                          data-preset={preset.id}
                          onClick={() => add(createPageFromPreset(preset))}
                        >
                          <div className="presetCardTop">
                            <strong>{preset.name}</strong>
                            <span>
                              {preset.recommendedFor.slice(0, 2).join(" · ")}
                            </span>
                          </div>
                          <small>{preset.description}</small>
                        </button>
                      ))}
                    </div>
                  </div>
                  {!pages.some((p) => p.id === "system") && (
                    <button
                      className="soft"
                      onClick={() =>
                        add(starter().pages.find((p) => p.id === "system")!)
                      }
                    >
                      <Activity />
                      Add System page
                    </button>
                  )}
                  <label className="soft upload">
                    <Upload />
                    Import visual layout
                    <input
                      type="file"
                      accept=".json"
                      onChange={async (e) => {
                        const file = e.target.files?.[0];
                        if (!file) return;
                        try {
                          if (file.size > 200000) throw Error();
                          add(importLayout(JSON.parse(await file.text())));
                        } catch {
                          notify("Invalid Decksmith layout");
                        }
                      }}
                    />
                  </label>
                  <small>
                    Only labels, icons and colors are imported. You add the
                    actions.
                  </small>
                </>
              )}
            </>
          )}
          {modal === "delete" && (
            <>
              <p>
                This removes {page.name} and its mappings. Steps targeting this
                page will stop working.
              </p>
              <button
                className="danger"
                onClick={() => {
                  const rest = pages.filter((p) => p !== page);
                  select(0);
                  change({
                    ...config,
                    pages: rest,
                    active: rest[0].id,
                    bindings: config.bindings
                      ?.filter((b) => b.followPage || b.page !== active)
                      .map((b) =>
                        b.page === active ? { ...b, page: rest[0].id } : b,
                      ),
                    profiles: config.profiles?.filter((r) => r.page !== active),
                  });
                  close();
                }}
              >
                Delete page
              </button>
            </>
          )}
          {modal === "clear" && (
            <>
              <p>The label, icon, actions and MIDI trigger will be removed.</p>
              <button
                className="danger"
                onClick={() => {
                  edit({
                    ...blank(),
                    widget: undefined,
                    channel: undefined,
                    artwork: undefined,
                    useArtwork: undefined,
                    targetId: undefined,
                    midi: undefined,
                  });
                  close();
                }}
              >
                Clear key
              </button>
            </>
          )}
          {modal === "paste" && (
            <>
              <p>
                This overwrites the selected key and removes its MIDI trigger.
              </p>
              <button className="primary" onClick={paste}>
                Replace key
              </button>
            </>
          )}
          {modal === "devices" && mac && (
            <p>
              The Mac editor supports simulation only. Physical devices and live
              controls are available in the Windows app.
            </p>
          )}
          {modal === "devices" && !mac && (
            <>
              <DeskOverviewStrip
                desk={effectiveDesk}
                mouseName={accessories.data.mouse?.name}
                mouseBattery={accessories.data.mouse?.battery}
                mouseCharging={Boolean(accessories.data.mouse?.charging)}
                lightConnected={Boolean(accessories.data.light)}
                lightOn={accessories.data.light?.on}
                lightBrightness={accessories.data.light?.brightness}
                bluetooth={accessories.data.bluetooth}
                deckConnected={status.deck}
                runtime={runtime}
                onJump={(ws) => {
                  close();
                  openWorkspace(ws);
                }}
                onReloadCatalogs={reloadCatalogs}
                onRollbackOverlay={rollbackOverlay}
              />
              <DeviceTabs state={accessories}>
                <div className="deviceBlock">
                  <div className="row">
                    <Keyboard />
                    Decks &amp; Pads
                    <div className="spacer" />
                    <small>
                      {status.deck
                        ? "MK.2 connected"
                        : effectiveDesk?.decks?.[0]?.name || "Disconnected"}
                    </small>
                  </div>
                  <p>
                    Supports Ulanzi D200X, Mirabox / Ajazz, CH57x macro pads,
                    and Stream Deck MK.2. Quit vendor deck software before
                    connecting.
                  </p>
                  <button
                    className="soft"
                    onClick={() => {
                      notify("");
                      send("deck");
                    }}
                  >
                    {status.deck ? "Disconnect" : "Connect MK.2"}
                  </button>
                </div>
                <div className="deviceBlock">
                  <div className="row">
                    <Piano />
                    MIDI input
                    <div className="spacer" />
                    <button title="Refresh ports" onClick={() => send("scan")}>
                      <RefreshCw />
                    </button>
                  </div>
                  {status.midi ? (
                    <p>{status.midi}</p>
                  ) : (
                    <select
                      aria-label="MIDI device"
                      value={port}
                      onChange={(e) => choose(+e.target.value)}
                    >
                      {ports.length ? (
                        ports.map((p, i) => (
                          <option key={i} value={i}>
                            {p}
                          </option>
                        ))
                      ) : (
                        <option>No MIDI inputs found</option>
                      )}
                    </select>
                  )}
                  <button
                    className="soft"
                    disabled={!status.midi && !ports.length}
                    onClick={() => {
                      notify("");
                      send("midi", { index: port, name: ports[port] });
                    }}
                  >
                    {status.midi ? "Disconnect MIDI" : "Connect MIDI"}
                  </button>
                </div>
                <div className="row">
                  <Footprints />
                  {status.controller?.name ?? "Pedals & buttons"}
                  <div className="spacer" />
                  <button
                    className="soft"
                    onClick={() => {
                      close();
                      controls(true);
                    }}
                  >
                    Controllers
                  </button>
                </div>
                <p>
                  Inputs start in preview. Enable live actions to let them
                  control Windows and connected accessories.
                </p>
                <button
                  className={status.armed ? "danger" : "primary"}
                  disabled={!connected || learn || !!c.learning}
                  onClick={() =>
                    status.armed ? send("arm", { enabled: false }) : open("arm")
                  }
                >
                  <Zap />
                  {status.armed
                    ? "Disable live actions"
                    : "Enable live actions"}
                </button>
              </DeviceTabs>
            </>
          )}
          {modal === "arm" && (
            <>
              <p>
                Physical inputs can send shortcuts, open apps and websites,
                change volume, adjust your Key Light and switch mouse DPI. Check
                your mappings first.
              </p>
              <button
                className="primary"
                onClick={() => {
                  send("arm", { enabled: true });
                  close();
                }}
              >
                Enable for this session
              </button>
            </>
          )}
          {notice && <div className="error">{notice}</div>}
        </Dialog>
      )}
    </>
  );
}
const root = createRoot(document.getElementById("root")!);
const stop = listen((m) => {
  if (m.type === "load") {
    stop();
    try {
      const initial =
        m.data === null ? starter() : configSchema.parse(JSON.parse(m.data));
      if (
        !initial.bindings &&
        initial.pages.some((p) => p.id === "everyday") &&
        initial.pages.some((p) => p.id === "media")
      )
        initial.bindings = starter().bindings;
      root.render(<App initial={withVirtualPad(initial)} smoke={m.smoke} />);
      if (m.smoke)
        import("./smoke").then((s) => s.run(m.scenario ?? undefined));
    } catch {
      root.render(
        <div className="fatal">
          Cannot read your pages. Your files are untouched. Close Decksmith and
          check the local pages.json file or its backup.
        </div>,
      );
    }
  }
  if (m.type === "storageError")
    root.render(<div className="fatal">{m.error}</div>);
});
if (host) send("init");
else if (rustDaemon) {
  root.render(<App initial={withVirtualPad(starter())} smoke={false} />);
  rustDaemon.request({ cmd: "status" });
} else
  root.render(
    <div className="fatal">
      Open the Decksmith Windows app to use the editor.
    </div>,
  );
