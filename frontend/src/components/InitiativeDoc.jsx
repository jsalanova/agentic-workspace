import React, { useEffect, useState } from "react";
import { api } from "../api.js";
import MarkdownEditor from "./MarkdownEditor.jsx";
import Markdown from "./Markdown.jsx";
import { dialog } from "./Dialog.jsx";

function Section({ s, first, last, onSaved, onMove, onDelete, onError }) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(s.content);
  const [title, setTitle] = useState(s.title);
  useEffect(() => { setDraft(s.content); setTitle(s.title); }, [s.content, s.title]);
  const dirty = draft !== s.content || title !== s.title;
  const empty = !s.content.trim();

  const save = async () => {
    try { onError(""); onSaved(await api.updateSection(s.id, { title, content: draft })); } catch (e) { onError(e.message); }
  };
  return (
    <div className={`sec ${empty ? "empty" : ""}`}>
      <div className="sec-head" onClick={() => setOpen(!open)}>
        <span className="epic-caret">{open ? "▾" : "▸"}</span>
        <b className="grow">{s.title}</b>
        <span className={`badge ${empty ? "" : "ok"}`}>{empty ? "empty" : s.updated_by === "agent" ? "written by agent" : "written"}</span>
        <span className="sec-actions" onClick={(e) => e.stopPropagation()}>
          <button className="icon-btn" disabled={first} title="Move up" onClick={() => onMove(-1)}>↑</button>
          <button className="icon-btn" disabled={last} title="Move down" onClick={() => onMove(1)}>↓</button>
        </span>
      </div>
      {open && (
        <div className="sec-body">
          <label className="field">Title<input className="input" value={title} onChange={(e) => setTitle(e.target.value)} /></label>
          {s.hint && <p className="muted sec-hint">{s.hint}</p>}
          <MarkdownEditor value={draft} onChange={(e) => setDraft(e.target.value)} minHeight={300} />
          <div className="row" style={{ marginTop: 10 }}>
            <button className="btn primary small" disabled={!dirty || !title.trim()} onClick={save}>Save</button>
            {dirty && <span style={{ color: "var(--gold)" }}>Unsaved changes</span>}
            <button className="btn small danger" style={{ marginLeft: "auto" }} onClick={onDelete}>Delete section</button>
          </div>
        </div>
      )}
    </div>
  );
}

// The initiative's overview document: ordered sections created from an initiative template.
export default function InitiativeDoc({ initiativeId, version, onError }) {
  const [sections, setSections] = useState(null);
  const [templates, setTemplates] = useState([]);
  const [adding, setAdding] = useState("");
  const load = () => api.sections(initiativeId).then(setSections).catch((e) => onError(e.message));
  useEffect(() => { load(); }, [initiativeId, version]);
  useEffect(() => { api.templates("initiative").then(setTemplates).catch(() => {}); }, []);

  const run = async (fn) => { try { onError(""); setSections(await fn()); } catch (e) { onError(e.message); } };
  const move = (i, d) => {
    const ids = sections.map((x) => x.id);
    [ids[i], ids[i + d]] = [ids[i + d], ids[i]];
    run(() => api.reorderSections(initiativeId, ids));
  };
  const remove = async (s) => {
    if (!(await dialog.confirm(`Delete the section "${s.title}" and its content?`, { danger: true, confirmText: "Delete" }))) return;
    try { await api.deleteSection(s.id); load(); } catch (e) { onError(e.message); }
  };
  const addOwn = async (e) => {
    e.preventDefault();
    if (!adding.trim()) return;
    try { await api.addSection(initiativeId, { title: adding.trim() }); setAdding(""); load(); } catch (err) { onError(err.message); }
  };

  if (!sections) return <span className="skeleton" style={{ height: 120 }} />;
  const filled = sections.filter((s) => s.content.trim()).length;
  return (
    <div>
      <div className="row" style={{ justifyContent: "space-between", margin: "12px 0" }}>
        <span className="muted">{sections.length ? `${filled}/${sections.length} sections written` : "No sections yet."}</span>
        {templates.length > 0 && (
          <span className="row">
            <span className="muted">Add missing sections from</span>
            {templates.map((t) => (
              <button key={t.id} className="btn small" onClick={() => run(() => api.sectionsFromTemplate(initiativeId, t.id))}>{t.name}</button>
            ))}
          </span>
        )}
      </div>
      {sections.map((s, i) => (
        <Section key={s.id} s={s} first={i === 0} last={i === sections.length - 1} onError={onError}
          onSaved={(u) => setSections((l) => l.map((x) => (x.id === u.id ? u : x)))}
          onMove={(d) => move(i, d)} onDelete={() => remove(s)} />
      ))}
      <form className="row" style={{ marginTop: 12 }} onSubmit={addOwn}>
        <input className="input grow" placeholder="New section title" value={adding} onChange={(e) => setAdding(e.target.value)} />
        <button className="btn" disabled={!adding.trim()}>Add section</button>
      </form>
    </div>
  );
}
