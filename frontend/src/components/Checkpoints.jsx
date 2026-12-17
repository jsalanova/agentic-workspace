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
      `Restore #${row.id} “${row.name}”? This will change ${files.length} files, including ${files.filter((f) => f.action === "delete").length} deletions. Stop any agents editing these files first. A backup will be saved before restoring.`,
      { danger: true, confirmText: "Restore files" })) return;
    setComparison(null);
    try {
      const backup = await api.restoreCheckpoint(taskId, row.id, preview);
      setMessage(`Restored #${row.id}. Previous files saved in backup #${backup.id}.`);
    } finally { setRefresh((n) => n + 1); }
  });

  return (
    <div className="page wide checkpoints">
      <h2>Checkpoints</h2>
      <p className="meta">Each new Executor starts with a checkpoint. Saves unstaged changes and non-ignored new files, not commits or staged changes. Restoring requires the same HEAD and staging area.</p>
      <form className="panel" onSubmit={save}>
        <input className="input" aria-label="Checkpoint name" placeholder="Checkpoint name" maxLength={160} value={name} disabled={busy} onChange={(e) => setName(e.target.value)} />
        <input className="input" aria-label="Description" placeholder="Description (optional)" maxLength={2000} value={description} disabled={busy} onChange={(e) => setDescription(e.target.value)} />
        <button className="btn primary" disabled={busy || !name.trim()}>Save checkpoint</button>
      </form>
      {message && <p role="status">{message}</p>}
      {rows?.length > 0 && <label className="review-bar">Compare from
        <select className="input" disabled={busy} value={other} onChange={(e) => { setOther(e.target.value); setComparison(null); }}>
          <option value="">Current workspace</option>
          {rows.map((row) => <option key={row.id} value={row.id}>#{row.id} {row.name}</option>)}
        </select>
      </label>}
      {rows === null && <p>Loading checkpoints…</p>}
      {rows?.length === 0 && <p>No checkpoints yet.</p>}
      {rows?.map((row) => (
        <section className="panel" key={row.id}>
          <div className="review-bar">
            <strong>#{row.id} {row.name}</strong>
            <span className="badge">{row.source}</span>
            <button className="btn" disabled={busy || Number(other) === row.id} onClick={() => compare(row)}>
              {other ? "Compare" : "Preview restore"}
            </button>
          </div>
          <div className="meta">{new Date(row.created_at + "Z").toLocaleString()} {row.agent}</div>
          {row.description && <p>{row.description}</p>}
          {row.repos.map((repo) => <details key={repo.id}>
            <summary>{repo.name} · {repo.branch} · {repo.head.slice(0, 8)} · {repo.files.length} local changes</summary>
            {repo.files.map((file) => <div key={file}>{file}</div>)}
          </details>)}
          {comparison?.row.id === row.id && <div>
            <h3>{other ? `#${other}` : "Current workspace"} → #{row.id}</h3>
            {!comparison.files.length && <p>No differences.</p>}
            {comparison.files.map((file) => <details key={`${file.repo}/${file.path}`}>
              <summary><span className={`badge ${file.action === "delete" ? "fail" : "active"}`}>{file.action}</span> {file.repo}/{file.path}</summary>
              {file.before_mode !== file.after_mode && <small>Mode: {file.before_mode || "—"} → {file.after_mode || "—"}</small>}
              <pre>{file.diff}</pre>
            </details>)}
            {comparison.preview && comparison.files.length > 0 &&
              <button className="btn danger" disabled={busy} onClick={restore}>Restore checkpoint</button>}
          </div>}
        </section>
      ))}
    </div>
  );
}
