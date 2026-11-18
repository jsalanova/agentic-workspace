import React, { useCallback, useEffect, useRef, useState } from "react";
import { Classic } from "@theme-toggles/react";
import "@theme-toggles/react/css/Classic.css";
import { flushSync } from "react-dom";
import { AnimatePresence, MotionConfig, motion } from "motion/react";
import { api, subscribeEvents } from "./api.js";
import ContextView from "./components/ContextView.jsx";
import TaskView from "./components/TaskView.jsx";
import TerminalDock from "./components/TerminalDock.jsx";
import { BRIDGE_HTTP } from "./components/TerminalView.jsx";
import ProjectView from "./components/ProjectView.jsx";
import ReposView from "./components/ReposView.jsx";
import KnowledgeView from "./components/KnowledgeView.jsx";
import ToolsView from "./components/ToolsView.jsx";
import LandingView from "./components/LandingView.jsx";
import Icon from "./components/Icon.jsx";
import SidebarTip from "./components/SidebarTip.jsx";
import { DialogHost } from "./components/Dialog.jsx";
import SkillsView from "./components/SkillsView.jsx";
import TemplatesView from "./components/TemplatesView.jsx";
import InitiativesView from "./components/InitiativesView.jsx";
import TodoView from "./components/TodoView.jsx";

