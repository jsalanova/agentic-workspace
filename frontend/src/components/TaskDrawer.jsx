import React, { useEffect, useState } from "react";
import { motion } from "motion/react";
import { api } from "../api.js";
import AutoTextarea from "./AutoTextarea.jsx";
import SkillSelect from "./SkillSelect.jsx";
import EpicDocs from "./EpicDocs.jsx";
import { dialog } from "./Dialog.jsx";

const PRIORITIES = ["LOW", "MEDIUM", "HIGH", "CRITICAL"];

export default function TaskDrawer({ taskId, tasks, version, onClose, onError }) {
  const [task, setTask] = useState(null);
  const [form, setForm] = useState(null);
  const [note, setNote] = useState("");
  const [reload, setReload] = useState(0);

  useEffect(() => {
    api.task(taskId).then((t) => {
      setTask(t);
      // Don't clobber unsaved edits when a live update arrives.
      setForm((f) => f && f.id === t.id ? f : {
        id: t.id, title: t.title, description: t.description, priority: t.priority,
        criteria: t.acceptance_criteria.join("\n"), deps: t.depends_on.join(", "),
      });
    }).catch(() => onClose());
  }, [taskId, version, reload]);

  if (!task || !form) return null;
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });
  const run = async (fn) => { try { onError(""); await fn(); } catch (e) { onError(e.message); } };

  const save = () => run(async () => {
    const depends_on = form.deps.split(/[,\s]+/).filter(Boolean).map(Number);
    if (depends_on.some(Number.isNaN)) throw new Error("Dependencies: use numeric IDs separated by commas.");
    await api.updateTask(task.id, {
      title: form.title, description: form.description, priority: form.priority,
      acceptance_criteria: form.criteria.split("\n").map((s) => s.trim()).filter(Boolean),
      depends_on,
    });
    setForm(null);
    setReload((r) => r + 1);
  });

  const remove = () => run(async () => {
    if (!(await dialog.confirm("Delete this task?", { danger: true, confirmText: "Delete" }))) return;
    await api.deleteTask(task.id);
    onClose();
  });

  const send = (e) => {
    e.preventDefault();
    if (!note.trim()) return;
    run(async () => { await api.addNote(task.id, note.trim()); setNote(""); });
  };

  const others = tasks.filter((t) => t.id !== task.id);

  return (
    <motion.div className="overlay" onClick={onClose}
      initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
      <motion.div className="drawer" onClick={(e) => e.stopPropagation()}
        initial={{ x: 80, opacity: 0 }} animate={{ x: 0, opacity: 1 }} exit={{ x: 80, opacity: 0 }}
        transition={{ type: "spring", stiffness: 380, damping: 36 }}>
        <div className="drawer-head">
          <h2>#{task.id} · {task.status}</h2>
          <button className="btn small" onClick={onClose}>✕</button>
        </div>
        <div className="drawer-body">
        {task.blocked_reason && <p className="blocked-reason">Blocked: {task.blocked_reason}</p>}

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
        <h4>Task skills</h4>
        <SkillSelect version={version} onError={onError} inheritHint
          load={() => api.taskSkills(task.id)} save={(ids) => api.setTaskSkills(task.id, ids)} />

        <h4>Epic documents</h4>
        <EpicDocs epicId={task.epic_id} version={version} />

        <h4>Execution notes</h4>
        {task.notes.length === 0 && <p className="muted">No notes yet.</p>}
        {task.notes.map((n) => (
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
          {task.status === "IN_REVIEW" && (
            <button className="btn good" onClick={() => run(() => api.approve(task.id))}>Approve</button>
          )}
          <button className="btn danger" onClick={remove}>Delete</button>
        </div>

      </motion.div>
    </motion.div>
  );
}
