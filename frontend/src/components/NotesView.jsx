import React, { useEffect, useState } from "react";
import { api } from "../api.js";
import AutoTextarea from "./AutoTextarea.jsx";
import Markdown from "./Markdown.jsx";
import { dialog } from "./Dialog.jsx";

const KINDS = [
  { key: "note", label: "Note", color: "var(--iris)" },
  { key: "decision", label: "Decision", color: "var(--gold)" },
  { key: "achieved", label: "Achieved", color: "var(--foam)" },
  { key: "discarded", label: "Discarded", color: "var(--love)" },
];
const kindMeta = (k) => KINDS.find((x) => x.key === k) || KINDS[0];

// Task journal: human notes about what was decided, achieved or discarded. Agents read it in `aw context`.
export default function NotesView({ taskId, version, onError }) {
  const [notes, setNotes] = useState([]);
  const [kind, setKind] = useState("note");
  const [text, setText] = useState("");
  const [filter, setFilter] = useState("all");
  const [editing, setEditing] = useState(null);
  const [saving, setSaving] = useState(false);

  const load = () => api.journal(taskId).then(setNotes).catch((e) => onError(e?.message || String(e)));
  useEffect(() => { load(); }, [taskId, version]);

  const add = async () => {
    if (!text.trim() || saving) return;
    setSaving(true);
    try {
      await api.addJournal(taskId, kind, text.trim());
      setText("");
      load();
    } catch (e) {
      onError(e?.message || String(e));
    } finally {
      setSaving(false);
    }
  };

  const saveEdit = async () => {
    try {
      await api.editJournal(taskId, editing.id, { kind: editing.kind, content: editing.content });
      setEditing(null);
      load();
    } catch (e) {
      onError(e?.message || String(e));
    }
  };

  const remove = async (n) => {
    if (!(await dialog.confirm("Delete this journal entry?", { danger: true, confirmText: "Delete" }))) return;
    try { await api.deleteJournal(taskId, n.id); load(); } catch (e) { onError(e?.message || String(e)); }
  };

  const shown = notes.filter((n) => filter === "all" || n.kind === filter).slice().reverse();
  const count = (k) => (k === "all" ? notes.length : notes.filter((n) => n.kind === k).length);

  return (
    <div className="page wide notes-layout">
      <aside className="note-form panel">
        <div className="todo-new-head" style={{ marginBottom: 4 }}>
          <h4>New entry</h4>
          <span className="muted" style={{ fontSize: 11.5 }}>Shared in <code>aw context</code></span>
        </div>

        <div className="note-kind-pills" role="radiogroup" aria-label="Entry kind">
          {KINDS.map((k) => (
            <button key={k.key} type="button" role="radio" aria-checked={kind === k.key}
              className={`note-kind-pill ${kind === k.key ? "on" : ""}`}
              style={{ "--kc": k.color }}
              onClick={() => setKind(k.key)}>
              <span className="todo-chip-dot" style={{ background: k.color }} />
              {k.label}
            </button>
          ))}
        </div>

        <AutoTextarea
          className="input"
          placeholder="Record a decision, milestone, or finding (Markdown)…"
          value={text}
          minHeight={130}
          maxHeight={320}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
              e.preventDefault();
              add();
            }
          }}
        />

        <div className="row" style={{ justifyContent: "space-between", alignItems: "center" }}>
          <span className="ctx-kbd-hint muted"><kbd className="kbd">Ctrl</kbd>+<kbd className="kbd">Enter</kbd></span>
          <button type="button" className="btn small primary" onClick={add} disabled={!text.trim() || saving}>
            {saving ? "Adding…" : "Add entry"}
          </button>
        </div>
      </aside>

      <section className="notes-list">
        <div className="kb-topics" role="tablist" aria-label="Filter journal entries" style={{ marginBottom: 14 }}>
          <button type="button" role="tab" aria-selected={filter === "all"}
            className={`kb-topic-chip ${filter === "all" ? "active" : ""}`}
            onClick={() => setFilter("all")}>
            All <span className="kb-topic-n">{count("all")}</span>
          </button>
          {KINDS.map((k) => (
            <button key={k.key} type="button" role="tab" aria-selected={filter === k.key}
              className={`kb-topic-chip ${filter === k.key ? "active" : ""}`}
              onClick={() => setFilter(k.key)}>
              <span className="todo-chip-dot" style={{ background: k.color }} />
              {k.label} <span className="kb-topic-n">{count(k.key)}</span>
            </button>
          ))}
        </div>

        {shown.length === 0 && (
          <div className="panel task-empty">
            <div className="task-empty-icon" aria-hidden="true">✎</div>
            <h3>{notes.length === 0 ? "No journal entries yet" : "No matching entries"}</h3>
            <p className="muted">
              {notes.length === 0
                ? "Log key decisions, completed milestones, or discarded ideas. Agents automatically see them in task context."
                : "No entries match this category filter."}
            </p>
          </div>
        )}

        {shown.map((n) => {
          const meta = kindMeta(n.kind);
          return (
            <article key={n.id} className={`panel note-item k-${n.kind}`} style={{ "--kc": meta.color }}>
              <div className="note-head">
                <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
                  <span className="note-kind-badge">
                    <span className="todo-chip-dot" style={{ background: meta.color }} />
                    {meta.label}
                  </span>
                  <span className="muted" style={{ fontSize: 12 }}>
                    {n.author} · {new Date(n.created_at + "Z").toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hour12: false })}
                  </span>
                </div>
                <div className="row" style={{ gap: 6 }}>
                  <button type="button" className="btn small" onClick={() => setEditing({ id: n.id, kind: n.kind, content: n.content })}>Edit</button>
                  <button type="button" className="btn small danger" onClick={() => remove(n)}>Delete</button>
                </div>
              </div>
              {editing && editing.id === n.id ? (
                <div style={{ marginTop: 10 }}>
                  <AutoTextarea className="input" value={editing.content}
                    onChange={(e) => setEditing({ ...editing, content: e.target.value })} />
                  <div className="row" style={{ marginTop: 8, justifyContent: "space-between", flexWrap: "wrap" }}>
                    <div className="note-kind-pills">
                      {KINDS.map((k) => (
                        <button key={k.key} type="button"
                          className={`note-kind-pill ${editing.kind === k.key ? "on" : ""}`}
                          style={{ "--kc": k.color }}
                          onClick={() => setEditing({ ...editing, kind: k.key })}>
                          <span className="todo-chip-dot" style={{ background: k.color }} />
                          {k.label}
                        </button>
                      ))}
                    </div>
                    <div className="row" style={{ gap: 6 }}>
                      <button type="button" className="btn small" onClick={() => setEditing(null)}>Cancel</button>
                      <button type="button" className="btn small primary" onClick={saveEdit}>Save</button>
                    </div>
                  </div>
                </div>
              ) : (
                <div className="note-body"><Markdown>{n.content}</Markdown></div>
              )}
            </article>
          );
        })}
      </section>
    </div>
  );
}
