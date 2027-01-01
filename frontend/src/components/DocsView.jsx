import React, { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../api.js";
import Markdown from "./Markdown.jsx";
import MarkdownEditor from "./MarkdownEditor.jsx";
import { dialog } from "./Dialog.jsx";
import useFocusTrap from "../useFocusTrap.js";

const DOC_ORDER = ["proposal", "spec", "design"];

// Task documents (research, proposal, spec, design...) written by agents or humans.
export default function DocsView({ task, initialDoc, projectId, version, onOpenTask, onPlan, onDirtyChange, onError }) {
  const taskId = task.id;
  const [docs, setDocs] = useState([]);
  const [current, setCurrent] = useState(null); // { name, content, saved, isNew, editing }
  const [saving, setSaving] = useState(false);

  const loadList = () => api.docs(taskId).then(setDocs).catch((e) => onError(e.message));
  useEffect(() => { loadList(); }, [taskId, version]);

  // Pick up an agent's update unless there are unsaved edits.
  useEffect(() => {
    if (!current || current.isNew || current.content !== current.saved) return;
    api.doc(taskId, current.name).then((d) => setCurrent((c) =>
      c && c.name === d.name && c.content === c.saved ? { ...c, content: d.content, saved: d.content } : c)).catch(() => {});
  }, [version]);

  const confirmLeaveDirty = async () => {
    if (!current || current.content === current.saved) return true;
    return dialog.confirm(`Discard unsaved changes to "${current.name}"?`, { danger: true, confirmText: "Discard" });
  };

  const open = async (name) => {
    if (current && current.name === name && !current.isNew) return;
    if (!(await confirmLeaveDirty())) return;
    try {
      onError("");
      const d = await api.doc(taskId, name);
      setCurrent({ name, content: d.content, saved: d.content, editing: false });
    } catch (e) {
      onError(e.message);
    }
  };

  const sorted = [...docs].sort((a, b) => (DOC_ORDER.indexOf(a.name) + 1 || 99) - (DOC_ORDER.indexOf(b.name) + 1 || 99));
  const missingStandard = DOC_ORDER.filter((n) => !docs.some((d) => d.name === n) && current?.name !== n);

  useEffect(() => {
    if (!current && sorted.length) open((sorted.find((d) => d.name === initialDoc) || sorted[0]).name);
  }, [docs]);

  const startNewDoc = async (presetName) => {
    if (!(await confirmLeaveDirty())) return;
    let name = presetName;
    if (!name) {
      const entered = await dialog.prompt("Document name (lowercase letters, digits, - or _):", "research-", {
        title: "New document",
        confirmText: "Create",
      });
      if (!entered || !entered.trim()) return;
      name = entered.trim();
    }
    setCurrent({ name, content: `# ${name.charAt(0).toUpperCase() + name.slice(1)}\n\n`, saved: "", isNew: true, editing: true });
  };

  const save = async () => {
    if (!current || saving || !current.content.trim()) return;
    setSaving(true);
    try {
      onError("");
      await api.writeDoc(taskId, current.name, current.content);
      setCurrent((c) => c && { ...c, saved: c.content, isNew: false });
      loadList();
    } catch (e) {
      onError(e.message);
    } finally {
      setSaving(false);
    }
  };

  const remove = async () => {
    if (!(await dialog.confirm(`Delete "${current.name}"?`, { danger: true, confirmText: "Delete" }))) return;
    try {
      if (!current.isNew) await api.deleteDoc(taskId, current.name);
      setCurrent(null);
      loadList();
    } catch (e) {
      onError(e.message);
    }
  };

  const [newTask, setNewTask] = useState(null); // { title, busy, error }
  const modalRef = useRef(null);
  const closeNewTask = useCallback(() => { if (!newTask?.busy) setNewTask(null); }, [newTask?.busy]);
  useFocusTrap(modalRef, Boolean(newTask), closeNewTask);
  const startTask = () => {
    const heading = (current.content.match(/^#\s+(.+)$/m) || [])[1];
    setNewTask({ title: (heading || current.name).trim().slice(0, 300), busy: false, error: "" });
  };

  const createTask = async (e) => {
    e.preventDefault();
    setNewTask((n) => ({ ...n, busy: true, error: "" }));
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
    } catch (err) {
      setNewTask((n) => n && { ...n, busy: false, error: err?.message || String(err) });
    }
  };

  const dirty = Boolean(current && current.content !== current.saved);
  useEffect(() => {
    onDirtyChange?.(dirty);
    return () => onDirtyChange?.(false);
  }, [dirty, onDirtyChange]);
  const tokens = current ? Math.round(current.content.length / 4) : 0;

  return (
    <div className="page wide docs-layout">
      <aside className="docs-rail panel">
        <div className="docs-rail-head">
          <span className="tpl-side-label" style={{ margin: 0 }}>Documents</span>
          <button type="button" className="btn small primary" onClick={() => startNewDoc()}>+ New</button>
        </div>

        <div className="docs-rail-list">
          {sorted.map((d) => (
            <button key={d.name} type="button"
              className={`doc-item ${current && current.name === d.name ? "on" : ""}`}
              title={`${d.size} B · updated by ${d.updated_by}`}
              onClick={() => open(d.name)}>
              <span className="doc-item-name">{d.name}</span>
              <span className="doc-item-meta muted">{d.updated_by}</span>
            </button>
          ))}
          {current && current.isNew && (
            <div className="doc-item on draft">
              <span className="doc-item-name">{current.name}</span>
              <span className="doc-item-meta muted">draft</span>
            </div>
          )}
          {docs.length === 0 && !current && (
            <p className="muted" style={{ fontSize: 12.5, margin: "4px 2px", lineHeight: 1.5 }}>
              Agents write documents with <code>aw doc</code>, or create one below.
            </p>
          )}
        </div>

        {missingStandard.length > 0 && (
          <div className="docs-presets">
            <span className="tpl-side-label">Quick start</span>
            <div className="docs-preset-row">
              {missingStandard.map((name) => (
                <button key={name} type="button" className="todo-qchip" onClick={() => startNewDoc(name)}>
                  + {name}
                </button>
              ))}
            </div>
          </div>
        )}
      </aside>

      <section
        className="docs-workspace"
        onKeyDown={(e) => {
          if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s" && current?.editing) {
            e.preventDefault();
            save();
          }
        }}
      >
        {current ? (
          <div className="panel docs-sheet">
            <div className="docs-sheet-head">
              <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
                <h3 className="docs-sheet-title">{current.name}</h3>
                {dirty && <span className="ctx-status dirty">Unsaved</span>}
                <span className="muted mono" style={{ fontSize: 12 }}>~{tokens.toLocaleString()} tok</span>
              </div>
              <div className="row" style={{ gap: 8 }}>
                <div className="seg" role="tablist">
                  <button type="button" role="tab" aria-selected={!current.editing} className={current.editing ? "" : "on"}
                    onClick={() => setCurrent({ ...current, editing: false })}>Read</button>
                  <button type="button" role="tab" aria-selected={current.editing} className={current.editing ? "on" : ""}
                    onClick={() => setCurrent({ ...current, editing: true })}>Edit</button>
                </div>
                {current.editing && (
                  <button type="button" className="btn small primary" onClick={save}
                    disabled={!dirty || !current.content.trim() || saving}>
                    {saving ? "Saving…" : "Save"}
                  </button>
                )}
              </div>
            </div>

            <div className="docs-sheet-body">
              {current.editing ? (
                <MarkdownEditor value={current.content} minHeight={Math.max(380, window.innerHeight - 400)}
                  onChange={(e) => setCurrent({ ...current, content: e.target.value })} />
              ) : (
                <div className="doc-read">
                  <div className="guide-prose sk-prose">
                    {current.content.trim() ? <Markdown>{current.content}</Markdown> : <span className="muted">Empty document.</span>}
                  </div>
                </div>
              )}
            </div>

            <div className="docs-sheet-foot">
              <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
                <button type="button" className="btn small" onClick={() => onPlan(current.name)}
                  disabled={dirty || current.isNew || !current.content.trim()}
                  title="Opens a Planner terminal in this task starting from this document">
                  Plan subtasks
                </button>
                <button type="button" className="btn small" onClick={startTask}
                  disabled={dirty || current.isNew || !current.content.trim()}
                  title="Creates a new task seeded with this document">
                  ↗ Create task from doc
                </button>
              </div>
              <button type="button" className="btn small danger" onClick={remove}>Delete</button>
            </div>
          </div>
        ) : (
          <div className="panel task-empty">
            <div className="task-empty-icon" aria-hidden="true">📄</div>
            <h3>No documents yet</h3>
            <p className="muted">
              Capture the task&apos;s <code>proposal</code>, <code>spec</code>, or <code>design</code> here. Agents read and update them via <code>aw doc</code>.
            </p>
            <div className="row" style={{ gap: 8, justifyContent: "center", flexWrap: "wrap" }}>
              <button type="button" className="btn small primary" onClick={() => startNewDoc("proposal")}>+ Create proposal</button>
              <button type="button" className="btn small" onClick={() => startNewDoc()}>+ Custom document</button>
            </div>
          </div>
        )}
      </section>

      {newTask && (
        <div className="modal-bg" onClick={closeNewTask}>
          <form ref={modalRef} className="modal" role="dialog" aria-modal="true" aria-labelledby="new-task-doc-title" tabIndex={-1} onClick={(e) => e.stopPropagation()} onSubmit={createTask}>
            <h2 id="new-task-doc-title">Create task from &ldquo;{current.name}&rdquo;</h2>
            <p className="muted">Created in this project with the same repositories, copying this document as the starting point.</p>
            {newTask.error && <div className="error modal-error" role="alert">{newTask.error}</div>}
            <label className="field">
              <span>Task title</span>
              <input className="input" autoFocus required value={newTask.title}
                onChange={(e) => setNewTask({ ...newTask, title: e.target.value })} />
            </label>
            <div className="row" style={{ justifyContent: "flex-end" }}>
              <button type="button" className="btn" disabled={newTask.busy} onClick={() => setNewTask(null)}>Cancel</button>
              <button className="btn primary" disabled={newTask.busy || !newTask.title.trim()}>
                {newTask.busy ? "Creating…" : "Create task"}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
