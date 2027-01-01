import React, { useEffect, useState } from "react";
import { api } from "../api.js";
import { MODES, modeOf } from "../modes.js";
import { dialog } from "./Dialog.jsx";
import { parseUtc } from "../time.js";

const labels = { BLOCKED: "Blocked", IN_REVIEW: "Ready for review", VERIFY: "Verification failed", DRAFT: "Draft pending" };
const taskPath = (item) => `/project/${item.project_id}/task/${item.task_id}`;
const CLIS = [
  ["copilot", "Copilot CLI"],
  ["agy", "Antigravity (agy)"],
  ["claude", "Claude Code"],
  ["shell", "Shell"],
];

function Launcher({ projects, onStart, onCancel, onError }) {
  const [project, setProject] = useState(() => (projects.find((p) => p.status === "ACTIVE")?.id ? String(projects.find((p) => p.status === "ACTIVE").id) : ""));
  const [tasks, setTasks] = useState(null);
  const [task, setTask] = useState("");
  const [mode, setMode] = useState("executor");
  const [cli, setCli] = useState(() => localStorage.getItem("cli") || "copilot");

  useEffect(() => {
    if (!project) return;
    let disposed = false;
    api.projectBoard(project).then((board) => {
      if (!disposed) {
        const all = Object.values(board.columns).flat();
        setTasks(all);
        if (all.length === 1) setTask(String(all[0].id));
      }
    }).catch((e) => { if (!disposed) onError(e.message); });
    return () => { disposed = true; };
  }, [project, onError]);

  const selected = tasks?.find((t) => t.id === Number(task));

  return (
    <section className="panel ac-launcher">
      <div className="todo-new-head" style={{ marginBottom: 10 }}>
        <h2 className="section-h2">Launch agent session</h2>
        <button type="button" className="btn small" onClick={onCancel}>Cancel</button>
      </div>
      <div className="ac-launch-grid">
        <label className="field" style={{ margin: 0 }}>
          <span>Project</span>
          <select className="input" aria-label="Project" value={project} onChange={(e) => {
            setProject(e.target.value); setTasks(null); setTask(""); onError("");
          }}>
            <option value="">Select project</option>
            {projects.filter((p) => p.status === "ACTIVE").map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </label>
        <label className="field" style={{ margin: 0 }}>
          <span>Task</span>
          <select className="input" aria-label="Task" value={task} disabled={!tasks?.length} onChange={(e) => setTask(e.target.value)}>
            <option value="">{tasks?.length === 0 ? "No open tasks" : "Select task"}</option>
            {tasks?.map((t) => <option key={t.id} value={t.id}>#{t.id} · {t.title}</option>)}
          </select>
        </label>
        <label className="field" style={{ margin: 0 }}>
          <span>Mode</span>
          <select className="input" aria-label="Agent mode" value={mode} onChange={(e) => setMode(e.target.value)}>
            {MODES.filter((m) => !m.hidden).map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
          </select>
        </label>
        <label className="field" style={{ margin: 0 }}>
          <span>CLI</span>
          <select className="input" aria-label="Agent CLI" value={cli} onChange={(e) => setCli(e.target.value)}>
            {CLIS.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
          </select>
        </label>
        <button type="button" className="btn primary ac-launch-btn" disabled={!selected} onClick={() => onStart(selected, mode, cli)}>
          ▸ Start agent
        </button>
      </div>
    </section>
  );
}

function Session({ agent, onTerminal, onStop, onOpen }) {
  const { rec, tab, state, connected, created } = agent;
  const mode = rec || tab ? modeOf(rec?.mode || tab?.mode) : null;
  const title = rec?.task_title || tab?.title || `Unregistered session · ${agent.key}`;
  const opened = created ? new Date(created * 1000) : rec && parseUtc(rec.last_opened_at);
  const badgeClass = state === "Needs input" ? "warn"
    : state === "Done" ? "good"
    : connected || state === "Working" ? "badge-active" : "";
  return (
    <article className="panel agent-row">
      <div className="agent-info">
        <div className="agent-meta">
          <span className={`badge ${badgeClass}`}>
            {(state === "Working" || (connected && state === "Running")) && <span className="live-dot on" />}
            {state === "Done" ? "✓ Done" : state}
          </span>
          {rec?.cli && <span className="badge mono">{rec.cli}</span>}
          {mode && <span>{mode.icon} {mode.label}</span>}
          {rec?.project_name && <span className="muted">· {rec.project_name}</span>}
        </div>
        <strong className="ac-row-title">{title}</strong>
        <div className="agent-meta muted">
          {rec?.focus && <span>{rec.focus}</span>}
          {rec?.model && <span className="mono">{rec.model}</span>}
          {rec?.usage_aic ? <span>{rec.usage_aic.toFixed(2)} AIC</span> : null}
          {opened && <span>{created ? "Started" : "Last opened"} {opened.toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hour12: false })}</span>}
        </div>
      </div>
      <div className="agent-actions">
        {rec && <button type="button" className="btn small" onClick={() => onOpen(taskPath(rec))}>Task</button>}
        {tab?.initiativeId && <button type="button" className="btn small" onClick={() => onOpen(`/initiatives/${tab.initiativeId}`)}>Initiative</button>}
        {(tab || rec) && (
          <button type="button" className="btn small primary" disabled={!tab && state === "Unknown"} onClick={() => onTerminal(agent)}>
            {tab || connected ? "Open terminal" : "Reopen"}
          </button>
        )}
        {connected && <button type="button" className="btn small danger" onClick={() => onStop(agent.key)}>Stop</button>}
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
    <article className="panel agent-row">
      <div className="agent-info">
        <div className="agent-meta">
          <span className={`badge ${failed || kind === "BLOCKED" ? "fail" : "warn"}`}>{labels[kind]}</span>
          <span className="muted">{draft ? item.initiative_name : `${item.project_name} · ${item.task_title}`}</span>
        </div>
        <strong className="ac-row-title">{failed ? `${item.repo_name} · exit code ${item.exit_code}` : item.title}</strong>
        {kind === "BLOCKED" && item.blocked_reason && <span className="muted" style={{ fontSize: 12.5 }}>{item.blocked_reason}</span>}
      </div>
      <div className="agent-actions">
        <button type="button" className="btn small" onClick={() => onOpen(path)}>
          {draft ? "Review document" : failed ? "View checks" : "View subtask"}
        </button>
        {review && <button type="button" className="btn small primary" onClick={() => onOpen(`${taskPath(item)}/review/${id}`)}>Review code</button>}
        {review && <button type="button" className="btn small good" disabled={busy} onClick={approve}>Approve</button>}
      </div>
    </article>
  );
}

export default function AgentCenter({ center, notifications, inbox, projects, onStart, onOpen, onTerminal, onStop, onError }) {
  const { agents, waiting, overview, activeCount, pendingCount, error, bridgeError, refresh } = center;
  const [filter, setFilter] = useState("");
  const [launch, setLaunch] = useState(false);
  const [autopilots, setAutopilots] = useState([]);
  useEffect(() => {
    api.autopilotActive().then((d) => setAutopilots(d?.runs || [])).catch(() => {});
  }, [overview]);
  const query = filter.trim().toLowerCase();
  const matches = (...values) => values.join(" ").toLowerCase().includes(query);

  const sessions = (inbox ? waiting : agents).filter(({ rec, tab, state, key }) =>
    matches(rec?.project_name, rec?.task_title, tab?.title, rec?.mode, tab?.mode, rec?.model, rec?.cli, state, key));
  const decisions = inbox ? (overview?.inbox || []).filter((i) =>
    matches(i.project_name, i.task_title, i.initiative_name, i.title, i.repo_name, i.blocked_reason, labels[i.kind])) : [];

  const groups = inbox
    ? [["Terminals needing input", sessions]]
    : [
        ["Needs input", sessions.filter((a) => a.state === "Needs input")],
        ["Working & active", sessions.filter((a) => a.state === "Working" || a.state === "Running" || a.state === "Connecting")],
        ["Completed & ready", sessions.filter((a) => a.state === "Done")],
        ["Recent & disconnected", sessions.filter((a) => a.state === "Ended" || a.state === "Unknown")],
      ];

  const visibleAutopilots = autopilots.filter((r) => (inbox ? r.status === "waiting_human" : true));
  const hasAnyItems = inbox
    ? waiting.length > 0 || (overview?.inbox || []).length > 0 || visibleAutopilots.length > 0
    : agents.length > 0 || visibleAutopilots.length > 0;

  return (
    <div className="ac-page">
      <div className="topbar todo-topbar">
        <div className="todo-top-row">
          <div>
            <h1>{inbox ? "Inbox" : "Agents"}</h1>
            <p className="muted" style={{ margin: "2px 0 0" }}>
              {inbox
                ? "Subtasks waiting for review, failed checks, blocked items and terminals needing input."
                : "Monitor live agent terminals across projects or launch a new session."}
            </p>
          </div>
          <div className="todo-top-right">
            <div className="todo-kpi-strip">
              {inbox ? (
                <span className={`todo-kpi ${pendingCount > 0 ? "over" : "done"}`}>{pendingCount} pending</span>
              ) : (
                <>
                  <span className={`todo-kpi ${activeCount > 0 ? "done" : ""}`}>{activeCount} active</span>
                  {waiting.length > 0 && <span className="todo-kpi over">{waiting.length} needs input</span>}
                </>
              )}
            </div>
            <div className="row" style={{ gap: 8 }}>
              <button type="button" className="btn small" onClick={refresh}>↻ Refresh</button>
              {inbox && (
                <button type="button" className="btn small" aria-pressed={notifications.enabled} disabled={!notifications.supported}
                  title="Notify me of new inbox items while the workspace is open in the background"
                  onClick={notifications.toggle}>
                  Alerts: {notifications.enabled ? "On" : "Off"}
                </button>
              )}
              {!inbox && (
                <button type="button" className="btn small primary" aria-expanded={launch} onClick={() => setLaunch(!launch)}>
                  {launch ? "Close" : "+ New agent"}
                </button>
              )}
            </div>
          </div>
        </div>
      </div>

      <div className="page wide ac-content">
        {launch && !inbox && (
          <Launcher
            projects={projects}
            onError={onError}
            onCancel={() => setLaunch(false)}
            onStart={(task, mode, cli) => {
              setLaunch(false);
              setFilter("");
              onStart(task, mode, true, "", cli);
            }}
          />
        )}

        {hasAnyItems && (
          <div className="todo-filter-bar">
            <span className="muted" style={{ fontSize: 12.5 }}>
              {query ? `Showing ${sessions.length + decisions.length} matches` : `${sessions.length + decisions.length} items`}
            </span>
            <div className="kb-filter-wrap">
              <input className="input kb-filter-input" type="search" aria-label="Filter items"
                placeholder="Filter by project, task, CLI or status…" value={filter} onChange={(e) => setFilter(e.target.value)} />
              {filter && <button type="button" className="kb-filter-clear" aria-label="Clear filter" onClick={() => setFilter("")}>×</button>}
            </div>
          </div>
        )}

        {error && <div className="panel task-inline-notice" role="alert">{error}</div>}
        {inbox && notifications.message && <div className="panel task-inline-notice ok" role="status">{notifications.message}</div>}
        {bridgeError && <div className="panel task-inline-notice" role="status">{bridgeError}</div>}

        {!overview && !error && (
          <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            <span className="skeleton" style={{ height: 74 }} />
            <span className="skeleton" style={{ height: 74 }} />
          </div>
        )}

        {visibleAutopilots.length > 0 && (
          <section className="ac-section">
            <div className="todo-sec-head">
              <h2>{inbox ? "⚡ Autopilot escalations" : "⚡ Active Autopilot runs"}</h2>
              <span className="kb-topic-n muted">{visibleAutopilots.length}</span>
            </div>
            <div className="ac-rows">
              {visibleAutopilots.map((r) => (
                <article key={`ap-${r.id}`} className="panel agent-row">
                  <div className="agent-info">
                    <div className="agent-meta">
                      <span className={`badge ${r.status === "waiting_human" ? "warn" : "badge-active"}`}>
                        {r.status === "running" && <span className="live-dot on" />}
                        ⚡ {r.status.replace("_", " ")}
                      </span>
                      <span className="badge">{r.done_slices}/{r.total_slices} subtasks</span>
                      <span className="muted">Round {r.round}/{r.max_rounds}</span>
                    </div>
                    <strong className="ac-row-title">#{r.task_id} · {r.task_title}</strong>
                    <div className="agent-meta muted">
                      {r.escalation_question || (r.current_subtask_title ? `${r.current_phase}: #${r.current_subtask_id} ${r.current_subtask_title}` : r.current_phase)}
                    </div>
                  </div>
                  <div className="agent-actions">
                    <button type="button" className="btn small primary" onClick={() => onOpen(`/project/${r.project_id}/task/${r.task_id}`)}>
                      {r.status === "waiting_human" ? "Answer & resume" : "Open task"}
                    </button>
                  </div>
                </article>
              ))}
            </div>
          </section>
        )}

        {groups.map(([title, rows]) => rows.length > 0 && (
          <section key={title} className="ac-section">
            <div className="todo-sec-head">
              <h2>{title}</h2>
              <span className="kb-topic-n muted">{rows.length}</span>
            </div>
            <div className="ac-rows">
              {rows.map((a) => <Session key={a.key} agent={a} onOpen={onOpen} onTerminal={onTerminal} onStop={onStop} />)}
            </div>
          </section>
        ))}

        {decisions.length > 0 && (
          <section className="ac-section">
            <div className="todo-sec-head">
              <h2>Decisions &amp; checks</h2>
              <span className="kb-topic-n muted">{decisions.length}</span>
            </div>
            <div className="ac-rows">
              {decisions.map((i) => <Decision key={`${i.kind}-${i.id}`} item={i} onOpen={onOpen} onError={onError} refresh={refresh} />)}
            </div>
          </section>
        )}

        {overview && !error && !sessions.length && !decisions.length && (
          <div className="panel task-empty">
            <div className="task-empty-icon" aria-hidden="true">{inbox ? "✓" : "▸"}</div>
            <h2>{query ? "No matching items" : inbox ? "Inbox zero" : "No agent sessions yet"}</h2>
            <p className="muted">
              {query
                ? `Nothing matched "${filter}".`
                : inbox
                  ? "No subtasks waiting for review, failed verifications, blocked items, or terminals asking for input."
                  : "Launch an agent session here or from any task's Terminal menu to start working."}
            </p>
            <div className="row" style={{ gap: 8, justifyContent: "center", flexWrap: "wrap" }}>
              {query ? (
                <button type="button" className="btn small" onClick={() => setFilter("")}>Clear filter</button>
              ) : inbox ? (
                <>
                  <button type="button" className="btn small" onClick={() => onOpen("/agents")}>View Agents</button>
                  <button type="button" className="btn small" onClick={() => onOpen("/")}>Back to Home</button>
                </>
              ) : !launch ? (
                <button type="button" className="btn small primary" onClick={() => setLaunch(true)}>+ Launch agent</button>
              ) : null}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
