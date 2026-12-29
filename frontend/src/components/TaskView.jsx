import React, { useEffect, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { api } from "../api.js";
import KanbanBoard from "./KanbanBoard.jsx";
import NotesView from "./NotesView.jsx";
import DocsView from "./DocsView.jsx";
import TaskDocs from "./TaskDocs.jsx";
import SessionsView from "./SessionsView.jsx";
import GitView from "./GitView.jsx";
import ReviewView from "./ReviewView.jsx";
import Checkpoints from "./Checkpoints.jsx";
import ModeMenu from "./ModeMenu.jsx";
import EpicSelect from "./EpicSelect.jsx";
import RepoMultiSelect from "./RepoMultiSelect.jsx";
import AutoTextarea from "./AutoTextarea.jsx";
import SkillSelect from "./SkillSelect.jsx";
import SubtaskDrawer from "./SubtaskDrawer.jsx";
import MarkdownEditor from "./MarkdownEditor.jsx";
import Markdown from "./Markdown.jsx";
import SubtaskBar from "./SubtaskBar.jsx";
import { dialog } from "./Dialog.jsx";

const COLUMNS = [
  ["TODO", "To do"], ["IN_PROGRESS", "In progress"], ["BLOCKED", "Blocked"],
  ["IN_REVIEW", "In review"], ["DONE", "Done"],
];
const PRIORITIES = ["LOW", "MEDIUM", "HIGH", "CRITICAL"];

function Details({ task, project, repos, version, onError }) {
  const initial = { title: task.title, description: task.description, priority: task.priority, branch_name: task.branch_name || "", epic_id: task.epic_id ?? null };
  const [form, setForm] = useState(initial);
  const [extra, setExtra] = useState(task.repo_ids);
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });
  const dirty = Object.keys(initial).some((k) => form[k] !== initial[k]) || JSON.stringify([...extra].sort()) !== JSON.stringify([...task.repo_ids].sort());

  const save = async () => {
    try { onError(""); await api.updateTask(task.id, { ...form, repo_ids: extra }); } catch (e) { onError(e.message); }
  };

  return (
    <div className="page wide details">
      <div className="details-grid">
        <section className="details-main">
          <label className="field">Title<input className="input" value={form.title} onChange={set("title")} /></label>
          <div className="field">Description / scope
            <MarkdownEditor value={form.description} onChange={set("description")} minHeight={460} placeholder="What is this task about? Markdown…" />
          </div>
          <h4>Task documents</h4>
          <TaskDocs taskId={task.id} version={version} />
        </section>
        <aside className="details-side panel">
          <label className="field">Priority
            <select className="input" value={form.priority} onChange={set("priority")}>
              {PRIORITIES.map((p) => <option key={p}>{p}</option>)}
            </select>
          </label>
          <label className="field">Epic
            <EpicSelect value={form.epic_id} onChange={(v) => setForm({ ...form, epic_id: v })} onError={onError} />
          </label>
          <label className="field">Git branch
            <input className="input" value={form.branch_name} onChange={set("branch_name")}
              placeholder="empty = task-<id>-<title>" />
            <small className="muted">Created automatically; reused if it exists. It cannot be changed once created.</small>
          </label>
          <div className="field">Task repos (main: <b>{project.repo.name}</b>)
            <RepoMultiSelect repos={repos} value={extra} onChange={setExtra} exclude={[project.repo_id]} />
          </div>
          <h4>Task skills</h4>
          <SkillSelect version={version} onError={onError}
            load={() => api.taskSkills(task.id)} save={(ids) => api.setTaskSkills(task.id, ids)} />
        </aside>
      </div>
      <div className="sticky-footer row">
        <button className="btn primary" onClick={save} disabled={!dirty}>Save</button>
        {dirty && <span style={{ color: "var(--gold)" }}>Unsaved changes</span>}
      </div>
    </div>
  );
}

