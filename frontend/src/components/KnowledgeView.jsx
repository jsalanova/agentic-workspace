import React, { useEffect, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { api } from "../api.js";
import Markdown from "./Markdown.jsx";
import { dialog } from "./Dialog.jsx";

const EMPTY = { id: null, title: "", content: "", project_id: "", editing: true };

export default function KnowledgeView({ guideId, projects, version, onError }) {
  const [guides, setGuides] = useState([]);
  const [status, setStatus] = useState(null);
  const [form, setForm] = useState(null);
  const [q, setQ] = useState("");
  const [scope, setScope] = useState("");
  const [hits, setHits] = useState(null);
  const [busy, setBusy] = useState(false);
  const [filter, setFilter] = useState("");
  const [loaded, setLoaded] = useState(false);
  const [closed, setClosed] = useState({}); // collapsed groups

  const load = () => {
    api.guides().then(setGuides).catch((e) => onError(e.message)).finally(() => setLoaded(true));
    api.knowledgeStatus().then(setStatus).catch((e) => onError(e.message));
  };
  useEffect(() => { load(); }, [version]);

  const needle = filter.trim().toLowerCase();
  const filtered = guides.filter((g) => !needle || g.title.toLowerCase().includes(needle));
  // "Design Pattern: Observer" belongs to the group "Design Pattern"
  const groupOf = (g) => (g.title.includes(":") ? g.title.split(":")[0].trim() : "Other");
  const shortTitle = (g) => (g.title.includes(":") ? g.title.split(":").slice(1).join(":").trim() : g.title);
  const groups = Object.entries(filtered.reduce((m, g) => { (m[groupOf(g)] ||= []).push(g); return m; }, {}))
    .sort((x, y) => (x[0] === "Other") - (y[0] === "Other") || y[1].length - x[1].length || x[0].localeCompare(y[0]));

  const projectName = (id) => (id ? (projects.find((p) => p.id === id)?.name || `#${id}`) : "Global");

  const open = async (g) => {
    try {
      const d = await api.guide(g.id);
      setForm({ id: d.id, title: d.title, content: d.content, project_id: d.project_id ?? "", editing: false, saved: d.content, savedTitle: d.title });
    } catch (e) { onError(e.message); }
  };

  useEffect(() => { if (guideId) open({ id: guideId }); }, [guideId]);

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
      <div className="row rag-status">
        <span className={`rag-dot ${status ? (status.ok ? "ok" : "bad") : ""}`} />
        <span className="muted">
          {status ? (status.ok ? `Qdrant OK · ${guides.length} guides · ${status.points} chunks indexed` : `Qdrant unavailable: ${status.error}`) : "Checking Qdrant…"}
        </span>
        <button className="btn small" disabled={busy} onClick={reindex}>{busy ? "Reindexing…" : "↻ Reindex"}</button>
        <span className="muted" style={{ marginLeft: "auto" }}>Guides and task documents are indexed in Qdrant; agents query with <code>aw search "question"</code>.</span>
      </div>

      <form className="panel" onSubmit={search}>
                <div className="row">
          <input className="input grow" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search the knowledge base… e.g. How do we name branches?" />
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

      <div className="row" style={{ margin: "14px 0 10px" }}>
        <input className="input grow" style={{ maxWidth: 320 }} value={filter} placeholder="Filter guides by title…"
          onChange={(e) => setFilter(e.target.value)} />
        <span className="muted">{filtered.length} / {guides.length} guides · {groups.length} topics</span>
        {groups.length > 1 && !needle && (
          <span className="row" style={{ marginLeft: "auto", gap: 6 }}>
            <button className="btn small" onClick={() => setClosed({})}>Expand all</button>
            <button className="btn small" onClick={() => setClosed(Object.fromEntries(groups.map(([n]) => [n, true])))}>Collapse all</button>
          </span>
        )}
      </div>
      {!loaded && [0, 1, 2].map((i) => <span key={i} className="skeleton" style={{ height: 44, marginBottom: 10 }} />)}
      {loaded && guides.length === 0 && <div className="empty">No guides yet. Create the first one.</div>}
      {loaded && guides.length > 0 && filtered.length === 0 && <div className="empty">No guides match.</div>}
      {groups.map(([name, items]) => {
        const shut = closed[name] && !needle;
        return (
          <section key={name} className="guide-group">
            <button className="group-head" onClick={() => setClosed({ ...closed, [name]: !closed[name] })}>
              <span className="chev">{shut ? "▸" : "▾"}</span>
              <b>{name}</b>
              <span className="tab-count">{items.length}</span>
            </button>
            {!shut && (
              <div className="guide-rows">
                {items.map((g) => (
                  <div key={g.id} className="guide-row" onClick={() => open(g)}>
                    <span className="guide-title">{shortTitle(g)}</span>
                    {g.project_id && <span className="badge">{projectName(g.project_id)}</span>}
                    <span className="muted guide-size">{g.size >= 1000 ? `${(g.size / 1000).toFixed(1)}k` : g.size} chars</span>
                    <button className="icon-btn danger-hover" title="Delete" onClick={(e) => { e.stopPropagation(); remove(g); }}>🗑</button>
                  </div>
                ))}
              </div>
            )}
          </section>
        );
      })}
    </div>
  );
}
