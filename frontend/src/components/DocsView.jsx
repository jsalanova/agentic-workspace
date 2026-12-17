import React, { useEffect, useState } from "react";
import { api } from "../api.js";
import Markdown from "./Markdown.jsx";
import MarkdownEditor from "./MarkdownEditor.jsx";
import { dialog } from "./Dialog.jsx";

// Task documents (research, proposal, spec, design...) written by agents or humans.
export default function DocsView({ task, initialDoc, projectId, version, onOpenTask, onPlan, onError }) {
  const taskId = task.id;
  const [docs, setDocs] = useState([]);
  const [current, setCurrent] = useState(null); // { name, content, saved, isNew, editing }

  const loadList = () => api.docs(taskId).then(setDocs).catch((e) => onError(e.message));
  useEffect(() => { loadList(); }, [taskId, version]);

  // Pick up an agent's update unless there are unsaved edits.
  useEffect(() => {
    if (!current || current.isNew || current.content !== current.saved) return;
    api.doc(taskId, current.name).then((d) => setCurrent((c) =>
      c && c.name === d.name && c.content === c.saved ? { ...c, content: d.content, saved: d.content } : c)).catch(() => {});
  }, [version]);

  const open = async (name) => {
    try { onError(""); const d = await api.doc(taskId, name); setCurrent({ name, content: d.content, saved: d.content, editing: false }); }
    catch (e) { onError(e.message); }
  };

  const DOC_ORDER = ["proposal", "spec", "design"];
  const sorted = [...docs].sort((a, b) => (DOC_ORDER.indexOf(a.name) + 1 || 99) - (DOC_ORDER.indexOf(b.name) + 1 || 99));
  useEffect(() => {
    if (!current && sorted.length) open((sorted.find((d) => d.name === initialDoc) || sorted[0]).name);
  }, [docs]);

  const create = async () => {
    const name = await dialog.prompt("Document name (lowercase letters, digits, - or _):", "research-", { title: "New document", confirmText: "Create" });
    if (!name || !name.trim()) return;
    setCurrent({ name: name.trim(), content: "", saved: "", isNew: true, editing: true });
  };

  const save = async () => {
    try {
      onError("");
      await api.writeDoc(taskId, current.name, current.content);
      setCurrent({ ...current, saved: current.content, isNew: false });
      loadList();
    } catch (e) { onError(e.message); }
  };

  const remove = async () => {
    if (!(await dialog.confirm(`Delete "${current.name}"?`, { danger: true, confirmText: "Delete" }))) return;
    try { if (!current.isNew) await api.deleteDoc(taskId, current.name); setCurrent(null); loadList(); }
    catch (e) { onError(e.message); }
  };

  const [newTask, setNewTask] = useState(null); // { title, busy }
  const startTask = () => {
    const heading = (current.content.match(/^#\s+(.+)$/m) || [])[1];
    setNewTask({ title: (heading || current.name).trim().slice(0, 300), busy: false });
  };
  // Creates a task in the same project and repos, and copies the document into it so the planner can start from it.
  const createTask = async (e) => {
    e.preventDefault();
    setNewTask((n) => ({ ...n, busy: true }));
    try {
      onError("");
      const created = await api.createTask(projectId, {
        title: newTask.title.trim(),
        description: `Created from document "${current.name}" of task #${taskId} "${task.title}". Read it with \`aw doc show ${current.name}\`.`,
        repo_ids: task.repo_ids,
      });
      await api.writeDoc(created.id, current.name, current.content);
      setNewTask(null);
      onOpenTask(created.id);
    } catch (err) { onError(err.message); setNewTask((n) => n && { ...n, busy: false }); }
  };

  const dirty = current && current.content !== current.saved;

  return (
    <div className="page wide docs-layout">
      <aside className="docs-list">
        <button className="btn small primary" onClick={create}>+ New document</button>
        {sorted.map((d) => (
          <button key={d.name} className={`doc-item ${current && current.name === d.name ? "on" : ""}`}
            title={`${d.size} B · ${d.updated_by}`} onClick={() => open(d.name)}>
            <span>{d.name}</span><span className="muted">{d.updated_by}</span>
          </button>
        ))}
        {current && current.isNew && <span className="doc-item on"><span>{current.name}</span><span className="muted">new</span></span>}
        {docs.length === 0 && !current && <span className="muted">No documents yet. Agents write them with <code>aw doc</code>.</span>}
      </aside>
      <section className="docs-main">
        {current ? (
          <>
            <div className="row" style={{ justifyContent: "space-between" }}>
              <h4 style={{ margin: 0 }}>{current.name}{dirty ? " •" : ""}</h4>
              <div className="seg">
                <button className={current.editing ? "" : "on"} onClick={() => setCurrent({ ...current, editing: false })}>Read</button>
                <button className={current.editing ? "on" : ""} onClick={() => setCurrent({ ...current, editing: true })}>Edit</button>
              </div>
            </div>
            <div style={{ marginTop: 10 }}>
              {current.editing ? (
                <MarkdownEditor value={current.content} minHeight={Math.max(380, window.innerHeight - 380)}
                  onChange={(e) => setCurrent({ ...current, content: e.target.value })} />
              ) : (
                <div className="panel doc-read">
                  {current.content.trim() ? <Markdown>{current.content}</Markdown> : <span className="muted">Empty document.</span>}
                </div>
              )}
            </div>
            <div className="row" style={{ marginTop: 10 }}>
              {current.editing && <button className="btn primary" onClick={save} disabled={!dirty || !current.content.trim()}>Save</button>}
              <button className="btn" onClick={() => onPlan(current.name)} disabled={dirty || current.isNew || !current.content.trim()}
                title="Opens a Planner terminal in this task that starts from this document (save your changes first)">🧭 Plan subtasks from this document</button>
              <button className="btn" onClick={startTask} disabled={dirty || current.isNew || !current.content.trim()}
                title="Creates a task with this document as its starting point (save your changes first)">↗ Create task from this document</button>
              <button className="btn danger" style={{ marginLeft: "auto" }} onClick={remove}>Delete</button>
            </div>
          </>
        ) : <div className="empty">Select or create a document.</div>}
      </section>
    {newTask && (
        <div className="modal-bg" onClick={() => !newTask.busy && setNewTask(null)}>
          <form className="modal" onClick={(e) => e.stopPropagation()} onSubmit={createTask}>
            <h2>Create task from "{current.name}"</h2>
            <p className="muted">It is created in this project, with the same repos, and the document is copied to the new task. Then open a Planner to break it down.</p>
            <label className="field">Task title
              <input className="input" autoFocus required value={newTask.title}
                onChange={(e) => setNewTask({ ...newTask, title: e.target.value })} />
            </label>
            <div className="row">
              <button className="btn primary" disabled={newTask.busy || !newTask.title.trim()}>{newTask.busy ? "Creating…" : "Create task"}</button>
              <button type="button" className="btn" disabled={newTask.busy} onClick={() => setNewTask(null)}>Cancel</button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
