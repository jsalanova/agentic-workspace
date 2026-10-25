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
import MarkdownEditor from "./MarkdownEditor.jsx";
import Markdown from "./Markdown.jsx";
import TaskBar from "./TaskBar.jsx";
import { dialog } from "./Dialog.jsx";

const COLUMNS = [
  ["TODO", "To do"], ["IN_PROGRESS", "In progress"], ["BLOCKED", "Blocked"],
  ["IN_REVIEW", "In review"], ["DONE", "Done"],
];
const PRIORITIES = ["LOW", "MEDIUM", "HIGH", "CRITICAL"];

function Details({ epic, project, repos, version, onError }) {
  const initial = { title: epic.title, description: epic.description, priority: epic.priority, branch_name: epic.branch_name || "" };
  const [form, setForm] = useState(initial);
  const [extra, setExtra] = useState(epic.repo_ids);
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });
  const dirty = Object.keys(initial).some((k) => form[k] !== initial[k]) || JSON.stringify([...extra].sort()) !== JSON.stringify([...epic.repo_ids].sort());

  const save = async () => {
    try { onError(""); await api.updateEpic(epic.id, { ...form, repo_ids: extra }); } catch (e) { onError(e.message); }
  };

  return (
    <div className="page wide details">
      <div className="details-grid">
        <section className="details-main">
          <label className="field">Title<input className="input" value={form.title} onChange={set("title")} /></label>
          <div className="field">Description / scope
            <MarkdownEditor value={form.description} onChange={set("description")} minHeight={460} placeholder="What is this epic about? Markdown…" />
          </div>
          <h4>Epic documents</h4>
          <EpicDocs epicId={epic.id} version={version} />
        </section>
        <aside className="details-side panel">
          <label className="field">Priority
            <select className="input" value={form.priority} onChange={set("priority")}>
              {PRIORITIES.map((p) => <option key={p}>{p}</option>)}
            </select>
          </label>
          <label className="field">Git branch
            <input className="input" value={form.branch_name} onChange={set("branch_name")}
              placeholder="empty = epic-<id>-<title>" />
            <small className="muted">Created automatically; reused if it exists. It cannot be changed once created.</small>
          </label>
          <div className="field">Epic repos (main: <b>{project.repo.name}</b>)
            <RepoMultiSelect repos={repos} value={extra} onChange={setExtra} exclude={[project.repo_id]} />
          </div>
          <h4>Epic skills</h4>
          <SkillSelect version={version} onError={onError}
            load={() => api.epicSkills(epic.id)} save={(ids) => api.setEpicSkills(epic.id, ids)} />
        </aside>
      </div>
      <div className="sticky-footer row">
        <button className="btn primary" onClick={save} disabled={!dirty}>Save</button>
        {dirty && <span style={{ color: "var(--gold)" }}>Unsaved changes</span>}
      </div>
    </div>
  );
}

