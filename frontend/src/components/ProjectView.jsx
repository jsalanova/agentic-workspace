import React, { useEffect, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { api } from "../api.js";
import KanbanBoard from "./KanbanBoard.jsx";
import ContextView from "./ContextView.jsx";
import ProjectSkills from "./ProjectSkills.jsx";
import EpicSelect from "./EpicSelect.jsx";
import RepoMultiSelect from "./RepoMultiSelect.jsx";
import { dialog } from "./Dialog.jsx";
import SubtaskBar from "./SubtaskBar.jsx";
import { BRIDGE_HTTP } from "./TerminalView.jsx";

const COLUMNS = [["TODO", "To do"], ["IN_PROGRESS", "In progress"], ["DONE", "Done"]];
const PRIORITIES = ["LOW", "MEDIUM", "HIGH", "CRITICAL"];

function NewTask({ project, repos, onClose, onCreated, onError }) {
  const [form, setForm] = useState({ title: "", description: "", priority: "MEDIUM", branch_name: "", epic_id: null });
  const [extra, setExtra] = useState([]);
  const [plan, setPlan] = useState(false); // plan with an agent and a template
  const [templates, setTemplates] = useState(null);
  const [templateId, setTemplateId] = useState("");
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });

  useEffect(() => {
    api.templates("task").then((t) => { setTemplates(t); if (t.length) setTemplateId(String(t[0].id)); }).catch((e) => onError(e.message));
  }, []);

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    try {
      onError("");
      const task = await api.createTask(project.id, { ...form, repo_ids: extra });
      if (plan) {
        const tpl = templates.find((t) => String(t.id) === templateId);
        await api.writeDoc(task.id, "template", tpl.body);
      }
      onCreated(task, plan);
    } catch (err) { onError(err.message); setBusy(false); }
  };

  const noTemplates = templates && templates.length === 0;

  return (
    <motion.div className="modal-bg" onClick={() => !busy && onClose()}
      initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
      <motion.form className="modal new-task" onClick={(e) => e.stopPropagation()} onSubmit={submit}
        initial={{ opacity: 0, y: 24, scale: 0.97 }} animate={{ opacity: 1, y: 0, scale: 1 }}
        exit={{ opacity: 0, y: 24, scale: 0.97 }} transition={{ type: "spring", stiffness: 380, damping: 30 }}>
        <div className="se-head">
          <h2>New task <span className="muted">in {project.name}</span></h2>
          <span className="seg">
            <button type="button" className={!plan ? "on" : ""} onClick={() => setPlan(false)}>Quick create</button>
            <button type="button" className={plan ? "on" : ""} disabled={noTemplates} title={noTemplates ? "Create a template first (Library → Templates)" : ""}
              onClick={() => setPlan(true)}>✦ Plan with agent</button>
          </span>
        </div>
        {plan && <p className="muted ne-hint">A planner terminal opens with your template: it asks you questions, fills it in, writes the spec and then the proposal, design and subtasks.</p>}
        <label className="field">Title
          <input className="input" autoFocus value={form.title} onChange={set("title")} required />
        </label>
        <label className="field">{plan ? "Short idea (a few lines are enough)" : "Description / scope"}
          <textarea className="input" rows={plan ? 5 : 4} value={form.description} onChange={set("description")}
            placeholder={plan ? "What do you want to achieve and why? The agent will ask for the rest." : ""} />
        </label>
        {plan && (
          <label className="field">Template
            <select className="input" value={templateId} onChange={(e) => setTemplateId(e.target.value)}>
              {(templates || []).map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
            </select>
          </label>
        )}
        <div className="ne-grid">
          <label className="field">Priority
            <select className="input" value={form.priority} onChange={set("priority")}>
              {PRIORITIES.map((p) => <option key={p}>{p}</option>)}
            </select>
          </label>
          <label className="field">Git branch (optional)
            <input className="input" value={form.branch_name} onChange={set("branch_name")} placeholder="empty = task-<id>-<title>" />
          </label>
        </div>
        <label className="field">Epic (optional)
          <EpicSelect value={form.epic_id} onChange={(v) => setForm({ ...form, epic_id: v })} onError={onError} />
        </label>
        <div className="field">Additional repos (besides {project.repo.name})
          <RepoMultiSelect repos={repos} value={extra} onChange={setExtra} exclude={[project.repo_id]} />
        </div>
        <div className="row ne-actions">
          <button className="btn primary" disabled={busy}>{busy ? "Creating…" : plan ? "Create and plan" : "Create task"}</button>
          <button type="button" className="btn" disabled={busy} onClick={onClose}>Cancel</button>
        </div>
      </motion.form>
    </motion.div>
  );
}

