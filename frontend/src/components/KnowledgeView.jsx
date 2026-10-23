import React, { useEffect, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { api } from "../api.js";
import Markdown from "./Markdown.jsx";
import { dialog } from "./Dialog.jsx";

const PAGE_SIZE = 10;
const EMPTY = { id: null, title: "", content: "", project_id: "", editing: true };

export default function KnowledgeView({ projects, version, onError }) {
  const [guides, setGuides] = useState([]);
  const [status, setStatus] = useState(null);
  const [form, setForm] = useState(null);
  const [q, setQ] = useState("");
  const [scope, setScope] = useState("");
  const [hits, setHits] = useState(null);
  const [busy, setBusy] = useState(false);
  const [filter, setFilter] = useState("");
  const [page, setPage] = useState(0);

  const load = () => {
    api.guides().then(setGuides).catch((e) => onError(e.message));
    api.knowledgeStatus().then(setStatus).catch((e) => onError(e.message));
  };
  useEffect(() => { load(); }, [version]);

  const needle = filter.trim().toLowerCase();
  const filtered = guides.filter((g) => !needle || g.title.toLowerCase().includes(needle));
  const pages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const current = Math.min(page, pages - 1);
  const visible = filtered.slice(current * PAGE_SIZE, (current + 1) * PAGE_SIZE);

  const projectName = (id) => (id ? (projects.find((p) => p.id === id)?.name || `#${id}`) : "Global");

  const open = async (g) => {
    try {
      const d = await api.guide(g.id);
      setForm({ id: d.id, title: d.title, content: d.content, project_id: d.project_id ?? "", editing: false, saved: d.content, savedTitle: d.title });
    } catch (e) { onError(e.message); }
  };

  const save = async (e) => {
    e.preventDefault();
    try {
      onError("");
      if (form.id) await api.updateGuide(form.id, { title: form.title, content: form.content });
      else await api.createGuide({ title: form.title, content: form.content, project_id: form.project_id ? Number(form.project_id) : null });
      setForm(null);
      load();
    } catch (err) { onError(err.message); }
  };

  const dirty = form && form.id && (form.content !== form.saved || form.title !== form.savedTitle);
  const close = async () => {
    if (dirty && !(await dialog.confirm("Discard unsaved changes?", { danger: true, confirmText: "Discard" }))) return;
    setForm(null);
  };

  const remove = async (g) => {
    if (!(await dialog.confirm(`Delete guide "${g.title}"?`, { danger: true, confirmText: "Delete" }))) return;
    try { onError(""); await api.deleteGuide(g.id); load(); } catch (err) { onError(err.message); }
  };

  const reindex = async () => {
    setBusy(true);
    try { onError(""); await api.knowledgeReindex(); load(); } catch (err) { onError(err.message); }
    setBusy(false);
  };

  const search = async (e) => {
    e.preventDefault();
    if (!q.trim()) return;
    try { onError(""); setHits((await api.knowledgeSearch(q.trim(), scope)).hits); } catch (err) { onError(err.message); }
  };

  return (
    <div className="page wide">
      <div className="row" style={{ justifyContent: "space-between" }}>
        <h2 style={{ margin: 0 }}>Knowledge</h2>
        <button className="btn primary" onClick={() => setForm({ ...EMPTY })}>+ New guide</button>
      </div>
      <p className="muted">
        Knowledge base (RAG): your guides and the epic documents are indexed in Qdrant.
        The agent queries it with <code>aw search "question"</code>. Global guides apply to all projects.
      </p>
      <div className="row muted" style={{ gap: 12 }}>
        <span>{status ? (status.ok ? `● Qdrant OK · ${status.points} chunks` : `● Qdrant unavailable: ${status.error}`) : "…"}</span>
        <button className="btn small" disabled={busy} onClick={reindex}>{busy ? "Reindexing…" : "Reindex"}</button>
      </div>

      <form className="panel" onSubmit={search}>
        <h4>Try a search</h4>
        <div className="row">
          <input className="input grow" value={q} onChange={(e) => setQ(e.target.value)} placeholder="How do we name branches?" />
          <select className="input" style={{ width: "auto" }} value={scope} onChange={(e) => setScope(e.target.value)}>
            <option value="">Global only</option>
            {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
          <button className="btn primary">Search</button>
        </div>
        {hits && hits.length === 0 && <p className="muted">No results.</p>}
        {hits && hits.map((h, i) => (
          <div key={i} className="skill-card">
            <h4>{h.title} <span className="badge">{h.score.toFixed(2)}</span></h4>
            {h.heading && <small className="muted">§ {h.heading}</small>}
            <div className="muted" style={{ whiteSpace: "pre-wrap" }}>{h.text}</div>
          </div>
        ))}
      </form>

      <AnimatePresence>
        {form && (
          <motion.div className="modal-bg" onClick={close}
            initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
            <motion.form className="modal guide-modal" onClick={(e) => e.stopPropagation()} onSubmit={save}
              onKeyDown={(e) => e.key === "Escape" && close()}
              initial={{ opacity: 0, y: 24, scale: 0.97 }} animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 24, scale: 0.97 }}>
              <div className="row guide-head">
                {form.editing ? (
                  <input className="input grow" required value={form.title} placeholder="Title" autoFocus={!form.id}
                    onChange={(e) => setForm({ ...form, title: e.target.value })} />
                ) : (
                  <h2 className="grow">{form.title}</h2>
                )}
                {!form.id && (
                  <select className="input" style={{ width: "auto" }} value={form.project_id}
                    onChange={(e) => setForm({ ...form, project_id: e.target.value })}>
                    <option value="">Global</option>
                    {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                  </select>
                )}
                <div className="seg">
                  <button type="button" className={form.editing ? "" : "on"} onClick={() => setForm({ ...form, editing: false })}>Read</button>
                  <button type="button" className={form.editing ? "on" : ""} onClick={() => setForm({ ...form, editing: true })}>Edit</button>
                </div>
              </div>
              {form.editing ? (
                <textarea className="input guide-body" required value={form.content} placeholder="Markdown…"
                  onChange={(e) => setForm({ ...form, content: e.target.value })} />
              ) : (
                <div className="guide-body guide-read">
                  {form.content.trim() ? <Markdown>{form.content}</Markdown> : <span className="muted">Empty guide.</span>}
                </div>
              )}
              <div className="row">
                <button className="btn primary">Save{dirty ? " •" : ""}</button>
                <button type="button" className="btn" onClick={close}>{form.id ? "Close" : "Cancel"}</button>
              </div>
            </motion.form>
          </motion.div>
        )}
      </AnimatePresence>

      {guides.length === 0 && <p className="muted">No guides yet.</p>}
      {guides.length > 0 && (
        <div className="row" style={{ margin: "12px 0" }}>
          <input className="input grow" style={{ maxWidth: 320 }} value={filter} placeholder="Filter guides by title…"
            onChange={(e) => { setFilter(e.target.value); setPage(0); }} />
          <span className="muted">{filtered.length} / {guides.length}</span>
        </div>
      )}
      {guides.length > 0 && filtered.length === 0 && <p className="muted">No guides match.</p>}
      {visible.map((g) => (
        <div key={g.id} className="skill-card">
          <div className="row">
            <div>
              <h4>{g.title} <span className="badge">{projectName(g.project_id)}</span></h4>
              <small className="muted">{g.size} characters</small>
            </div>
            <div className="row">
              <button className="btn small" onClick={() => open(g)} title="Open">📖</button>
              <button className="btn small danger" onClick={() => remove(g)}>🗑</button>
            </div>
          </div>
        </div>
      ))}
      {pages > 1 && (
        <div className="row pager">
          <button className="btn small" disabled={current === 0} onClick={() => setPage(current - 1)}>← Prev</button>
          <span className="muted">Page {current + 1} / {pages}</span>
          <button className="btn small" disabled={current >= pages - 1} onClick={() => setPage(current + 1)}>Next →</button>
        </div>
      )}
    </div>
  );
}