function AgentContext({ epicId, version, onError }) {
  const [ctx, setCtx] = useState(null);
  const [raw, setRaw] = useState(false);
  const [copied, setCopied] = useState(false);
  useEffect(() => { api.epicContext(epicId).then(setCtx).catch((e) => onError(e.message)); }, [epicId, version]);
  if (!ctx) return <div className="page wide"><span className="skeleton" style={{ height: 320 }} /></div>;
  const copy = () => navigator.clipboard.writeText(ctx.combined).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500); });
  return (
    <div className="page wide">
      <div className="row ctx-bar">
        <div>
          <h4 style={{ margin: 0 }}>Context the agent receives</h4>
          <span className="muted">global + project + epic + repos · {ctx.combined.length.toLocaleString()} chars (~{Math.round(ctx.combined.length / 4).toLocaleString()} tokens)</span>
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

export default function EpicView({ epicId, project, repos, version, onBack, onDeleted, onOpenEpic, onOpenTerminal, onReopenTerminal, onError }) {
  const [epic, setEpic] = useState(null);
  const [board, setBoard] = useState(null);
  const [tab, setTab] = useState("tasks");
  const [taskId, setTaskId] = useState(null);
  const [menu, setMenu] = useState(false);
  useEffect(() => {
    if (!menu) return;
    const close = () => setMenu(false);
    window.addEventListener("click", close);
    return () => window.removeEventListener("click", close);
  }, [menu]);

  useEffect(() => {
    Promise.all([api.epic(epicId), api.epicBoard(epicId)])
      .then(([e, b]) => { setEpic(e); setBoard(b); })
      .catch((e) => onError(e.message));
  }, [epicId, version]);

  const run = async (fn) => { try { onError(""); await fn(); } catch (e) { onError(e.message); } };

  if (!epic || !board) return <div className="topbar epic-topbar" style={{ minHeight: 150 }}><span className="skeleton" style={{ height: 24, width: 320 }} /></div>;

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
  const taskCounts = Object.fromEntries(Object.entries(board.columns).map(([k, v]) => [k, v.length]));
  const taskTotal = allTasks.length;
  const tabBtn = (key, label, n) => (
    <button className={`tab ${tab === key ? "active" : ""}`} onClick={() => setTab(key)}>{label}{n ? <span className="tab-count">{n}</span> : null}</button>
  );

  return (
    <>
      <div className="topbar epic-topbar">
        <div className="epic-title-row">
          <div className="epic-title">
            <div className="crumbs"><a href="#/">Projects</a> <span>›</span> <a href={`#/project/${project.id}`}>{project.name}</a> <span>›</span> <span>Epic #{epic.id}</span></div>
            <h1>{epic.title}</h1>
            <div className="project-meta">
              <span className={`badge status-${epic.status}`}>{epic.status.replace("_", " ")}</span>
              {epic.archived && <span className="badge">📦 archived</span>}
              <span className={`badge prio-${epic.priority}`}>{epic.priority}</span>
              {epic.branch_name && <span className="badge" title="Git branch">🌿 {epic.branch_name}</span>}
              <span className="badge" title={epic.repos.map((r) => r.path).join("\n")}>🗂 {epic.repos.map((r) => r.name).join(", ")}</span>
              <span className="progress-block">
                <TaskBar counts={taskCounts} />
                <span className="muted">{taskCounts.DONE || 0}/{taskTotal} tasks done</span>
              </span>
            </div>
          </div>
          <div className="row epic-actions">
            <ModeMenu className="btn small primary" label="▸ Terminal" title="Open an agent terminal with a mode (it persists when you switch tabs)"
              onPick={(mode) => onOpenTerminal(epic, mode)} />
            <div className="menu-wrap" onClick={(e) => e.stopPropagation()}>
              <button className="icon-btn" title="More" onClick={() => setMenu(!menu)}>⋯</button>
              {menu && (
                <div className="menu">
                  <button className="menu-item" onClick={() => { setMenu(false); run(async () => {
                    await api.archiveEpic(epic.id, !epic.archived);
                    if (!epic.archived) onBack();
                    else setEpic(await api.epic(epic.id));
                  }); }}>{epic.archived ? "Unarchive epic" : "Archive epic"}</button>
                  <button className="menu-item danger" onClick={() => { setMenu(false); run(async () => {
                    if (!(await dialog.confirm(`Delete epic "${epic.title}" and its tasks?`, { danger: true, confirmText: "Delete" }))) return;
                    await api.deleteEpic(epic.id);
                    onDeleted();
                  }); }}>Delete epic…</button>
                </div>
              )}
            </div>
          </div>
        </div>
        <div className="tabs">
          {tabBtn("tasks", "Tasks", taskTotal)}{tabBtn("docs", "Documents")}{tabBtn("notes", "Notes")}{tabBtn("sessions", "Sessions")}{tabBtn("git", "Git")}{tabBtn("details", "Details")}{tabBtn("agent", "Agent context")}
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
