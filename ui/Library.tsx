import { useState } from "react";
import {
  AppWindow,
  FilePlus2,
  FolderOpen,
  RefreshCw,
  Search,
  SlidersHorizontal,
  LayoutGrid,
  X,
} from "lucide-react";
import { mac, type ShelfItem } from "./bridge";
import { APP_TYPE } from "./assignment";
export function PanelTabs({
  library,
  change,
}: {
  library: boolean;
  change: (b: boolean) => void;
}) {
  return (
    <div className="panelTabs">
      <button aria-pressed={!library} onClick={() => change(false)}>
        <SlidersHorizontal />
        Key editor
      </button>
      <button aria-pressed={library} onClick={() => change(true)}>
        <LayoutGrid />
        Apps & files
      </button>
    </div>
  );
}
export function Library({
  items,
  drag,
  refresh,
  choose,
  browse,
  index,
  step,
  loading,
  error,
}: {
  drag: (item?: ShelfItem) => void;
  items: ShelfItem[];
  refresh: () => void;
  choose: (id: string) => void;
  browse: (folder: boolean) => void;
  index: number;
  step: number | null;
  loading: boolean;
  error?: string;
}) {
  const [query, filter] = useState("");
  const matches = items.filter((i) =>
    i.name.toLowerCase().includes(query.trim().toLowerCase()),
  );
  return (
    <div className="library">
      <div className="sourceIntro">
        <h2>
          {step === null ? "Add to deck" : "Choose for step " + (step + 1)}
        </h2>
        <p>
          Drag onto the deck, or click to assign to{" "}
          <b>key {String(index + 1).padStart(2, "0")}</b>.
        </p>
        <div className="sourceButtons">
          <button className="soft" onClick={() => browse(false)}>
            <FilePlus2 />
            Browse files
          </button>
          <button className="soft" onClick={() => browse(true)}>
            <FolderOpen />
            Folder
          </button>
        </div>
      </div>
      <div className="sourceSearch">
        <div className="row">
          <h3>{mac ? "Dock" : "Taskbar"} & running apps</h3>
          <div className="spacer" />
          <button title="Refresh apps" disabled={loading} onClick={refresh}>
            <RefreshCw />
          </button>
        </div>
        <div className="filter">
          <Search />
          <input
            type="search"
            aria-label="Find an app"
            placeholder="Find an app"
            value={query}
            onChange={(e) => filter(e.target.value)}
          />
          {query && (
            <button title="Clear search" onClick={() => filter("")}>
              <X />
            </button>
          )}
        </div>
      </div>
      <div className="appList">
        {loading ? (
          <p>Finding apps…</p>
        ) : error ? (
          <p className="error">{error}</p>
        ) : !matches.length ? (
          <p>
            {query
              ? "No match. Browse for the app above."
              : "No available apps. Choose a file or drag one from " +
                (mac ? "Finder." : "File Explorer.")}
          </p>
        ) : (
          <div className="appGrid">
            {matches.map((item) => (
              <button
                type="button"
                key={item.id}
                className="appItem"
                draggable
                onDragStart={(e) => {
                  e.dataTransfer.effectAllowed = "copy";
                  e.dataTransfer.setData(APP_TYPE, item.id);
                  drag(item);
                }}
                onDragEnd={() => drag()}
                title={item.name + " · " + item.source}
                onClick={() => choose(item.id)}
              >
                <span className="appIcon">
                  {item.icon ? (
                    <img draggable={false} src={item.icon} alt="" />
                  ) : (
                    <AppWindow size={30} />
                  )}
                </span>
                <span>{item.name}</span>
              </button>
            ))}
          </div>
        )}
      </div>
      <div className="libraryHint">
        You can also drop files, folders and web links directly onto the deck.
      </div>
    </div>
  );
}
