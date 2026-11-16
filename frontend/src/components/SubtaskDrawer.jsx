import React, { useEffect, useState } from "react";
import { motion } from "motion/react";
import { api } from "../api.js";
import AutoTextarea from "./AutoTextarea.jsx";
import SkillSelect from "./SkillSelect.jsx";
import TaskDocs from "./TaskDocs.jsx";
import { dialog } from "./Dialog.jsx";

const PRIORITIES = ["LOW", "MEDIUM", "HIGH", "CRITICAL"];

export default function SubtaskDrawer({ subtaskId, subtasks, version, onClose, onError }) {
  const [subtask, setSubtask] = useState(null);
  const [form, setForm] = useState(null);
  const [note, setNote] = useState("");
  const [reload, setReload] = useState(0);

  useEffect(() => {
    api.subtask(subtaskId).then((t) => {
      setSubtask(t);
      // Don't clobber unsaved edits when a live update arrives.
      setForm((f) => f && f.id === t.id ? f : {
        id: t.id, title: t.title, description: t.description, priority: t.priority,
        criteria: t.acceptance_criteria.join("\n"), deps: t.depends_on.join(", "),
      });
    }).catch(() => onClose());
  }, [subtaskId, version, reload]);

  if (!subtask || !form) return null;
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });
  const run = async (fn) => { try { onError(""); await fn(); } catch (e) { onError(e.message); } };

  const save = () => run(async () => {
    const depends_on = form.deps.split(/[,\s]+/).filter(Boolean).map(Number);
    if (depends_on.some(Number.isNaN)) throw new Error("Dependencies: use numeric IDs separated by commas.");
    await api.updateSubtask(subtask.id, {
      title: form.title, description: form.description, priority: form.priority,
      acceptance_criteria: form.criteria.split("\n").map((s) => s.trim()).filter(Boolean),
      depends_on,
    });
    setForm(null);
    setReload((r) => r + 1);
  });

  const remove = () => run(async () => {
    if (!(await dialog.confirm("Delete this subtask?", { danger: true, confirmText: "Delete" }))) return;
    await api.deleteSubtask(subtask.id);
    onClose();
  });

  const send = (e) => {
    e.preventDefault();
    if (!note.trim()) return;
    run(async () => { await api.addNote(subtask.id, note.trim()); setNote(""); });
  };

  const others = subtasks.filter((t) => t.id !== subtask.id);

  return (
    <motion.div className="overlay" onClick={onClose}
      initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
      <motion.div className="drawer" onClick={(e) => e.stopPropagation()}
        initial={{ x: 80, opacity: 0 }} animate={{ x: 0, opacity: 1 }} exit={{ x: 80, opacity: 0 }}
        transition={{ type: "spring", stiffness: 380, damping: 36 }}>
        <div className="drawer-head">
          <h2>#{subtask.id} · {subtask.status}</h2>
          <button className="btn small" onClick={onClose}>✕</button>
        </div>
        <div className="drawer-body">
        {subtask.blocked_reason && <p className="blocked-reason">Blocked: {subtask.blocked_reason}</p>}

        <label className="field">Title<input className="input" value={form.title} onChange={set("title")} /></label>
        <label className="field">Description<AutoTextarea value={form.description} onChange={set("description")} minHeight={180} /></label>
        <label className="field">Acceptance criteria (one per line)
          <AutoTextarea value={form.criteria} onChange={set("criteria")} minHeight={140} />
        </label>
        <div className="row">
          <label className="field">Priority
            <select className="input" value={form.priority} onChange={set("priority")}>
              {PRIORITIES.map((p) => <option key={p}>{p}</option>)}
            </select>
          </label>
          <label className="field grow">Depends on (IDs)
            <input className="input" value={form.deps} onChange={set("deps")}
              placeholder={others.slice(0, 3).map((t) => t.id).join(", ")} />
          </label>
        </div>
        <h4>Subtask skills</h4>
        <SkillSelect version={version} onError={onError} inheritHint
          load={() => api.subtaskSkills(subtask.id)} save={(ids) => api.setSubtaskSkills(subtask.id, ids)} />

        <h4>Task documents</h4>
        <TaskDocs taskId={subtask.task_id} version={version} />

        <h4>Execution notes</h4>
        {subtask.notes.length === 0 && <p className="muted">No notes yet.</p>}
        {subtask.notes.map((n) => (
          <div key={n.id} className={`note ${n.author}`}>
            <small>{n.author} · {new Date(n.created_at + "Z").toLocaleString()}</small>
            <div>{n.content}</div>
          </div>
        ))}
        <form onSubmit={send} className="row">
          <input className="input" placeholder="Add a note…" value={note} onChange={(e) => setNote(e.target.value)} />
          <button className="btn">Send</button>
        </form>
        </div>
        <div className="drawer-footer">
          <button className="btn primary" onClick={save}>Save</button>
          {subtask.status === "IN_REVIEW" && (
            <button className="btn good" onClick={() => run(() => api.approve(subtask.id))}>Approve</button>
          )}
          <button className="btn danger" onClick={remove}>Delete</button>
        </div>

      </motion.div>
    </motion.div>
  );
}
