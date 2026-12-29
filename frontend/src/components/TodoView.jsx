import React, { useEffect, useMemo, useRef, useState } from "react";
import { api } from "../api.js";
import { dialog } from "./Dialog.jsx";

const REPEATS = [
  ["none", "No repeat"],
  ["daily", "Daily"],
  ["weekly", "Weekly"],
  ["monthly", "Monthly"],
];
const EMPTY = { title: "", notes: "", due: "", repeat: "none", project_id: "" };
const PALETTE = ["var(--foam)", "var(--gold)", "var(--rose)", "var(--pine)", "var(--iris)"];

const pad = (n) => String(n).padStart(2, "0");
const toInput = (dOrIso) => {
  if (!dOrIso) return "";
  const d = dOrIso instanceof Date ? dOrIso : new Date(dOrIso);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
};
const toPayload = (f) => ({
  title: f.title.trim(),
  notes: f.notes,
  repeat: f.due ? f.repeat : "none",
  due_at: f.due ? new Date(f.due).toISOString() : null,
  project_id: f.project_id ? Number(f.project_id) : null,
});
const dayKey = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

const LOCALE = "en-GB";
const fmtExact = (iso) =>
  new Date(iso).toLocaleString(LOCALE, { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hour12: false });

function fmtSmartDue(iso, now) {
  const d = new Date(iso);
  const diffMin = Math.round((d.getTime() - now) / 60000);
  const time = d.toLocaleTimeString(LOCALE, { hour: "2-digit", minute: "2-digit", hour12: false });
  const today = new Date(now);
  const tomorrow = new Date(now);
  tomorrow.setDate(tomorrow.getDate() + 1);

  if (diffMin <= 0) {
    const ago = Math.abs(diffMin);
    if (ago < 60) return ago <= 1 ? "Just due" : `${ago}m overdue`;
    if (ago < 1440) return `${Math.round(ago / 60)}h overdue`;
    return `${Math.round(ago / 1440)}d overdue`;
  }
  if (d.toDateString() === today.toDateString()) {
    if (diffMin < 60) return `In ${diffMin}m · ${time}`;
    return `Today · ${time}`;
  }
  if (d.toDateString() === tomorrow.toDateString()) return `Tomorrow · ${time}`;
  return fmtExact(iso);
}

const minutesUntilTomorrow9 = () => {
  const t = new Date();
  t.setDate(t.getDate() + 1);
  t.setHours(9, 0, 0, 0);
  return Math.max(10, Math.round((t - Date.now()) / 60000));
};

function quickDate(kind) {
  const d = new Date();
  d.setSeconds(0, 0);
  if (kind === "1h") {
    d.setHours(d.getHours() + 1);
  } else if (kind === "today18") {
    if (d.getHours() >= 18) d.setHours(d.getHours() + 1, 0);
    else d.setHours(18, 0);
  } else if (kind === "tom9") {
    d.setDate(d.getDate() + 1);
    d.setHours(9, 0);
  } else if (kind === "nextmon") {
    const delta = ((8 - d.getDay()) % 7) || 7;
    d.setDate(d.getDate() + delta);
    d.setHours(9, 0);
  }
  return toInput(d);
}

