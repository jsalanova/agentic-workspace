import React, { useEffect, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { api } from "../api.js";
import KanbanBoard from "./KanbanBoard.jsx";
import ContextView from "./ContextView.jsx";
import ProjectSkills from "./ProjectSkills.jsx";
import { ProjectQuality } from "./QualityGates.jsx";
import EpicSelect from "./EpicSelect.jsx";
import RepoMultiSelect from "./RepoMultiSelect.jsx";
import { dialog } from "./Dialog.jsx";
import SubtaskBar from "./SubtaskBar.jsx";

const COLUMNS = [["TODO", "To do"], ["IN_PROGRESS", "In progress"], ["DONE", "Done"]];
const PRIORITIES = ["LOW", "MEDIUM", "HIGH", "CRITICAL"];

function EditProjectModal({ project, onClose, onSaved, onError }) {
  const [name, setName] = useState(project.name || "");
  const [description, setDescription] = useState(project.description || "");
  const [busy, setBusy] = useState(false);

  const submit = async (e) => {
    e.preventDefault();
    if (!name.trim() || busy) return;
    setBusy(true);
    try {
      onError("");
      const updated = await api.updateProject(project.id, { name: name.trim(), description: description.trim() });
      onSaved({ ...project, ...updated });
    } catch (err) {
      onError(err.message);
      setBusy(false);
    }
  };

  return (
    <motion.div className="modal-bg" onClick={() => !busy && onClose()}
      initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
      <motion.form className="modal" onClick={(e) => e.stopPropagation()} onSubmit={submit}
        initial={{ opacity: 0, y: 20, scale: 0.97 }} animate={{ opacity: 1, y: 0, scale: 1 }}
        exit={{ opacity: 0, y: 20, scale: 0.97 }} transition={{ type: "spring", stiffness: 380, damping: 30 }}>
        <h2 style={{ margin: "0 0 12px" }}>Edit project</h2>
        <label className="field">
          <span>Name</span>
          <input className="input" autoFocus required value={name} onChange={(e) => setName(e.target.value)} />
        </label>
        <label className="field">
          <span>Description <span className="field-opt">optional</span></span>
          <textarea className="input" rows={3} value={description} onChange={(e) => setDescription(e.target.value)}
            placeholder="Short summary of what this project is about…" />
        </label>
        <div className="row" style={{ justifyContent: "flex-end" }}>
          <button type="button" className="btn" disabled={busy} onClick={onClose}>Cancel</button>
          <button type="submit" className="btn primary" disabled={busy || !name.trim()}>
            {busy ? "Saving…" : "Save changes"}
          </button>
        </div>
      </motion.form>
    </motion.div>
  );
}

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
        <label className="field">
          <span>Title</span>
          <input className="input" autoFocus value={form.title} onChange={set("title")} required placeholder="Short, outcome-oriented task title" />
        </label>
        <label className="field">
          <span>{plan ? "Short idea" : "Description / scope"} <span className="field-opt">optional</span></span>
          <textarea className="input" rows={plan ? 5 : 4} value={form.description} onChange={set("description")}
            placeholder={plan ? "What do you want to achieve and why? The agent will ask for the rest." : "Context, constraints, or expected outcome…"} />
        </label>
        {plan && (
          <label className="field">
            <span>Template</span>
            <select className="input" value={templateId} onChange={(e) => setTemplateId(e.target.value)}>
              {(templates || []).map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
            </select>
          </label>
        )}
        <div className="ne-grid">
          <label className="field">
            <span>Priority</span>
            <select className="input" value={form.priority} onChange={set("priority")}>
              {PRIORITIES.map((p) => <option key={p}>{p}</option>)}
            </select>
          </label>
          <label className="field">
            <span>Git branch <span className="field-opt">optional</span></span>
            <input className="input" value={form.branch_name} onChange={set("branch_name")} placeholder="empty = task-<id>-<title>" />
          </label>
        </div>
        <label className="field">
          <span>Epic <span className="field-opt">optional</span></span>
          <EpicSelect value={form.epic_id} onChange={(v) => setForm({ ...form, epic_id: v })} onError={onError} />
        </label>
        <div className="field">
          <span>Additional repos <span className="field-opt">besides {project.repo.name}</span></span>
          <RepoMultiSelect repos={repos} value={extra} onChange={setExtra} exclude={[project.repo_id]} />
        </div>
        <div className="row ne-actions" style={{ justifyContent: "flex-end" }}>
          <button type="button" className="btn" disabled={busy} onClick={onClose}>Cancel</button>
          <button type="submit" className="btn primary" disabled={busy || !form.title.trim()}>
            {busy ? "Creating…" : plan ? "Create and plan" : "Create task"}
          </button>
        </div>
      </motion.form>
    </motion.div>
  );
}