function AgentContext({ taskId, version, onError }) {
  const [ctx, setCtx] = useState(null);
  const [raw, setRaw] = useState(false);
  const [copied, setCopied] = useState(false);
  useEffect(() => { api.taskContext(taskId).then(setCtx).catch((e) => onError(e.message)); }, [taskId, version]);
  if (!ctx) return <div className="page wide"><span className="skeleton" style={{ height: 320 }} /></div>;
  const copy = () => navigator.clipboard.writeText(ctx.combined).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500); });
  return (
    <div className="page wide">
      <div className="row ctx-bar">
        <div>
          <h4 style={{ margin: 0 }}>Context the agent receives</h4>
          <span className="muted">global + project + task + repos · {ctx.combined.length.toLocaleString()} chars (~{Math.round(ctx.combined.length / 4).toLocaleString()} tokens)</span>
        </div>
        <span className="row" style={{ marginLeft: "auto" }}>
          <span className="seg">
            <button className={raw ? "" : "on"} onClick={() => setRaw(false)}>Rendered</button>
            <button className={raw ? "on" : ""} onClick={() => setRaw(true)}>Raw</button>
          </span>
          <button className="btn small" onClick={copy}>{copied ? "Copied ✓" : "Copy"}</button>
        </span>
      </div>
      {raw ? <pre className="combined ctx-raw">{ctx.combined}</pre>
        : <div className="panel ctx-read"><Markdown>{ctx.combined}</Markdown></div>}
    </div>
  );
}

