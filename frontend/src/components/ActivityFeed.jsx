import React, { useEffect, useMemo, useState } from "react";
import { api } from "../api.js";

const FILTERS = [
  { id: "all", label: "All" },
  { id: "command", label: "Git & Verify" },
  { id: "subtask", label: "Subtasks" },
  { id: "note", label: "Notes" },
  { id: "doc", label: "Docs" },
  { id: "session", label: "Sessions" },
  { id: "checkpoint", label: "Checkpoints" },
  { id: "review", label: "Reviews" },
  { id: "autopilot", label: "Autopilot" },
];

const CATEGORY_ICON = {
  command: "⌘",
  subtask: "✓",
  note: "✎",
  doc: "▤",
  session: "▸",
  checkpoint: "⚑",
  review: "◎",
  task: "◆",
  autopilot: "⚡",
};

function toneOf(ev) {
  if (ev.status === "fail" || ev.status === "BLOCKED") return "fail";
  if (ev.status === "warn" || ev.status === "IN_REVIEW") return "warn";
  if (ev.status === "ok" || ev.status === "DONE") return "good";
  if (ev.category === "session" || ev.category === "doc") return "accent";
  return "neutral";
}

function parseUtc(ts) {
  if (!ts) return new Date(0);
  const s = String(ts);
  return new Date(s.endsWith("Z") || /[+-]\d\d:\d\d$/.test(s) ? s : `${s}Z`);
}

function dayLabel(date) {
  const now = new Date();
  const startOf = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const diffDays = Math.round((startOf(now) - startOf(date)) / 86400000);
  if (diffDays === 0) return "Today";
  if (diffDays === 1) return "Yesterday";
  return date.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" });
}

function timeLabel(date) {
  return date.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", hour12: false });
}

