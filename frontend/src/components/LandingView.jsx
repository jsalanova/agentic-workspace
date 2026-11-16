import React, { useEffect, useState } from "react";
import { motion } from "motion/react";
import { api } from "../api.js";
import Icon from "./Icon.jsx";
import { modeOf } from "../modes.js";
import { BRIDGE_HTTP } from "./TerminalView.jsx";

const PALETTE = ["--iris", "--foam", "--rose", "--gold", "--love", "--pine"];

// `color` is a theme variable; the card glows with it on hover.
const SERVICES = [
  { id: "repos", icon: "repo", color: "--foam", title: "Repositories", text: "Registry of the repos agents can work on, with their verify command." },
  { id: "skills", icon: "skills", color: "--iris", title: "Skills", text: "Reusable instructions for agents: the aw-* workflow, SOLID, TDD." },
  { id: "knowledge", icon: "knowledge", color: "--rose", title: "Knowledge", text: "Engineering guides indexed for semantic search (RAG)." },
  { id: "context", icon: "book", color: "--gold", title: "Global context", text: "Rules and background every agent receives in every project." },
  { id: "tools", icon: "tools", color: "--love", title: "Tools", text: "Backup and restore of skills and guides." },
];

function Card({ color, index, onClick, className = "", children }) {
  const track = (e) => {
    const r = e.currentTarget.getBoundingClientRect();
    e.currentTarget.style.setProperty("--x", `${e.clientX - r.left}px`);
    e.currentTarget.style.setProperty("--y", `${e.clientY - r.top}px`);
  };
  return (
    <motion.button className={`service-card ${className}`} style={{ "--c": `var(${color})` }}
      initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: index * 0.04, duration: 0.25 }}
      onMouseMove={track} onClick={onClick}>
      {children}
    </motion.button>
  );
}

// Subtask states in progress order, with the colour of each segment of a project's bar.
const SEGMENTS = [["DONE", "--pine"], ["IN_REVIEW", "--iris"], ["IN_PROGRESS", "--gold"], ["BLOCKED", "--love"]];

function ago(iso) {
  const m = Math.max(0, Math.round((Date.now() - new Date(iso + "Z").getTime()) / 60000));
  return m < 1 ? "now" : m < 60 ? `${m}m ago` : m < 1440 ? `${Math.round(m / 60)}h ago` : `${Math.round(m / 1440)}d ago`;
}

function Progress({ info }) {
  if (!info) return <span className="skeleton" style={{ height: 30 }} />; // same height as the loaded block
  const total = Object.values(info.subtasks).reduce((a, b) => a + b, 0);
  const openTasks = (info.tasks.TODO || 0) + (info.tasks.IN_PROGRESS || 0);
  return (
    <span className="progress">
      <span className="progress-bar">
        {SEGMENTS.map(([s, c]) => info.subtasks[s] ? <span key={s} style={{ width: `${(info.subtasks[s] / total) * 100}%`, background: `var(${c})` }} title={`${info.subtasks[s]} ${s.toLowerCase().replace("_", " ")}`} /> : null)}
      </span>
      <span className="muted progress-text">
        {total ? `${info.subtasks.DONE || 0}/${total} subtasks done` : "No subtasks yet"} · {openTasks} open {openTasks === 1 ? "task" : "tasks"}
      </span>
    </span>
  );
}