export default function TaskView({ taskId, initialDoc, initialSubtask, reviewId, showGit, project, repos, version, onBack, onDeleted, onOpenTask, onOpenTerminal, onReopenTerminal, onError }) {
  const [task, setTask] = useState(null);
  const [board, setBoard] = useState(null);
  const [tab, setTab] = useState(reviewId != null ? "review" : initialDoc ? "docs" : showGit ? "git" : "subtasks");
  const [reviewTarget, setReviewTarget] = useState(reviewId);
  const taskPath = `#/project/${project.id}/task/${taskId}`;
  const openSubtask = (id) => { window.location.hash = `${taskPath}/subtask/${id}`; };
  const [menu, setMenu] = useState(false);
  useEffect(() => {
    if (!menu) return;
    const close = () => setMenu(false);
    window.addEventListener("click", close);
    return () => window.removeEventListener("click", close);
  }, [menu]);

  useEffect(() => {
    Promise.all([api.task(taskId), api.taskBoard(taskId)])
      .then(([e, b]) => { setTask(e); setBoard(b); })
      .catch((e) => onError(e.message));
  }, [taskId, version]);

  const run = async (fn) => { try { onError(""); await fn(); } catch (e) { onError(e.message); } };

  if (!task || !board) return <div className="topbar task-topbar" style={{ minHeight: 150 }}><span className="skeleton" style={{ height: 24, width: 320 }} /></div>;

  const move = (subtask, target) => run(async () => {
    if (target === "DONE") {
      if (subtask.status !== "IN_REVIEW") throw new Error("Only subtasks in review can be approved (DONE).");
      return api.approve(subtask.id);
    }
    let reason;
    if (target === "BLOCKED") {
      reason = await dialog.prompt("Block reason:", "", { title: "Block subtask", confirmText: "Block" });
      if (!reason) return;
    }
    return api.setStatus(subtask.id, target, reason);
  });

  const allSubtasks = Object.values(board.columns).flat();
  const subtaskCounts = Object.fromEntries(Object.entries(board.columns).map(([k, v]) => [k, v.length]));
  const subtaskTotal = allSubtasks.length;
  const tabBtn = (key, label, n) => (
    <button className={`tab ${tab === key ? "active" : ""}`} onClick={() => setTab(key)}>{label}{n ? <span className="tab-count">{n}</span> : null}</button>
  );

  return (
    <>
      <div className="topbar task-topbar">
        <div className="task-title-row">
          <div className="task-title">
            <div className="crumbs"><a href="#/">Projects</a> <span>›</span> <a href={`#/project/${project.id}`}>{project.name}</a> <span>›</span> <span>Task #{task.id}</span></div>
            <h1>{task.title}</h1>
            <div className="project-meta">
              <span className={`badge status-${task.status}`}>{task.status.replace("_", " ")}</span>
              {task.archived && <span className="badge">📦 archived</span>}
              <span className={`badge prio-${task.priority}`}>{task.priority}</span>
              {task.branch_name && <span className="badge" title="Git branch">🌿 {task.branch_name}</span>}
              <span className="badge" title={task.repos.map((r) => r.path).join("\n")}>🗂 {task.repos.map((r) => r.name).join(", ")}</span>
              <span className="progress-block">
                <SubtaskBar counts={subtaskCounts} />
                <span className="muted">{subtaskCounts.DONE || 0}/{subtaskTotal} subtasks done</span>
              </span>
            </div>
          </div>
          <div className="row task-actions">
            <ModeMenu className="btn small primary" label="▸ Terminal" title="Open an agent terminal with a mode and CLI (it persists when you switch tabs)"
              onPick={(mode, cli) => onOpenTerminal(task, mode, false, "", cli)} />
            <div className="menu-wrap" onClick={(e) => e.stopPropagation()}>
              <button className="icon-btn" title="More" onClick={() => setMenu(!menu)}>⋯</button>
              {menu && (
                <div className="menu">
                  <button className="menu-item" onClick={() => { setMenu(false); run(async () => {
                    await api.archiveTask(task.id, !task.archived);
                    if (!task.archived) onBack();
                    else setTask(await api.task(task.id));
                  }); }}>{task.archived ? "Unarchive task" : "Archive task"}</button>
                  <button className="menu-item danger" onClick={() => { setMenu(false); run(async () => {
                    if (!(await dialog.confirm(`Delete task "${task.title}" and its subtasks?`, { danger: true, confirmText: "Delete" }))) return;
                    await api.deleteTask(task.id);
                    onDeleted();
                  }); }}>Delete task…</button>
                </div>
              )}
            </div>
          </div>
        </div>
        <div className="tabs">
          {tabBtn("subtasks", "Subtasks", subtaskTotal)}{tabBtn("docs", "Documents")}{tabBtn("notes", "Notes")}{tabBtn("sessions", "Sessions")}{tabBtn("git", "Git")}{tabBtn("review", "Review", subtaskCounts.IN_REVIEW)}
          {tabBtn("checkpoints", "Checkpoints")}{tabBtn("details", "Details")}{tabBtn("agent", "Agent context")}
        </div>
      </div>

      {tab === "subtasks" && (
        <KanbanBoard columns={COLUMNS} data={board.columns} readyIds={new Set(board.ready_subtask_ids)}
          addPlaceholder="New subtask…"
          onAdd={(title) => run(() => api.createSubtask(task.id, { title }))}
          onOpen={(t) => openSubtask(t.id)} onMove={move}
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
                <div className="row" style={{ marginTop: 8 }}>
                  <button className="btn small" onClick={(e) => { e.stopPropagation(); setReviewTarget(t.id); setTab("review"); }}>Review code</button>
                  <button className="btn good small" onClick={(e) => { e.stopPropagation(); run(() => api.approve(t.id)); }}>Approve</button>
                </div>
              )}
            </>
          )} />
      )}
      {tab === "docs" && <DocsView task={task} initialDoc={initialDoc} projectId={project.id} version={version} onOpenTask={onOpenTask}
        onPlan={(name) => onOpenTerminal(task, "planner", true, name)} onError={onError} />}
      {tab === "notes" && <NotesView taskId={task.id} version={version} onError={onError} />}
      {tab === "sessions" && <SessionsView taskId={task.id} version={version} onReopen={onReopenTerminal} onError={onError} />}
      {tab === "git" && <GitView task={task} version={version} onError={onError} />}
      {tab === "checkpoints" && <Checkpoints key={task.id} taskId={task.id} version={version} onError={onError} />}
      {tab === "review" && <ReviewView task={task} subtasks={allSubtasks} target={reviewTarget} onSelect={setReviewTarget}
        onReview={() => onOpenTerminal(task, "reviewer", true)}
        version={version} onError={onError} onDecision={() => api.taskBoard(taskId).then(setBoard)} />}
      {tab === "details" && <Details key={task.updated_at} task={task} project={project} repos={repos} version={version} onError={onError} />}
      {tab === "agent" && <AgentContext taskId={task.id} version={version} onError={onError} />}

      <AnimatePresence mode="wait">
        {allSubtasks.some((s) => s.id === initialSubtask) && <SubtaskDrawer key={initialSubtask} subtaskId={initialSubtask}
          subtasks={allSubtasks} version={version} onOpen={openSubtask} onClose={() => { window.location.hash = taskPath; }}
          onReview={() => { window.location.hash = `${taskPath}/review/${initialSubtask}`; }} onError={onError} />}
      </AnimatePresence>
    </>
  );
}