function ReminderForm({ value, projects, onSubmit, onCancel, submitLabel, inputRef }) {
  const [f, setF] = useState(value);
  const [submitting, setSubmitting] = useState(false);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!f.title.trim() || submitting) return;
    setSubmitting(true);
    try {
      const ok = await onSubmit(f);
      if (ok && !value.id) setF({ ...EMPTY, project_id: f.project_id });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <form className="todo-form" onSubmit={handleSubmit}>
      <label className="field" style={{ margin: 0 }}>
        <span>Reminder</span>
        <input
          ref={inputRef}
          className="input"
          placeholder="What do you need to remember?"
          value={f.title}
          onChange={set("title")}
          autoFocus={!!value.id}
        />
      </label>

      <div className="field" style={{ margin: 0 }}>
        <div className="todo-field-head">
          <span>When <span className="field-opt">optional</span></span>
          {f.due && (
            <button type="button" className="todo-clear-link" onClick={() => setF({ ...f, due: "", repeat: "none" })}>
              Clear
            </button>
          )}
        </div>
        <div className="todo-quick-dates">
          <button type="button" className="todo-qchip" onClick={() => setF({ ...f, due: quickDate("1h") })}>+1h</button>
          <button type="button" className="todo-qchip" onClick={() => setF({ ...f, due: quickDate("today18") })}>Today 18:00</button>
          <button type="button" className="todo-qchip" onClick={() => setF({ ...f, due: quickDate("tom9") })}>Tom 9:00</button>
          <button type="button" className="todo-qchip" onClick={() => setF({ ...f, due: quickDate("nextmon") })}>Next Mon</button>
        </div>
        <input className="input" type="datetime-local" value={f.due} onChange={set("due")} />
      </div>

      <div className="todo-opts-grid">
        <label className="field" style={{ margin: 0 }}>
          <span>Repeat</span>
          <select className="input" value={f.due ? f.repeat : "none"} onChange={set("repeat")} disabled={!f.due}>
            {REPEATS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>
        </label>
        <label className="field" style={{ margin: 0 }}>
          <span>Project</span>
          <select className="input" value={f.project_id} onChange={set("project_id")}>
            <option value="">Personal</option>
            {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </label>
      </div>

      <label className="field" style={{ margin: 0 }}>
        <span>Notes <span className="field-opt">optional</span></span>
        <textarea
          className="input todo-notes-input"
          rows={2}
          placeholder="Links, context, or checklist details…"
          value={f.notes}
          onChange={set("notes")}
        />
      </label>

      <div className="todo-form-actions">
        {onCancel && <button type="button" className="btn small" onClick={onCancel}>Cancel</button>}
        <button className={`btn primary ${onCancel ? "small" : "todo-submit-full"}`} disabled={!f.title.trim() || submitting}>
          {submitting ? "Saving…" : submitLabel}
        </button>
      </div>
    </form>
  );
}

const DONE_TODAY_MAX = 10;
const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

// Real due date of an open reminder plus its future repetitions (projected) inside [from, to].
function occurrences(r, from, to) {
  const out = [];
  let d = new Date(r.due_at);
  for (let i = 0; i < 400 && d <= to; i++) {
    if (d >= from) out.push({ r, at: new Date(d), projected: i > 0 });
    if (r.repeat === "none") break;
    d = new Date(d);
    if (r.repeat === "daily") d.setDate(d.getDate() + 1);
    else if (r.repeat === "weekly") d.setDate(d.getDate() + 7);
    else d.setMonth(d.getMonth() + 1);
  }
  return out;
}

function Calendar({ list, projects, colorOf, now, selected, onSelect, renderItem }) {
  const chipColor = (o) => (!o.projected && o.at <= now ? "var(--love)" : colorOf(o.r.project_id));
  const [month, setMonth] = useState(() => { const d = new Date(); return new Date(d.getFullYear(), d.getMonth(), 1); });
  const lead = (month.getDay() + 6) % 7; // Monday first
  const start = new Date(month.getFullYear(), month.getMonth(), 1 - lead);
  const days = Array.from({ length: 42 }, (_, i) => new Date(start.getFullYear(), start.getMonth(), start.getDate() + i));
  const end = new Date(days[41].getFullYear(), days[41].getMonth(), days[41].getDate(), 23, 59, 59);

  const byDay = useMemo(() => {
    const m = {};
    list.filter((r) => !r.done && r.due_at).forEach((r) =>
      occurrences(r, start, end).forEach((o) => { (m[dayKey(o.at)] ||= []).push(o); })
    );
    Object.values(m).forEach((a) => a.sort((x, y) => x.at - y.at));
    return m;
  }, [list, month]);

  const today = dayKey(new Date(now));
  const shift = (n) => setMonth(new Date(month.getFullYear(), month.getMonth() + n, 1));
  const sel = byDay[selected] || [];
  const selDate = selected ? new Date(selected + "T00:00") : null;

  return (
    <div className="todo-cal-wrap">
      <div className="cal-head-bar">
        <h3 className="cal-title">{month.toLocaleString(LOCALE, { month: "long", year: "numeric" })}</h3>
        <div className="row" style={{ gap: 6 }}>
          <button type="button" className="btn small" onClick={() => shift(-1)} aria-label="Previous month">‹</button>
          <button
            type="button"
            className="btn small"
            onClick={() => {
              const d = new Date();
              setMonth(new Date(d.getFullYear(), d.getMonth(), 1));
              onSelect(dayKey(d));
            }}
          >
            Today
          </button>
          <button type="button" className="btn small" onClick={() => shift(1)} aria-label="Next month">›</button>
        </div>
      </div>

      <div className="cal-grid">
        {WEEKDAYS.map((w, idx) => (
          <div key={w} className={`cal-wd ${idx >= 5 ? "wknd" : ""}`}>{w}</div>
        ))}
        {days.map((d, idx) => {
          const k = dayKey(d);
          const items = byDay[k] || [];
          const real = items.filter((o) => !o.projected);
          const overdue = real.some((o) => o.at <= now);
          const isWknd = idx % 7 >= 5;
          return (
            <button
              key={k}
              type="button"
              className={`cal-day ${d.getMonth() !== month.getMonth() ? "other" : ""} ${isWknd ? "wknd" : ""} ${k === today ? "today" : ""} ${k === selected ? "sel" : ""}`}
              onClick={() => onSelect(k)}
            >
              <span className="cal-num">{d.getDate()}</span>
              {items.length > 0 && (
                <span className={`cal-count ${overdue ? "over" : real.length ? "" : "proj"}`}>{items.length}</span>
              )}
              {items.slice(0, 2).map((o, i) => (
                <span key={i} className={`cal-chip ${o.projected ? "proj" : ""}`} style={{ "--c": chipColor(o) }}>
                  {o.r.title}
                </span>
              ))}
              {items.length > 2 && <span className="cal-more">+{items.length - 2} more</span>}
            </button>
          );
        })}
      </div>

      <div className="cal-legend">
        {projects.filter((p) => list.some((r) => !r.done && r.project_id === p.id)).map((p) => (
          <span key={p.id}><i style={{ background: colorOf(p.id) }} />{p.name}</span>
        ))}
        <span><i style={{ background: "var(--iris)" }} />Personal</span>
        <span><i style={{ background: "var(--love)" }} />Overdue</span>
        <span><i className="proj" />Projected repeat</span>
      </div>

      {selDate && (
        <div className="todo-section todo-cal-day-panel">
          <div className="todo-sec-head">
            <h4>{selDate.toLocaleDateString(LOCALE, { weekday: "long", day: "numeric", month: "long" })}</h4>
            <span className="kb-topic-n muted">{sel.length}</span>
          </div>
          {!sel.length && (
            <p className="muted" style={{ margin: "4px 0 0", fontSize: 13 }}>
              Nothing scheduled for this day. Add one from the panel on the right — it defaults to this date at 09:00.
            </p>
          )}
          {sel.map((o, i) =>
            o.projected ? (
              <div key={`${o.r.id}-${i}`} className="todo-item proj" style={{ "--c": colorOf(o.r.project_id) }}>
                <span className="todo-proj-ic" aria-hidden="true">↻</span>
                <div className="todo-main">
                  <span className="todo-title">{o.r.title}</span>
                  <span className="todo-meta muted">
                    {o.at.toLocaleTimeString(LOCALE, { hour: "2-digit", minute: "2-digit", hour12: false })} · {o.r.repeat} (projected)
                  </span>
                </div>
              </div>
            ) : (
              <div key={o.r.id} className="cal-row" style={{ "--c": chipColor(o) }}>
                {renderItem(o.r, o.at <= now)}
              </div>
            )
          )}
        </div>
      )}
    </div>
  );
}

// Personal checklist & timed reminders. Due ones trigger desktop notifications via the host bridge.
export default function TodoView({ projects, version, onError, onChange }) {
  const [list, setList] = useState([]);
  const [loaded, setLoaded] = useState(false);
  const [editing, setEditing] = useState(null);
  const [showDone, setShowDone] = useState(false);
  const [allToday, setAllToday] = useState(false);
  const [view, setViewState] = useState(() => localStorage.getItem("todoView") || "list");
  const setView = (v) => { setViewState(v); localStorage.setItem("todoView", v); };
  const [selected, setSelected] = useState(() => dayKey(new Date()));
  const [projectFilter, setProjectFilter] = useState("all"); // "all" | "personal" | String(project.id)
  const [q, setQ] = useState("");
  const [now, setNow] = useState(Date.now());
  const composerRef = useRef(null);

  const load = () => api.reminders().then(setList).catch((e) => onError(e.message)).finally(() => setLoaded(true));
  useEffect(() => { load(); }, [version]);
  useEffect(() => {
    const t = setInterval(() => { setNow(Date.now()); load(); }, 30000);
    return () => clearInterval(t);
  }, []);

  const run = async (fn) => {
    try {
      onError("");
      await fn();
      await load();
      onChange && onChange();
      return true;
    } catch (e) {
      onError(e.message);
      return false;
    }
  };

  const projectName = (id) => (projects.find((p) => p.id === id) || {}).name;
  const colorOf = (projectId) => {
    const i = projects.findIndex((p) => p.id === projectId);
    return i < 0 ? "var(--iris)" : PALETTE[i % PALETTE.length];
  };

  const filteredList = useMemo(() => {
    const term = q.trim().toLowerCase();
    return list.filter((r) => {
      if (projectFilter === "personal" && r.project_id) return false;
      if (projectFilter !== "all" && projectFilter !== "personal" && String(r.project_id) !== projectFilter) return false;
      if (term && !`${r.title} ${r.notes || ""} ${projectName(r.project_id) || ""}`.toLowerCase().includes(term)) return false;
      return true;
    });
  }, [list, projectFilter, q, projects]);

  const computeGroups = (src) => {
    const today = new Date(now).toDateString();
    const tickedToday = (r) => r.repeat !== "none" && !r.done && r.last_done_at && new Date(r.last_done_at).toDateString() === today;
    const open = src.filter((r) => !r.done && !tickedToday(r));
    const due = (r) => new Date(r.due_at);
    return {
      overdue: open.filter((r) => r.due_at && due(r) <= now),
      today: open.filter((r) => r.due_at && due(r) > now && due(r).toDateString() === today),
      upcoming: open.filter((r) => r.due_at && due(r) > now && due(r).toDateString() !== today),
      nodate: open.filter((r) => !r.due_at),
      doneToday: src.filter(tickedToday).sort((a, b) => new Date(b.last_done_at) - new Date(a.last_done_at)),
      done: src.filter((r) => r.done),
    };
  };

  const allGroups = useMemo(() => computeGroups(list), [list, now]);
  const groups = useMemo(() => computeGroups(filteredList), [filteredList, now]);

  const totalPending = allGroups.overdue.length + allGroups.today.length + allGroups.upcoming.length + allGroups.nodate.length;
  const shownPending = groups.overdue.length + groups.today.length + groups.upcoming.length + groups.nodate.length;
  const totalDone = allGroups.done.length + allGroups.doneToday.length;

  const focusComposer = () => composerRef.current?.focus();

  const item = (r, overdue) => {
    if (editing === r.id) {
      return (
        <div key={r.id} className="todo-item editing">
          <ReminderForm
            value={{ id: r.id, title: r.title, notes: r.notes || "", due: toInput(r.due_at), repeat: r.repeat, project_id: r.project_id ? String(r.project_id) : "" }}
            projects={projects}
            submitLabel="Save changes"
            onCancel={() => setEditing(null)}
            onSubmit={(f) => run(() => api.updateReminder(r.id, toPayload(f))).then((ok) => { if (ok) setEditing(null); return ok; })}
          />
        </div>
      );
    }
    const doneToday = r.repeat !== "none" && !r.done && r.last_done_at && new Date(r.last_done_at).toDateString() === new Date(now).toDateString();
    const checked = r.done || Boolean(doneToday);
    const accent = overdue ? "var(--love)" : colorOf(r.project_id);
    return (
      <div
        key={r.id}
        className={`todo-item ${checked ? "done" : ""} ${overdue ? "overdue" : ""}`}
        style={{ "--accent": accent }}
      >
        <button
          type="button"
          role="checkbox"
          aria-checked={checked}
          disabled={Boolean(doneToday)}
          className={`todo-check ${checked ? "checked" : ""}`}
          title={doneToday ? "Done today — returns at next occurrence" : r.repeat !== "none" && !r.done ? "Complete & advance to next occurrence" : checked ? "Mark pending" : "Mark done"}
          onClick={() => run(() => api.doneReminder(r.id, !r.done))}
        >
          {checked && "✓"}
        </button>

        <div className="todo-main" onClick={() => setEditing(r.id)}>
          <div className="todo-title-row">
            <span className="todo-title">{r.title}</span>
          </div>
          {(r.due_at || r.repeat !== "none" || r.project_id || r.notes || doneToday) && (
            <div className="todo-meta muted">
              {doneToday && <span className="due-ok">✓ Done today · next</span>}
              {r.due_at && (
                <span className={`todo-due-pill ${overdue ? "over" : ""}`} title={fmtExact(r.due_at)}>
                  {fmtSmartDue(r.due_at, now)}
                </span>
              )}
              {r.repeat !== "none" && <span className="todo-repeat-pill">↻ {r.repeat}</span>}
              {r.project_id && projectName(r.project_id) && (
                <span className="todo-proj-tag">
                  <i style={{ background: colorOf(r.project_id) }} />
                  {projectName(r.project_id)}
                </span>
              )}
              {r.notes && <span className="todo-note-preview">{r.notes}</span>}
            </div>
          )}
        </div>

        <div className="todo-row-actions">
          {!checked && r.due_at && (
            <select
              className="input todo-snooze"
              value=""
              aria-label={`Snooze ${r.title}`}
              title="Postpone reminder"
              onChange={(e) => { const m = Number(e.target.value); if (m) run(() => api.snoozeReminder(r.id, m)); }}
            >
              <option value="">Snooze…</option>
              <option value="10">+10 min</option>
              <option value="60">+1 hour</option>
              <option value={minutesUntilTomorrow9()}>Tomorrow 9:00</option>
              <option value="10080">+1 week</option>
            </select>
          )}
          <button
            type="button"
            className="icon-btn todo-del-btn"
            title="Delete reminder"
            aria-label={`Delete ${r.title}`}
            onClick={async () => {
              if (await dialog.confirm(`Delete "${r.title}"?`, { danger: true, confirmText: "Delete" })) {
                run(() => api.deleteReminder(r.id));
              }
            }}
          >
            ✕
          </button>
        </div>
      </div>
    );
  };

  const section = (title, items, overdue = false) =>
    items.length > 0 && (
      <section className="todo-section">
        <div className="todo-sec-head">
          <h4 className={overdue ? "due-over" : ""}>{title}</h4>
          <span className={`kb-topic-n ${overdue ? "due-over" : "muted"}`}>{items.length}</span>
        </div>
        {items.map((r) => item(r, overdue))}
      </section>
    );

  const selectedDayLabel = view === "calendar" && selected
    ? new Date(selected + "T00:00").toLocaleDateString(LOCALE, { weekday: "short", day: "numeric", month: "short" })
    : null;

  const hasFilters = projectFilter !== "all" || q.trim() !== "";

  return (
    <div className="todo-page">
      <div className="topbar todo-topbar">
        <div className="todo-top-row">
          <div>
            <h1>Todo</h1>
            <p className="muted" style={{ margin: "2px 0 0" }}>
              Personal checklist &amp; timed reminders · desktop notifications are delivered by the host bridge.
            </p>
          </div>
          <div className="todo-top-right">
            <div className="todo-kpi-strip">
              {allGroups.overdue.length > 0 && (
                <span className="todo-kpi over">{allGroups.overdue.length} overdue</span>
              )}
              <span className="todo-kpi">{totalPending} pending</span>
              <span className="todo-kpi done">{totalDone} done</span>
            </div>
            <div className="seg" role="tablist" aria-label="Todo view mode">
              {[["list", "List"], ["calendar", "Calendar"]].map(([k, l]) => (
                <button key={k} type="button" role="tab" aria-selected={view === k}
                  className={view === k ? "on" : ""} onClick={() => setView(k)}>
                  {l}
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>

      <div className="page wide todo-content">
        {/* Filter bar (shown whenever there are reminders) */}
        {list.length > 0 && (
          <div className="todo-filter-bar">
            <div className="kb-topics" role="tablist" aria-label="Filter by project" style={{ margin: 0 }}>
              <button type="button" role="tab" aria-selected={projectFilter === "all"}
                className={`kb-topic-chip ${projectFilter === "all" ? "active" : ""}`}
                onClick={() => setProjectFilter("all")}>
                All <span className="kb-topic-n">{list.length}</span>
              </button>
              {projects.map((p) => {
                const count = list.filter((r) => r.project_id === p.id).length;
                return (
                  <button key={p.id} type="button" role="tab" aria-selected={projectFilter === String(p.id)}
                    className={`kb-topic-chip ${projectFilter === String(p.id) ? "active" : ""}`}
                    onClick={() => setProjectFilter(String(p.id))}>
                    <span className="todo-chip-dot" style={{ background: colorOf(p.id) }} />
                    {p.name} <span className="kb-topic-n">{count}</span>
                  </button>
                );
              })}
              <button type="button" role="tab" aria-selected={projectFilter === "personal"}
                className={`kb-topic-chip ${projectFilter === "personal" ? "active" : ""}`}
                onClick={() => setProjectFilter("personal")}>
                <span className="todo-chip-dot" style={{ background: "var(--iris)" }} />
                Personal <span className="kb-topic-n">{list.filter((r) => !r.project_id).length}</span>
              </button>
            </div>
            <div className="kb-filter-wrap">
              <input className="input kb-filter-input" value={q} onChange={(e) => setQ(e.target.value)}
                placeholder="Filter reminders…" />
              {q && (
                <button type="button" className="kb-filter-clear" aria-label="Clear filter" onClick={() => setQ("")}>×</button>
              )}
            </div>
          </div>
        )}

        <div className="todo-layout">
          <div className="todo-list">
            {!loaded && [0, 1, 2].map((i) => (
              <span key={i} className="skeleton" style={{ height: 56, display: "block", marginBottom: 8 }} />
            ))}

            {view === "calendar" && loaded && (
              <Calendar
                list={filteredList}
                projects={projects}
                colorOf={colorOf}
                now={now}
                selected={selected}
                onSelect={setSelected}
                renderItem={(r, over) => item(r, over)}
              />
            )}

            {view === "list" && loaded && (
              <>
                {section("Overdue", groups.overdue, true)}
                {section("Today", groups.today)}
                {section("Upcoming", groups.upcoming)}
                {section("No date", groups.nodate)}

                {shownPending === 0 && (
                  <div className="panel todo-empty">
                    <div className="todo-empty-icon" aria-hidden="true">✓</div>
                    <h3>{hasFilters ? "No matching reminders" : "All clear"}</h3>
                    <p className="muted">
                      {hasFilters
                        ? "Try clearing your project filter or search query."
                        : "Capture quick tasks, recurring check-ins, or timed reminders for your projects."}
                    </p>
                    <div className="row" style={{ gap: 8, justifyContent: "center", flexWrap: "wrap" }}>
                      {hasFilters ? (
                        <button type="button" className="btn small" onClick={() => { setProjectFilter("all"); setQ(""); }}>
                          Reset filters
                        </button>
                      ) : (
                        <>
                          <button type="button" className="btn small primary" onClick={focusComposer}>
                            + Add reminder
                          </button>
                          <button type="button" className="btn small" onClick={() => setView("calendar")}>
                            Open calendar
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                )}

                {groups.doneToday.length > 0 && (
                  <section className="todo-section">
                    <div className="todo-sec-head">
                      <h4>Done today</h4>
                      <span className="kb-topic-n muted">{groups.doneToday.length}</span>
                    </div>
                    <div className={groups.doneToday.length > DONE_TODAY_MAX && !allToday ? "fade-bottom" : ""}>
                      {(allToday ? groups.doneToday : groups.doneToday.slice(0, DONE_TODAY_MAX)).map((r) => item(r, false))}
                    </div>
                    {groups.doneToday.length > DONE_TODAY_MAX && (
                      <button type="button" className="btn small" onClick={() => setAllToday(!allToday)}>
                        {allToday ? "Show fewer" : `Show all (${groups.doneToday.length})`}
                      </button>
                    )}
                  </section>
                )}

                {groups.done.length > 0 && (
                  <section className="todo-section">
                    <button type="button" className="todo-done-toggle" onClick={() => setShowDone(!showDone)}>
                      <span>{showDone ? "▾" : "▸"} Completed</span>
                      <span className="kb-topic-n">{groups.done.length}</span>
                    </button>
                    {showDone && (
                      <div style={{ marginTop: 8 }}>
                        {groups.done.map((r) => item(r, false))}
                      </div>
                    )}
                  </section>
                )}
              </>
            )}
          </div>

          <aside className="todo-new">
            <div className="todo-new-head">
              <h4>New reminder</h4>
              {selectedDayLabel && <span className="badge">{selectedDayLabel}</span>}
            </div>
            <ReminderForm
              key={view === "calendar" ? `cal-${selected}` : "list"}
              inputRef={composerRef}
              value={view === "calendar" && selected ? { ...EMPTY, due: `${selected}T09:00` } : EMPTY}
              projects={projects}
              submitLabel="Add reminder"
              onSubmit={(f) => run(() => api.createReminder(toPayload(f)))}
            />
          </aside>
        </div>
      </div>
    </div>
  );
}
