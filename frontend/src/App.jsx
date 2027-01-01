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
import { dialog, DialogHost } from "./components/Dialog.jsx";
import AgentCenter from "./components/AgentCenter.jsx";
import CommandPalette from "./components/CommandPalette.jsx";
import useInboxNotifications from "./useInboxNotifications.js";
import useAgentCenter from "./useAgentCenter.js";
import SkillsView from "./components/SkillsView.jsx";
import TemplatesView from "./components/TemplatesView.jsx";
import InitiativesView from "./components/InitiativesView.jsx";
import TodoView from "./components/TodoView.jsx";

// Hash routes (so the browser back button works): #/repos, #/context, #/project/:pid, #/project/:pid/task/:eid
function parseRoute(hash) {
  const parts = hash.replace(/^#\/?/, "").split("/").filter(Boolean);
  if (parts[0] === "agents" || parts[0] === "inbox") return { page: parts[0] };
  if (parts[0] === "repos") return { page: "repos" };
  if (parts[0] === "context") return { page: "context" };
  if (parts[0] === "skills") return { page: "skills", skillId: Number(parts[1]) || null };
  if (parts[0] === "templates") return { page: "templates" };
  if (parts[0] === "initiatives") return { page: "initiatives", initiativeId: parts[1] ? Number(parts[1]) : null, document: parts[2] === "document" };
  if (parts[0] === "todo") return { page: "todo" };
  if (parts[0] === "knowledge") return { page: "knowledge", guideId: Number(parts[1]) || null };
  if (parts[0] === "tools") return { page: "tools" };
  if (parts[0] === "project" && parts[1]) {
    const projectId = Number(parts[1]);
    if ((parts[2] === "task" || parts[2] === "epic") && parts[3]) return { page: "task", projectId, taskId: Number(parts[3]),
      git: parts[4] === "git", subtaskId: parts[4] === "subtask" ? Number(parts[5]) : null,
      reviewId: parts[4] === "review" ? Number(parts[5]) || 0 : null,
      doc: parts[4] === "docs" ? parts[5] : null };
    return { page: "project", projectId };
  }
  return { page: "home" };
}

const narrowScreen = window.matchMedia("(max-width: 768px)");

function NewProject({ repos, onClose, onCreated, onError }) {
  const [form, setForm] = useState({ name: "", description: "", repo_id: repos[0] ? repos[0].id : "", default_template_id: "", use_worktrees: false });
  const [templates, setTemplates] = useState([]);
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });

  useEffect(() => {
    api.templates("task").then(setTemplates).catch(() => {});
  }, []);

  const submit = async (e) => {
    e.preventDefault();
    try {
      onError("");
      onCreated(await api.createProject({
        name: form.name,
        description: form.description,
        repo_id: Number(form.repo_id),
        default_template_id: form.default_template_id ? Number(form.default_template_id) : null,
        use_worktrees: Boolean(form.use_worktrees),
      }));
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
            <label className="field">Description <span className="field-opt">optional</span>
              <input className="input" value={form.description} onChange={set("description")} />
            </label>
            {templates.length > 0 && (
              <label className="field">Default task template <span className="field-opt">optional</span>
                <select className="input" value={form.default_template_id} onChange={set("default_template_id")}>
                  <option value="">None (pick per task)</option>
                  {templates.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
                </select>
              </label>
            )}
            <label className="wt-toggle">
              <input type="checkbox" checked={form.use_worktrees} onChange={(e) => setForm({ ...form, use_worktrees: e.target.checked })} />
              <span>
                <b>Isolated git worktrees</b>
                <small className="muted">Isolate each task in its own worktree for parallel agent runs.</small>
              </span>
            </label>
            <div className="row" style={{ justifyContent: "flex-end" }}>
              <button type="button" className="btn" onClick={onClose}>Cancel</button>
              <button className="btn primary">Create</button>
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
      title={collapsed ? undefined : label} data-tip={label} data-tip-sub={tipSub || undefined} aria-label={label} aria-current={active ? "page" : undefined}>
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
  const reportError = useCallback((msg) => {
    setError(typeof msg === "string" ? msg : msg?.message || (msg ? String(msg) : ""));
  }, []);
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
      setTerms((ts) => ts.filter((t) => !t.resume || keys.has(t.id)));
    }).catch(() => {});
  }, []);
  const [version, setVersion] = useState(0); // bumped on every SSE event so views refetch
  const [status, setStatus] = useState({});
  const [activity, setActivity] = useState({});
  // Lifted semi-automated Pipeline Runner state per task so navigating away never drops auto-review progression.
  const [pipelines, setPipelines] = useState(() => {
    try { return JSON.parse(localStorage.getItem("pipelines") || "{}"); } catch { return {}; }
  });
  useEffect(() => { localStorage.setItem("pipelines", JSON.stringify(pipelines)); }, [pipelines]);
  const setTaskPipeline = (taskId, valueOrUpdater) => setPipelines((prev) => {
    const cur = prev[taskId] || null;
    const nextVal = typeof valueOrUpdater === "function" ? valueOrUpdater(cur) : valueOrUpdater;
    if (!nextVal) { const { [taskId]: _drop, ...rest } = prev; return rest; }
    return { ...prev, [taskId]: nextVal };
  });
  const center = useAgentCenter(version, terms, status, activity);
  const notifications = useInboxNotifications(center);
  const { running } = center;
  const [activeCli, setActiveCli] = useState(() => localStorage.getItem("cli") || "copilot");
  const [routing, setRouting] = useState(null);
  useEffect(() => {
    api.routing().then(setRouting).catch(() => {});
    const onCli = (e) => { if (e.detail) setActiveCli(e.detail); };
    const onRoute = (e) => { if (e.detail) setRouting(e.detail); };
    window.addEventListener("aw:cli-changed", onCli);
    window.addEventListener("aw:routing-changed", onRoute);
    return () => {
      window.removeEventListener("aw:cli-changed", onCli);
      window.removeEventListener("aw:routing-changed", onRoute);
    };
  }, [version]);
  const [planBadge, setPlanBadge] = useState(null);
  useEffect(() => {
    Promise.all([api.usage(), fetch(`${BRIDGE_HTTP}/accounts`).then((r) => r.json()).catch(() => ({}))]).then(([u, acc]) => {
      const copilotBadge = () => {
        const a = u.accounts.find((x) => x.account === acc.active && x.quota) || u.accounts.find((x) => x.quota);
        return a ? { pct: Math.round((a.quota.used / a.quota.limit) * 100), label: "Copilot plan" } : null;
      };
      const agyBadge = () => {
        const agyGroups = u.cli_quotas?.agy?.payload?.groups || [];
        const weekly = agyGroups.flatMap((g) => g.buckets || []).filter((b) => b.window === "weekly" && b.remaining_fraction != null);
        if (!weekly.length) return null;
        const usedPct = Math.max(...weekly.map((b) => Math.round((1 - b.remaining_fraction) * 100)));
        return { pct: usedPct, label: "Antigravity weekly quota" };
      };
      if (activeCli === "agy") setPlanBadge(agyBadge() || copilotBadge());
      else if (activeCli === "copilot") setPlanBadge(copilotBadge() || agyBadge());
      else setPlanBadge(null);
    }).catch(() => {});
  }, [version, activeCli]);
  const [dockOpen, setDockOpen] = useState(true);
  const [dockHeight, setDockHeight] = useState(() => Math.max(320, Number(localStorage.getItem("dockHeight")) || 520));
  const [pageTitle, setPageTitle] = useState("Agentic Workspace");
  const [taskCommands, setTaskCommands] = useState([]);
  const [bridgeStatus, setBridgeStatus] = useState("checking"); // "checking" | "online" | "offline"
  const [bridgeClis, setBridgeClis] = useState(null);

  const checkBridge = useCallback(() => {
    setBridgeStatus("checking");
    fetch(`${BRIDGE_HTTP}/health`)
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
      .then((h) => {
        setBridgeStatus("online");
        setBridgeClis(h?.clis || null);
      })
      .catch(() => {
        setBridgeStatus("offline");
        setBridgeClis(null);
      });
  }, []);

  useEffect(() => {
    checkBridge();
    const t = setInterval(checkBridge, 45000);
    return () => clearInterval(t);
  }, [checkBridge]);

  useEffect(() => {
    if (!terms.length) document.title = pageTitle;
  }, [pageTitle, terms.length]);

  useEffect(() => {
    const onDockKey = (e) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey || e.key !== "`" || e.isComposing) return;
      if (!terms.length) return;
      if (e.target && (["INPUT", "TEXTAREA", "SELECT"].includes(e.target.tagName) || e.target.isContentEditable)) return;
      e.preventDefault();
      setDockOpen((o) => !o);
    };
    window.addEventListener("keydown", onDockKey);
    return () => window.removeEventListener("keydown", onDockKey);
  }, [terms.length]);
  // `focus` is the name of a task document the session starts from (planner only); it always opens a new session.
  const openTerminal = (task, mode = "executor", forceNew = false, focus = "", cliOverride = "") => {
    const taskCli = task?.agent_overrides?.[mode]?.cli || "";
    const routedCli = routing?.modes?.[mode] || "";
    const chosenCli = cliOverride || taskCli || routedCli || localStorage.getItem("cli") || "copilot";
    const existing = terms.find((t) => t.taskId === task.id && t.mode === mode && (!cliOverride || (t.cli || chosenCli) === chosenCli));
    setDockOpen(true);
    if (existing && !forceNew && !focus) return setActiveTerm(existing.id);
    const n = terms.filter((t) => t.taskId === task.id && t.mode === mode).length + 1;
    const id = Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
    setTerms((ts) => [...ts, { id, taskId: task.id, mode, cli: chosenCli, ...(focus ? { focus } : {}),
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
  // Attach TerminalDock to an already-running visible tmux session (e.g. spawned by Autopilot).
  const attachSession = (task, sessionKey, mode = "executor", cli = "", title = "") => {
    setDockOpen(true);
    if (!terms.some((t) => t.id === sessionKey)) {
      setTerms((ts) => [...ts, { id: sessionKey, taskId: task.id, mode, cli: cli || activeCli, title: title || task.title, resume: true }]);
    }
    setActiveTerm(sessionKey);
  };
  const closeTerm = async (id) => {
    const agent = center.agents.find((a) => a.key === id);
    const tab = terms.find((t) => t.id === id);
    if (!agent && !tab) return;
    const title = agent?.tab?.title || agent?.rec?.task_title || tab?.title || id;
    const isEnded = agent ? agent.state === "Ended" : (status[id] || "idle") === "idle";
    if (!isEnded && !(await dialog.confirm(`Stop session "${title}"?`, { danger: true, confirmText: "Stop session" }))) return;
    try {
      const res = await fetch(`${BRIDGE_HTTP}/sessions/${encodeURIComponent(id)}`, { method: "DELETE" });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
    } catch (e) {
      reportError(`Could not stop session: ${e?.message || String(e)}`);
      return;
    }
    const remove = (prev) => { const next = { ...prev }; delete next[id]; return next; };
    setStatus(remove);
    setActivity(remove);
    setTerms((ts) => ts.filter((t) => t.id !== id));
    setActiveTerm((current) => current === id ? terms.findLast((t) => t.id !== id)?.id || null : current);
  };
  const setHeight = (h) => { setDockHeight(h); localStorage.setItem("dockHeight", String(h)); };
  const sidebarDefault = () => narrowScreen.matches || localStorage.getItem("sidebar") === "collapsed";
  const [collapsed, setCollapsed] = useState(sidebarDefault);
  useEffect(() => {
    const resize = () => setCollapsed(sidebarDefault());
    narrowScreen.addEventListener("change", resize);
    return () => narrowScreen.removeEventListener("change", resize);
  }, []);
  const toggleSidebar = () => {
    if (!narrowScreen.matches) localStorage.setItem("sidebar", collapsed ? "expanded" : "collapsed");
    setCollapsed(!collapsed);
  };
  const go = (path) => {
    if (narrowScreen.matches) setCollapsed(true);
    window.location.hash = path;
  };
  const createProject = () => {
    if (narrowScreen.matches) setCollapsed(true);
    setCreating(true);
  };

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

  // Single global watcher for active pipelines: deduplicated so rapid SSE events never launch duplicate Reviewer terminals.
  const launchedReviewsRef = useRef(new Set());
  useEffect(() => {
    const entries = Object.entries(pipelines).filter(([, p]) => p && !p.reviewed && p.stage !== "done");
    if (!entries.length) return;
    entries.forEach(([tidStr, pipe]) => {
      const dedupeKey = `${tidStr}:${pipe.subtaskId}`;
      api.subtask(pipe.subtaskId).then((sub) => {
        if (sub.status === "IN_REVIEW") {
          if (launchedReviewsRef.current.has(dedupeKey)) return;
          launchedReviewsRef.current.add(dedupeKey);
          setTaskPipeline(Number(tidStr), (cur) => (cur ? { ...cur, stage: "approval", reviewed: true } : null));
          openTerminal({ id: Number(tidStr), title: pipe.taskTitle || `Task #${tidStr}` }, "reviewer", true, "", pipe.reviewerCli || "");
        } else if (sub.status === "DONE") {
          launchedReviewsRef.current.delete(dedupeKey);
          setTaskPipeline(Number(tidStr), (cur) => (cur ? { ...cur, stage: "done" } : null));
        }
      }).catch(() => {});
    });
  }, [version, pipelines]);

  const project = projects.find((p) => p.id === route.projectId);
  const goProject = () => go(`/project/${route.projectId}`);
  // Keep the board and its filters mounted when navigating between subtask drawers.
  const pageKey = JSON.stringify(route, (key, value) => key === "subtaskId" ? undefined : value);

  let content;
  if (route.page === "agents" || route.page === "inbox") {
    content = <AgentCenter center={center} notifications={notifications} inbox={route.page === "inbox"} projects={projects} onStart={openTerminal} onOpen={go} onStop={closeTerm}
      onTerminal={(a) => {
        if (a.tab) { setActiveTerm(a.key); setDockOpen(true); }
        else reopenTerminal(a.rec, a.connected);
      }} onError={reportError} />;
  } else if (route.page === "repos") {
    content = <ReposView version={version} onError={reportError} />;
  } else if (route.page === "knowledge") {
    content = <KnowledgeView guideId={route.guideId} projects={projects} version={version} onError={reportError} />;
  } else if (route.page === "tools") {
    content = <ToolsView version={version} onError={reportError} />;
  } else if (route.page === "skills") {
    content = <SkillsView skillId={route.skillId} version={version} onError={reportError} />;
  } else if (route.page === "initiatives") {
    content = <InitiativesView initiativeId={route.initiativeId} showDocument={route.document} projects={projects} version={version} onOpen={(id) => go(id ? `/initiatives/${id}` : "/initiatives")} onOpenTerminal={openInitiativeTerminal}
      onOpenTask={(t) => go(`/project/${t.project_id}/task/${t.id}`)} onError={reportError} />;
  } else if (route.page === "todo") {
    content = <TodoView projects={projects} version={version} onError={reportError} onChange={refreshTodos} />;
  } else if (route.page === "templates") {
    content = <TemplatesView version={version} onError={reportError} />;
  } else if (route.page === "context") {
    content = <ContextView kind="global" version={version} onError={reportError} />;
  } else if (route.page === "project") {
    content = <ProjectView key={route.projectId} projectId={route.projectId} center={center} repos={repos} version={version}
      onOpenTask={(id) => go(`/project/${route.projectId}/task/${id}`)} onOpenTerminal={openTerminal} onDeleted={() => go("/")} onError={reportError} />;
  } else if (route.page === "task" && project) {
    const taskActiveAgents = terms.filter((t) => t.taskId === route.taskId && (status[t.id] === "running" || activity[t.id] === "working")).length;
    content = <TaskView key={route.taskId} taskId={route.taskId} initialDoc={route.doc} initialSubtask={route.subtaskId} reviewId={route.reviewId} showGit={route.git} project={project} repos={repos} version={version}
      pipeline={pipelines[route.taskId] || null} activeAgentCount={taskActiveAgents} onPageTitle={setPageTitle} onRegisterTaskCommands={setTaskCommands}
      onSetPipeline={(v) => setTaskPipeline(route.taskId, v)}
      onBack={goProject} onDeleted={goProject} onOpenTask={(id) => go(`/project/${project.id}/task/${id}`)} onOpenTerminal={openTerminal} onReopenTerminal={reopenTerminal} onAttachSession={attachSession} onError={reportError} />;
  } else if (route.page === "home") {
    content = <LandingView center={center} loaded={loaded} repos={repos} projects={projects} version={version} onOpen={go} onCreate={createProject} onReopen={reopenTerminal} onError={reportError} />;
  } else {
    content = <div className="empty">Select or create a project to get started.</div>;
  }

  const projColor = (id) => ["var(--iris)", "var(--foam)", "var(--rose)", "var(--gold)", "var(--love)", "var(--pine)"][id % 6];
  const cliShort = { copilot: "copilot", agy: "agy", claude: "claude", shell: "shell" }[activeCli] || activeCli;

  return (
    <MotionConfig reducedMotion="user">
    <DialogHost />
    <div className="app" style={{ "--sb": collapsed ? "64px" : "260px" }}>
      <aside ref={sideRef} className={`sidebar ${collapsed ? "collapsed" : ""}`}>
        <div className="brand">
          <button type="button" className="brand-home" onClick={() => go("/")} title="Agentic Workspace" data-tip={collapsed ? "Agentic Workspace" : undefined}>
            <span className="brand-mark" aria-hidden="true">
              <svg width="14" height="14" viewBox="0 0 16 16" fill="none">
                <path d="M8 1.5L14 5v6l-6 3.5L2 11V5l6-3.5Z" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" />
                <circle cx="8" cy="8" r="2.2" fill="currentColor" />
              </svg>
            </span>
            {!collapsed && <span className="brand-name">Agentic Workspace</span>}
          </button>
          <div className="brand-actions">
            <span ref={toggleRef}>
              <Classic toggled={theme === "main"} toggle={() => toggleTheme(toggleRef.current)} duration={650}
                className="theme-btn" title="Toggle theme" placeholder="" />
            </span>
            <button type="button" className="icon-btn" onClick={toggleSidebar} aria-expanded={!collapsed} aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
              data-tip={collapsed ? "Expand sidebar" : undefined} title={collapsed ? undefined : "Collapse sidebar"}>
              <Icon name={collapsed ? "expand" : "collapse"} />
            </button>
          </div>
        </div>

        <CommandPalette collapsed={collapsed} extraCommands={[
          ...taskCommands,
          ...(terms.length > 0 ? [{ title: dockOpen ? "Minimize terminal dock" : "Open terminal dock", kind: "Action", run: () => setDockOpen((o) => !o) }] : []),
        ]} onOpen={(path) => {
          if (window.location.hash === `#${path}`) setRoute((r) => ({ ...r, reopen: (r.reopen || 0) + 1 }));
          go(path);
        }} onCreate={createProject} onTheme={() => toggleTheme(toggleRef.current)} />

        <nav className="nav-group" aria-label="Workspace">
          <NavItem collapsed={collapsed} active={route.page === "home"} icon="home" label="Home" onClick={() => go("/")} />
          <NavItem collapsed={collapsed} active={route.page === "inbox"} icon="inbox" label="Inbox" onClick={() => go("/inbox")}
            tipSub={`${center.pendingCount} pending`} trailing={center.pendingCount > 0 && <span className="badge plan warm">{center.pendingCount}</span>} />
          <NavItem collapsed={collapsed} active={route.page === "agents"} icon="agents" label="Agents" onClick={() => go("/agents")}
            tipSub={`${center.activeCount} active`} trailing={center.activeCount > 0 && <span className="badge">{center.activeCount}</span>} />
          <NavItem collapsed={collapsed} active={route.page === "initiatives"} icon="initiatives" label="Initiatives" onClick={() => go("/initiatives")} />
          <NavItem collapsed={collapsed} active={route.page === "todo"} icon="todo" label="Todo" onClick={() => go("/todo")} tipSub={overdueCount > 0 ? `${overdueCount} overdue` : ""}
            trailing={overdueCount > 0 && <span className="badge plan hot" title="Overdue reminders">{overdueCount}</span>} />
        </nav>

        <div className="nav-divider" />

        <div className="nav-section">
          {!collapsed && <span>Projects</span>}
          <button type="button" className="icon-btn nav-add-btn" aria-label="New project" onClick={createProject} title={collapsed ? undefined : "New project"} data-tip={collapsed ? "New project" : undefined}><Icon name="plus" size={15} /></button>
        </div>
        <div className="project-list">
          <AnimatePresence initial={false}>
            {[...projects].sort((x, y) => (x.status === "ARCHIVED") - (y.status === "ARCHIVED")).map((p) => (
              <motion.button key={p.id} type="button" aria-label={p.name} aria-current={p.id === route.projectId ? "location" : undefined} title={collapsed ? undefined : `${p.name} · ${p.repo.name}`}
                data-tip={collapsed ? p.name : undefined}
                data-tip-sub={collapsed ? `${p.repo.name}${running[p.id] > 0 ? ` · ${running[p.id]} agent(s) running` : ""}` : undefined}
                className={`project-item ${p.id === route.projectId ? "active" : ""} ${p.status === "ARCHIVED" ? "archived" : ""}`}
                layout initial={{ opacity: 0, x: -12 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -12 }}
                whileTap={{ scale: 0.98 }}
                onClick={() => go(`/project/${p.id}`)}>
                {collapsed ? (
                  <span className="avatar" style={{ "--pc": projColor(p.id) }}>{p.name.charAt(0).toUpperCase()}{running[p.id] > 0 && <span className="live-dot on avatar-dot" />}</span>
                ) : (
                  <>
                    <span className="project-item-left">
                      <span className="project-dot" style={{ background: projColor(p.id) }} aria-hidden="true" />
                      <span className="project-name">{p.name}</span>
                    </span>
                    {running[p.id] > 0 ? <span className="live-dot on" title={`${running[p.id]} agent(s) running`} /> : null}
                  </>
                )}
              </motion.button>
            ))}
          </AnimatePresence>
        </div>

        <div className="sidebar-footer">
          <div className="nav-divider" />
          <div className="nav-group">
            {!collapsed && <span className="nav-label">Library</span>}
            <NavItem collapsed={collapsed} active={route.page === "skills"} icon="skills" label="Skills" onClick={() => go("/skills")} />
            <NavItem collapsed={collapsed} active={route.page === "templates"} icon="templates" label="Templates" onClick={() => go("/templates")} />
            <NavItem collapsed={collapsed} active={route.page === "knowledge"} icon="knowledge" label="Knowledge" onClick={() => go("/knowledge")} />
            <NavItem collapsed={collapsed} active={route.page === "context"} icon="book" label="Global context" onClick={() => go("/context")} />
          </div>
          <div className="nav-group">
            {!collapsed && <span className="nav-label">System</span>}
            <NavItem collapsed={collapsed} active={route.page === "repos"} icon="repo" label="Repositories" onClick={() => go("/repos")} />
            <NavItem collapsed={collapsed} active={route.page === "tools"} icon="tools" label="Tools" onClick={() => go("/tools")}
              tipSub={planBadge ? `${cliShort} · ${planBadge.pct}% used` : `${cliShort} active`}
              trailing={
                <span className={`badge plan ${planBadge ? (planBadge.pct >= 95 ? "hot" : planBadge.pct >= (routing?.budget_warn_pct ?? 80) ? "warm" : "") : ""}`}
                  title={planBadge ? `${planBadge.label}: ${planBadge.pct}% used` : `Active CLI: ${cliShort}`}>
                  {planBadge ? `${cliShort} · ${planBadge.pct}%` : cliShort}
                </span>
              } />
            <button
              type="button"
              className={`bridge-pill ${bridgeStatus} ${collapsed ? "icon-only" : ""}`}
              onClick={async () => {
                if (bridgeStatus === "online") {
                  checkBridge();
                  return;
                }
                const retry = await dialog.confirm(
                  "The host terminal bridge (127.0.0.1:8765) is offline. Agent terminals and Autopilot require it.\n\nStart it on your machine with:\n./host/run.sh\n\nCheck connection again now?",
                  { title: "Host bridge offline", confirmText: "Recheck now" },
                );
                if (retry) checkBridge();
              }}
              aria-label={`Host bridge ${bridgeStatus}`}
              data-tip={collapsed ? `Host bridge: ${bridgeStatus}` : undefined}
              title={bridgeStatus === "online"
                ? `Host bridge connected (${bridgeClis ? Object.entries(bridgeClis).filter(([, ok]) => ok).map(([k]) => k).join(", ") : "ready"}). Click to recheck.`
                : "Host terminal bridge offline — click for recovery steps (./host/run.sh)"}
            >
              <span className={`bridge-dot ${bridgeStatus}`} aria-hidden="true" />
              {!collapsed && (
                <>
                  <span className="bridge-label">
                    {bridgeStatus === "online" ? "Bridge online" : bridgeStatus === "offline" ? "Bridge offline" : "Checking bridge…"}
                  </span>
                  {bridgeStatus === "offline" && <span className="bridge-action">Fix</span>}
                </>
              )}
            </button>
          </div>
        </div>
        <SidebarTip enabled={collapsed} containerRef={sideRef} />
      </aside>

      <main className="main">
        {error && (
          <motion.div className="error global-error" role="alert" initial={{ opacity: 0, y: -8 }} animate={{ opacity: 1, y: 0 }}>
            <span className="global-error-text">{typeof error === "string" ? error : error?.message || String(error)}</span>
            <button type="button" className="icon-btn error-close" aria-label="Dismiss error" onClick={() => setError("")}>×</button>
          </motion.div>
        )}
        <AnimatePresence mode="wait" initial={false}>
          <motion.div key={pageKey} className="page-transition"
            initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }}
            transition={{ duration: 0.18 }}>
            {content}
          </motion.div>
        </AnimatePresence>
        <TerminalDock terms={terms} activeId={activeTerm} open={dockOpen} height={dockHeight} pageTitle={pageTitle}
          status={status} setStatus={setStatus} activity={activity} setActivity={setActivity}
          onSelect={setActiveTerm} onClose={closeTerm} onToggle={() => setDockOpen((o) => !o)} onHeight={setHeight}
          onError={reportError}
          onCloseAll={() => { setTerms([]); setActiveTerm(null); }}
          onNew={async (mode, cli) => {
            const t = terms.find((x) => x.id === activeTerm) || terms[0];
            if (!t || t.initiativeId) return;
            const fallback = { id: t.taskId, title: t.title.replace(/( — .+)?( \(\d+\))?$/, "") };
            const fullTask = await api.task(t.taskId).catch(() => fallback);
            openTerminal(fullTask, mode, true, "", cli);
          }} />
      </main>

      <AnimatePresence>
        {creating && (
          <NewProject repos={repos} onError={reportError} onClose={() => setCreating(false)}
            onCreated={(p) => { setCreating(false); load(); go(`/project/${p.id}`); }} />
        )}
      </AnimatePresence>
    </div>
    </MotionConfig>
  );
}
