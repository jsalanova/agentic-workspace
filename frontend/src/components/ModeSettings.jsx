import React, { useEffect, useState } from "react";
import { api } from "../api.js";
import { modeOf } from "../modes.js";
import { BRIDGE_HTTP } from "./TerminalView.jsx";

const EFFORTS = ["minimal", "low", "medium", "high", "xhigh", "max"];

// Default model, reasoning effort and credit limit of each agent mode (Copilot CLI; Claude only uses the model).
export default function ModeSettings({ version, onError }) {
  const [rows, setRows] = useState(null);
  const [saved, setSaved] = useState("");
  const [catalog, setCatalog] = useState({});
  const [syncing, setSyncing] = useState(false);

  const loadCatalog = () => api.modelCatalog().then(setCatalog).catch((e) => onError(e.message));
  useEffect(() => { loadCatalog(); }, []);

  // The bridge reads the model list from the Copilot CLI on the Mac (it opens /model in a throwaway tmux session).
  const sync = async () => {
    setSyncing(true); onError("");
    try {
      const r = await fetch(`${BRIDGE_HTTP}/models/sync/copilot`, { method: "POST" });
      if (!r.ok) throw new Error((await r.json().catch(() => ({}))).detail || `Sync failed (${r.status})`);
      await loadCatalog();
    } catch (e) { onError(e.message === "Failed to fetch" ? "The terminal bridge is not reachable" : e.message); }
    setSyncing(false);
  };
  const all = [...(catalog.copilot || []), ...(catalog.claude || [])];
  const synced = (catalog.copilot || []).find((m) => m.synced_at)?.synced_at;

  useEffect(() => { api.modeSettings().then(setRows).catch((e) => onError(e.message)); }, [version]);
  if (!rows) return null;

  const edit = (mode, k, v) => setRows(rows.map((r) => (r.mode === mode ? { ...r, [k]: v } : r)));
  const save = async (r) => {
    try {
      onError("");
      await api.setModeSetting(r.mode, { model: r.model || null, effort: r.effort || null, max_credits: r.max_credits || null });
      setSaved(r.mode);
      setTimeout(() => setSaved(""), 1500);
    } catch (e) { onError(e.message); }
  };

  return (
    <div className="panel">
      <h4>Agent modes</h4>
      <p className="muted">
        Default model per mode, e.g. a light model for planning and a stronger one for research. Empty = the CLI's default.
        Applies to new sessions; you can still change it in each terminal's bar.
      </p>
      <div className="row" style={{ gap: 10, alignItems: "center", marginBottom: 10 }}>
        <button className="btn small" onClick={sync} disabled={syncing}>{syncing ? "Syncing…" : "↻ Sync Copilot models"}</button>
        <span className="muted">
          {synced ? `${(catalog.copilot || []).length} models, synced ${new Date(synced + (synced.endsWith("Z") ? "" : "Z")).toLocaleString()}` : "Built-in suggestions (not synced yet)"}
          {" · Claude: opus, sonnet, haiku aliases"}
        </span>
      </div>
      <datalist id="aw-models-settings">{[...new Map(all.map((m) => [m.model_id, m])).values()].map((m) => <option key={m.model_id} value={m.model_id}>{m.label}</option>)}</datalist>
      {rows.map((r) => {
        const m = modeOf(r.mode);
        return (
          <div key={r.mode} className="row" style={{ gap: 10, alignItems: "center", marginBottom: 8 }}>
            <span style={{ width: 120 }}>{m.icon} {m.label}</span>
            <input className="input" style={{ width: 190 }} list="aw-models-settings" placeholder="model (CLI default)"
              value={r.model || ""} onChange={(e) => edit(r.mode, "model", e.target.value)} />
            <select className="input" style={{ width: "auto" }} value={r.effort || ""} onChange={(e) => edit(r.mode, "effort", e.target.value)}>
              <option value="">effort (default)</option>
              {EFFORTS.map((x) => <option key={x}>{x}</option>)}
            </select>
            <input className="input" style={{ width: 100 }} type="number" min="0" placeholder="max AIC"
              value={r.max_credits || ""} onChange={(e) => edit(r.mode, "max_credits", e.target.value)} />
            <button className="btn small primary" onClick={() => save(r)}>Save</button>
            {saved === r.mode && <span className="muted">✓ saved</span>}
          </div>
        );
      })}
    </div>
  );
}
