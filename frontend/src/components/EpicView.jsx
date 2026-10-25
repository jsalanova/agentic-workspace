import React, { useEffect, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { api } from "../api.js";
import KanbanBoard from "./KanbanBoard.jsx";
import NotesView from "./NotesView.jsx";
import DocsView from "./DocsView.jsx";
import EpicDocs from "./EpicDocs.jsx";
import SessionsView from "./SessionsView.jsx";
import GitView from "./GitView.jsx";
import ModeMenu from "./ModeMenu.jsx";
import RepoMultiSelect from "./RepoMultiSelect.jsx";
import AutoTextarea from "./AutoTextarea.jsx";
import SkillSelect from "./SkillSelect.jsx";
import TaskDrawer from "./TaskDrawer.jsx";
import { dialog } from "./Dialog.jsx";

const COLUMNS = [
  ["TODO", "To do"], ["IN_PROGRESS", "In progress"], ["BLOCKED", "Blocked"],
  ["IN_REVIEW", "In review"], ["DONE", "Done"],
];
const PRIORITIES = ["LOW", "MEDIUM", "HIGH", "CRITICAL"];

function Details({ epic, project, repos, version, onError }) {
  const [form, setForm] = useState({ title: epic.title, description: epic.description, priority: epic.priority, branch_name: epic.branch_name || "" });
  const [extra, setExtra] = useState(epic.repo_ids);
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });

  const save = async () => {
    try { onError(""); await api.updateEpic(epic.id, { ...form, repo_ids: extra }); } catch (e) { onError(e.message); }
  };

  return (
    <div className="page">
      <label className="field">Title<input className="input" value={form.title} onChange={set("title")} /></label>
      <label className="field">Description / scope
        <AutoTextarea value={form.description} onChange={set("description")} minHeight={260} maxHeight={640} />
      </label>
      <label className="field">Priority
        <select className="input" value={form.priority} onChange={set("priority")}>
          {PRIORITIES.map((p) => <option key={p}>{p}</option>)}
        </select>
      </label>
      <label className="field">Git branch
        <input className="input" value={form.branch_name} onChange={set("branch_name")}
          placeholder="empty = epic-<id>-<title> (created automatically)" />
        <small className="muted">If it already exists, it is reused. It cannot be changed once the branch has been created.</small>
      </label>
      <div className="field">Epic repos (main: <b>{project.repo.name}</b>; check the additional ones)
        <RepoMultiSelect repos={repos} value={extra} onChange={setExtra} exclude={[project.repo_id]} />
      </div>
      <h4 style={{ marginTop: 24 }}>Epic documents</h4>
      <EpicDocs epicId={epic.id} version={version} />
      <h4 style={{ marginTop: 24 }}>Epic skills</h4>
      <SkillSelect version={version} onError={onError}
        load={() => api.epicSkills(epic.id)} save={(ids) => api.setEpicSkills(epic.id, ids)} />
      <div className="sticky-footer">
        <button className="btn primary" onClick={save}>Save</button>
      </div>
    </div>
  );
}

function AgentContext({ epicId, version, onError }) {
  const [ctx, setCtx] = useState(null);
  useEffect(() => { api.epicContext(epicId).then(setCtx).catch((e) => onError(e.message)); }, [epicId, version]);
  if (!ctx) return null;
  return (
    <div className="page">
      <h4>Context the agent receives (global + project + epic + repos)</h4>
      <div className="combined">{ctx.combined}</div>
    </div>
  );
}

