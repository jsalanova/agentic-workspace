import React, { useEffect, useState } from "react";
import { api } from "../api.js";
import ModeSettings from "./ModeSettings.jsx";
import UsagePanel from "./UsagePanel.jsx";
import { BRIDGE_HTTP } from "./TerminalView.jsx";

const summary = (r) => `${r.created} new · ${r.updated} updated · ${r.skipped} skipped`;

const CLI_CHOICES = [
  { id: "copilot", short: "Copilot", label: "Copilot CLI", hint: "GitHub Copilot CLI (copilot)" },
  { id: "agy", short: "Antigravity (agy)", label: "Antigravity CLI (agy)", hint: "Google Antigravity CLI (agy)" },
  { id: "claude", short: "Claude", label: "Claude CLI", hint: "Anthropic Claude Code CLI (claude)" },
];

export default function ToolsView({ version, onError }) {
  const [counts, setCounts] = useState(null);
  const [mode, setMode] = useState("keep");
  const [busy, setBusy] = useState(false);
  const [report, setReport] = useState(null);
  const [tab, setTab] = useState(localStorage.getItem("tools-tab") || "usage");
  const [activeCli, setActiveCli] = useState(() => localStorage.getItem("cli") || "copilot");
  const [installedClis, setInstalledClis] = useState(null);
  const pick = (t) => { setTab(t); localStorage.setItem("tools-tab", t); };

  const selectCli = (id) => {
    setActiveCli(id);
    localStorage.setItem("cli", id);
    window.dispatchEvent(new CustomEvent("aw:cli-changed", { detail: id }));
  };

  const load = () => {
    Promise.all([api.skills(), api.guides(), api.templates()])
      .then(([s, g, t]) => setCounts({ skills: s.length, guides: g.filter((x) => !x.project_id).length, templates: t.length }))
      .catch((e) => onError(e.message));
  };
  useEffect(() => { load(); }, [version]);
  useEffect(() => {
    fetch(`${BRIDGE_HTTP}/health`).then((r) => r.json()).then((h) => setInstalledClis(h?.clis || null)).catch(() => setInstalledClis(null));
    const onCli = (e) => { if (e.detail) setActiveCli(e.detail); };
    window.addEventListener("aw:cli-changed", onCli);
    return () => window.removeEventListener("aw:cli-changed", onCli);
  }, []);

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
    <div className="tools-page">
      <div className="topbar tools-topbar">
        <div className="tools-top-row">
          <div>
            <h1>Tools</h1>
            <p className="muted" style={{ margin: "2px 0 0" }}>
              Default agent CLI, provider quotas, mode models, and library backups.
            </p>
          </div>
          <div className="active-cli-box">
            <span className="active-cli-label">Active CLI</span>
            <div className="cli-switch" role="radiogroup" aria-label="Active CLI">
              {CLI_CHOICES.map((c) => {
                const available = installedClis ? !!installedClis[c.id] : null;
                const isSelected = activeCli === c.id;
                return (
                  <button key={c.id} type="button" role="radio" aria-checked={isSelected}
                    className={`cli-option ${isSelected ? "active" : ""} ${available === false ? "missing" : ""}`}
                    title={available === false ? `${c.hint} — not found in host PATH` : c.hint}
                    onClick={() => selectCli(c.id)}>
                    <span className={`status-dot ${available ? "ok" : "off"}`} />
                    <span>{c.short}</span>
                    {available === false && <span className="cli-missing-tag">missing</span>}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
        <div className="tabs">
          {[["usage", "Usage & Quotas"], ["modes", "Agent modes"], ["backup", "Backup"]].map(([id, label]) => (
            <button key={id} className={`tab ${tab === id ? "active" : ""}`} onClick={() => pick(id)}>{label}</button>
          ))}
        </div>
      </div>

      <div className="page wide tools-content">
        {tab === "usage" && <UsagePanel activeCli={activeCli} onSelectCli={selectCli} onError={onError} />}
        {tab === "modes" && <ModeSettings version={version} activeCli={activeCli} installedClis={installedClis} onSelectCli={selectCli} onError={onError} />}

        {tab === "backup" && (
          <div className="backup-grid">
            <section className="panel backup-card">
              <div className="row" style={{ justifyContent: "space-between", alignItems: "center" }}>
                <h4 style={{ margin: 0 }}>Export library</h4>
                <span className="badge">{counts ? `${counts.skills} skills · ${counts.guides} guides · ${counts.templates} templates` : "…"}</span>
              </div>
              <p className="muted">
                Skills, global knowledge guides, and templates live only in SQLite. Export a portable <code>.zip</code> snapshot to keep in Drive or iCloud.
                Repos, projects, tasks, and project-scoped guides are not included.
              </p>
              <div className="backup-actions">
                <a className="btn primary" href="/api/backup/export" download>↓ Export .zip</a>
              </div>
              <div className="backup-cli-tip">
                <span className="muted">CLI alternative:</span> <code>host/backup.sh export [dir]</code>
              </div>
            </section>

            <section className="panel backup-card">
              <div className="row" style={{ justifyContent: "space-between", alignItems: "center" }}>
                <h4 style={{ margin: 0 }}>Import archive</h4>
                <span className="badge">{mode === "overwrite" ? "replaces matches" : "safe merge"}</span>
              </div>
              <p className="muted">
                Restore skills and global guides from a previously exported <code>.zip</code> archive.
              </p>
              <label className="field" style={{ marginBottom: 10 }}>
                Conflict strategy
                <select className="input" value={mode} onChange={(e) => setMode(e.target.value)}>
                  <option value="keep">Keep existing (only add new items)</option>
                  <option value="overwrite">Overwrite existing items with archive</option>
                </select>
              </label>
              {mode === "overwrite" && (
                <div className="inline-warn">
                  Existing skills or global guides with matching names will be replaced.
                </div>
              )}
              <div className="backup-actions">
                <label className={`btn ${busy ? "" : "secondary"}`} style={{ cursor: busy ? "default" : "pointer", opacity: busy ? 0.6 : 1 }}>
                  {busy ? "Importing…" : "↑ Choose .zip to import"}
                  <input type="file" accept=".zip" hidden disabled={busy} onChange={restore} />
                </label>
              </div>
              {report && (
                <div className="backup-report">
                  <div><b>Skills:</b> {summary(report.skills)}</div>
                  <div><b>Guides:</b> {summary(report.guides)}</div>
                  {report.templates && <div><b>Templates:</b> {summary(report.templates)}</div>}
                  {report.reindexing_guides > 0 && (
                    <div className="muted">Reindexing {report.reindexing_guides} guides in the background…</div>
                  )}
                  {report.errors.map((m, i) => <div key={i} className="due-over">⚠ {m}</div>)}
                </div>
              )}
            </section>
          </div>
        )}
      </div>
    </div>
  );
}
