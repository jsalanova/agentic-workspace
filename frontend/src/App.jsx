import React, { useCallback, useEffect, useState } from "react";
import { api, subscribeEvents } from "./api.js";
import ContextView from "./components/ContextView.jsx";
import EpicView from "./components/EpicView.jsx";
import ProjectView from "./components/ProjectView.jsx";
import ReposView from "./components/ReposView.jsx";

// Hash routes (so the browser back button works): #/repos, #/context, #/project/:pid, #/project/:pid/epic/:eid
function parseRoute(hash) {
  const parts = hash.replace(/^#\/?/, "").split("/").filter(Boolean);
  if (parts[0] === "repos") return { page: "repos" };
  if (parts[0] === "context") return { page: "context" };
  if (parts[0] === "project" && parts[1]) {
    const projectId = Number(parts[1]);
    if (parts[2] === "epic" && parts[3]) return { page: "epic", projectId, epicId: Number(parts[3]) };
    return { page: "project", projectId };
  }
  return { page: "home" };
}

const go = (path) => { window.location.hash = path; };

function NewProject({ repos, onClose, onCreated, onError }) {
  const [form, setForm] = useState({ name: "", description: "", repo_id: repos[0] ? repos[0].id : "" });
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });

  const submit = async (e) => {
    e.preventDefault();
    try {
      onError("");
      onCreated(await api.createProject({ ...form, repo_id: Number(form.repo_id) }));
    } catch (err) { onError(err.message); }
  };

  return (
    <div className="modal-bg" onClick={onClose}>
      <form className="modal" onClick={(e) => e.stopPropagation()} onSubmit={submit}>
        <h2>Nuevo proyecto</h2>
        {repos.length === 0 ? (
          <p className="muted">Primero registra un repo en la página <a href="#/repos" onClick={onClose}>Repositorios</a>.</p>
        ) : (
          <>
            <label className="field">Nombre
              <input className="input" autoFocus value={form.name} onChange={set("name")} required />
            </label>
            <label className="field">Repo principal
              <select className="input" value={form.repo_id} onChange={set("repo_id")}>
                {repos.map((r) => <option key={r.id} value={r.id}>{r.name} ({r.path})</option>)}
              </select>
            </label>
            <label className="field">Descripción
              <input className="input" value={form.description} onChange={set("description")} />
            </label>
            <div className="row">
              <button className="btn primary">Crear</button>
              <button type="button" className="btn" onClick={onClose}>Cancelar</button>
            </div>
          </>
        )}
      </form>
    </div>
  );
}

export default function App() {
  const [route, setRoute] = useState(() => parseRoute(window.location.hash));
  const [projects, setProjects] = useState([]);
  const [repos, setRepos] = useState([]);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState("");
  const [theme, setTheme] = useState(() => localStorage.getItem("theme") || "main");
  const [version, setVersion] = useState(0); // bumped on every SSE event so views refetch

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    localStorage.setItem("theme", theme);
  }, [theme]);

  useEffect(() => {
    const onHash = () => { setRoute(parseRoute(window.location.hash)); setError(""); };
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);

  const load = useCallback(() => {
    api.projects().then(setProjects).catch((e) => setError(e.message));
    api.repos().then((d) => setRepos(d.repos)).catch(() => {});
  }, []);
  useEffect(load, [load]);
  useEffect(() => subscribeEvents(() => { load(); setVersion((v) => v + 1); }), [load]);

  const project = projects.find((p) => p.id === route.projectId);
  const goProject = () => go(`/project/${route.projectId}`);

  let content;
  if (route.page === "repos") {
    content = <ReposView version={version} onError={setError} />;
  } else if (route.page === "context") {
    content = <ContextView kind="global" version={version} onError={setError} />;
  } else if (route.page === "project") {
    content = <ProjectView key={route.projectId} projectId={route.projectId} repos={repos} version={version}
      onOpenEpic={(id) => go(`/project/${route.projectId}/epic/${id}`)} onDeleted={() => go("/")} onError={setError} />;
  } else if (route.page === "epic" && project) {
    content = <EpicView key={route.epicId} epicId={route.epicId} project={project} repos={repos} version={version}
      onBack={goProject} onDeleted={goProject} onError={setError} />;
  } else {
    content = <div className="empty">Selecciona o crea un proyecto para empezar.</div>;
  }

  return (
    <div className="app">
      <aside className="sidebar">
        <div className="brand">
          Agentic Workspace
          <button className="btn small" onClick={() => setTheme(theme === "main" ? "dawn" : "main")} title="Cambiar tema">
            {theme === "main" ? "☀" : "☾"}
          </button>
        </div>
        <button className="btn primary" onClick={() => setCreating(true)}>+ Nuevo proyecto</button>
        <div>
          {projects.map((p) => (
            <div key={p.id}
              className={`project-item ${p.id === route.projectId ? "active" : ""} ${p.status === "ARCHIVED" ? "archived" : ""}`}
              onClick={() => go(`/project/${p.id}`)}>
              <span>{p.name}</span>
              <span className="badge">{p.repo.name}</span>
            </div>
          ))}
        </div>
        <div className="sidebar-footer">
          <button className={`btn ${route.page === "repos" ? "active" : ""}`} onClick={() => go("/repos")}>Repositorios</button>
          <button className={`btn ${route.page === "context" ? "active" : ""}`} onClick={() => go("/context")}>Contexto global</button>
        </div>
      </aside>

      <main className="main">
        {error && <div className="error">{error}</div>}
        {content}
      </main>

      {creating && (
        <NewProject repos={repos} onError={setError} onClose={() => setCreating(false)}
          onCreated={(p) => { setCreating(false); load(); go(`/project/${p.id}`); }} />
      )}
    </div>
  );
}
