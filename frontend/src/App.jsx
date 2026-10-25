import React, { useCallback, useEffect, useRef, useState } from "react";
import { Classic } from "@theme-toggles/react";
import "@theme-toggles/react/css/Classic.css";
import { flushSync } from "react-dom";
import { AnimatePresence, MotionConfig, motion } from "motion/react";
import { api, subscribeEvents } from "./api.js";
import ContextView from "./components/ContextView.jsx";
import EpicView from "./components/EpicView.jsx";
import TerminalDock from "./components/TerminalDock.jsx";
import { BRIDGE_HTTP } from "./components/TerminalView.jsx";
import ProjectView from "./components/ProjectView.jsx";
import ReposView from "./components/ReposView.jsx";
import KnowledgeView from "./components/KnowledgeView.jsx";
import ToolsView from "./components/ToolsView.jsx";
import LandingView from "./components/LandingView.jsx";
import Icon from "./components/Icon.jsx";
import { DialogHost } from "./components/Dialog.jsx";
import SkillsView from "./components/SkillsView.jsx";

// Hash routes (so the browser back button works): #/repos, #/context, #/project/:pid, #/project/:pid/epic/:eid
function parseRoute(hash) {
  const parts = hash.replace(/^#\/?/, "").split("/").filter(Boolean);
  if (parts[0] === "repos") return { page: "repos" };
  if (parts[0] === "context") return { page: "context" };
  if (parts[0] === "skills") return { page: "skills" };
  if (parts[0] === "knowledge") return { page: "knowledge" };
  if (parts[0] === "tools") return { page: "tools" };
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
    <motion.div className="modal-bg" onClick={onClose}
      initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
      <motion.form className="modal" onClick={(e) => e.stopPropagation()} onSubmit={submit}
        initial={{ opacity: 0, y: 24, scale: 0.97 }} animate={{ opacity: 1, y: 0, scale: 1 }}
        exit={{ opacity: 0, y: 24, scale: 0.97 }} transition={{ type: "spring", stiffness: 380, damping: 30 }}>
        <h2>New project</h2>
        {repos.length === 0 ? (
          <p className="muted">First register a repo on the <a href="#/repos" onClick={onClose}>Repositories</a> page.</p>
        ) : (
          <>
            <label className="field">Name
              <input className="input" autoFocus value={form.name} onChange={set("name")} required />
            </label>
            <label className="field">Main repo
              <select className="input" value={form.repo_id} onChange={set("repo_id")}>
                {repos.map((r) => <option key={r.id} value={r.id}>{r.name} ({r.path})</option>)}
              </select>
            </label>
            <label className="field">Description
              <input className="input" value={form.description} onChange={set("description")} />
            </label>
            <div className="row">
              <button className="btn primary">Create</button>
              <button type="button" className="btn" onClick={onClose}>Cancel</button>
            </div>
          </>
        )}
      </motion.form>
    </motion.div>
  );
}

