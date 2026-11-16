import React, { useEffect, useState } from "react";
import { api } from "../api.js";
import MarkdownEditor from "./MarkdownEditor.jsx";
import { dialog } from "./Dialog.jsx";

const EMPTY = { id: null, name: "", description: "", body: "", kind: "task" };
const KINDS = [["task", "Task"], ["initiative", "Initiative"]];

// Library of task templates: the structure the planner fills in with you when you create a task with an agent.
export default function TemplatesView({ version, onError }) {
  const [list, setList] = useState([]);
  const [loaded, setLoaded] = useState(false);
  const [kind, setKind] = useState("task");
  const [cur, setCur] = useState(null); // { id, name, description, body, kind, saved }

  const load = () => api.templates(kind).then(setList).catch((e) => onError(e.message)).finally(() => setLoaded(true));
  useEffect(() => { load(); }, [version, kind]);
  useEffect(() => { if (!cur && list.length) pick(list[0]); }, [list]);
  const switchKind = async (k) => {
    if (k === kind) return;
    if (dirty && !(await dialog.confirm("Discard the unsaved changes?", { confirmText: "Discard" }))) return;
    setCur(null); setList([]); setLoaded(false); setKind(k);
  };

  const pick = async (t) => {
    if (cur && dirty && !(await dialog.confirm("Discard the unsaved changes?", { confirmText: "Discard" }))) return;
    setCur({ ...t, saved: JSON.stringify([t.name, t.description, t.body]) });
  };
  const dirty = cur && JSON.stringify([cur.name, cur.description, cur.body]) !== cur.saved;
  const set = (k) => (e) => setCur({ ...cur, [k]: e.target.value });

  const create = () => setCur({ ...EMPTY, kind, body: kind === "initiative" ? "## Summary\nWhat should this section contain?\n" : "", saved: "" });

  const save = async (e) => {
    e.preventDefault();
    try {
      onError("");
      const payload = { name: cur.name, description: cur.description, body: cur.body, kind };
      const t = await (cur.id ? api.updateTemplate(cur.id, payload) : api.createTemplate(payload));
      await load();
      setCur({ ...t, saved: JSON.stringify([t.name, t.description, t.body]) });
    } catch (err) { onError(err.message); }
  };

  const remove = async () => {
    if (!(await dialog.confirm(`Delete template "${cur.name}"?`, { danger: true, confirmText: "Delete" }))) return;
    try { await api.deleteTemplate(cur.id); setCur(null); await load(); } catch (err) { onError(err.message); }
  };

  return (
    <div className="page wide">
      <div className="row" style={{ justifyContent: "space-between" }}>
        <div>
          <h2 style={{ margin: 0 }}>Templates</h2>
          <span className="muted">{kind === "task"
            ? <>Structures the planner fills in with you when you create a task with an agent. Mark sections as <b>(Mandatory)</b> so it won't skip them.</>
            : <>Layout of an initiative's overview document: every <code>## Heading</code> becomes a section and the text under it is the guidance for what to write.</>}</span>
        </div>
        <span className="seg">
          {KINDS.map(([k, l]) => <button key={k} className={kind === k ? "on" : ""} onClick={() => switchKind(k)}>{l}</button>)}
        </span>
        <button className="btn primary" onClick={create}>+ New template</button>
      </div>
      <div className="docs-layout" style={{ marginTop: 16 }}>
        <div className="docs-list">
          {!loaded && [0, 1].map((i) => <span key={i} className="skeleton" style={{ height: 52 }} />)}
          {list.map((t) => (
            <button key={t.id} className={`doc-item ${cur && cur.id === t.id ? "on" : ""}`} onClick={() => pick(t)}>
              <b>{t.name}</b>
              <span className="muted clamp-1">{t.description || "No description"}</span>
            </button>
          ))}
          {loaded && list.length === 0 && <div className="empty">No templates yet.</div>}
        </div>
        {cur ? (
          <form onSubmit={save}>
            <div className="row" style={{ alignItems: "flex-start" }}>
              <label className="field" style={{ width: 260 }}>Name
                <input className="input" value={cur.name} onChange={set("name")} required autoFocus={!cur.id} />
              </label>
              <label className="field grow">Description
                <input className="input" value={cur.description} onChange={set("description")} placeholder="When to use this template" />
              </label>
            </div>
            <MarkdownEditor value={cur.body} onChange={set("body")} minHeight={520}
              placeholder={"## Goal & Context (Mandatory)\n- Problem:\n\n## Scope (Mandatory)\n…"} />
            <div className="row" style={{ marginTop: 12 }}>
              <button className="btn primary" disabled={!dirty || !cur.body.trim()}>Save</button>
              {dirty && <span className="muted">Unsaved changes</span>}
              {cur.id && <button type="button" className="btn small danger" style={{ marginLeft: "auto" }} onClick={remove}>Delete</button>}
            </div>
          </form>
        ) : loaded && <div className="empty">Pick a template or create one.</div>}
      </div>
    </div>
  );
}
