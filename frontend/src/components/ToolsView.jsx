import React, { useEffect, useRef, useState } from "react";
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
  const [mode, setMode] = useState("skip");
  const [busy, setBusy] = useState(false);
  const [report, setReport] = useState(null);
  const [tab, setTab] = useState(localStorage.getItem("tools-tab") || "usage");
  const [activeCli, setActiveCli] = useState(() => localStorage.getItem("cli") || "copilot");
  const [installedClis, setInstalledClis] = useState(null);
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [updateInfo, setUpdateInfo] = useState(null);
  const [updateJob, setUpdateJob] = useState(null);
  const [updateErr, setUpdateErr] = useState("");
  const pollRef = useRef(0);
  const pick = (t) => { setTab(t); localStorage.setItem("tools-tab", t); };

  const selectCli = (id) => {
    setActiveCli(id);
    localStorage.setItem("cli", id);
    window.dispatchEvent(new CustomEvent("aw:cli-changed", { detail: id }));
  };

  const load = () => {
    Promise.all([api.skills(), api.guides(), api.templates()])
      .then(([s, g, t]) => {
        setCounts({ skills: s.length, guides: g.filter((x) => !x.project_id).length, templates: t.length });
      })
      .catch((e) => onError(e.message));
  };

  const stopPolling = () => {
    if (pollRef.current) {
      clearInterval(pollRef.current);
      pollRef.current = 0;
    }
  };

  const startPolling = () => {
    stopPolling();
    pollRef.current = setInterval(async () => {
      try {
        const res = await fetch(`${BRIDGE_HTTP}/updates/status`);
        if (!res.ok) return;
        const job = await res.json();
        setUpdateJob(job);
        if (!job.running) {
          stopPolling();
          if (job.state === "ok") {
            setUpdateInfo((prev) => prev ? { ...prev, up_to_date: true, behind: 0, commits: [], current_sha: job.new_sha || prev.current_sha } : null);
            if (job.rebuilt_app) {
              setTimeout(() => window.location.reload(), 1800);
            }
          }
        }
      } catch {
        // Transient disconnect while Docker or the host bridge restarts: keep polling.
      }
    }, 1500);
  };

  const checkUpdates = async () => {
    setCheckingUpdate(true);
    setUpdateErr("");
    try {
      const res = await fetch(`${BRIDGE_HTTP}/updates/check`);
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.detail || `HTTP ${res.status}`);
      setUpdateInfo(data);
    } catch (e) {
      setUpdateErr(e.message === "Failed to fetch" ? "Host terminal bridge is not reachable (start ./host/run.sh)." : e.message);
    } finally {
      setCheckingUpdate(false);
    }
  };

  const applyUpdate = async (stash = false) => {
    setUpdateErr("");
    try {
      const res = await fetch(`${BRIDGE_HTTP}/updates/apply`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ stash }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.detail || `HTTP ${res.status}`);
      setUpdateJob(data);
      startPolling();
    } catch (e) {
      setUpdateErr(e.message === "Failed to fetch" ? "Host terminal bridge is not reachable (start ./host/run.sh)." : e.message);
    }
  };

  useEffect(() => { load(); }, [version]);
  useEffect(() => {
    fetch(`${BRIDGE_HTTP}/health`).then((r) => r.json()).then((h) => setInstalledClis(h?.clis || null)).catch(() => setInstalledClis(null));
    fetch(`${BRIDGE_HTTP}/updates/status`).then((r) => (r.ok ? r.json() : null)).then((job) => {
      if (job && job.state !== "idle") {
        setUpdateJob(job);
        if (job.running) startPolling();
      }
    }).catch(() => {});
    const onCli = (e) => { if (e.detail) setActiveCli(e.detail); };
    window.addEventListener("aw:cli-changed", onCli);
    return () => {
      stopPolling();
      window.removeEventListener("aw:cli-changed", onCli);
    };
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

  const isUpdating = Boolean(updateJob?.running);
  const updateBadge = isUpdating
    ? { cls: "", text: "Updating…" }
    : updateJob?.state === "ok" && (!updateInfo || updateInfo.up_to_date)
      ? { cls: "ok", text: `Updated · ${updateJob.new_sha || updateInfo?.current_sha || "main"}` }
      : updateInfo
        ? updateInfo.up_to_date
          ? { cls: "ok", text: `Up to date · ${updateInfo.current_sha}` }
          : { cls: "warn", text: `${updateInfo.behind} update${updateInfo.behind === 1 ? "" : "s"} available` }
        : null;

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
        <div className="tabs" role="tablist" aria-label="Tools sections">
          {[["usage", "Usage & Quotas"], ["modes", "Agent modes"], ["backup", "Backup & Updates"]].map(([id, label]) => (
            <button key={id} type="button" role="tab" aria-selected={tab === id} className={`tab ${tab === id ? "active" : ""}`} onClick={() => pick(id)}>{label}</button>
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
                <h2 className="section-h2">Export library</h2>
                <span className="badge">{counts ? `${counts.skills} skills · ${counts.guides} guides · ${counts.templates} templates` : "…"}</span>
              </div>
              <p className="muted">
                Skills, global knowledge guides, and templates live only in SQLite. Export a portable <code>.zip</code> snapshot to keep in Drive or iCloud.
                Repos, projects, tasks, and project-scoped guides are not included.
              </p>
              <div className="backup-actions" style={{ flexWrap: "wrap" }}>
                <a className="btn primary" href="/api/backup/export" download>↓ Export .zip</a>
                <a className="btn secondary" href="/api/backup/db-snapshot" download title="Full SQLite database hot backup">↓ Full DB (.db)</a>
              </div>
              <div className="backup-cli-tip">
                <span className="muted">CLI alternative:</span> <code>host/backup.sh export [dir]</code>
              </div>
            </section>

            <section className="panel backup-card">
              <div className="row" style={{ justifyContent: "space-between", alignItems: "center" }}>
                <h2 className="section-h2">Import archive</h2>
                <span className="badge">{mode === "overwrite" ? "replaces matches" : "safe merge"}</span>
              </div>
              <p className="muted">
                Restore skills and global guides from a previously exported <code>.zip</code> archive.
              </p>
              <label className="field" style={{ marginBottom: 10 }}>
                Conflict strategy
                <select className="input" value={mode} onChange={(e) => setMode(e.target.value)}>
                  <option value="skip">Keep existing (only add new items)</option>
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

            <section className="panel backup-card backup-card-wide">
              <div className="row" style={{ justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 10 }}>
                <div>
                  <h2 className="section-h2">Updates</h2>
                  <p className="muted" style={{ marginTop: 4 }}>
                    Check <code>main</code> for newer versions and install updates automatically with backup and database migration.
                  </p>
                </div>
                <div className="row" style={{ gap: 8, flexWrap: "wrap", alignItems: "center" }}>
                  {updateBadge && <span className={`badge ${updateBadge.cls}`}>{updateBadge.text}</span>}
                  {!isUpdating && updateInfo && !updateInfo.up_to_date && (
                    <button type="button" className="btn primary" onClick={() => applyUpdate(Boolean(updateInfo.dirty))}>
                      {updateInfo.dirty ? "Stash & update now" : "Update now"}
                    </button>
                  )}
                  <button type="button" className={updateInfo && !updateInfo.up_to_date ? "btn secondary" : "btn primary"}
                    disabled={checkingUpdate || isUpdating} onClick={checkUpdates}>
                    {checkingUpdate ? "Checking…" : "Check for updates"}
                  </button>
                </div>
              </div>

              {updateErr && <div className="inline-warn">{updateErr}</div>}

              {updateInfo && !updateInfo.up_to_date && !isUpdating && (
                <>
                  {updateInfo.dirty && (
                    <div className="inline-warn">
                      Uncommitted local changes detected. Clicking <b>Stash &amp; update now</b> will stash them safely before pulling.
                    </div>
                  )}
                  <ul className="update-commits">
                    {updateInfo.commits.slice(0, 6).map((c) => (
                      <li key={c.sha}><code>{c.sha}</code> <span>{c.subject}</span></li>
                    ))}
                    {updateInfo.commits.length > 6 && (
                      <li className="muted">…and {updateInfo.commits.length - 6} more commit{updateInfo.commits.length - 6 === 1 ? "" : "s"}</li>
                    )}
                  </ul>
                </>
              )}

              {updateInfo && updateInfo.up_to_date && !isUpdating && updateJob?.state !== "ok" && (
                <div className="muted" style={{ fontSize: 13 }}>
                  You&apos;re running the latest version on <code>{updateInfo.branch}</code> (<code>{updateInfo.current_sha}</code>).
                </div>
              )}

              {isUpdating && (
                <div className="update-status-line">
                  <span>● {updateJob.step || "Updating…"}</span>
                </div>
              )}

              {updateJob?.state === "ok" && !isUpdating && (
                <div className="update-status-line ok">
                  <span>
                    ✓ Updated {updateJob.old_sha && updateJob.new_sha && updateJob.old_sha !== updateJob.new_sha
                      ? `(${updateJob.old_sha} → ${updateJob.new_sha})`
                      : `(${updateJob.new_sha || "latest"})`}.
                    {updateJob.rebuilt_app ? " Reloading app…" : ""}
                    {updateJob.manual_bridge_restart ? " Restart ./host/run.sh to reload the host bridge." : ""}
                  </span>
                  {updateJob.rebuilt_app && (
                    <button type="button" className="btn ghost sm" onClick={() => window.location.reload()}>Reload now</button>
                  )}
                </div>
              )}

              {updateJob?.state === "error" && !isUpdating && (
                <div className="inline-warn">
                  Update failed: {updateJob.error || "Unknown error"}
                </div>
              )}

              {updateJob?.log && (
                <details className="update-log-details" open={updateJob.state === "error"}>
                  <summary>Update log</summary>
                  <pre className="update-log">{updateJob.log}</pre>
                </details>
              )}
            </section>
          </div>
        )}
      </div>
    </div>
  );
}
