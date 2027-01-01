import React, { useEffect, useState } from "react";
import { api } from "../api.js";
import { modeOf } from "../modes.js";
import { BRIDGE_HTTP } from "./TerminalView.jsx";

const CLI_TABS = [
  { id: "copilot", label: "Copilot CLI", syncable: true, efforts: ["minimal", "low", "medium", "high", "xhigh", "max"], credits: true },
  { id: "agy", label: "Antigravity (agy)", syncable: true, efforts: ["none", "low", "medium", "high", "xhigh", "max"], credits: false },
  { id: "claude", label: "Claude CLI", syncable: false, efforts: null, credits: false },
];

const norm = (r) => ({
  model: r.model || "",
  effort: r.effort || "",
  max_credits: r.max_credits || "",
});

const sameRow = (a, b) => {
  if (!a || !b) return false;
  const x = norm(a), y = norm(b);
  return x.model === y.model && x.effort === y.effort && x.max_credits === y.max_credits;
};

export default function ModeSettings({ version, activeCli, installedClis, onSelectCli, onError }) {
  const [cli, setCli] = useState(() => {
    const saved = activeCli || localStorage.getItem("cli");
    return CLI_TABS.some((t) => t.id === saved) ? saved : "copilot";
  });
  useEffect(() => {
    if (activeCli && CLI_TABS.some((t) => t.id === activeCli)) setCli(activeCli);
  }, [activeCli]);

  const [rows, setRows] = useState(null);
  const [baseline, setBaseline] = useState({});
  const [savedMode, setSavedMode] = useState("");
  const [savingAll, setSavingAll] = useState(false);
  const [catalog, setCatalog] = useState(null);
  const [syncing, setSyncing] = useState(false);
  const [routing, setRouting] = useState(null);
  const [routingBase, setRoutingBase] = useState("");
  const [savingRouting, setSavingRouting] = useState(false);
  const [routingSaved, setRoutingSaved] = useState(false);
  const [copilotAccounts, setCopilotAccounts] = useState([]);

  const tab = CLI_TABS.find((t) => t.id === cli) || CLI_TABS[0];
  const loadCatalog = () => api.modelCatalog().then(setCatalog).catch((e) => { setCatalog((c) => c || {}); onError(e.message); });
  useEffect(() => { loadCatalog(); }, []);
  useEffect(() => {
    fetch(`${BRIDGE_HTTP}/accounts`).then((r) => r.json()).then((a) => setCopilotAccounts(a?.accounts || [])).catch(() => {});
  }, []);
  useEffect(() => {
    api.routing().then((r) => {
      setRouting(r);
      setRoutingBase(JSON.stringify(r));
    }).catch(() => {});
  }, [version]);

  useEffect(() => {
    let cancelled = false;
    setRows(null);
    api.modeSettings(cli)
      .then((d) => {
        if (cancelled) return;
        setRows(d);
        setBaseline(Object.fromEntries(d.map((r) => [r.mode, norm(r)])));
      })
      .catch((e) => { if (!cancelled) { setRows([]); onError(e.message); } });
    return () => { cancelled = true; };
  }, [cli, version]);

  const sync = async () => {
    if (!tab.syncable) return;
    setSyncing(true); onError("");
    try {
      const r = await fetch(`${BRIDGE_HTTP}/models/sync/${cli}`, { method: "POST" });
      if (!r.ok) throw new Error((await r.json().catch(() => ({}))).detail || `Sync failed (${r.status})`);
      await loadCatalog();
    } catch (e) { onError(e.message === "Failed to fetch" ? "The terminal bridge is not reachable" : e.message); }
    setSyncing(false);
  };

  const models = catalog?.[cli] || [];
  const synced = models.find((m) => m.synced_at)?.synced_at;

  if (!rows || !catalog) {
    return (
      <div className="panel">
        <div className="skeleton" style={{ height: 28, width: 320, marginBottom: 14 }} />
        <div className="mode-table">
          {Array.from({ length: 5 * 5 }, (_, i) => <span key={i} className="skeleton" style={{ height: 34 }} />)}
        </div>
      </div>
    );
  }

  const edit = (mode, k, v) => setRows(rows.map((r) => (r.mode === mode ? { ...r, [k]: v } : r)));
  const revert = (mode) => setRows(rows.map((r) => (r.mode === mode ? { ...r, ...baseline[mode] } : r)));
  const clearRow = (mode) => setRows(rows.map((r) => (r.mode === mode ? { ...r, model: "", effort: "", max_credits: "" } : r)));

  const saveRow = async (r) => {
    try {
      onError("");
      const payload = {
        model: r.model || null,
        effort: tab.efforts ? (r.effort || null) : null,
        max_credits: tab.credits ? (r.max_credits || null) : null,
      };
      const updated = await api.setModeSetting(r.mode, payload, cli);
      setBaseline((b) => ({ ...b, [r.mode]: norm(updated) }));
      setSavedMode(r.mode);
      setTimeout(() => setSavedMode((cur) => (cur === r.mode ? "" : cur)), 1800);
    } catch (e) { onError(e.message); }
  };

  const dirtyRows = rows.filter((r) => !sameRow(r, baseline[r.mode]));

  const saveAll = async () => {
    if (!dirtyRows.length) return;
    setSavingAll(true); onError("");
    try {
      for (const r of dirtyRows) {
        const updated = await api.setModeSetting(
          r.mode,
          { model: r.model || null, effort: tab.efforts ? (r.effort || null) : null, max_credits: tab.credits ? (r.max_credits || null) : null },
          cli,
        );
        setBaseline((b) => ({ ...b, [r.mode]: norm(updated) }));
      }
      setSavedMode("__all__");
      setTimeout(() => setSavedMode(""), 1800);
    } catch (e) { onError(e.message); }
    setSavingAll(false);
  };

  const tableClass = tab.credits ? "mode-table-v2 cols-5" : tab.efforts ? "mode-table-v2 cols-4" : "mode-table-v2 cols-3";
  const isViewingActive = cli === activeCli;
  const isMissing = installedClis && !installedClis[cli];
  const routingDirty = !!(routing && JSON.stringify(routing) !== routingBase);

  const setRouteMode = (m, val) => {
    setRoutingSaved(false);
    setRouting((cur) => ({ ...cur, modes: { ...(cur?.modes || {}), [m]: val || null } }));
  };

  const setRouteAccount = (m, val) => {
    setRoutingSaved(false);
    setRouting((cur) => ({ ...cur, accounts: { ...(cur?.accounts || {}), [m]: val || null } }));
  };

  const applyCrossReviewPreset = () => {
    const installed = CLI_TABS.map((t) => t.id).filter((id) => !installedClis || installedClis[id]);
    const primary = installed.includes(activeCli) ? activeCli : (installed[0] || "copilot");
    const secondary = installed.find((id) => id !== primary) || primary;
    setRoutingSaved(false);
    setRouting((cur) => ({
      ...(cur || { budget_warn_pct: 80 }),
      modes: {
        executor: primary,
        planner: secondary,
        reviewer: secondary,
        researcher: secondary,
        initiative: secondary,
      },
    }));
  };

  const saveRouting = async () => {
    if (!routing || savingRouting) return;
    setSavingRouting(true);
    onError("");
    try {
      const saved = await api.setRouting({
        modes: routing.modes || {},
        accounts: routing.accounts || {},
        budget_warn_pct: Math.max(50, Math.min(99, Number(routing.budget_warn_pct) || 80)),
      });
      setRouting(saved);
      setRoutingBase(JSON.stringify(saved));
      setRoutingSaved(true);
      window.dispatchEvent(new CustomEvent("aw:routing-changed", { detail: saved }));
      setTimeout(() => setRoutingSaved(false), 1800);
    } catch (e) {
      onError(e.message);
    } finally {
      setSavingRouting(false);
    }
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
      {routing && (
        <section className="panel routing-card">
          <div className="routing-head">
            <div>
              <h4 style={{ margin: 0 }}>Role routing &amp; budget guard</h4>
              <p className="muted" style={{ margin: "2px 0 0", fontSize: 12 }}>
                Pin specific CLIs to roles (e.g. cross-provider review) or leave on <b>Follow active CLI</b>.
              </p>
            </div>
            <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
              <button type="button" className="btn small" onClick={applyCrossReviewPreset}
                title="Route Reviewer/Planner to a second installed CLI for cross-model review">
                ⇄ Cross-review preset
              </button>
              {routingSaved && <span className="due-ok" style={{ fontSize: 12 }}>✓ Saved</span>}
              <button type="button" className="btn small primary" disabled={!routingDirty || savingRouting} onClick={saveRouting}>
                {savingRouting ? "Saving…" : "Save routing"}
              </button>
            </div>
          </div>

          <div className="routing-grid">
            {["executor", "planner", "reviewer", "researcher", "initiative"].map((role) => {
              const m = modeOf(role);
              const val = routing.modes?.[role] || "";
              const acc = routing.accounts?.[role] || "";
              const showAcc = copilotAccounts.length > 0 && (val === "copilot" || (!val && activeCli === "copilot"));
              return (
                <div key={role} className="routing-item">
                  <span className="routing-role">{m.icon} {m.label}</span>
                  <select className="input" aria-label={`${m.label} CLI`} value={val} onChange={(e) => setRouteMode(role, e.target.value)}>
                    <option value="">Follow active CLI</option>
                    {CLI_TABS.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.label}{installedClis && !installedClis[t.id] ? " (not found)" : ""}
                      </option>
                    ))}
                  </select>
                  {showAcc && (
                    <select className="input routing-acc-select" aria-label={`${m.label} Copilot account`} value={acc} onChange={(e) => setRouteAccount(role, e.target.value)}>
                      <option value="">Account: active default</option>
                      {copilotAccounts.map((login) => (
                        <option key={login} value={login}>@{login}</option>
                      ))}
                    </select>
                  )}
                </div>
              );
            })}
            <label className="routing-item">
              <span className="routing-role">⚠ Budget warn %</span>
              <input className="input" type="number" min={50} max={99}
                value={routing.budget_warn_pct ?? 80}
                onChange={(e) => { setRoutingSaved(false); setRouting({ ...routing, budget_warn_pct: Number(e.target.value) }); }} />
            </label>
          </div>
        </section>
      )}

      <div className="panel">
      <div className="modes-header">
        <div className="row" style={{ gap: 10, flexWrap: "wrap" }}>
          <span className="muted" style={{ fontSize: 12 }}>Configure defaults for:</span>
          <div className="tabs">
            {CLI_TABS.map((t) => (
              <button key={t.id} type="button" className={`tab ${cli === t.id ? "active" : ""}`} onClick={() => setCli(t.id)}>
                {t.label}
                {t.id === activeCli && <span className="status-dot ok" style={{ marginLeft: 6 }} title="Currently active CLI" />}
              </button>
            ))}
          </div>
          {!isViewingActive && onSelectCli && (
            <button type="button" className="btn small" onClick={() => onSelectCli(cli)}>
              Make active CLI
            </button>
          )}
        </div>
        <div className="row" style={{ gap: 10, flexWrap: "wrap" }}>
          {dirtyRows.length > 0 && (
            <button className="btn small primary" onClick={saveAll} disabled={savingAll}>
              {savingAll ? "Saving…" : `Save all (${dirtyRows.length})`}
            </button>
          )}
          {savedMode === "__all__" && <span className="due-ok" style={{ fontSize: 12 }}>✓ all saved</span>}
        </div>
      </div>

      <div className="modes-subbar">
        <div className="row" style={{ gap: 10, flexWrap: "wrap" }}>
          {tab.syncable ? (
            <>
              <button className="btn small" onClick={sync} disabled={syncing || isMissing}
                title={isMissing ? `${tab.label} is not installed on the host` : `Read available models from ${tab.label}`}>
                {syncing ? "Syncing…" : `↻ Sync ${tab.label} models`}
              </button>
              <span className="muted" style={{ fontSize: 12 }}>
                {synced
                  ? `${models.length} models · synced ${new Date(synced + (synced.endsWith("Z") ? "" : "Z")).toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })}`
                  : "Built-in suggestions (not synced yet)"}
              </span>
            </>
          ) : (
            <span className="muted" style={{ fontSize: 12 }}>Uses built-in Claude aliases: <code>opus</code>, <code>sonnet</code>, <code>haiku</code>.</span>
          )}
        </div>
        <span className="muted" style={{ fontSize: 12 }}>Empty = CLI default · overridable per terminal</span>
      </div>

      <datalist id={`aw-models-settings-${cli}`}>
        {models.map((m) => <option key={m.model_id} value={m.model_id}>{m.label}</option>)}
      </datalist>

      <div className={tableClass}>
        <span className="mode-col-h">Mode</span>
        <span className="mode-col-h">Model</span>
        {tab.efforts && <span className="mode-col-h">Effort</span>}
        {tab.credits && <span className="mode-col-h">Max AIC</span>}
        <span className="mode-col-h" style={{ textAlign: "right" }}>Status</span>

        {rows.map((r) => {
          const m = modeOf(r.mode);
          const base = baseline[r.mode] || { model: "", effort: "", max_credits: "" };
          const cur = norm(r);
          const modelDirty = cur.model !== base.model;
          const effortDirty = cur.effort !== base.effort;
          const creditsDirty = cur.max_credits !== base.max_credits;
          const dirty = modelDirty || effortDirty || creditsDirty;
          const hasAny = !!(cur.model || cur.effort || cur.max_credits);
          const justSaved = savedMode === r.mode;
          return (
            <React.Fragment key={r.mode}>
              <div className="mode-cell-name">
                <span className="mode-cell-icon">{m.icon}</span>
                <div>
                  <div className="mode-cell-title">{m.label}</div>
                  {m.hint && <div className="mode-cell-hint">{m.hint}</div>}
                </div>
              </div>
              <input className={`input ${modelDirty ? "dirty-input" : ""}`} list={`aw-models-settings-${cli}`}
                placeholder="CLI default" value={r.model || ""} onChange={(e) => edit(r.mode, "model", e.target.value)} />
              {tab.efforts && (
                <select className={`input ${effortDirty ? "dirty-input" : ""}`} title="Reasoning effort override when supported by the model"
                  value={r.effort || ""} onChange={(e) => edit(r.mode, "effort", e.target.value)}>
                  <option value="">default</option>
                  {tab.efforts.map((x) => <option key={x}>{x}</option>)}
                </select>
              )}
              {tab.credits && (
                <input className={`input ${creditsDirty ? "dirty-input" : ""}`} type="number" min="0" placeholder="no limit"
                  value={r.max_credits || ""} onChange={(e) => edit(r.mode, "max_credits", e.target.value)} />
              )}
              <div className="mode-cell-actions">
                {dirty ? (
                  <>
                    <button className="btn small primary" onClick={() => saveRow(r)}>Save</button>
                    <button className="btn small" title="Revert unsaved changes" onClick={() => revert(r.mode)}>↺</button>
                  </>
                ) : justSaved ? (
                  <span className="due-ok" style={{ fontSize: 12 }}>✓ Saved</span>
                ) : hasAny ? (
                  <>
                    <span className="muted" style={{ fontSize: 12 }}>Saved</span>
                    <button className="btn small ghost-clear" title="Clear back to CLI default" aria-label={`Clear ${m.label} defaults`} onClick={() => clearRow(r.mode)}>×</button>
                  </>
                ) : (
                  <span className="muted" style={{ fontSize: 12 }}>Default</span>
                )}
              </div>
            </React.Fragment>
          );
        })}
      </div>
      </div>
    </div>
  );
}