export default function ProjectView({ projectId, repos, version, onOpenTask, onOpenTerminal, onDeleted, onError }) {
  const [project, setProject] = useState(null);
  const [board, setBoard] = useState(null);
  const [tab, setTab] = useState("tasks");
  const [creating, setCreating] = useState(false);
  const [showArchived, setShowArchived] = useState(false);
  const [menu, setMenu] = useState(false);
  const [stats, setStats] = useState(null); // subtask totals and the tasks with a live agent
  const [liveTasks, setLiveTasks] = useState({});

  useEffect(() => {
    if (!menu) return;
    const close = () => setMenu(false);
    window.addEventListener("click", close);
    return () => window.removeEventListener("click", close);
  }, [menu]);

  useEffect(() => {
    Promise.all([api.overview(), fetch(`${BRIDGE_HTTP}/sessions`).then((r) => r.json()).catch(() => [])]).then(([o, l]) => {
      const keys = new Set(l.map((x) => x.key)), by = {};
      o.sessions.forEach((x) => { if (x.project_id === projectId && keys.has(x.key)) by[x.task_id] = (by[x.task_id] || 0) + 1; });
      setLiveTasks(by);
      setStats(o.projects.find((x) => x.project_id === projectId) || { subtasks: {}, tasks: {} });
    }).catch(() => {});
  }, [projectId, version]);

  useEffect(() => {
    Promise.all([api.project(projectId), api.projectBoard(projectId, showArchived)])
      .then(([p, b]) => { setProject(p); setBoard(b); })
      .catch((e) => onError(e.message));
  }, [projectId, version, showArchived]);

  const run = async (fn) => { try { onError(""); await fn(); } catch (e) { onError(e.message); } };

  if (!project || !board) return <div className="topbar project-top" style={{ minHeight: 143 }}><span className="skeleton" style={{ height: 24, width: 220 }} /></div>;

  return (
    <>
      <div className="topbar project-top">
        <div className="project-head">
          <div className="crumbs"><a href="#/">Projects</a> <span>›</span> <span>{project.name}</span></div>
          <h1>{project.name}</h1>
          <div className="desc">{project.description || "No description."}</div>
          <div className="project-meta">
            <span className="badge" title={project.repo.path}>🗂 {project.repo.name}</span>
            <span className="progress-block">
              {stats ? <>
                <SubtaskBar counts={stats.subtasks} />
                <span className="muted">{stats.subtasks.DONE || 0}/{Object.values(stats.subtasks).reduce((x, y) => x + y, 0)} subtasks done · {(stats.tasks.TODO || 0) + (stats.tasks.IN_PROGRESS || 0)} open tasks</span>
              </> : <span className="skeleton" style={{ height: 16, width: 260 }} />}
            </span>
            {Object.values(liveTasks).reduce((x, y) => x + y, 0) > 0 && (
              <span className="badge badge-active"><span className="live-dot on" /> {Object.values(liveTasks).reduce((x, y) => x + y, 0)} agents</span>
            )}
          </div>
        </div>
        <div className="row">
          <div className="tabs">
            <button className={`tab ${tab === "tasks" ? "active" : ""}`} onClick={() => setTab("tasks")}>Tasks</button>
            <button className={`tab ${tab === "context" ? "active" : ""}`} onClick={() => setTab("context")}>Context</button>
            <button className={`tab ${tab === "skills" ? "active" : ""}`} onClick={() => setTab("skills")}>Skills</button>
          </div>
          <div className="menu-wrap" onClick={(e) => e.stopPropagation()}>
            <button className="icon-btn" title="More" onClick={() => setMenu(!menu)}>⋯</button>
            {menu && (
              <div className="menu">
                <button className="menu-item danger" onClick={() => { setMenu(false); run(async () => {
                  if (!(await dialog.confirm(`Delete "${project.name}" with all its tasks and subtasks?`, { danger: true, confirmText: "Delete" }))) return;
                  await api.deleteProject(project.id);
                  onDeleted();
                }); }}>Delete project…</button>
              </div>
            )}
          </div>
        </div>
      </div>

      {tab === "skills" ? (
        <ProjectSkills projectId={project.id} version={version} onError={onError} />
      ) : tab === "context" ? (
        <ContextView kind="project" projectId={project.id} version={version} onError={onError} />
      ) : (
        <>
          {showArchived && <div className="archived-banner">📦 Archived tasks (Done tasks arrive here after 7 days) — open one to restore it.</div>}
          <KanbanBoard emptyText={showArchived ? "No archived tasks" : "No tasks"} key={showArchived ? "archived" : "active"} columns={COLUMNS} data={board.columns}
            actions={<>
              <span className="segmented" role="tablist">
                <button role="tab" aria-selected={!showArchived} className={!showArchived ? "on" : ""} onClick={() => setShowArchived(false)}>Active</button>
                <button role="tab" aria-selected={showArchived} className={showArchived ? "on" : ""} onClick={() => setShowArchived(true)}
                  title="Tasks are archived automatically 7 days after reaching Done">
                  Archived{board.archived_count ? <span className="count">{board.archived_count}</span> : null}
                </button>
              </span>{" "}
              {!showArchived && <button className="btn primary" onClick={() => setCreating(true)}>+ New task</button>}
            </>}
            onOpen={(task) => onOpenTask(task.id)}
            onMove={(task, status) => run(() => api.setTaskStatus(task.id, status))}
            renderCard={(task) => {
              const c = task.subtask_counts || {};
              const total = Object.values(c).reduce((a, b) => a + b, 0);
              return (
                <>
                  <div className="title">{liveTasks[task.id] > 0 && <span className="live-dot on" title="Agent running" />} {task.title}</div>
                  {total > 0 && <SubtaskBar counts={c} className="thin" />}
                  <div className="meta">
                    <span className={`badge prio-${task.priority}`}>{task.priority}</span>
                    <span>{c.DONE || 0}/{total} subtasks</span>
                    {task.repo_ids.length > 0 && <span>+{task.repo_ids.length} repos</span>}
                    <span>#{task.id}</span>
                  </div>
                </>
              );
            }} />
        </>
      )}

      <AnimatePresence>
        {creating && (
          <NewTask project={project} repos={repos} onError={onError} onClose={() => setCreating(false)}
            onCreated={(task, plan) => { setCreating(false); onOpenTask(task.id); if (plan) onOpenTerminal(task, "planner", true, "template"); }} />
        )}
      </AnimatePresence>
    </>
  );
}
