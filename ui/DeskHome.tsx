import { useState } from "react";
import {
  Bluetooth,
  Grid2X2,
  Keyboard,
  Lightbulb,
  Mouse,
  RefreshCw,
  RotateCcw,
} from "lucide-react";
import type { DeskPresence, RuntimeInfo } from "./bridge";
import type { DeckHardwareModel, DeckModelId } from "./DeckHardware";

const GENERIC_HID_NOISE =
  /^(?:usb\s+receiver|keyboard\s*\/\s*pedal|keyboard\s*\+\s*media|media\s+controls|hid\s+keyboard|unknown|generic\s+hid)$/i;

// The same keyboard can report its name over HID and its battery over Bluetooth.
export function deskInputs(
  keyboards: string[],
  bluetooth: DeskPresence["bluetooth"],
) {
  const remaining = [...bluetooth];
  const rows: { name: string; keyboard: boolean; battery?: number }[] = [];
  for (const name of keyboards) {
    const match = remaining.findIndex(
      (b) => b.name.toLowerCase() === name.toLowerCase(),
    );
    const battery =
      match < 0 ? undefined : remaining.splice(match, 1)[0].battery;
    if (battery == null && GENERIC_HID_NOISE.test(name.trim())) continue;
    rows.push({ name, keyboard: true, battery });
  }
  for (const { name, battery } of remaining) {
    rows.push({ name, keyboard: false, battery });
  }
  return rows;
}

