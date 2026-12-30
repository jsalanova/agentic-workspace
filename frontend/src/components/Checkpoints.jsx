import React, { useEffect, useState } from "react";
import { api } from "../api.js";
import { dialog } from "./Dialog.jsx";

export default function Checkpoints({ taskId, version, onError }) {
  const [rows, setRows] = useState(null);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [other, setOther] = useState("");
  const [comparison, setComparison] = useState(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [refresh, setRefresh] = useState(0);

  useEffect(() => {
    let disposed = false;
    api.checkpoints(taskId).then((data) => { if (!disposed) setRows(data); })
      .catch((e) => { if (!disposed) onError(e.message); });
    return () => { disposed = true; };
  }, [taskId, version, refresh]);

  const run = async (fn) => {
    setBusy(true);
    onError("");
    setMessage("");
    try { await fn(); }
    catch (e) { setComparison(null); onError(e.message); }
    finally { setBusy(false); }
  };

  const save = (event) => {
    event.preventDefault();
    if (!name.trim()) return;
    run(async () => {
      const row = await api.checkpoint(taskId, { name: name.trim(), description: description.trim() });
      setName("");
      setDescription("");
      setMessage(`Saved checkpoint #${row.id}.`);
      setRefresh((n) => n + 1);
    });
  };

  const compare = (row) => run(async () => {
    setComparison({ ...await api.compareCheckpoint(taskId, row.id, other || null), row });
  });

  const restore = () => run(async () => {
    const { row, files, preview } = comparison;
    if (!await dialog.confirm(
      `Restore #${row.id} "${row.name}"? This will change ${files.length} files, including ${files.filter((f) => f.action === "delete").length} deletions. Stop any agents editing these files first. A backup will be saved before restoring.`,
      { danger: true, confirmText: "Restore files" })) return;
    setComparison(null);
    try {
      const backup = await api.restoreCheckpoint(taskId, row.id, preview);
      setMessage(`Restored #${row.id}. Previous files saved in backup #${backup.id}.`);
    } finally { setRefresh((n) => n + 1); }
  });

  return (
    <div className="page wide checkpoints">
      <div className="task-tab-head">
        <div>
          <h3>Checkpoints</h3>
          <p className="muted">
            Snapshots of unstaged changes and untracked files. Each new Executor session saves one automatically; restoring requires the same HEAD and staging area.
          </p>
        </div>
      </div>

      {message && <div className="panel task-inline-notice ok" role="status">{message}</div>}

      <div className="chk-layout">
        <section className="chk-list">
          {rows?.length > 0 && (
            <div className="chk-compare-bar">
              <span className="muted" style={{ fontSize: 12.5 }}>Compare against:</span>
              <select className="input chk-compare-select" disabled={busy} value={other}
                onChange={(e) => { setOther(e.target.value); setComparison(null); }}>
                <option value="">Current workspace</option>
                {rows.map((row) => <option key={row.id} value={row.id}>#{row.id} · {row.name}</option>)}
              </select>
            </div>
          )}

          {rows === null && <span className="skeleton" style={{ height: 120 }} />}

          {rows?.length === 0 && (
            <div className="panel task-empty">
              <div className="task-empty-icon" aria-hidden="true">↺</div>
              <h3>No checkpoints yet</h3>
              <p className="muted">
                Save a manual checkpoint on the right before risky edits, or launch an Executor terminal to capture one automatically.
              </p>
            </div>
          )}

          {rows?.map((row) => (
            <article className="panel chk-card" key={row.id}>
              <div className="chk-card-head">
                <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
                  <strong>#{row.id} {row.name}</strong>
                  <span className="badge">{row.source}</span>
                </div>
                <button type="button" className="btn small" disabled={busy || Number(other) === row.id} onClick={() => compare(row)}>
                  {other ? "Compare" : "Preview restore"}
                </button>
              </div>
              <div className="muted" style={{ fontSize: 12 }}>
                {new Date(row.created_at + "Z").toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hour12: false })}
                {row.agent ? ` · ${row.agent}` : ""}
              </div>
              {row.description && <p className="chk-desc">{row.description}</p>}
              {row.repos.map((repo) => (
                <details key={repo.id} className="review-details">
                  <summary>{repo.name} · <span className="mono">{repo.branch}</span> · <span className="mono">{repo.head ? repo.head.slice(0, 8) : "no commits"}</span> · {repo.files.length} local changes</summary>
                  <div className="chk-file-list">
                    {repo.files.map((file) => <div key={file} className="mono">{file}</div>)}
                  </div>
                </details>
              ))}
              {comparison?.row.id === row.id && (
                <div className="chk-diff-box">
                  <div className="details-subhead">
                    <h4>{other ? `#${other}` : "Current workspace"} → #{row.id}</h4>
                    {comparison.preview && comparison.files.length > 0 && (
                      <button type="button" className="btn small danger" disabled={busy} onClick={restore}>Restore checkpoint</button>
                    )}
                  </div>
                  {!comparison.files.length && <p className="muted" style={{ margin: 0 }}>No differences.</p>}
                  {comparison.files.map((file) => (
                    <details key={`${file.repo}/${file.path}`} className="review-details">
                      <summary>
                        <span className={`badge ${file.action === "delete" ? "fail" : "ok"}`}>{file.action}</span>{" "}
                        <span className="mono">{file.repo}/{file.path}</span>
                      </summary>
                      {file.before_mode !== file.after_mode && <small className="muted">Mode: {file.before_mode || "—"} → {file.after_mode || "—"}</small>}
                      <pre className="combined" style={{ marginTop: 6 }}>{file.diff}</pre>
                    </details>
                  ))}
                </div>
              )}
            </article>
          ))}
        </section>

        <aside className="todo-new chk-composer">
          <div className="todo-new-head">
            <h4>Save checkpoint</h4>
          </div>
          <form className="todo-form" onSubmit={save}>
            <label className="field" style={{ margin: 0 }}>
              <span>Name</span>
              <input className="input" aria-label="Checkpoint name" placeholder="e.g. before-auth-refactor" maxLength={160}
                value={name} disabled={busy} onChange={(e) => setName(e.target.value)} />
            </label>
            <label className="field" style={{ margin: 0 }}>
              <span>Description <span className="field-opt">optional</span></span>
              <textarea className="input todo-notes-input" rows={2} aria-label="Description" placeholder="What state is this snapshot capturing?"
                maxLength={2000} value={description} disabled={busy} onChange={(e) => setDescription(e.target.value)} />
            </label>
            <button type="submit" className="btn primary todo-submit-full" disabled={busy || !name.trim()}>
              {busy ? "Saving…" : "Save checkpoint"}
            </button>
          </form>
        </aside>
      </div>
    </div>
  );
}
