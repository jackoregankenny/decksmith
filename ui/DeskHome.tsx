import { useState } from "react";
import {
  Bluetooth,
  Grid2X2,
  Keyboard,
  Lightbulb,
  Mouse,
  RefreshCw,
} from "lucide-react";
import type { DeskPresence, RuntimeInfo } from "./bridge";
import type { DeckHardwareModel, DeckModelId } from "./DeckHardware";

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
    <section
      className="deskOverviewCard"
      aria-label="Connected Desk Hardware"
    >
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
            {deckLabel ?? "No physical deck — simulator ready"}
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

      <div className="deskOverviewActions" role="group" aria-label="Jump to workspace">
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
          {hasPhysicalDeck ? "Decks & Pads" : "Deck Simulator"}
        </button>
      </div>

      {runtime && (
        <div className="runtimeBadge" data-runtime-slot={runtime.activeSlot}>
          <span className="runtimeBadgeMeta">
            <i className="runtimeLed" aria-hidden />
            decksmithd {versionTag} · {runtime.activeSlot}
            {catalogTotal != null ? ` · ${catalogTotal} devices` : ""}
          </span>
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
          No physical deck connected — previewing{" "}
          <strong>{model.shortName}</strong> in simulation
        </span>
      </div>
      <div className="deskBannerPills" role="group" aria-label="Quick simulated deck models">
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
