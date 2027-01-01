import React, { useEffect, useState } from "react";
import { motion } from "motion/react";
import { api } from "../api.js";
import Icon from "./Icon.jsx";
import { modeOf } from "../modes.js";
import { BRIDGE_HTTP } from "./TerminalView.jsx";
import { parseUtc } from "../time.js";

const PALETTE = ["--iris", "--foam", "--rose", "--gold", "--love", "--pine"];
const CLI_LABELS = { copilot: "Copilot", agy: "Antigravity", claude: "Claude", shell: "Shell" };

// 6 balanced workspace cards (3x2 on desktop, 2x3 on tablet/narrow).
const SERVICES = [
  { id: "repos", icon: "repo", color: "--foam", title: "Repositories", text: "Local git repos agents can branch, commit and verify." },
  { id: "skills", icon: "skills", color: "--iris", title: "Skills", text: "Reusable instructions: aw-* workflow, SOLID, TDD." },
  { id: "templates", icon: "templates", color: "--pine", title: "Templates", detail: "Task & initiative", text: "Starter structures used when planning tasks and initiatives." },
  { id: "knowledge", icon: "knowledge", color: "--rose", title: "Knowledge", text: "Engineering guides indexed for semantic search (RAG)." },
  { id: "context", icon: "book", color: "--gold", title: "Global context", detail: "Shared rules", text: "Baseline standards injected into every project and task." },
  { id: "tools", icon: "tools", color: "--love", title: "Tools", detail: "CLIs, usage & backup", text: "Active CLI, model sync, quotas and workspace backups." },
];

function Card({ color, index, onClick, className = "", children }) {
  const track = (e) => {
    const r = e.currentTarget.getBoundingClientRect();
    e.currentTarget.style.setProperty("--x", `${e.clientX - r.left}px`);
    e.currentTarget.style.setProperty("--y", `${e.clientY - r.top}px`);
  };
  return (
    <motion.button type="button" className={`service-card ${className}`} style={{ "--c": `var(${color})` }}
      initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: Math.min(index, 6) * 0.035, duration: 0.22 }}
      onMouseMove={track} onClick={onClick}>
      {children}
    </motion.button>
  );
}

const SEGMENTS = [["DONE", "--pine"], ["IN_REVIEW", "--iris"], ["IN_PROGRESS", "--gold"], ["BLOCKED", "--love"]];

function ago(iso) {
  const m = Math.max(0, Math.round((Date.now() - parseUtc(iso).getTime()) / 60000));
  return m < 1 ? "now" : m < 60 ? `${m}m ago` : m < 1440 ? `${Math.round(m / 60)}h ago` : `${Math.round(m / 1440)}d ago`;
}

function Progress({ info }) {
  if (!info) return <span className="skeleton" style={{ height: 28 }} />;
  const total = Object.values(info.subtasks).reduce((a, b) => a + b, 0);
  const openTasks = (info.tasks.TODO || 0) + (info.tasks.IN_PROGRESS || 0);
  return (
    <span className="progress">
      <span className="progress-bar">
        {SEGMENTS.map(([s, c]) => info.subtasks[s] ? (
          <span key={s} style={{ width: `${(info.subtasks[s] / total) * 100}%`, background: `var(${c})` }}
            title={`${info.subtasks[s]} ${s.toLowerCase().replace("_", " ")}`} />
        ) : null)}
      </span>
      <span className="muted progress-text">
        {total ? `${info.subtasks.DONE || 0}/${total} subtasks done` : "No subtasks yet"} · {openTasks} open {openTasks === 1 ? "task" : "tasks"}
      </span>
    </span>
  );
}

