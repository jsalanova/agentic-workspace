import React, { useEffect, useState } from "react";
import { api } from "../api.js";
import { MODES, modeOf } from "../modes.js";
import { dialog } from "./Dialog.jsx";

const labels = { BLOCKED: "Blocked", IN_REVIEW: "Ready for review", VERIFY: "Verification failed", DRAFT: "Draft pending" };
const taskPath = (item) => `/project/${item.project_id}/task/${item.task_id}`;

function Launcher({ projects, onStart, onError }) {
  const [project, setProject] = useState("");
  const [tasks, setTasks] = useState(null);
  const [task, setTask] = useState("");
  const [mode, setMode] = useState("executor");
  useEffect(() => {
    if (!project) return;
    let disposed = false;
    api.projectBoard(project).then((board) => {
      if (!disposed) setTasks(Object.values(board.columns).flat());
    }).catch((e) => { if (!disposed) onError(e.message); });
    return () => { disposed = true; };
  }, [project, onError]);
  const selected = tasks?.find((t) => t.id === Number(task));
  return (
    <div className="agent-launch">
      <select className="input" aria-label="Project" value={project} onChange={(e) => {
        setProject(e.target.value); setTasks(null); setTask(""); onError("");
      }}>
        <option value="">Select project</option>
        {projects.filter((p) => p.status === "ACTIVE").map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
      </select>
      <select className="input" aria-label="Task" value={task} disabled={!tasks?.length} onChange={(e) => setTask(e.target.value)}>
        <option value="">{tasks?.length === 0 ? "No tasks" : "Select task"}</option>
        {tasks?.map((t) => <option key={t.id} value={t.id}>#{t.id} · {t.title}</option>)}
      </select>
      <select className="input" aria-label="Agent mode" value={mode} onChange={(e) => setMode(e.target.value)}>
        {MODES.filter((m) => !m.hidden).map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
      </select>
      <button className="btn primary" disabled={!selected} onClick={() => onStart(selected, mode)}>Start agent</button>
    </div>
  );
}

function Session({ agent, onTerminal, onStop, onOpen }) {
  const { rec, tab, state, connected, created } = agent;
  const mode = rec || tab ? modeOf(rec?.mode || tab?.mode) : null;
  const title = rec?.task_title || tab?.title || `Unregistered session · ${agent.key}`;
  const opened = created ? new Date(created * 1000) : rec && new Date(`${rec.last_opened_at}Z`);
  return (
    <article className="agent-row">
      <div className="agent-info">
        <div className="agent-meta">
          <span className={`badge ${state === "Attention" ? "warn" : connected ? "ok" : ""}`}>
            {state === "Attention" ? "Needs attention" : state}
          </span>
          {mode && <span>{mode.icon} {mode.label}</span>}
          {rec?.project_name}
        </div>
        <strong>{title}</strong>
        <div className="agent-meta">
          {rec?.focus && <span>{rec.focus}</span>}
          {rec?.model && <span>{rec.model}</span>}
          {rec && <span>{rec.usage_aic.toFixed(2)} AIC</span>}
          {opened && <span>{created ? "Started" : "Last opened"} {opened.toLocaleString()}</span>}
        </div>
      </div>
      <div className="agent-actions">
        {rec && <button className="btn" onClick={() => onOpen(taskPath(rec))}>Task</button>}
        {tab?.initiativeId && <button className="btn" onClick={() => onOpen(`/initiatives/${tab.initiativeId}`)}>Initiative</button>}
        {(tab || rec) && <button className="btn primary" disabled={!tab && state === "Unknown"} onClick={() => onTerminal(agent)}>
          {tab || connected ? "Open terminal" : "Reopen"}
        </button>}
        {connected && <button className="btn danger" onClick={() => onStop(agent.key)}>Stop</button>}
      </div>
    </article>
  );
}

function Decision({ item, onOpen, onError, refresh }) {
  const { id, kind } = item;
  const [busy, setBusy] = useState(false);
  const review = kind === "IN_REVIEW", failed = kind === "VERIFY", draft = kind === "DRAFT";
  const path = draft ? `/initiatives/${item.initiative_id}/document`
    : `${taskPath(item)}/${failed ? "git" : `subtask/${id}`}`;
  const approve = async () => {
    if (!(await dialog.confirm(`Approve "${item.title}" and mark it done?`, { confirmText: "Approve" }))) return;
    setBusy(true);
    try { onError(""); await api.approve(id); }
    catch (e) { onError(e.message); }
    finally { setBusy(false); refresh(); }
  };
  return (
    <article className="agent-row">
      <div className="agent-info">
        <div className="agent-meta">
          <span className={`badge ${failed || kind === "BLOCKED" ? "fail" : "warn"}`}>{labels[kind]}</span>
          {draft ? item.initiative_name : `${item.project_name} · ${item.task_title}`}
        </div>
        <strong>{failed ? `${item.repo_name} · exit code ${item.exit_code}` : item.title}</strong>
        {kind === "BLOCKED" && <span>{item.blocked_reason}</span>}
      </div>
      <div className="agent-actions">
        <button className="btn" onClick={() => onOpen(path)}>{draft ? "Review document" : failed ? "View checks" : "View subtask"}</button>
        {review && <button className="btn primary" onClick={() => onOpen(`${taskPath(item)}/review/${id}`)}>Review code</button>}
        {review && <button className="btn good" disabled={busy} onClick={approve}>Approve</button>}
      </div>
    </article>
  );
}

export default function AgentCenter({ center, notifications, inbox, projects, onStart, onOpen, onTerminal, onStop, onError }) {
  const { agents, waiting, overview, activeCount, pendingCount, error, bridgeError, refresh } = center;
  const [filter, setFilter] = useState("");
  const [launch, setLaunch] = useState(false);
  const query = filter.trim().toLowerCase();
  const matches = (...values) => values.join(" ").toLowerCase().includes(query);
  const sessions = (inbox ? waiting : agents).filter(({ rec, tab, state, key }) =>
    matches(rec?.project_name, rec?.task_title, tab?.title, rec?.mode, tab?.mode, rec?.model, state, key));
  const decisions = inbox ? (overview?.inbox || []).filter((i) =>
    matches(i.project_name, i.task_title, i.initiative_name, i.title, i.repo_name, i.blocked_reason, labels[i.kind])) : [];
  const groups = inbox ? [["Terminal activity", sessions]] : [
    ["Needs attention", sessions.filter((a) => a.state === "Attention")],
    ["Active", sessions.filter((a) => a.state !== "Attention" && (a.connected || a.state === "Connecting"))],
    ["Recent & disconnected", sessions.filter((a) => a.state === "Ended" || a.state === "Unknown")],
  ];
  return (
    <div className="page wide agent-center">
      <div className="landing-heading">
        <h1>{inbox ? "Inbox" : "Agents"}</h1>
        <div className="agent-actions">
          <button className="btn" onClick={refresh}>Refresh</button>
          {inbox && <button className="btn" aria-pressed={notifications.enabled} disabled={!notifications.supported}
            title="Notify me of new inbox items while the workspace is open in the background" onClick={notifications.toggle}>
            Notifications: {notifications.enabled ? "On" : "Off"}
          </button>}
          {!inbox && <button className="btn primary" aria-expanded={launch} onClick={() => setLaunch(!launch)}>{launch ? "Cancel" : "+ New agent"}</button>}
        </div>
      </div>
      {launch && <Launcher projects={projects} onError={onError} onStart={(task, mode) => {
        setLaunch(false); setFilter(""); onStart(task, mode, true);
      }} />}
      <div className="agent-toolbar">
        <span>{inbox ? `${pendingCount} pending` : `${activeCount} active · ${waiting.length} need attention`}</span>
        <input className="input" type="search" aria-label="Filter items" placeholder="Filter by project, task or status" value={filter} onChange={(e) => setFilter(e.target.value)} />
      </div>
      {error && <p role="alert">{error}</p>}
      {inbox && notifications.message && <p role="status">{notifications.message}</p>}
      {bridgeError && <p role="status">{bridgeError}</p>}
      {!overview && !error && <p>Loading…</p>}
      {groups.map(([title, rows]) => rows.length > 0 && (
        <section key={title}>
          <h2>{title}</h2>
          {rows.map((a) => <Session key={a.key} agent={a} onOpen={onOpen} onTerminal={onTerminal} onStop={onStop} />)}
        </section>
      ))}
      {decisions.length > 0 && <section>
        <h2>Decisions & checks</h2>
        {decisions.map((i) => <Decision key={`${i.kind}-${i.id}`} item={i} onOpen={onOpen} onError={onError} refresh={refresh} />)}
      </section>}
      {overview && !error && !sessions.length && !decisions.length && (
        <p>{query ? "No matches." : inbox ? "No pending items." : "No sessions yet. Start an agent from a task or initiative."}</p>
      )}
    </div>
  );
}