export function InputLedger({
  inputs,
}: {
  inputs: ReturnType<typeof deskInputs>;
}) {
  return (
    <div className="dhPowerLedger">
      {inputs.map(({ name, keyboard, battery }, index) => {
        const level =
          battery == null ? null : Math.max(0, Math.min(100, battery));
        const tone =
          level == null
            ? ""
            : level <= 20
              ? "critical"
              : level <= 35
                ? "warn"
                : "";
        const Icon = keyboard ? Keyboard : Bluetooth;
        return (
          <div key={`${name}-${index}`} className="dhPowerRow">
            <div className="dhPowerLeft">
              <Icon
                size={16}
                aria-label={keyboard ? "Keyboard" : "Bluetooth"}
              />
              <span className="dhPowerName" title={name}>
                {name}
              </span>
            </div>
            {level == null ? (
              <span className="msMicroLabel">HID</span>
            ) : (
              <div className="dhPowerRight">
                <div className={`dhBtBarWrap ${tone}`} aria-hidden>
                  <i style={{ width: `${level}%` }} />
                </div>
                <span className={`dhBtPct ${tone}`}>{level}%</span>
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

const QUICK_SIM_MODELS: { id: DeckModelId; label: string }[] = [
  { id: "ulanzi-d200x", label: "Ulanzi D200X" },
  { id: "mirajazz-akp03", label: "Mirabox N3" },
  { id: "ch57x-3k1n", label: "CH57x Pad" },
  { id: "elgato-mk2", label: "Stream Deck MK.2" },
];

export function DeskOverviewStrip({
  desk,
  mouseName,
  mouseBattery,
  mouseCharging,
  lightConnected,
  lightOn,
  lightBrightness,
  bluetooth,
  deckConnected,
  runtime,
  onJump,
  onReloadCatalogs,
  onRollbackOverlay,
}: {
  desk: DeskPresence | null;
  mouseName?: string | null;
  mouseBattery?: number | null;
  mouseCharging?: boolean;
  lightConnected?: boolean;
  lightOn?: boolean;
  lightBrightness?: number | null;
  bluetooth?: { name: string; battery: number }[];
  deckConnected?: boolean;
  runtime?: RuntimeInfo | null;
  onJump: (view: "mouse" | "lights" | "deck") => void;
  onReloadCatalogs?: () => void;
  onRollbackOverlay?: () => void;
}) {
  const [reloaded, setReloaded] = useState(false);

  const detectedMice = desk?.mice ?? [];
  const detectedDecks = desk?.decks ?? [];
  const detectedKeyboards = desk?.keyboards ?? [];
  const btDevices =
    bluetooth && bluetooth.length > 0 ? bluetooth : (desk?.bluetooth ?? []);

  const hasPhysicalDeck = Boolean(deckConnected || detectedDecks.length > 0);
  const mouseLabel =
    mouseName ||
    (detectedMice.length > 1
      ? `${detectedMice[0].name} +${detectedMice.length - 1}`
      : detectedMice[0]?.name || null);
  const deckLabel =
    detectedDecks.length > 1
      ? `${detectedDecks[0].name} +${detectedDecks.length - 1}`
      : detectedDecks[0]?.name || (deckConnected ? "Stream Deck MK.2" : null);

  const detectedCount =
    (mouseLabel ? Math.max(1, detectedMice.length) : 0) +
    (deckLabel ? Math.max(1, detectedDecks.length) : 0) +
    (lightConnected ? 1 : 0) +
    detectedKeyboards.length;

  const catalogTotal = runtime?.catalogCounts
    ? runtime.catalogCounts.razer +
      runtime.catalogCounts.mirajazz +
      runtime.catalogCounts.ulanzi +
      runtime.catalogCounts.macropads
    : null;

  const versionTag = runtime
    ? runtime.daemonVersion.startsWith("v")
      ? runtime.daemonVersion
      : `v${runtime.daemonVersion}`
    : "";

  return (
    <section className="deskOverviewCard" aria-label="Connected Desk Hardware">
      <div className="deskOverviewHead">
        <span className="msMicroLabel">Connected Desk Hardware</span>
        <span className="deskOverviewCount">
          {detectedCount > 0
            ? `${detectedCount} active`
            : desk
              ? "Ready"
              : "Scanning…"}
        </span>
      </div>

      <div className="deskOverviewGrid">
        <div className="deskOverviewRow">
          <Mouse size={14} />
          <span className="deskOverviewName">
            {mouseLabel ?? "No supported mouse detected"}
          </span>
          {mouseBattery != null && (
            <span className="deskOverviewPill">
              {mouseBattery}%{mouseCharging ? " · Charging" : ""}
            </span>
          )}
        </div>

        <div className="deskOverviewRow">
          <Grid2X2 size={14} />
          <span className="deskOverviewName">
            {deckLabel ?? "Control pad simulator"}
          </span>
          {hasPhysicalDeck && (
            <span className="deskOverviewPill live">Live</span>
          )}
        </div>

        {lightConnected && (
          <div className="deskOverviewRow">
            <Lightbulb size={14} />
            <span className="deskOverviewName">Desk Light</span>
            <span className="deskOverviewPill">
              {lightOn ? `On · ${lightBrightness ?? 0}%` : "Off"}
            </span>
          </div>
        )}

        {detectedKeyboards.length > 0 && (
          <div className="deskOverviewRow">
            <Keyboard size={14} />
            <span className="deskOverviewName">
              {detectedKeyboards.length > 1
                ? `${detectedKeyboards[0]} +${detectedKeyboards.length - 1}`
                : detectedKeyboards[0]}
            </span>
            <span className="deskOverviewPill">Keyboard</span>
          </div>
        )}

        {btDevices.length > 0 && (
          <div className="deskOverviewBt">
            {btDevices.slice(0, 4).map((b) => (
              <span key={b.name} className="deskOverviewPill">
                <Bluetooth size={11} />
                {b.name} · {b.battery}%
              </span>
            ))}
          </div>
        )}
      </div>

      <div
        className="deskOverviewActions"
        role="group"
        aria-label="Jump to workspace"
      >
        <button type="button" onClick={() => onJump("mouse")}>
          <Mouse size={13} />
          Mouse
        </button>
        <button type="button" onClick={() => onJump("lights")}>
          <Lightbulb size={13} />
          Lights
        </button>
        <button type="button" onClick={() => onJump("deck")}>
          <Grid2X2 size={13} />
          Control Pad
        </button>
      </div>

      {runtime && (
        <div className="runtimeBadge" data-runtime-slot={runtime.activeSlot}>
          <span className="runtimeBadgeMeta">
            <i className="runtimeLed" aria-hidden />
            decksmithd {versionTag} · {runtime.activeSlot}
            {runtime.uiVersion && runtime.uiVersion !== "bundled"
              ? ` · ${runtime.uiVersion}`
              : ""}
            {catalogTotal != null ? ` · ${catalogTotal} devices` : ""}
          </span>
          {(onReloadCatalogs ||
            (runtime.activeSlot !== "bundled" && onRollbackOverlay)) && (
            <div className="runtimeBadgeActions">
              {runtime.activeSlot !== "bundled" && onRollbackOverlay && (
                <button
                  type="button"
                  className="runtimeRollbackBtn"
                  data-runtime-rollback
                  onClick={onRollbackOverlay}
                >
                  <RotateCcw size={12} />
                  Rollback
                </button>
              )}
              {onReloadCatalogs && (
                <button
                  type="button"
                  className="runtimeReloadBtn"
                  onClick={() => {
                    onReloadCatalogs();
                    setReloaded(true);
                    window.setTimeout(() => setReloaded(false), 1600);
                  }}
                >
                  <RefreshCw size={12} />
                  {reloaded ? "Reloaded" : "Reload catalogs"}
                </button>
              )}
            </div>
          )}
        </div>
      )}
    </section>
  );
}

export function EmptyDeckBanner({
  model,
  onSelectModel,
}: {
  model: DeckHardwareModel;
  onSelectModel: (id: DeckModelId) => void;
}) {
  return (
    <div className="deskBanner" role="status" aria-live="polite">
      <div className="deskBannerText">
        <i className="deskBannerDot" aria-hidden />
        <span>
          Simulating <strong>{model.shortName}</strong>
        </span>
      </div>
      <div
        className="deskBannerPills"
        role="group"
        aria-label="Control pad layouts"
      >
        {QUICK_SIM_MODELS.map((item) => {
          const active = model.id === item.id;
          return (
            <button
              key={item.id}
              type="button"
              className={active ? "active" : ""}
              aria-pressed={active}
              onClick={() => onSelectModel(item.id)}
            >
              {item.label}
            </button>
          );
        })}
      </div>
    </div>
  );
}