export default function ProjectView({ projectId, center, repos, version, onOpenTask, onOpenTerminal, onDeleted, onError }) {
  const [project, setProject] = useState(null);
  const [board, setBoard] = useState(null);
  const [tab, setTab] = useState("tasks");
  const [creating, setCreating] = useState(false);
  const [editingProj, setEditingProj] = useState(false);
  const [showArchived, setShowArchived] = useState(false);
  const [menu, setMenu] = useState(false);
  const stats = center.overview && (center.overview.projects.find((x) => x.project_id === projectId) || { subtasks: {}, tasks: {} });
  const liveTasks = {};
  for (const { connected, rec } of center.agents) {
    if (connected && rec?.project_id === projectId) liveTasks[rec.task_id] = (liveTasks[rec.task_id] || 0) + 1;
  }

  useEffect(() => {
    if (!menu) return;
    const close = () => setMenu(false);
    window.addEventListener("click", close);
    return () => window.removeEventListener("click", close);
  }, [menu]);

  useEffect(() => {
    Promise.all([api.project(projectId), api.projectBoard(projectId, showArchived)])
      .then(([p, b]) => { setProject(p); setBoard(b); })
      .catch((e) => onError(e.message));
  }, [projectId, version, showArchived]);

  const run = async (fn) => { try { onError(""); await fn(); } catch (e) { onError(e.message); } };

  if (!project || !board) return <div className="topbar project-top" style={{ minHeight: 143 }}><span className="skeleton" style={{ height: 24, width: 220 }} /></div>;

  const activeTaskCount = Object.values(board.columns).reduce((a, col) => a + col.length, 0);
  const liveAgentCount = Object.values(liveTasks).reduce((x, y) => x + y, 0);

  return (
    <>
      <div className="topbar task-topbar project-top">
        <div className="task-title-row">
          <div className="task-title">
            <div className="crumbs"><a href="#/">Projects</a> <span>›</span> <span>{project.name}</span></div>
            <h1>{project.name}</h1>
            {project.description && <div className="desc">{project.description}</div>}
            <div className="project-meta">
              <span className="badge" title={project.repo.path}>🗂 {project.repo.name}</span>
              <span className="progress-block">
                {stats ? (
                  <>
                    <SubtaskBar counts={stats.subtasks} />
                    <span className="muted">
                      {stats.subtasks.DONE || 0}/{Object.values(stats.subtasks).reduce((x, y) => x + y, 0)} subtasks done · {(stats.tasks.TODO || 0) + (stats.tasks.IN_PROGRESS || 0)} open tasks
                    </span>
                  </>
                ) : <span className="skeleton" style={{ height: 16, width: 220 }} />}
              </span>
              {liveAgentCount > 0 && (
                <span className="badge badge-active"><span className="live-dot on" /> {liveAgentCount} {liveAgentCount === 1 ? "agent" : "agents"}</span>
              )}
            </div>
          </div>

          <div className="row task-actions">
            <button type="button" className="btn small primary" onClick={() => setCreating(true)}>+ New task</button>
            <div className="menu-wrap" onClick={(e) => e.stopPropagation()}>
              <button type="button" className="icon-btn" title="Project actions" aria-label="Project actions" onClick={() => setMenu(!menu)}>⋯</button>
              {menu && (
                <div className="menu">
                  <button type="button" className="menu-item" onClick={() => { setMenu(false); setEditingProj(true); }}>
                    Edit project…
                  </button>
                  <button type="button" className="menu-item danger" onClick={() => { setMenu(false); run(async () => {
                    if (!(await dialog.confirm(`Delete "${project.name}" with all its tasks and subtasks?`, { danger: true, confirmText: "Delete" }))) return;
                    await api.deleteProject(project.id);
                    onDeleted();
                  }); }}>Delete project…</button>
                </div>
              )}
            </div>
          </div>
        </div>

        <div className="tabs task-tabs-bar" role="tablist" aria-label="Project sections">
          <button type="button" role="tab" aria-selected={tab === "tasks"} className={`tab ${tab === "tasks" ? "active" : ""}`} onClick={() => setTab("tasks")}>
            Tasks{!showArchived && activeTaskCount > 0 ? <span className="tab-count">{activeTaskCount}</span> : null}
          </button>
          <button type="button" role="tab" aria-selected={tab === "context"} className={`tab ${tab === "context" ? "active" : ""}`} onClick={() => setTab("context")}>
            Context
          </button>
          <button type="button" role="tab" aria-selected={tab === "skills"} className={`tab ${tab === "skills" ? "active" : ""}`} onClick={() => setTab("skills")}>
            Skills
          </button>
          <button type="button" role="tab" aria-selected={tab === "quality"} className={`tab ${tab === "quality" ? "active" : ""}`} onClick={() => setTab("quality")}>
            Quality
          </button>
        </div>
      </div>

      {tab === "quality" ? (
        <ProjectQuality key={project.id} project={project} onSaved={setProject} onError={onError} />
      ) : tab === "skills" ? (
        <ProjectSkills projectId={project.id} version={version} onError={onError} />
      ) : tab === "context" ? (
        <ContextView kind="project" projectId={project.id} version={version} onError={onError} />
      ) : (
        <>
          {showArchived && (
            <div className="archived-banner">
              Archived tasks (Done tasks move here after 7 days) — open a task to restore it.
            </div>
          )}
          <KanbanBoard
            emptyText={showArchived ? "No archived tasks" : "No tasks"}
            key={showArchived ? "archived" : "active"}
            columns={COLUMNS}
            data={board.columns}
            actions={
              <div className="seg" role="tablist" aria-label="Task archive filter">
                <button type="button" role="tab" aria-selected={!showArchived} className={!showArchived ? "on" : ""} onClick={() => setShowArchived(false)}>
                  Active
                </button>
                <button type="button" role="tab" aria-selected={showArchived} className={showArchived ? "on" : ""} onClick={() => setShowArchived(true)}
                  title="Tasks are archived automatically 7 days after reaching Done">
                  Archived{board.archived_count ? ` (${board.archived_count})` : ""}
                </button>
              </div>
            }
            onOpen={(task) => onOpenTask(task.id)}
            onMove={(task, status) => run(() => api.setTaskStatus(task.id, status))}
            renderCard={(task) => {
              const c = task.subtask_counts || {};
              const total = Object.values(c).reduce((a, b) => a + b, 0);
              return (
                <>
                  <div className="title">
                    {liveTasks[task.id] > 0 && <span className="live-dot on" title="Agent running" />} {task.title}
                  </div>
                  {total > 0 && <SubtaskBar counts={c} className="thin" />}
                  <div className="meta proj-task-meta">
                    <span className={`badge prio-${task.priority}`}>{task.priority}</span>
                    <span>{c.DONE || 0}/{total} subtasks</span>
                    {task.repo_ids.length > 0 && <span>+{task.repo_ids.length} {task.repo_ids.length === 1 ? "repo" : "repos"}</span>}
                    <span className="proj-task-id">#{task.id}</span>
                  </div>
                </>
              );
            }}
          />
        </>
      )}

      <AnimatePresence>
        {creating && (
          <NewTask project={project} repos={repos} onError={onError} onClose={() => setCreating(false)}
            onCreated={(task, plan) => { setCreating(false); onOpenTask(task.id); if (plan) onOpenTerminal(task, "planner", true, "template"); }} />
        )}
        {editingProj && (
          <EditProjectModal project={project} onError={onError} onClose={() => setEditingProj(false)}
            onSaved={(updated) => { setProject(updated); setEditingProj(false); }} />
        )}
      </AnimatePresence>
    </>
  );
}
