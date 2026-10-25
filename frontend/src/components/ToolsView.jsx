import React, { useEffect, useState } from "react";
import { api } from "../api.js";
import ModeSettings from "./ModeSettings.jsx";
import UsagePanel from "./UsagePanel.jsx";

const summary = (r) => `${r.created} new · ${r.updated} updated · ${r.skipped} skipped`;

export default function ToolsView({ version, onError }) {
  const [counts, setCounts] = useState(null);
  const [mode, setMode] = useState("overwrite");
  const [busy, setBusy] = useState(false);
  const [report, setReport] = useState(null);
  const [tab, setTab] = useState(localStorage.getItem("tools-tab") || "usage");
  const pick = (t) => { setTab(t); localStorage.setItem("tools-tab", t); };

  const load = () => {
    Promise.all([api.skills(), api.guides()])
      .then(([s, g]) => setCounts({ skills: s.length, guides: g.filter((x) => !x.project_id).length }))
      .catch((e) => onError(e.message));
  };
  useEffect(() => { load(); }, [version]);

  const restore = async (e) => {
    const file = e.target.files[0];
    e.target.value = "";
    if (!file) return;
    setBusy(true);
    try {
      onError("");
      setReport(await api.importBackup(file, mode));
      load();
    } catch (err) { onError(err.message); }
    setBusy(false);
  };

  return (
    <div className="page wide">
      <h2 style={{ margin: 0 }}>Tools</h2>
      <div className="tabs" style={{ margin: "10px 0 14px" }}>
        {[["usage", "Usage"], ["modes", "Agent modes"], ["backup", "Backup"]].map(([id, label]) => (
          <button key={id} className={`tab ${tab === id ? "active" : ""}`} onClick={() => pick(id)}>{label}</button>
        ))}
      </div>

      {tab === "usage" && <UsagePanel onError={onError} />}
      {tab === "modes" && <ModeSettings version={version} onError={onError} />}

      {tab === "backup" && <div className="panel">
        <h4>Backup</h4>
        <p className="muted">
          Skills and global guides live only in the database. Export them to a <code>.zip</code> and keep it somewhere
          safe (Google Drive, iCloud…). Repos, projects, epics and project guides are not included.
          From the terminal: <code>host/backup.sh export [dir]</code>.
        </p>
        <p className="muted">{counts ? `${counts.skills} skills · ${counts.guides} global guides` : "…"}</p>
        <div className="row" style={{ gap: 12 }}>
          <a className="btn primary" href="/api/backup/export" download>Export .zip</a>
          <select className="input" style={{ width: "auto" }} value={mode} onChange={(e) => setMode(e.target.value)}>
            <option value="overwrite">Import: overwrite existing</option>
            <option value="skip">Import: keep existing</option>
          </select>
          <label className="btn" style={{ cursor: busy ? "default" : "pointer", opacity: busy ? 0.6 : 1 }}>
            {busy ? "Importing…" : "Import .zip"}
            <input type="file" accept=".zip" hidden disabled={busy} onChange={restore} />
          </label>
        </div>
        {report && (
          <div style={{ marginTop: 12 }}>
            <div>Skills: {summary(report.skills)}</div>
            <div>Guides: {summary(report.guides)}</div>
            {report.reindexing_guides > 0 && (
              <div className="muted">Reindexing {report.reindexing_guides} guides in the background (searches may lag for a few minutes).</div>
            )}
            {report.errors.map((m, i) => <div key={i} className="muted">⚠ {m}</div>)}
          </div>
        )}
      </div>}
    </div>
  );
}