export default function LandingView({ center, loaded, repos, projects, version, onOpen, onCreate, onReopen, onError }) {
  const [counts, setCounts] = useState({});
  const { overview, live, running, activeCount, pendingCount } = center;
  const [activeCli, setActiveCli] = useState(() => localStorage.getItem("cli") || "copilot");
  const [usage, setUsage] = useState(null);
  const [activeAccount, setActiveAccount] = useState("");

  useEffect(() => {
    const syncCli = () => setActiveCli(localStorage.getItem("cli") || "copilot");
    window.addEventListener("aw:cli-changed", syncCli);
    window.addEventListener("storage", syncCli);
    return () => {
      window.removeEventListener("aw:cli-changed", syncCli);
      window.removeEventListener("storage", syncCli);
    };
  }, []);

  useEffect(() => {
    Promise.all([
      api.usage().catch(() => null),
      fetch(`${BRIDGE_HTTP}/accounts`).then((r) => r.json()).catch(() => ({})),
    ]).then(([u, acc]) => {
      setUsage(u);
      setActiveAccount(acc?.active || "");
    });
  }, [version]);

  useEffect(() => {
    Promise.all([api.skills(), api.guides(), api.templates()])
      .then(([s, g, t]) => setCounts({ skills: s.length, knowledge: g.length, templates: t.length }))
      .catch((e) => onError(e.message));
  }, [version]);

  const byProject = Object.fromEntries((overview?.projects || []).map((p) => [p.project_id, p]));
  const inboxByProject = (overview?.inbox || []).reduce((acc, item) => {
    if (item.project_id) acc[item.project_id] = (acc[item.project_id] || 0) + 1;
    return acc;
  }, {});
  const liveCount = (pid) => running[pid] || 0;
  const totalOpenTasks = (overview?.projects || []).reduce((sum, p) => sum + (p.tasks.TODO || 0) + (p.tasks.IN_PROGRESS || 0), 0);

  const toolsBadge = () => {
    const cliName = CLI_LABELS[activeCli] || activeCli;
    if (!usage) return `${cliName} active`;
    if (activeCli === "agy") {
      const agyGroups = usage.cli_quotas?.agy?.payload?.groups || [];
      const weekly = agyGroups.flatMap((g) => g.buckets || []).filter((b) => b.window === "weekly" && b.remaining_fraction != null);
      if (weekly.length) {
        const usedPct = Math.max(...weekly.map((b) => Math.round((1 - b.remaining_fraction) * 100)));
        return `Antigravity · ${usedPct}% weekly`;
      }
      return "Antigravity active";
    }
    if (activeCli === "copilot") {
      const a = (usage.accounts || []).find((x) => x.account === activeAccount && x.quota) || (usage.accounts || []).find((x) => x.quota);
      if (a && a.quota.limit > 0) return `Copilot · ${Math.round((a.quota.used / a.quota.limit) * 100)}% (${a.account})`;
      return "Copilot active";
    }
    return `${cliName} active`;
  };

  const badge = (id) => {
    if (id === "repos") return loaded.repos ? `${repos.length} ${repos.length === 1 ? "repo" : "repos"}` : null;
    if (id === "tools") return toolsBadge();
    if (id === "skills" && counts.skills != null) return `${counts.skills} skills`;
    if (id === "knowledge" && counts.knowledge != null) return `${counts.knowledge} guides`;
    if (id === "templates" && counts.templates != null) return `${counts.templates} templates`;
    return null;
  };

  return (
    <div className="home-page">
      <div className="topbar todo-topbar">
        <div className="todo-top-row">
          <div>
            <h1>Home</h1>
            <p className="muted" style={{ margin: "2px 0 0" }}>
              Workspace overview · active CLI: <span className="mono">{CLI_LABELS[activeCli] || activeCli}</span>
            </p>
          </div>
          <div className="todo-top-right">
            <div className="todo-kpi-strip">
              <span className="todo-kpi">{projects.length} {projects.length === 1 ? "project" : "projects"}</span>
              <span className="todo-kpi">{totalOpenTasks} open {totalOpenTasks === 1 ? "task" : "tasks"}</span>
              {activeCount > 0 && <span className="todo-kpi done">{activeCount} active {activeCount === 1 ? "agent" : "agents"}</span>}
              {pendingCount > 0 && (
                <button type="button" className="todo-kpi over home-kpi-btn" onClick={() => onOpen("/inbox")}>
                  {pendingCount} inbox
                </button>
              )}
            </div>
            <button type="button" className="btn small primary" onClick={onCreate}>+ New project</button>
          </div>
        </div>
      </div>

      <div className="page wide landing home-content">
        <section className="continue">
          <div className="home-sec-head">
            <h2 className="landing-title">Continue</h2>
            <button type="button" className="btn small" onClick={() => onOpen("/agents")}>All agents →</button>
          </div>
          {center.error ? (
            <div className="panel task-inline-notice" role="alert">{center.error}</div>
          ) : !overview ? (
            <div className="continue-row">
              {[0, 1, 2].map((i) => <span key={i} className="skeleton" style={{ height: 56, width: 240, flex: "none" }} />)}
            </div>
          ) : !overview.sessions.length ? (
            <div className="panel home-continue-empty">
              <span className="muted">No recent agent sessions yet. Open any project task and start a terminal to resume it here.</span>
              {projects[0] && (
                <button type="button" className="btn small" onClick={() => onOpen(`/project/${projects[0].id}`)}>
                  Open {projects[0].name} →
                </button>
              )}
            </div>
          ) : (
            <div className="continue-row">
              {overview.sessions.slice(0, 8).map((s) => (
                <button key={s.id} type="button" className="continue-chip" onClick={() => onReopen(s, !!live?.has(s.key))}
                  title={`${s.task_title} — ${modeOf(s.mode).label}${s.model ? ` (${s.model})` : ""}`}>
                  <span className={`live-dot ${live?.has(s.key) ? "on" : ""}`} />
                  <span className="continue-main">
                    <span className="continue-title">{modeOf(s.mode).icon} {s.task_title}</span>
                    <span className="muted continue-sub">{s.project_name} · {live?.has(s.key) ? "running" : ago(s.last_opened_at)}</span>
                  </span>
                </button>
              ))}
            </div>
          )}
        </section>

        <section>
          <div className="home-sec-head">
            <h2 className="landing-title">Projects {loaded.projects && <span className="kb-topic-n muted">{projects.length}</span>}</h2>
          </div>
          <div className="service-grid">
            {!loaded.projects && [0, 1, 2].map((i) => <span key={i} className="service-card project-card skeleton" style={{ height: 158 }} />)}
            {loaded.projects && projects.map((p, i) => (
              <Card key={p.id} color={PALETTE[p.id % PALETTE.length]} index={i}
                className={`project-card ${p.status === "ARCHIVED" ? "archived" : ""}`}
                onClick={() => onOpen(`/project/${p.id}`)}>
                <span className="row" style={{ gap: 10 }}>
                  <span className="service-icon"><Icon name="folder" size={18} /></span>
                  <span className="service-title">{p.name}</span>
                </span>
                {p.description && <span className="service-text clamp-2">{p.description}</span>}
                <Progress info={overview ? byProject[p.id] || { subtasks: {}, tasks: {} } : null} />
                <span className="project-meta home-proj-foot">
                  <span className="badge"><Icon name="repo" size={12} /> {p.repo.name}</span>
                  {p.use_worktrees && <span className="badge src-git">⎇ worktrees</span>}
                  {inboxByProject[p.id] > 0 && <span className="badge warn">{inboxByProject[p.id]} inbox</span>}
                  {liveCount(p.id) > 0 && (
                    <span className="badge live-badge">
                      <span className="live-dot on" /> {liveCount(p.id)} {liveCount(p.id) === 1 ? "agent" : "agents"}
                    </span>
                  )}
                  {p.status === "ARCHIVED" && <span className="badge">archived</span>}
                  <span className="home-card-open">Open →</span>
                </span>
              </Card>
            ))}
            {loaded.projects && !projects.length && (
              <div className="panel task-empty" style={{ gridColumn: "1 / -1" }}>
                <div className="task-empty-icon" aria-hidden="true">📁</div>
                <h3>Create your first project</h3>
                <p className="muted">Projects group tasks, repositories, context and skills for your coding agents.</p>
                <button type="button" className="btn small primary" onClick={onCreate}>+ New project</button>
              </div>
            )}
          </div>
        </section>

        <section>
          <div className="home-sec-head">
            <h2 className="landing-title">Workspace</h2>
          </div>
          <div className="service-grid compact home-ws-grid">
            {SERVICES.map((s, i) => (
              <Card key={s.id} color={s.color} index={projects.length + 1 + i} onClick={() => onOpen(`/${s.id}`)}>
                <span className="service-icon"><Icon name={s.icon} size={18} /></span>
                <span className="service-title">{s.title}</span>
                <span className="service-text">{s.text}</span>
                <span className="service-detail">{badge(s.id) || s.detail}</span>
              </Card>
            ))}
          </div>
        </section>
      </div>
    </div>
  );
}
