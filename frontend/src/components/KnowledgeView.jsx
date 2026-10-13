import React, { useEffect, useState } from "react";
import { api } from "../api.js";
import AutoTextarea from "./AutoTextarea.jsx";

const EMPTY = { id: null, title: "", content: "", project_id: "" };

export default function KnowledgeView({ projects, version, onError }) {
  const [guides, setGuides] = useState([]);
  const [status, setStatus] = useState(null);
  const [form, setForm] = useState(null);
  const [q, setQ] = useState("");
  const [scope, setScope] = useState("");
  const [hits, setHits] = useState(null);
  const [busy, setBusy] = useState(false);

  const load = () => {
    api.guides().then(setGuides).catch((e) => onError(e.message));
    api.knowledgeStatus().then(setStatus).catch((e) => onError(e.message));
  };
  useEffect(() => { load(); }, [version]);

  const projectName = (id) => (id ? (projects.find((p) => p.id === id)?.name || `#${id}`) : "Global");

  const open = async (g) => {
    try {
      const d = await api.guide(g.id);
      setForm({ id: d.id, title: d.title, content: d.content, project_id: d.project_id ?? "" });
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

  const remove = async (g) => {
    if (!window.confirm(`Delete guide "${g.title}"?`)) return;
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
    <div className="page">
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

      {form && (
        <form className="panel" onSubmit={save}>
          <h4>{form.id ? "Edit guide" : "New guide"}</h4>
          <div className="row">
            <input className="input grow" required value={form.title} placeholder="Title"
              onChange={(e) => setForm({ ...form, title: e.target.value })} />
            {!form.id && (
              <select className="input" style={{ width: "auto" }} value={form.project_id}
                onChange={(e) => setForm({ ...form, project_id: e.target.value })}>
                <option value="">Global</option>
                {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
            )}
          </div>
          <AutoTextarea className="input" required value={form.content} placeholder="Markdown…"
            onChange={(e) => setForm({ ...form, content: e.target.value })} />
          <div className="row">
            <button className="btn primary">Save</button>
            <button type="button" className="btn" onClick={() => setForm(null)}>Cancel</button>
          </div>
        </form>
      )}

      {guides.length === 0 && <p className="muted">No guides yet.</p>}
      {guides.map((g) => (
        <div key={g.id} className="skill-card">
          <div className="row">
            <div>
              <h4>{g.title} <span className="badge">{projectName(g.project_id)}</span></h4>
              <small className="muted">{g.size} characters</small>
            </div>
            <div className="row">
              <button className="btn small" onClick={() => open(g)}>🛠</button>
              <button className="btn small danger" onClick={() => remove(g)}>🗑</button>
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}
