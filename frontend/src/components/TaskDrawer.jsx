import React, { useEffect, useState } from "react";
import { api } from "../api.js";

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
        criteria: t.acceptance_criteria.join("\n"), deps: t.depends_on.join(", "), branch: t.branch || "",
      });
    }).catch(() => onClose());
  }, [taskId, version, reload]);

  if (!task || !form) return null;
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });
  const run = async (fn) => { try { onError(""); await fn(); } catch (e) { onError(e.message); } };

  const save = () => run(async () => {
    const depends_on = form.deps.split(/[,\s]+/).filter(Boolean).map(Number);
    if (depends_on.some(Number.isNaN)) throw new Error("Dependencias: usa IDs numéricos separados por comas.");
    await api.updateTask(task.id, {
      title: form.title, description: form.description, priority: form.priority,
      acceptance_criteria: form.criteria.split("\n").map((s) => s.trim()).filter(Boolean),
      depends_on, branch: form.branch || null,
    });
    setForm(null);
    setReload((r) => r + 1);
  });

  const remove = () => run(async () => {
    if (!window.confirm("¿Eliminar esta tarea?")) return;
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
    <div className="overlay" onClick={onClose}>
      <div className="drawer" onClick={(e) => e.stopPropagation()}>
        <div className="row" style={{ justifyContent: "space-between" }}>
          <h2>#{task.id} · {task.status}</h2>
          <button className="btn small" onClick={onClose}>✕</button>
        </div>
        {task.blocked_reason && <p className="blocked-reason">Bloqueada: {task.blocked_reason}</p>}

        <label className="field">Título<input className="input" value={form.title} onChange={set("title")} /></label>
        <label className="field">Descripción<textarea className="input" value={form.description} onChange={set("description")} /></label>
        <label className="field">Criterios de aceptación (uno por línea)
          <textarea className="input" value={form.criteria} onChange={set("criteria")} />
        </label>
        <div className="row">
          <label className="field">Prioridad
            <select className="input" value={form.priority} onChange={set("priority")}>
              {PRIORITIES.map((p) => <option key={p}>{p}</option>)}
            </select>
          </label>
          <label className="field" style={{ flex: 1 }}>Depende de (IDs)
            <input className="input" value={form.deps} onChange={set("deps")}
              placeholder={others.slice(0, 3).map((t) => t.id).join(", ")} />
          </label>
          <label className="field" style={{ flex: 1 }}>Rama git
            <input className="input" value={form.branch} onChange={set("branch")} />
          </label>
        </div>
        <div className="row" style={{ marginBottom: 20 }}>
          <button className="btn primary" onClick={save}>Guardar</button>
          {task.status === "IN_REVIEW" && (
            <button className="btn good" onClick={() => run(() => api.approve(task.id))}>Aprobar</button>
          )}
          <button className="btn danger" onClick={remove}>Eliminar</button>
        </div>

        <h4>Notas de ejecución</h4>
        {task.notes.length === 0 && <p style={{ color: "var(--muted)" }}>Sin notas todavía.</p>}
        {task.notes.map((n) => (
          <div key={n.id} className={`note ${n.author}`}>
            <small>{n.author} · {new Date(n.created_at + "Z").toLocaleString()}</small>
            <div>{n.content}</div>
          </div>
        ))}
        <form onSubmit={send} className="row">
          <input className="input" placeholder="Añadir nota…" value={note} onChange={(e) => setNote(e.target.value)} />
          <button className="btn">Enviar</button>
        </form>
      </div>
    </div>
  );
}
