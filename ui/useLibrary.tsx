import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type DragEvent,
} from "react";
import { host, listen, send, type ShelfItem } from "./bridge";
import {
  APP_TYPE,
  KEY_TYPE,
  linkFace,
  localFace,
  place,
  setLocalStep,
} from "./assignment";
import {
  empty,
  type Config,
  type Face,
  type Page,
  type TargetMap,
} from "./model";
import { Library, PanelTabs } from "./Library";

type Destination = {
  page: Page;
  index: number;
  step: number | null;
  name?: string;
};
type Replacement = {
  index: number;
  page: Page;
  items: Face[];
  errors: string[];
};

export function useLibrary({
  config,
  page,
  index,
  select,
  replace,
  notify,
  blocked,
  showEditor,
  armed,
}: {
  config: Config;
  page: Page;
  index: number;
  select: (i: number) => void;
  replace: (page: Page) => void;
  notify: (message: string) => void;
  blocked: boolean;
  showEditor: () => void;
  armed: boolean;
}) {
  const [targets, setTargets] = useState<TargetMap>({});
  const [dragged, drag] = useState<ShelfItem>();
  const [apps, setApps] = useState<ShelfItem[]>([]);
  const [error, setError] = useState<string>();
  const [loading, setLoading] = useState(false);
  const [visible, setVisible] = useState(false);
  const [step, setStep] = useState<number | null>(null);
  const [pending, confirm] = useState<Replacement>();
  const [last, remember] = useState<{
    before: Page;
    after: Page;
    label: string;
  }>();
  const requests = useRef(new Map<string, Destination>());
  const asked = useRef(false);

  useEffect(() => {
    const ids = new Set<string>();
    for (const p of config.pages)
      for (const key of p.keys) {
        if (key.targetId) ids.add(key.targetId);
        for (const s of key.steps)
          if (s.kind === "local" && s.value) ids.add(s.value);
      }
    if (ids.size) send("lookup", { ids: [...ids] });
  }, []);
  useEffect(() => {
    setStep(null);
  }, [page.id, index]);
  useEffect(() => {
    if (last) {
      const t = setTimeout(() => remember(undefined), 8000);
      return () => clearTimeout(t);
    }
  }, [last]);
  useEffect(() => {
    if (pending && page !== pending.page) confirm(undefined);
  }, [page, pending]);

  function refresh() {
    setLoading(true);
    asked.current = true;
    send("shelf");
  }
  function panel(open: boolean, position: number | null = null) {
    setVisible(open);
    setStep(position);
    if (open) {
      showEditor();
      if (!asked.current) refresh();
    }
  }
  function apply(batch: Replacement, onlyEmpty = false) {
    if (page !== batch.page) return;
    const {
      page: next,
      slots,
      skipped,
    } = place(page, batch.index, batch.items, onlyEmpty);
    confirm(undefined);
    if (!slots.length) {
      notify("No empty keys on this page.");
      return;
    }
    if (armed) send("arm", { enabled: false });
    showEditor();
    replace(next);
    select(slots[0]);
    const errors = [...batch.errors];
    if (skipped) errors.push(skipped + " more didn’t fit");
    const label =
      slots.length > 1
        ? "Added " + slots.length + " keys"
        : "Added " + (next.keys[slots[0]].label || "key");
    remember({ before: page, after: next, label });
    notify(errors.length ? errors.join(" ") : "");
  }
  function accept(dest: Destination, items: Face[], errors: string[]) {
    if (dest.page !== page || blocked) {
      notify("The page changed. Drop the item again.");
      return;
    }
    if (!items.length) {
      if (errors.length) notify(errors[0]);
      return;
    }
    if (dest.step !== null) {
      if (items.length !== 1 || errors.length) {
        notify("Choose one item for a single step.");
        return;
      }
      const keys = page.keys.slice();
      keys[dest.index] = setLocalStep(keys[dest.index], dest.step, items[0]);
      const next = { ...page, keys };
      if (armed) send("arm", { enabled: false });
      replace(next);
      select(dest.index);
      panel(false);
      remember({
        before: page,
        after: next,
        label: "Updated step " + (dest.step + 1),
      });
      return;
    }
    const batch = { page, index: dest.index, items, errors };
    if (!empty(page.keys[dest.index])) confirm(batch);
    else apply(batch);
  }
  useLayoutEffect(() =>
    listen((m) => {
      if (m.type === "shelf") {
        setApps(m.items);
        setError(m.error);
        setLoading(false);
      }
      if (m.type !== "targets") return;
      setTargets((t) => ({
        ...t,
        ...Object.fromEntries(m.items.map((item) => [item.id, item])),
      }));
      if (!m.request) return;
      const dest = requests.current.get(m.request);
      if (!dest) return;
      requests.current.delete(m.request);
      accept(
        dest,
        m.items.map((item) => localFace(item, dest.name)),
        m.errors,
      );
    }),
  );

  function assign(
    dest: Destination,
    source: { id: string } | { folder: boolean } | { files: File[] },
  ) {
    const request = crypto.randomUUID();
    requests.current.set(request, dest);
    try {
      if ("files" in source)
        host!.postMessageWithAdditionalObjects(
          { type: "drop", request },
          source.files,
        );
      else if ("id" in source) send("fromShelf", { request, id: source.id });
      else send("browse", { request, folder: source.folder });
    } catch {
      requests.current.delete(request);
      notify("Drop unavailable. Choose Apps & files to browse instead.");
    }
  }
  function fromShelf(id: string, i = index, position = step) {
    const item = apps.find((item) => item.id === id);
    if (!item) {
      notify("The app list changed. Drag the app again.");
      return;
    }
    assign({ page, index: i, step: position, name: item.name }, { id });
  }
  function drop(e: DragEvent, i: number) {
    drag(undefined);
    const dt = e.dataTransfer;
    const id = dt.getData(APP_TYPE);
    const dest = { index: i, page, step: i === index ? step : null };
    if (id) {
      fromShelf(id, i, i === index ? step : null);
      return;
    }
    if (dt.files.length) {
      if (dt.files.length > 15) {
        notify("Drop up to 15 items at a time.");
        return;
      }
      assign(dest, { files: Array.from(dt.files) });
      return;
    }
    dest.step = null;
    const link = linkFace(
      dt.getData("text/uri-list") || dt.getData("text/plain"),
    );
    if (link) {
      accept(dest, [link], []);
      return;
    }
    notify(
      "Drag a file, folder or web link, or choose an app in Apps & files.",
    );
  }
  const undo =
    last?.after === page ? (
      <div className="undoDrop" role="status">
        <span>{last.label}</span>
        <button
          onClick={() => {
            if (armed) send("arm", { enabled: false });
            replace(last.before);
            remember(undefined);
            notify("");
          }}
        >
          Undo
        </button>
      </div>
    ) : null;
  const dialog =
    pending && pending.page === page ? (
      <div className="replacement">
        <p>
          Replace{" "}
          <b>
            {page.keys[pending.index].label || "key " + (pending.index + 1)}
          </b>{" "}
          and its actions
          {page.keys[pending.index].midi ? " and MIDI trigger" : ""} with{" "}
          <b>{pending.items[0].label}</b>?
        </p>
        {pending.items.length > 1 && (
          <p>
            Extra items fill empty keys only.{" "}
            {place(page, pending.index, pending.items).skipped || "No"} items
            will be skipped.
          </p>
        )}
        <button className="primary" onClick={() => apply(pending)}>
          Replace key {pending.index + 1}
        </button>
        {page.keys.some(empty) && (
          <button className="soft" onClick={() => apply(pending, true)}>
            Use empty {pending.items.length > 1 ? "keys" : "key"} instead
          </button>
        )}
        <button onClick={() => confirm(undefined)}>Cancel</button>
      </div>
    ) : null;
  return {
    dismiss: () => remember(undefined),
    targets,
    dragged,
    drop,
    panel,
    visible,
    undo,
    dialog,
    cancel: () => confirm(undefined),
    tabs: <PanelTabs library={visible} change={panel} />,
    library: visible && (
      <Library
        drag={drag}
        items={apps}
        refresh={refresh}
        loading={loading}
        error={error}
        step={step}
        index={index}
        choose={(id) => fromShelf(id)}
        browse={(folder) => assign({ page, index, step }, { folder })}
      />
    ),
  };
}
export function canDrop(e: DragEvent) {
  return e.dataTransfer.types.some((type) =>
    [KEY_TYPE, APP_TYPE, "Files", "text/uri-list", "text/plain"].includes(type),
  );
}
