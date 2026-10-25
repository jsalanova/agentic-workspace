import React, { useEffect, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { api } from "../api.js";
import KanbanBoard from "./KanbanBoard.jsx";
import ContextView from "./ContextView.jsx";
import ProjectSkills from "./ProjectSkills.jsx";
import RepoMultiSelect from "./RepoMultiSelect.jsx";
import { dialog } from "./Dialog.jsx";

const COLUMNS = [["TODO", "To do"], ["IN_PROGRESS", "In progress"], ["DONE", "Done"]];
const PRIORITIES = ["LOW", "MEDIUM", "HIGH", "CRITICAL"];

function NewEpic({ project, repos, onClose, onCreated, onError }) {
  const [form, setForm] = useState({ title: "", description: "", priority: "MEDIUM", branch_name: "" });
  const [extra, setExtra] = useState([]);
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });

  const submit = async (e) => {
    e.preventDefault();
    try {
      onError("");
      const epic = await api.createEpic(project.id, { ...form, repo_ids: extra });
      onCreated(epic);
    } catch (err) { onError(err.message); }
  };

  return (
    <motion.div className="modal-bg" onClick={onClose}
      initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
      <motion.form className="modal" onClick={(e) => e.stopPropagation()} onSubmit={submit}
        initial={{ opacity: 0, y: 24, scale: 0.97 }} animate={{ opacity: 1, y: 0, scale: 1 }}
        exit={{ opacity: 0, y: 24, scale: 0.97 }} transition={{ type: "spring", stiffness: 380, damping: 30 }}>
        <h2>New epic in {project.name}</h2>
        <label className="field">Title
          <input className="input" autoFocus value={form.title} onChange={set("title")} required />
        </label>
        <label className="field">Description / scope
          <textarea className="input" value={form.description} onChange={set("description")} />
        </label>
        <label className="field">Priority
          <select className="input" value={form.priority} onChange={set("priority")}>
            {PRIORITIES.map((p) => <option key={p}>{p}</option>)}
          </select>
        </label>
        <label className="field">Git branch (optional)
          <input className="input" value={form.branch_name} onChange={set("branch_name")}
            placeholder="empty = epic-<id>-<title>" />
        </label>
        <div className="field">Additional repos (besides {project.repo.name})
          <RepoMultiSelect repos={repos} value={extra} onChange={setExtra} exclude={[project.repo_id]} />
        </div>
        <div className="row">
          <button className="btn primary">Create epic</button>
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
        </div>
      </motion.form>
    </motion.div>
  );
}

export default function ProjectView({ projectId, repos, version, onOpenEpic, onDeleted, onError }) {
  const [project, setProject] = useState(null);
  const [board, setBoard] = useState(null);
  const [tab, setTab] = useState("epics");
  const [creating, setCreating] = useState(false);
  const [showArchived, setShowArchived] = useState(false);

  useEffect(() => {
    Promise.all([api.project(projectId), api.projectBoard(projectId, showArchived)])
      .then(([p, b]) => { setProject(p); setBoard(b); })
      .catch((e) => onError(e.message));
  }, [projectId, version, showArchived]);

  const run = async (fn) => { try { onError(""); await fn(); } catch (e) { onError(e.message); } };

  if (!project || !board) return <div className="empty">Loading…</div>;

  return (
    <>
      <div className="topbar">
        <div>
          <h1>{project.name}</h1>
          <div className="desc">
            🗂 {project.repo.name} <code>{project.repo.path}</code> {project.description && `· ${project.description}`}
          </div>
        </div>
        <div className="row">
          <div className="tabs">
            <button className={`tab ${tab === "epics" ? "active" : ""}`} onClick={() => setTab("epics")}>Epics</button>
            <button className={`tab ${tab === "context" ? "active" : ""}`} onClick={() => setTab("context")}>Context</button>
            <button className={`tab ${tab === "skills" ? "active" : ""}`} onClick={() => setTab("skills")}>Skills</button>
          </div>
          <button className="btn small danger" onClick={() => run(async () => {
            if (!(await dialog.confirm(`Delete "${project.name}" with all its epics and tasks?`, { danger: true, confirmText: "Delete" }))) return;
            await api.deleteProject(project.id);
            onDeleted();
          })}>Delete</button>
        </div>
      </div>

      {tab === "skills" ? (
        <ProjectSkills projectId={project.id} version={version} onError={onError} />
      ) : tab === "context" ? (
        <ContextView kind="project" projectId={project.id} version={version} onError={onError} />
      ) : (
        <>
          {showArchived && <div className="archived-banner">📦 Archived epics — open one to restore it.</div>}
          <KanbanBoard key={showArchived ? "archived" : "active"} columns={COLUMNS} data={board.columns}
            actions={<>
              <button className={`btn small ${showArchived ? "active" : ""}`} onClick={() => setShowArchived(!showArchived)}>
                {showArchived ? "← Back to active" : `📦 Archived${board.archived_count ? ` (${board.archived_count})` : ""}`}
              </button>{" "}
              {!showArchived && <button className="btn primary" onClick={() => setCreating(true)}>+ New epic</button>}
            </>}
            onOpen={(epic) => onOpenEpic(epic.id)}
            onMove={(epic, status) => run(() => api.setEpicStatus(epic.id, status))}
            renderCard={(epic) => {
              const c = epic.task_counts || {};
              const total = Object.values(c).reduce((a, b) => a + b, 0);
              return (
                <>
                  <div className="title">{epic.title}</div>
                  <div className="meta">
                    <span className={`badge prio-${epic.priority}`}>{epic.priority}</span>
                    <span>{c.DONE || 0}/{total} tasks</span>
                    {epic.repo_ids.length > 0 && <span>+{epic.repo_ids.length} repos</span>}
                    <span>#{epic.id}</span>
                  </div>
                </>
              );
            }} />
        </>
      )}

      <AnimatePresence>
        {creating && (
          <NewEpic project={project} repos={repos} onError={onError} onClose={() => setCreating(false)}
            onCreated={(epic) => { setCreating(false); onOpenEpic(epic.id); }} />
        )}
      </AnimatePresence>
    </>
  );
}