// Hash routes (so the browser back button works): #/repos, #/context, #/project/:pid, #/project/:pid/task/:eid
function parseRoute(hash) {
  const parts = hash.replace(/^#\/?/, "").split("/").filter(Boolean);
  if (parts[0] === "repos") return { page: "repos" };
  if (parts[0] === "context") return { page: "context" };
  if (parts[0] === "skills") return { page: "skills" };
  if (parts[0] === "templates") return { page: "templates" };
  if (parts[0] === "initiatives") return { page: "initiatives", initiativeId: parts[1] ? Number(parts[1]) : null };
  if (parts[0] === "todo") return { page: "todo" };
  if (parts[0] === "knowledge") return { page: "knowledge" };
  if (parts[0] === "tools") return { page: "tools" };
  if (parts[0] === "project" && parts[1]) {
    const projectId = Number(parts[1]);
    if ((parts[2] === "task" || parts[2] === "epic") && parts[3]) return { page: "task", projectId, taskId: Number(parts[3]) };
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

function NavItem({ collapsed, active, icon, label, onClick, trailing, tipSub }) {
  return (
    <button className={`btn nav-item ${collapsed ? "icon-only" : ""} ${active ? "active" : ""}`} onClick={onClick}
      title={collapsed ? undefined : label} data-tip={label} data-tip-sub={tipSub || undefined} aria-label={label}>
      <Icon name={icon} />
      {!collapsed && <span className="nav-text">{label}</span>}
      {!collapsed && trailing}
    </button>
  );
}

export default function App() {
  const [route, setRoute] = useState(() => parseRoute(window.location.hash));
  const [projects, setProjects] = useState([]);
  const [repos, setRepos] = useState([]);
  const sideRef = useRef(null);
  const [overdueCount, setOverdueCount] = useState(0);
  const refreshTodos = () => api.reminders()
    .then((l) => setOverdueCount(l.filter((r) => !r.done && r.due_at && new Date(r.due_at) <= Date.now()).length)).catch(() => {});
  useEffect(() => { refreshTodos(); const t = setInterval(refreshTodos, 60000); return () => clearInterval(t); }, []);
  const [loaded, setLoaded] = useState({ projects: false, repos: false }); // lets the home show placeholders instead of popping in
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState("");
  const [theme, setTheme] = useState(() => localStorage.getItem("theme") || "main");

  const toggleRef = useRef(null);
  // Terminals live in tmux (on the host); here we only remember which ones exist so we can reconnect after a reload.
  const [terms, setTerms] = useState(() => {
    try { return JSON.parse(localStorage.getItem("terms") || "[]").map((t) => ({ ...t, taskId: t.taskId ?? t.epicId, resume: true })); } catch { return []; }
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
  const [version, setVersion] = useState(0); // bumped on every SSE event so views refetch
  const [running, setRunning] = useState({}); // project id -> live agent sessions
  const [planPct, setPlanPct] = useState(null);
  useEffect(() => {
    Promise.all([api.overview(), fetch(`${BRIDGE_HTTP}/sessions`).then((r) => r.json()).catch(() => [])]).then(([o, l]) => {
      const keys = new Set(l.map((x) => x.key)), by = {};
      o.sessions.forEach((x) => { if (keys.has(x.key)) by[x.project_id] = (by[x.project_id] || 0) + 1; });
      setRunning(by);
    }).catch(() => {});
    Promise.all([api.usage(), fetch(`${BRIDGE_HTTP}/accounts`).then((r) => r.json()).catch(() => ({}))]).then(([u, acc]) => {
      const a = u.accounts.find((x) => x.account === acc.active && x.quota) || u.accounts.find((x) => x.quota);
      setPlanPct(a ? Math.round((a.quota.used / a.quota.limit) * 100) : null);
    }).catch(() => {});
  }, [version]);
  const [dockOpen, setDockOpen] = useState(true);
  const [dockHeight, setDockHeight] = useState(() => Math.max(320, Number(localStorage.getItem("dockHeight")) || 520));
  // `focus` is the name of a task document the session starts from (planner only); it always opens a new session.
  const openTerminal = (task, mode = "executor", forceNew = false, focus = "") => {
    const existing = terms.find((t) => t.taskId === task.id && t.mode === mode);
    setDockOpen(true);
    if (existing && !forceNew && !focus) return setActiveTerm(existing.id);
    const n = terms.filter((t) => t.taskId === task.id && t.mode === mode).length + 1;
    const id = Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
    setTerms((ts) => [...ts, { id, taskId: task.id, mode, ...(focus ? { focus } : {}),
      title: `${task.title}${focus ? ` — ${focus}` : ""}${n > 1 ? ` (${n})` : ""}` }]);
    setActiveTerm(id);
  };
  // Initiative sessions are not registered on the host: no reopen, the drafts live in the database.
  const openInitiativeTerminal = (initiative, forceNew = false, focus = "") => {
    const existing = terms.find((t) => t.initiativeId === initiative.id);
    setDockOpen(true);
    if (existing && !forceNew && !focus) return setActiveTerm(existing.id);
    const id = Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
    setTerms((ts) => [...ts, { id, initiativeId: initiative.id, mode: "initiative", ...(focus ? { focus } : {}), title: `${initiative.name}${focus ? " — import" : ""}` }]);
    setActiveTerm(id);
  };
  // Reopen an ended session from the task's history (or just show it if its tmux session is still alive).
  const reopenTerminal = (rec, live) => {
    setDockOpen(true);
    if (!terms.some((t) => t.id === rec.key)) {
      setTerms((ts) => [...ts, { id: rec.key, taskId: rec.task_id, mode: rec.mode, ...(rec.focus ? { focus: rec.focus } : {}),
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
  const [collapsed, setCollapsed] = useState(() => {
    const saved = localStorage.getItem("sidebar");
    return saved ? saved === "collapsed" : window.innerWidth < 768;
  });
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
  const pageKey = `${route.page}-${route.projectId || ""}-${route.taskId || ""}-${route.initiativeId || ""}`;

  let content;
  if (route.page === "repos") {
    content = <ReposView version={version} onError={setError} />;
  } else if (route.page === "knowledge") {
    content = <KnowledgeView projects={projects} version={version} onError={setError} />;
  } else if (route.page === "tools") {
    content = <ToolsView version={version} onError={setError} />;
  } else if (route.page === "skills") {
    content = <SkillsView version={version} onError={setError} />;
  } else if (route.page === "initiatives") {
    content = <InitiativesView initiativeId={route.initiativeId} projects={projects} version={version} onOpen={(id) => go(id ? `/initiatives/${id}` : "/initiatives")} onOpenTerminal={openInitiativeTerminal}
      onOpenTask={(t) => go(`/project/${t.project_id}/task/${t.id}`)} onError={setError} />;
  } else if (route.page === "todo") {
    content = <TodoView projects={projects} version={version} onError={setError} onChange={refreshTodos} />;
  } else if (route.page === "templates") {
    content = <TemplatesView version={version} onError={setError} />;
  } else if (route.page === "context") {
    content = <ContextView kind="global" version={version} onError={setError} />;
  } else if (route.page === "project") {
    content = <ProjectView key={route.projectId} projectId={route.projectId} repos={repos} version={version}
      onOpenTask={(id) => go(`/project/${route.projectId}/task/${id}`)} onOpenTerminal={openTerminal} onDeleted={() => go("/")} onError={setError} />;
  } else if (route.page === "task" && project) {
    content = <TaskView key={route.taskId} taskId={route.taskId} project={project} repos={repos} version={version}
      onBack={goProject} onDeleted={goProject} onOpenTask={(id) => go(`/project/${project.id}/task/${id}`)} onOpenTerminal={openTerminal} onReopenTerminal={reopenTerminal} onError={setError} />;
  } else if (route.page === "home") {
    content = <LandingView loaded={loaded} repos={repos} projects={projects} version={version} onOpen={(path) => go(path)} onCreate={() => setCreating(true)} onReopen={reopenTerminal} onError={setError} />;
  } else {
    content = <div className="empty">Select or create a project to get started.</div>;
  }

  return (
    <MotionConfig reducedMotion="user">
    <DialogHost />
    <div className="app" style={{ "--sb": collapsed ? "64px" : "260px" }}>
      <aside ref={sideRef} className={`sidebar ${collapsed ? "collapsed" : ""}`}>
        <div className="brand">
          {!collapsed && <span className="brand-name" style={{ cursor: "pointer" }} onClick={() => go("/")}>Agentic Workspace</span>}
          <div className="brand-actions">
            <span ref={toggleRef}>
              <Classic toggled={theme === "main"} toggle={() => toggleTheme(toggleRef.current)} duration={650}
                className="theme-btn" title="Toggle theme" placeholder="" />
            </span>
            <button className="icon-btn" onClick={() => setCollapsed(!collapsed)}
              data-tip={collapsed ? "Expand sidebar" : undefined} title={collapsed ? undefined : "Collapse sidebar"}>
              <Icon name={collapsed ? "expand" : "collapse"} />
            </button>
          </div>
        </div>
        <NavItem collapsed={collapsed} active={route.page === "home"} icon="home" label="Home" onClick={() => go("/")} />
        <NavItem collapsed={collapsed} active={route.page === "initiatives"} icon="initiatives" label="Initiatives" onClick={() => go("/initiatives")} />
        <div className="nav-section">
          {!collapsed && <span>Projects</span>}
          <button className="icon-btn" onClick={() => setCreating(true)} title={collapsed ? undefined : "New project"} data-tip={collapsed ? "New project" : undefined}><Icon name="plus" size={16} /></button>
        </div>
        <div className="project-list">
          <AnimatePresence initial={false}>
            {[...projects].sort((x, y) => (x.status === "ARCHIVED") - (y.status === "ARCHIVED")).map((p) => (
              <motion.div key={p.id} title={collapsed ? undefined : `${p.name} · ${p.repo.name}`}
                data-tip={collapsed ? p.name : undefined}
                data-tip-sub={collapsed ? `${p.repo.name}${running[p.id] > 0 ? ` · ${running[p.id]} agent(s) running` : ""}` : undefined}
                className={`project-item ${p.id === route.projectId ? "active" : ""} ${p.status === "ARCHIVED" ? "archived" : ""}`}
                layout initial={{ opacity: 0, x: -12 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -12 }}
                whileHover={{ x: collapsed ? 0 : 3 }} whileTap={{ scale: 0.98 }}
                onClick={() => go(`/project/${p.id}`)}>
                {collapsed ? (
                  <span className="avatar">{p.name.charAt(0).toUpperCase()}{running[p.id] > 0 && <span className="live-dot on avatar-dot" />}</span>
                ) : (
                  <>
                    <span className="project-name">{p.name}</span>
                    {running[p.id] > 0 ? <span className="live-dot on" title={`${running[p.id]} agent(s) running`} /> : null}
                  </>
                )}
              </motion.div>
            ))}
          </AnimatePresence>
        </div>
        <div className="sidebar-footer">
          <NavItem collapsed={collapsed} active={route.page === "todo"} icon="todo" label="Todo" onClick={() => go("/todo")} tipSub={overdueCount > 0 ? `${overdueCount} overdue` : ""}
            trailing={overdueCount > 0 && <span className="badge plan hot" title="Overdue reminders">{overdueCount}</span>} />
          {!collapsed && <span className="nav-label">Library</span>}
          <NavItem collapsed={collapsed} active={route.page === "skills"} icon="skills" label="Skills" onClick={() => go("/skills")} />
          <NavItem collapsed={collapsed} active={route.page === "templates"} icon="templates" label="Templates" onClick={() => go("/templates")} />
          <NavItem collapsed={collapsed} active={route.page === "knowledge"} icon="knowledge" label="Knowledge" onClick={() => go("/knowledge")} />
          <NavItem collapsed={collapsed} active={route.page === "context"} icon="book" label="Global context" onClick={() => go("/context")} />
          {!collapsed && <span className="nav-label">System</span>}
          <NavItem collapsed={collapsed} active={route.page === "repos"} icon="repo" label="Repositories" onClick={() => go("/repos")} />
          <NavItem collapsed={collapsed} active={route.page === "tools"} icon="tools" label="Tools" onClick={() => go("/tools")} tipSub={planPct != null ? `Copilot plan ${planPct}% used` : ""}
            trailing={planPct != null && <span className={`badge plan ${planPct >= 90 ? "hot" : planPct >= 70 ? "warm" : ""}`} title="Share of the Copilot plan used">{planPct}%</span>} />
        </div>
        <SidebarTip enabled={collapsed} containerRef={sideRef} />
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
            if (t && !t.initiativeId) openTerminal({ id: t.taskId, title: t.title.replace(/( — .+)?( \(\d+\))?$/, "") }, mode, true);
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
