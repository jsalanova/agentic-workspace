import React, { useCallback, useEffect, useState } from "react";
import { api, subscribeEvents } from "./api.js";
import Board from "./components/Board.jsx";
import ContextView from "./components/ContextView.jsx";
import TaskDrawer from "./components/TaskDrawer.jsx";
import WorkspaceView from "./components/WorkspaceView.jsx";

export default function App() {
  const [projects, setProjects] = useState([]);
  const [selected, setSelected] = useState(() => Number(localStorage.getItem("project")) || null);
  const [project, setProject] = useState(null);
  const [board, setBoard] = useState(null);
  const [tab, setTab] = useState("board");
  const [taskId, setTaskId] = useState(null);
  const [error, setError] = useState("");
  const [theme, setTheme] = useState(() => localStorage.getItem("theme") || "main");
  const [version, setVersion] = useState(0); // bumped on every SSE event so children refetch

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    localStorage.setItem("theme", theme);
  }, [theme]);

  const loadProjects = useCallback(() => api.projects().then(setProjects).catch((e) => setError(e.message)), []);
  const loadProject = useCallback(() => {
    if (!selected) return setBoard(null);
    Promise.all([api.project(selected), api.board(selected)])
      .then(([p, b]) => { setProject(p); setBoard(b); setError(""); })
      .catch(() => { setSelected(null); setProject(null); setBoard(null); });
  }, [selected]);

  useEffect(() => { loadProjects(); }, [loadProjects]);
  useEffect(() => {
    if (!selected && tab === "board" && projects.length) setSelected(projects[0].id);
  }, [projects, selected, tab]);
  useEffect(() => { loadProject(); }, [loadProject]);
  useEffect(() => {
    if (selected) localStorage.setItem("project", selected); else localStorage.removeItem("project");
  }, [selected]);

  useEffect(() => subscribeEvents(() => { loadProjects(); loadProject(); setVersion((v) => v + 1); }),
    [loadProjects, loadProject]);

  const guard = (fn) => async (...a) => {
    try { setError(""); return await fn(...a); } catch (e) { setError(e.message); }
  };

  const newProject = guard(async () => {
    const name = window.prompt("Nombre del proyecto (epic):");
    if (!name) return;
    const p = await api.createProject({ name });
    await loadProjects();
    setSelected(p.id);
  });

  const toggleArchive = guard(async () => {
    await api.updateProject(project.id, { status: project.status === "ARCHIVED" ? "ACTIVE" : "ARCHIVED" });
  });

  const removeProject = guard(async () => {
    if (!window.confirm(`¿Eliminar "${project.name}" y todas sus tareas?`)) return;
    await api.deleteProject(project.id);
    setSelected(null);
    loadProjects();
  });

  return (
    <div className="app">
      <aside className="sidebar">
        <div className="brand">
          Agentic Workspace
          <button className="btn small" onClick={() => setTheme(theme === "main" ? "dawn" : "main")} title="Cambiar tema">
            {theme === "main" ? "☀" : "☾"}
          </button>
        </div>
        <button className="btn primary" onClick={newProject}>+ Nuevo proyecto</button>
        <div>
          {projects.map((p) => (
            <div key={p.id}
              className={`project-item ${p.id === selected ? "active" : ""} ${p.status === "ARCHIVED" ? "archived" : ""}`}
              onClick={() => { setSelected(p.id); setTab("board"); }}>
              <span>{p.name}</span>
              {p.status === "ARCHIVED" && <span className="badge">archivado</span>}
            </div>
          ))}
        </div>
        <div className="sidebar-footer">
          <button className="btn" onClick={() => { setSelected(null); setTab("global"); }}>Contexto global</button>
        </div>
      </aside>

      <main className="main">
        {error && <div className="error">{error}</div>}
        {tab === "global" && !selected ? (
          <ContextView global onError={setError} version={version} />
        ) : !project || !board ? (
          <div className="empty">Selecciona o crea un proyecto para empezar.</div>
        ) : (
          <>
            <div className="topbar">
              <div>
                <h1>{project.name}</h1>
                <div className="desc">{project.description}</div>
              </div>
              <div className="row">
                <div className="tabs">
                  <button className={`tab ${tab === "board" ? "active" : ""}`} onClick={() => setTab("board")}>Tablero</button>
                  <button className={`tab ${tab === "context" ? "active" : ""}`} onClick={() => setTab("context")}>Contexto</button>
                  <button className={`tab ${tab === "workspace" ? "active" : ""}`} onClick={() => setTab("workspace")}>Workspace</button>
                </div>
                <button className="btn small" onClick={toggleArchive}>
                  {project.status === "ARCHIVED" ? "Reactivar" : "Archivar"}
                </button>
                <button className="btn small danger" onClick={removeProject}>Eliminar</button>
              </div>
            </div>
            {tab === "board" ? (
              <Board board={board} projectId={project.id} onOpen={setTaskId} onError={setError} />
            ) : tab === "workspace" ? (
              <WorkspaceView projectId={project.id} version={version} onError={setError} />
            ) : (
              <ContextView projectId={project.id} onError={setError} version={version} />
            )}
          </>
        )}
      </main>

      {taskId && (
        <TaskDrawer taskId={taskId} tasks={board ? Object.values(board.columns).flat() : []}
          version={version} onClose={() => setTaskId(null)} onError={setError} />
      )}
    </div>
  );
}