export default function LandingView({ loaded, repos, projects, version, onOpen, onCreate, onReopen, onError }) {
  const [counts, setCounts] = useState({});
  const [overview, setOverview] = useState(null);
  const [live, setLive] = useState(null); // keys of the running tmux sessions; null until the bridge answers
  const [quota, setQuota] = useState(null);

  useEffect(() => {
    api.overview().then(setOverview).catch((e) => { setOverview({ projects: [], sessions: [] }); onError(e.message); });
    fetch(`${BRIDGE_HTTP}/sessions`).then((r) => r.json()).then((l) => setLive(new Set(l.map((s) => s.key)))).catch(() => setLive(new Set()));
    Promise.all([api.usage(), fetch(`${BRIDGE_HTTP}/accounts`).then((r) => r.json()).catch(() => ({}))]).then(([u, acc]) => {
      const a = u.accounts.find((x) => x.account === acc.active && x.quota) || u.accounts.find((x) => x.quota);
      setQuota(a ? { account: a.account, pct: Math.round((a.quota.used / a.quota.limit) * 100) } : false);
    }).catch(() => setQuota(false));
  }, [version]);
  const byProject = Object.fromEntries((overview?.projects || []).map((p) => [p.project_id, p]));
  const liveCount = (pid) => (overview?.sessions || []).filter((s) => s.project_id === pid && live?.has(s.key)).length;

  useEffect(() => {
    Promise.all([api.skills(), api.guides()])
      .then(([s, g]) => setCounts({ skills: s.length, knowledge: g.length }))
      .catch((e) => onError(e.message));
  }, [version]);

  const badge = (id) => {
    if (id === "repos") return loaded.repos ? `${repos.length} repos` : null;
    if (id === "tools" && quota) return `${quota.pct}% of plan (${quota.account})`;
    if (counts[id] != null) return `${counts[id]} ${id === "skills" ? "skills" : "guides"}`;
    return null;
  };

  return (
    <div className="page wide landing">
      <section className="landing-main">
      {(
        <div className="continue">
          <h3 className="landing-title sub">Continue</h3>
          <div className="continue-row">
            {!overview || !live
              ? [0, 1, 2].map((i) => <span key={i} className="skeleton" style={{ height: 56, width: 240, flex: "none" }} />)
              : !overview.sessions.length
                ? <span className="muted continue-empty">No agent sessions yet. Start one from a task and it will show up here.</span>
                : overview.sessions.map((s) => (
                <button key={s.id} className="continue-chip" onClick={() => onReopen({ id: s.id, key: s.key, task_id: s.task_id, mode: s.mode, focus: s.focus, title: s.title }, live.has(s.key))}
                  title={`${s.task_title} — ${modeOf(s.mode).label}${s.model ? ` (${s.model})` : ""}`}>
                  <span className={`live-dot ${live.has(s.key) ? "on" : ""}`} />
                  <span className="continue-main">
                    <span className="continue-title">{modeOf(s.mode).icon} {s.task_title}</span>
                    <span className="muted continue-sub">{s.project_name} · {live.has(s.key) ? "running" : ago(s.last_opened_at)}</span>
                  </span>
                </button>
              ))}
          </div>
        </div>
      )}
      <h2 className="landing-title">Projects</h2>
      <div className="service-grid centered">
        {!loaded.projects && [0, 1, 2].map((i) => <span key={i} className="service-card project-card skeleton" style={{ height: 181 }} />)}
        {loaded.projects && projects.map((p, i) => (
          <Card key={p.id} color={PALETTE[p.id % PALETTE.length]} index={i} className={`project-card ${p.status === "ARCHIVED" ? "archived" : ""}`}
            onClick={() => onOpen(`/project/${p.id}`)}>
            <span className="service-title">{p.name}</span>
            <span className="service-text clamp">{p.description || "No description."}</span>
            <Progress info={overview ? byProject[p.id] || { subtasks: {}, tasks: {} } : null} />
            <span className="row" style={{ gap: 6 }}>
              <span className="badge">{p.repo.name}</span>
              {liveCount(p.id) > 0 && <span className="badge live-badge"><span className="live-dot on" />{liveCount(p.id)} {liveCount(p.id) === 1 ? "agent" : "agents"}</span>}
              {p.status === "ARCHIVED" && <span className="badge">archived</span>}
            </span>
          </Card>
        ))}
        {loaded.projects && <Card color="--muted" index={projects.length} className="project-card new-card" onClick={onCreate}>
          <span className="service-icon"><Icon name="plus" size={26} /></span>
          <span className="service-title">New project</span>
        </Card>}
      </div>
      </section>

      <section className="landing-bottom">
      <h3 className="landing-title sub">Workspace</h3>
      <div className="service-grid compact">
        {SERVICES.map((s, i) => (
          <Card key={s.id} color={s.color} index={projects.length + 1 + i} onClick={() => onOpen(`/${s.id}`)}>
            <span className="service-icon"><Icon name={s.icon} size={26} /></span>
            <span className="service-title">{s.title}</span>
            <span className="service-text">{s.text}</span>
            <span className="badge" style={badge(s.id) ? undefined : { visibility: "hidden" }}>{badge(s.id) || "…"}</span>
          </Card>
        ))}
      </div>
      </section>
    </div>
  );
}
