import React, { useState } from "react";
import { api } from "../api.js";

const COLUMNS = [
  ["TODO", "Por hacer"],
  ["IN_PROGRESS", "En curso"],
  ["BLOCKED", "Bloqueada"],
  ["IN_REVIEW", "En revisión"],
  ["DONE", "Hecha"],
];

export default function Board({ board, projectId, onOpen, onError }) {
  const [over, setOver] = useState(null);
  const [titles, setTitles] = useState({});
  const ready = new Set(board.ready_task_ids);

  const run = async (fn) => {
    try { onError(""); await fn(); } catch (e) { onError(e.message); }
  };

  const move = (task, target) => run(async () => {
    if (task.status === target) return;
    if (target === "DONE") {
      if (task.status !== "IN_REVIEW") throw new Error("Solo las tareas en revisión pueden aprobarse (DONE).");
      return api.approve(task.id);
    }
    let reason;
    if (target === "BLOCKED") {
      reason = window.prompt("Motivo del bloqueo:");
      if (!reason) return;
    }
    return api.setStatus(task.id, target, reason);
  });

  const onDrop = (e, target) => {
    e.preventDefault();
    setOver(null);
    const id = Number(e.dataTransfer.getData("text/plain"));
    const task = Object.values(board.columns).flat().find((t) => t.id === id);
    if (task) move(task, target);
  };

  const addTask = (e) => {
    e.preventDefault();
    const title = (titles.TODO || "").trim();
    if (!title) return;
    run(async () => {
      await api.createTask(projectId, { title });
      setTitles({});
    });
  };

  return (
    <div className="board">
      {COLUMNS.map(([key, label]) => (
        <div key={key}
          className={`column col-${key} ${over === key ? "over" : ""}`}
          onDragOver={(e) => { e.preventDefault(); setOver(key); }}
          onDragLeave={() => setOver(null)}
          onDrop={(e) => onDrop(e, key)}>
          <h3><span>{label}</span><span>{board.columns[key].length}</span></h3>
          {board.columns[key].map((t) => (
            <div key={t.id}
              className={`card ${ready.has(t.id) ? "ready" : ""}`}
              draggable
              onDragStart={(e) => e.dataTransfer.setData("text/plain", String(t.id))}
              onClick={() => onOpen(t.id)}>
              <div className="title">{t.title}</div>
              <div className="meta">
                <span className={`badge prio-${t.priority}`}>{t.priority}</span>
                {t.depends_on.length > 0 && <span>⛓ {t.depends_on.map((d) => `#${d}`).join(" ")}</span>}
                {t.acceptance_criteria.length > 0 && <span>✓ {t.acceptance_criteria.length}</span>}
                <span>#{t.id}</span>
              </div>
              {t.status === "BLOCKED" && t.blocked_reason && <div className="blocked-reason">{t.blocked_reason}</div>}
              {t.status === "IN_REVIEW" && (
                <button className="btn good small" style={{ marginTop: 8 }}
                  onClick={(e) => { e.stopPropagation(); run(() => api.approve(t.id)); }}>
                  Aprobar
                </button>
              )}
            </div>
          ))}
          {key === "TODO" && (
            <form className="add-task" onSubmit={addTask}>
              <input className="input" placeholder="Nueva tarea…" value={titles.TODO || ""}
                onChange={(e) => setTitles({ TODO: e.target.value })} />
            </form>
          )}
        </div>
      ))}
    </div>
  );
}
