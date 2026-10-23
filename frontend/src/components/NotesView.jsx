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

// Epic journal: human notes about what was decided, achieved or discarded. Agents read it in `aw context`.
export default function NotesView({ epicId, version, onError }) {
  const [notes, setNotes] = useState([]);
  const [kind, setKind] = useState("note");
  const [text, setText] = useState("");
  const [filter, setFilter] = useState("all");
  const [editing, setEditing] = useState(null);

  const load = () => api.journal(epicId).then(setNotes).catch(onError);
  useEffect(() => { load(); }, [epicId, version]);

  const add = async () => {
    if (!text.trim()) return;
    try { await api.addJournal(epicId, kind, text.trim()); setText(""); load(); } catch (e) { onError(e); }
  };
  const saveEdit = async () => {
    try {
      await api.editJournal(epicId, editing.id, { kind: editing.kind, content: editing.content });
      setEditing(null);
      load();
    } catch (e) { onError(e); }
  };
  const remove = async (n) => {
    if (!(await dialog.confirm("Delete this note?", { danger: true, confirmText: "Delete" }))) return;
    try { await api.deleteJournal(epicId, n.id); load(); } catch (e) { onError(e); }
  };

  const shown = notes.filter((n) => filter === "all" || n.kind === filter).slice().reverse();

  return (
    <div className="page wide">
      <p className="muted">Epic journal: what was decided, achieved or discarded. Agents see it in their context.</p>
      <div className="note-form panel">
        <AutoTextarea className="input" placeholder="Write a note (markdown)…" value={text}
          onChange={(e) => setText(e.target.value)} />
        <div className="row">
          <select className="input" style={{ maxWidth: 180 }} value={kind} onChange={(e) => setKind(e.target.value)}>
            {KINDS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </select>
          <button className="btn primary" onClick={add} disabled={!text.trim()}>Add note</button>
        </div>
      </div>
      <div className="chips" style={{ marginBottom: 12 }}>
        {[["all", "All"], ...KINDS].map(([k, l]) => (
          <button key={k} className={`tab ${filter === k ? "active" : ""}`} onClick={() => setFilter(k)}>{l}</button>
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
    </div>
  );
}