export default function EpicView({ epicId, project, repos, version, onBack, onDeleted, onOpenEpic, onOpenTerminal, onReopenTerminal, onError }) {
  const [epic, setEpic] = useState(null);
  const [board, setBoard] = useState(null);
  const [tab, setTab] = useState("tasks");
  const [taskId, setTaskId] = useState(null);

  useEffect(() => {
    Promise.all([api.epic(epicId), api.epicBoard(epicId)])
      .then(([e, b]) => { setEpic(e); setBoard(b); })
      .catch((e) => onError(e.message));
  }, [epicId, version]);

  const run = async (fn) => { try { onError(""); await fn(); } catch (e) { onError(e.message); } };

  if (!epic || !board) return <div className="empty">Loading…</div>;

  const move = (task, target) => run(async () => {
    if (target === "DONE") {
      if (task.status !== "IN_REVIEW") throw new Error("Only tasks in review can be approved (DONE).");
      return api.approve(task.id);
    }
    let reason;
    if (target === "BLOCKED") {
      reason = await dialog.prompt("Block reason:", "", { title: "Block task", confirmText: "Block" });
      if (!reason) return;
    }
    return api.setStatus(task.id, target, reason);
  });

  const allTasks = Object.values(board.columns).flat();
  const tabBtn = (key, label) => (
    <button className={`tab ${tab === key ? "active" : ""}`} onClick={() => setTab(key)}>{label}</button>
  );

  return (
    <>
      <div className="topbar epic-topbar">
        <div className="epic-title-row">
          <div className="epic-title">
            <button className="btn small" onClick={onBack}>← {project.name}</button>
            <h1>{epic.title} <span className="badge">{epic.status}</span>{epic.archived && <span className="badge">📦 archived</span>}</h1>
            <div className="desc">🗂 {epic.repos.map((r) => r.name).join(", ")}</div>
          </div>
          <div className="row epic-actions">
            <ModeMenu className="btn small primary" label="▸ Terminal" title="Open an agent terminal with a mode (it persists when you switch tabs)"
              onPick={(mode) => onOpenTerminal(epic, mode)} />
            <button className="btn small" onClick={() => run(async () => {
              await api.archiveEpic(epic.id, !epic.archived);
              if (!epic.archived) onBack();
              else setEpic(await api.epic(epic.id));
            })}>{epic.archived ? "Unarchive" : "Archive"}</button>
            <button className="btn small danger" onClick={() => run(async () => {
              if (!(await dialog.confirm(`Delete epic "${epic.title}" and its tasks?`, { danger: true, confirmText: "Delete" }))) return;
              await api.deleteEpic(epic.id);
              onDeleted();
            })}>Delete</button>
          </div>
        </div>
        <div className="tabs">
          {tabBtn("tasks", "Tasks")}{tabBtn("docs", "Documents")}{tabBtn("notes", "Notes")}{tabBtn("sessions", "Sessions")}{tabBtn("git", "Git")}{tabBtn("details", "Details")}{tabBtn("agent", "Agent context")}
        </div>
      </div>

      {tab === "tasks" && (
        <KanbanBoard columns={COLUMNS} data={board.columns} readyIds={new Set(board.ready_task_ids)}
          addPlaceholder="New task…"
          onAdd={(title) => run(() => api.createTask(epic.id, { title }))}
          onOpen={(t) => setTaskId(t.id)} onMove={move}
          renderCard={(t) => (
            <>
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
                  onClick={(e) => { e.stopPropagation(); run(() => api.approve(t.id)); }}>Approve</button>
              )}
            </>
          )} />
      )}
      {tab === "docs" && <DocsView epic={epic} projectId={project.id} version={version} onOpenEpic={onOpenEpic}
        onPlan={(name) => onOpenTerminal(epic, "planner", true, name)} onError={onError} />}
      {tab === "notes" && <NotesView epicId={epic.id} version={version} onError={onError} />}
      {tab === "sessions" && <SessionsView epicId={epic.id} version={version} onReopen={onReopenTerminal} onError={onError} />}
      {tab === "git" && <GitView epic={epic} version={version} onError={onError} />}
      {tab === "details" && <Details key={epic.updated_at} epic={epic} project={project} repos={repos} version={version} onError={onError} />}
      {tab === "agent" && <AgentContext epicId={epic.id} version={version} onError={onError} />}

      <AnimatePresence>
        {taskId && <TaskDrawer key="drawer" taskId={taskId} tasks={allTasks} version={version} onClose={() => setTaskId(null)} onError={onError} />}
      </AnimatePresence>
    </>
  );
}
