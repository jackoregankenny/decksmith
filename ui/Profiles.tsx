import { ArrowRight, Check, Pencil, Plus, Trash2 } from "lucide-react";
import { useRef, useState } from "react";
import {
  type Config,
  type DeskProfile,
  defaultDeskProfiles,
  profileAppSchema,
} from "./model";

export function appPage(config: Config, app: string | null): string | null {
  if (!config.followApps || !app || !profileAppSchema.safeParse(app).success)
    return null;
  const name = app.toLowerCase();
  const rule = config.profiles?.find((r) => r.app.toLowerCase() === name);
  return rule && config.pages.some((p) => p.id === rule.page)
    ? rule.page
    : null;
}

export function appDeskProfile(
  config: Config,
  deskProfiles: DeskProfile[],
  app: string | null,
): DeskProfile | null {
  if (!config.followApps || !app || !profileAppSchema.safeParse(app).success)
    return null;
  const name = app.toLowerCase();
  return (
    deskProfiles.find((p) => p.app && p.app.toLowerCase() === name) ?? null
  );
}

export function Profiles({
  config,
  change,
}: {
  config: Config;
  change: (next: Config) => void;
}) {
  const { pages, profiles = [] } = config;
  const input = useRef<HTMLInputElement>(null);
  const [editing, setEditing] = useState<number | null>(null);
  const [name, setName] = useState("");
  const [page, setPage] = useState(config.active);
  const [attempted, setAttempted] = useState(false);
  const full = editing === null && profiles.length >= 50;
  const app = name.trim();
  const duplicate = profiles.some(
    (r, i) => i !== editing && r.app.toLowerCase() === app.toLowerCase(),
  );
  const error = duplicate
    ? "This app already has a rule. Edit its page below."
    : !profileAppSchema.safeParse(app).success
      ? "Enter just the .exe name, like Code.exe."
      : null;

  function edit(index: number | null) {
    const rule = index === null ? undefined : profiles[index];
    setEditing(index);
    setName(rule?.app ?? "");
    setPage(pages.find((p) => p.id === rule?.page)?.id ?? config.active);
    setAttempted(false);
    input.current?.focus();
  }

  function remove(index: number) {
    change({ ...config, profiles: profiles.filter((_, i) => i !== index) });
    if (editing === index) edit(null);
    else if (editing !== null && editing > index) setEditing(editing - 1);
  }

  return (
    <div className="appProfiles">
      <div>
        <label className="profilesToggle">
          Follow the active app
          <input
            type="checkbox"
            role="switch"
            checked={config.followApps ?? false}
            onChange={(e) =>
              change({ ...config, followApps: e.target.checked })
            }
          />
        </label>
        <p>
          Apps with a rule show their assigned page. Other apps return to the
          page you chose.
        </p>
      </div>
      {full ? (
        <p>All 50 rules are in use. Remove one to add another.</p>
      ) : (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (error) {
              setAttempted(true);
              input.current?.focus();
              return;
            }
            const next = [...profiles];
            next[editing ?? next.length] = { app, page };
            change({ ...config, profiles: next });
            edit(null);
          }}
        >
          <div className="profileFields">
            <label>
              App name
              <input
                ref={input}
                placeholder="Code.exe"
                spellCheck={false}
                autoComplete="off"
                value={name}
                aria-invalid={attempted && !!error}
                aria-describedby="profileHint"
                onChange={(e) => setName(e.target.value)}
              />
            </label>
            <ArrowRight aria-hidden="true" />
            <label>
              Show page
              <select value={page} onChange={(e) => setPage(e.target.value)}>
                {pages.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <small
            id="profileHint"
            aria-live="polite"
            className={attempted && error ? "error" : ""}
          >
            {attempted && error
              ? error
              : "Find .exe names in Task Manager → Details."}
          </small>
          <div className="row">
            {editing !== null && (
              <button type="button" className="soft" onClick={() => edit(null)}>
                Cancel
              </button>
            )}
            <button type="submit" className="primary" disabled={!app}>
              {editing === null ? (
                <>
                  <Plus />
                  Add rule
                </>
              ) : (
                <>
                  <Check />
                  Save rule
                </>
              )}
            </button>
          </div>
        </form>
      )}
      {profiles.length > 0 && (
        <ul className="profileRules" aria-label="App rules">
          {profiles.map((rule, i) => {
            const target = pages.find((p) => p.id === rule.page);
            return (
              <li key={i} className={editing === i ? "editing" : ""}>
                <button
                  className="profileEdit"
                  aria-label={`Edit ${rule.app}, ${target?.name ?? "missing page"}`}
                  onClick={() => edit(i)}
                >
                  <span title={rule.app}>{rule.app}</span>
                  <ArrowRight />
                  <span className={target ? "" : "error"} title={target?.name}>
                    {target?.name ?? "Missing page"}
                  </span>
                  <Pencil size={14} />
                </button>
                <button
                  title={`Remove ${rule.app}`}
                  aria-label={`Remove ${rule.app}`}
                  onClick={() => remove(i)}
                >
                  <Trash2 size={15} />
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {(() => {
        const linked = (
          config.deskProfiles?.length
            ? config.deskProfiles
            : defaultDeskProfiles(pages)
        ).filter((p) => Boolean(p.app));
        if (!linked.length) return null;
        return (
          <p className="deskProfileAppNote">
            Desk Profiles also follow:{" "}
            {linked.map((p) => `${p.app} → ${p.name}`).join(" · ")}. Edit them
            in Desk → Customize.
          </p>
        );
      })()}
    </div>
  );
}