function renderInlineCode(text) {
  if (!text || !text.includes("`")) return text;
  return text.split(/(`[^`]+`)/g).map((part, i) => (
    part.startsWith("`") && part.endsWith("`") && part.length > 2
      ? <code key={i}>{part.slice(1, -1)}</code>
      : part
  ));
}
function fmtDuration(ms) {
  if (ms == null || ms <= 0) return null;
  if (ms < 1000) return `${ms}ms`;
  return `${(ms / 1000).toFixed(1)}s`;
}

export default function ActivityFeed({ scope = "task", taskId, projectId, version, onError }) {
  const [events, setEvents] = useState(null);
  const [category, setCategory] = useState("all");
  const [query, setQuery] = useState("");
  const [refreshing, setRefreshing] = useState(false);

  const load = (showSpin = false) => {
    if (showSpin) setRefreshing(true);
    const req = scope === "project" ? api.projectActivity(projectId) : api.taskActivity(taskId);
    req
      .then((list) => setEvents(list))
      .catch((e) => onError?.(e.message))
      .finally(() => setRefreshing(false));
  };

  useEffect(() => {
    load(false);
  }, [scope, taskId, projectId, version]);

  const counts = useMemo(() => {
    const out = { all: events?.length || 0 };
    for (const ev of events || []) {
      out[ev.category] = (out[ev.category] || 0) + 1;
    }
    return out;
  }, [events]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (events || []).filter((ev) => {
      if (category !== "all" && ev.category !== category) return false;
      if (!q) return true;
      return [ev.title, ev.detail, ev.actor, ev.task_title, ev.repo_name, ev.kind, ev.status]
        .filter(Boolean)
        .join(" ")
        .toLowerCase()
        .includes(q);
    });
  }, [events, category, query]);

  const groups = useMemo(() => {
    const out = [];
    for (const ev of filtered) {
      const d = parseUtc(ev.timestamp);
      const label = dayLabel(d);
      const last = out[out.length - 1];
      if (last && last.label === label) last.items.push({ ev, date: d });
      else out.push({ label, items: [{ ev, date: d }] });
    }
    return out;
  }, [filtered]);

  const linkFor = (ev) => {
    if (!projectId || !ev.task_id) return null;
    const base = `#/project/${projectId}/task/${ev.task_id}`;
    if (ev.subtask_id) return { href: `${base}/subtask/${ev.subtask_id}`, label: `Subtask #${ev.subtask_id}` };
    if (ev.doc_name) return { href: `${base}/docs/${ev.doc_name}`, label: `Doc: ${ev.doc_name}` };
    if (scope === "project") return { href: base, label: `#${ev.task_id} ${ev.task_title || "Task"}` };
    return null;
  };

  return (
    <div className="page wide act-page">
      <div className="task-tab-head">
        <div>
          <h3>Live activity</h3>
          <p className="muted">
            Unified chronological feed of {scope === "project" ? "all tasks, " : ""}subtasks, notes, docs, git commits, verification runs, checkpoints and agent sessions.
          </p>
        </div>
        <div className="row" style={{ gap: 8 }}>
          <span className="badge" title="Updates automatically via Server-Sent Events">
            <span className="live-dot on" /> Live
          </span>
          <button type="button" className="btn small" disabled={refreshing} onClick={() => load(true)}>
            {refreshing ? "Refreshing…" : "↻ Refresh"}
          </button>
        </div>
      </div>

      <div className="act-toolbar">
        <div className="act-chips" role="tablist" aria-label="Filter activity by type">
          {FILTERS.map((f) => {
            const n = counts[f.id] || 0;
            if (f.id !== "all" && n === 0 && category !== f.id) return null;
            return (
              <button
                key={f.id}
                type="button"
                role="tab"
                aria-selected={category === f.id}
                className={`act-chip ${category === f.id ? "on" : ""}`}
                onClick={() => setCategory(f.id)}
              >
                {f.label}
                <span className="act-chip-n">{n}</span>
              </button>
            );
          })}
        </div>
        <div className="kb-filter-wrap">
          <input
            className="input kb-filter-input"
            type="search"
            aria-label="Search activity"
            placeholder="Filter by title, repo, actor…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          {query && (
            <button type="button" className="kb-filter-clear" aria-label="Clear filter" onClick={() => setQuery("")}>
              ×
            </button>
          )}
        </div>
      </div>

      {!events ? (
        <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          <span className="skeleton" style={{ height: 64 }} />
          <span className="skeleton" style={{ height: 64 }} />
          <span className="skeleton" style={{ height: 64 }} />
        </div>
      ) : groups.length === 0 ? (
        <div className="panel task-empty">
          <div className="task-empty-icon" aria-hidden="true">◎</div>
          <h3>{query || category !== "all" ? "No matching events" : "No activity recorded yet"}</h3>
          <p className="muted">
            {query || category !== "all"
              ? "Try clearing the active filter or search term."
              : "Events appear here automatically as you and your agents create subtasks, write docs, run checks, and commit."}
          </p>
          {(query || category !== "all") && (
            <button type="button" className="btn small" onClick={() => { setCategory("all"); setQuery(""); }}>
              Reset filters
            </button>
          )}
        </div>
      ) : (
        <div className="act-timeline">
          {groups.map((g) => (
            <section key={g.label} className="act-day">
              <div className="act-day-head">
                <span>{g.label}</span>
                <span className="muted">{g.items.length}</span>
              </div>
              <ol className="act-list">
                {g.items.map(({ ev, date }) => {
                  const tone = toneOf(ev);
                  const link = linkFor(ev);
                  const dur = fmtDuration(ev.duration_ms);
                  return (
                    <li key={ev.id} className="act-row">
                      <div className={`act-node tone-${tone}`} aria-hidden="true">
                        {CATEGORY_ICON[ev.category] || "•"}
                      </div>
                      <div className="panel act-card">
                        <div className="act-card-top">
                          <strong className="act-title">{ev.title}</strong>
                          <span className="act-time mono">{timeLabel(date)}</span>
                        </div>
                        {ev.detail && <p className="act-detail">{renderInlineCode(ev.detail)}</p>}
                        <div className="act-meta">
                          <span className={`badge ${tone === "fail" ? "fail" : tone === "warn" ? "warn" : tone === "good" ? "good" : ""}`}>
                            {ev.kind.replace(/_/g, " ")}
                          </span>
                          {ev.actor && <span className="muted">by <span className="mono">{ev.actor}</span></span>}
                          {ev.repo_name && <span className="badge mono">🗂 {ev.repo_name}</span>}
                          {dur && <span className="muted mono">{dur}</span>}
                          {link && (
                            <a className="act-link" href={link.href}>
                              {link.label} →
                            </a>
                          )}
                        </div>
                      </div>
                    </li>
                  );
                })}
              </ol>
            </section>
          ))}
        </div>
      )}
    </div>
  );
}
