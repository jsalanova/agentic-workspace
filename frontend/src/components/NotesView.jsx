import React, { useEffect, useState } from "react";
import { api } from "../api.js";
import AutoTextarea from "./AutoTextarea.jsx";
import Markdown from "./Markdown.jsx";
import { dialog } from "./Dialog.jsx";

const KINDS = [
  ["note", "📝 Note"],
  ["decision", "🧭 Decision"],
  ["achieved", "✅ Achieved"],
  ["discarded", "🚫 Discarded"],
];
const label = (k) => (KINDS.find(([key]) => key === k) || KINDS[0])[1];

// Task journal: human notes about what was decided, achieved or discarded. Agents read it in `aw context`.
export default function NotesView({ taskId, version, onError }) {
  const [notes, setNotes] = useState([]);
  const [kind, setKind] = useState("note");
  const [text, setText] = useState("");
  const [filter, setFilter] = useState("all");
  const [editing, setEditing] = useState(null);

  const load = () => api.journal(taskId).then(setNotes).catch(onError);
  useEffect(() => { load(); }, [taskId, version]);

  const add = async () => {
    if (!text.trim()) return;
    try { await api.addJournal(taskId, kind, text.trim()); setText(""); load(); } catch (e) { onError(e); }
  };
  const saveEdit = async () => {
    try {
      await api.editJournal(taskId, editing.id, { kind: editing.kind, content: editing.content });
      setEditing(null);
      load();
    } catch (e) { onError(e); }
  };
  const remove = async (n) => {
    if (!(await dialog.confirm("Delete this note?", { danger: true, confirmText: "Delete" }))) return;
    try { await api.deleteJournal(taskId, n.id); load(); } catch (e) { onError(e); }
  };

  const shown = notes.filter((n) => filter === "all" || n.kind === filter).slice().reverse();

  const count = (k) => (k === "all" ? notes.length : notes.filter((n) => n.kind === k).length);

  return (
    <div className="page wide notes-layout">
      <aside className="note-form panel">
        <h4 style={{ margin: 0 }}>New entry</h4>
        <span className="muted">What was decided, achieved or discarded. Agents see it in their context.</span>
        <AutoTextarea className="input" placeholder="Write a note (markdown)…" value={text} minHeight={120} maxHeight={320}
          onChange={(e) => setText(e.target.value)} />
        <div className="row">
          <select className="input" style={{ maxWidth: 170 }} value={kind} onChange={(e) => setKind(e.target.value)}>
            {KINDS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </select>
          <button className="btn primary" onClick={add} disabled={!text.trim()}>Add note</button>
        </div>
      </aside>
      <section className="notes-list">
      <div className="chips" style={{ marginBottom: 12 }}>
        {[["all", "All"], ...KINDS].map(([k, l]) => (
          <button key={k} className={`tab ${filter === k ? "active" : ""}`} onClick={() => setFilter(k)}>{l}{count(k) ? <span className="tab-count">{count(k)}</span> : null}</button>
        ))}
      </div>
      {shown.length === 0 && <p className="muted">No notes yet.</p>}
      {shown.map((n) => (
        <div key={n.id} className={`panel note-item k-${n.kind}`}>
          <div className="note-head">
            <span className="note-kind">{label(n.kind)} <span className="muted">· {n.author} · {new Date(n.created_at + "Z").toLocaleString()}</span></span>
            <span>
              <button className="btn small" onClick={() => setEditing({ id: n.id, kind: n.kind, content: n.content })}>Edit</button>{" "}
              <button className="btn small danger" onClick={() => remove(n)}>Delete</button>
            </span>
          </div>
          {editing && editing.id === n.id ? (
            <>
              <AutoTextarea className="input" value={editing.content}
                onChange={(e) => setEditing({ ...editing, content: e.target.value })} />
              <div className="row" style={{ marginTop: 8 }}>
                <select className="input" style={{ maxWidth: 180 }} value={editing.kind}
                  onChange={(e) => setEditing({ ...editing, kind: e.target.value })}>
                  {KINDS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
                </select>
                <button className="btn primary" onClick={saveEdit}>Save</button>
                <button className="btn" onClick={() => setEditing(null)}>Cancel</button>
              </div>
            </>
          ) : <Markdown>{n.content}</Markdown>}
        </div>
      ))}
      </section>
    </div>
  );
}