export default function App() {
  const [route, setRoute] = useState(() => parseRoute(window.location.hash));
  const [projects, setProjects] = useState([]);
  const [repos, setRepos] = useState([]);
  const [loaded, setLoaded] = useState({ projects: false, repos: false }); // lets the home show placeholders instead of popping in
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState("");
  const [theme, setTheme] = useState(() => localStorage.getItem("theme") || "main");

  const toggleRef = useRef(null);
  // Terminals live in tmux (on the host); here we only remember which ones exist so we can reconnect after a reload.
  const [terms, setTerms] = useState(() => {
    try { return JSON.parse(localStorage.getItem("terms") || "[]").map((t) => ({ ...t, resume: true })); } catch { return []; }
  });
  const [activeTerm, setActiveTerm] = useState(() => localStorage.getItem("activeTerm") || null);
  useEffect(() => {
    localStorage.setItem("terms", JSON.stringify(terms.map(({ resume, reopen, ...t }) => t)));
    if (activeTerm) localStorage.setItem("activeTerm", activeTerm); else localStorage.removeItem("activeTerm");
  }, [terms, activeTerm]);
  useEffect(() => { // drop tabs whose tmux session no longer exists (if the bridge responds)
    fetch(`${BRIDGE_HTTP}/sessions`).then((r) => r.json()).then((live) => {
      const keys = new Set(live.map((x) => x.key));
      setTerms((ts) => ts.filter((t) => keys.has(t.id)));
    }).catch(() => {});
  }, []);
  const [dockOpen, setDockOpen] = useState(true);
  const [dockHeight, setDockHeight] = useState(() => Math.max(320, Number(localStorage.getItem("dockHeight")) || 520));
  // `focus` is the name of an epic document the session starts from (planner only); it always opens a new session.
  const openTerminal = (epic, mode = "executor", forceNew = false, focus = "") => {
    const existing = terms.find((t) => t.epicId === epic.id && t.mode === mode);
    setDockOpen(true);
    if (existing && !forceNew && !focus) return setActiveTerm(existing.id);
    const n = terms.filter((t) => t.epicId === epic.id && t.mode === mode).length + 1;
    const id = Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
    setTerms((ts) => [...ts, { id, epicId: epic.id, mode, ...(focus ? { focus } : {}),
      title: `${epic.title}${focus ? ` — ${focus}` : ""}${n > 1 ? ` (${n})` : ""}` }]);
    setActiveTerm(id);
  };
  // Reopen an ended session from the epic's history (or just show it if its tmux session is still alive).
  const reopenTerminal = (rec, live) => {
    setDockOpen(true);
    if (!terms.some((t) => t.id === rec.key)) {
      setTerms((ts) => [...ts, { id: rec.key, epicId: rec.epic_id, mode: rec.mode, ...(rec.focus ? { focus: rec.focus } : {}),
        title: rec.title, ...(live ? { resume: true } : { reopen: rec.id }) }]);
    }
    setActiveTerm(rec.key);
  };
  const closeTerm = (id) => {
    const rest = terms.filter((t) => t.id !== id);
    setTerms(rest);
    if (activeTerm === id) setActiveTerm(rest.length ? rest[rest.length - 1].id : null);
  };
  const setHeight = (h) => { setDockHeight(h); localStorage.setItem("dockHeight", String(h)); };
  const [collapsed, setCollapsed] = useState(() => localStorage.getItem("sidebar") === "collapsed");
  useEffect(() => { localStorage.setItem("sidebar", collapsed ? "collapsed" : "expanded"); }, [collapsed]);

  // Circular reveal from the toggle via the View Transitions API; plain switch as fallback.
  const toggleTheme = (el) => {
    const next = theme === "main" ? "dawn" : "main";
    const apply = () => { document.documentElement.dataset.theme = next; setTheme(next); };
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (!document.startViewTransition || reduced || !el) return apply();
    const r = el.getBoundingClientRect();
    const x = r.left + r.width / 2, y = r.top + r.height / 2;
    const radius = Math.hypot(Math.max(x, window.innerWidth - x), Math.max(y, window.innerHeight - y));
    const t = document.startViewTransition(() => flushSync(apply));
    t.ready.then(() => document.documentElement.animate(
      { clipPath: [`circle(0 at ${x}px ${y}px)`, `circle(${radius}px at ${x}px ${y}px)`] },
      { duration: 550, easing: "ease-in-out", pseudoElement: "::view-transition-new(root)" },
    )).catch(() => {});
  };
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
    api.projects().then(setProjects).catch((e) => setError(e.message)).finally(() => setLoaded((l) => ({ ...l, projects: true })));
    api.repos().then((d) => setRepos(d.repos)).catch(() => {}).finally(() => setLoaded((l) => ({ ...l, repos: true })));
  }, []);
  useEffect(load, [load]);
  useEffect(() => subscribeEvents(() => { load(); setVersion((v) => v + 1); }), [load]);

  const project = projects.find((p) => p.id === route.projectId);
  const goProject = () => go(`/project/${route.projectId}`);
  const pageKey = `${route.page}-${route.projectId || ""}-${route.epicId || ""}`;

  let content;
  if (route.page === "repos") {
    content = <ReposView version={version} onError={setError} />;
  } else if (route.page === "knowledge") {
    content = <KnowledgeView projects={projects} version={version} onError={setError} />;
  } else if (route.page === "tools") {
    content = <ToolsView version={version} onError={setError} />;
  } else if (route.page === "skills") {
    content = <SkillsView version={version} onError={setError} />;
  } else if (route.page === "context") {
    content = <ContextView kind="global" version={version} onError={setError} />;
  } else if (route.page === "project") {
    content = <ProjectView key={route.projectId} projectId={route.projectId} repos={repos} version={version}
      onOpenEpic={(id) => go(`/project/${route.projectId}/epic/${id}`)} onDeleted={() => go("/")} onError={setError} />;
  } else if (route.page === "epic" && project) {
    content = <EpicView key={route.epicId} epicId={route.epicId} project={project} repos={repos} version={version}
      onBack={goProject} onDeleted={goProject} onOpenEpic={(id) => go(`/project/${project.id}/epic/${id}`)} onOpenTerminal={openTerminal} onReopenTerminal={reopenTerminal} onError={setError} />;
  } else if (route.page === "home") {
    content = <LandingView loaded={loaded} repos={repos} projects={projects} version={version} onOpen={(path) => go(path)} onCreate={() => setCreating(true)} onReopen={reopenTerminal} onError={setError} />;
  } else {
    content = <div className="empty">Select or create a project to get started.</div>;
  }

  return (
    <MotionConfig reducedMotion="user">
    <DialogHost />
    <div className="app" style={{ "--sb": collapsed ? "64px" : "260px" }}>
      <aside className={`sidebar ${collapsed ? "collapsed" : ""}`}>
        <div className="brand">
          {!collapsed && <span className="brand-name" style={{ cursor: "pointer" }} onClick={() => go("/")}>Agentic Workspace</span>}
          <div className="brand-actions">
            <span ref={toggleRef}>
              <Classic toggled={theme === "main"} toggle={() => toggleTheme(toggleRef.current)} duration={650}
                className="theme-btn" title="Toggle theme" placeholder="" />
            </span>
            <button className="icon-btn" onClick={() => setCollapsed(!collapsed)}
              title={collapsed ? "Expand sidebar" : "Collapse sidebar"}>
              <Icon name={collapsed ? "expand" : "collapse"} />
            </button>
          </div>
        </div>
        <button className={`btn ${collapsed ? "icon-only" : ""} ${route.page === "home" ? "active" : ""}`}
          onClick={() => go("/")} title="Home">
          {collapsed ? <Icon name="home" /> : "Home"}
        </button>
        <button className={collapsed ? "btn primary icon-only" : "btn primary"} onClick={() => setCreating(true)} title="New project">
          {collapsed ? <Icon name="plus" /> : "+ New project"}
        </button>
        <div className="project-list">
          <AnimatePresence initial={false}>
            {projects.map((p) => (
              <motion.div key={p.id} title={`${p.name} · ${p.repo.name}`}
                className={`project-item ${p.id === route.projectId ? "active" : ""} ${p.status === "ARCHIVED" ? "archived" : ""}`}
                layout initial={{ opacity: 0, x: -12 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -12 }}
                whileHover={{ x: collapsed ? 0 : 3 }} whileTap={{ scale: 0.98 }}
                onClick={() => go(`/project/${p.id}`)}>
                {collapsed ? (
                  <span className="avatar">{p.name.charAt(0).toUpperCase()}</span>
                ) : (
                  <>
                    <span>{p.name}</span>
                    <span className="badge">{p.repo.name}</span>
                  </>
                )}
              </motion.div>
            ))}
          </AnimatePresence>
        </div>
        <div className="sidebar-footer">
          <button className={`btn ${collapsed ? "icon-only" : ""} ${route.page === "repos" ? "active" : ""}`}
            onClick={() => go("/repos")} title="Repositories">
            {collapsed ? <Icon name="repo" /> : "Repositories"}
          </button>
          <button className={`btn ${collapsed ? "icon-only" : ""} ${route.page === "skills" ? "active" : ""}`}
            onClick={() => go("/skills")} title="Skills">
            {collapsed ? <Icon name="skills" /> : "Skills"}
          </button>
          <button className={`btn ${collapsed ? "icon-only" : ""} ${route.page === "knowledge" ? "active" : ""}`}
            onClick={() => go("/knowledge")} title="Knowledge">
            {collapsed ? <Icon name="knowledge" /> : "Knowledge"}
          </button>
          <button className={`btn ${collapsed ? "icon-only" : ""} ${route.page === "context" ? "active" : ""}`}
            onClick={() => go("/context")} title="Global context">
            {collapsed ? <Icon name="book" /> : "Global context"}
          </button>
          <button className={`btn ${collapsed ? "icon-only" : ""} ${route.page === "tools" ? "active" : ""}`}
            onClick={() => go("/tools")} title="Tools">
            {collapsed ? <Icon name="tools" /> : "Tools"}
          </button>
        </div>
      </aside>

      <main className="main">
        {error && <motion.div className="error" initial={{ opacity: 0, y: -8 }} animate={{ opacity: 1, y: 0 }}>{error}</motion.div>}
        <AnimatePresence mode="wait" initial={false}>
          <motion.div key={pageKey} className="page-transition"
            initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }}
            transition={{ duration: 0.18 }}>
            {content}
          </motion.div>
        </AnimatePresence>
        <TerminalDock terms={terms} activeId={activeTerm} open={dockOpen} height={dockHeight}
          onSelect={setActiveTerm} onClose={closeTerm} onToggle={() => setDockOpen((o) => !o)} onHeight={setHeight}
          onCloseAll={() => { setTerms([]); setActiveTerm(null); }}
          onNew={(mode) => {
            const t = terms.find((x) => x.id === activeTerm) || terms[0];
            if (t) openTerminal({ id: t.epicId, title: t.title.replace(/( — .+)?( \(\d+\))?$/, "") }, mode, true);
          }} />
      </main>

      <AnimatePresence>
        {creating && (
          <NewProject repos={repos} onError={setError} onClose={() => setCreating(false)}
            onCreated={(p) => { setCreating(false); load(); go(`/project/${p.id}`); }} />
        )}
      </AnimatePresence>
    </div>
    </MotionConfig>
  );
}
