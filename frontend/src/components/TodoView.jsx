import React, { useEffect, useMemo, useState } from "react";
import { api } from "../api.js";
import { dialog } from "./Dialog.jsx";

const REPEATS = [["none", "No repeat"], ["daily", "Daily"], ["weekly", "Weekly"], ["monthly", "Monthly"]];
const EMPTY = { title: "", notes: "", due: "", repeat: "none", project_id: "" };

const pad = (n) => String(n).padStart(2, "0");
const toInput = (iso) => {
  if (!iso) return "";
  const d = new Date(iso);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
};
const toPayload = (f) => ({
  title: f.title, notes: f.notes, repeat: f.due ? f.repeat : "none",
  due_at: f.due ? new Date(f.due).toISOString() : null,
  project_id: f.project_id ? Number(f.project_id) : null,
});
const fmt = (iso) => new Date(iso).toLocaleString([], { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
const minutesUntilTomorrow9 = () => {
  const t = new Date(); t.setDate(t.getDate() + 1); t.setHours(9, 0, 0, 0);
  return Math.round((t - Date.now()) / 60000);
};

function ReminderForm({ value, projects, onSubmit, onCancel, submitLabel }) {
  const [f, setF] = useState(value);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  return (
    <form className="todo-form" onSubmit={(e) => { e.preventDefault(); if (f.title.trim()) onSubmit(f).then((ok) => ok && !value.id && setF(EMPTY)); }}>
      <input className="input" placeholder="What do you need to remember?" value={f.title} onChange={set("title")} autoFocus={!!value.id} />
      <div className="row todo-opts">
        <label className="field">When
          <input className="input" type="datetime-local" value={f.due} onChange={set("due")} />
        </label>
        <label className="field">Repeat
          <select className="input" value={f.due ? f.repeat : "none"} onChange={set("repeat")} disabled={!f.due}>
            {REPEATS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>
        </label>
        <label className="field">Project
          <select className="input" value={f.project_id} onChange={set("project_id")}>
            <option value="">None</option>
            {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </label>
      </div>
      <input className="input" placeholder="Notes (optional)" value={f.notes} onChange={set("notes")} />
      <div className="row">
        <button className="btn primary" disabled={!f.title.trim()}>{submitLabel}</button>
        {onCancel && <button type="button" className="btn" onClick={onCancel}>Cancel</button>}
      </div>
    </form>
  );
}

const DONE_TODAY_MAX = 10;

// Todos with optional reminders. Due ones are shown as native macOS notifications by the host bridge.
export default function TodoView({ projects, version, onError, onChange }) {
  const [list, setList] = useState([]);
  const [loaded, setLoaded] = useState(false);
  const [editing, setEditing] = useState(null);
  const [showDone, setShowDone] = useState(false);
  const [allToday, setAllToday] = useState(false);
  const [now, setNow] = useState(Date.now());

  const load = () => api.reminders().then(setList).catch((e) => onError(e.message)).finally(() => setLoaded(true));
  useEffect(() => { load(); }, [version]);
  useEffect(() => { const t = setInterval(() => { setNow(Date.now()); load(); }, 30000); return () => clearInterval(t); }, []);

  const run = async (fn) => {
    try { onError(""); await fn(); await load(); onChange && onChange(); return true; } catch (e) { onError(e.message); return false; }
  };
  const projectName = (id) => (projects.find((p) => p.id === id) || {}).name;

  const groups = useMemo(() => {
    const today = new Date(now).toDateString();
    // a recurring todo ticked today has already jumped to its next occurrence: it belongs with what is done today
    const tickedToday = (r) => r.repeat !== "none" && !r.done && r.last_done_at && new Date(r.last_done_at).toDateString() === today;
    const open = list.filter((r) => !r.done && !tickedToday(r));
    const due = (r) => new Date(r.due_at);
    return {
      overdue: open.filter((r) => r.due_at && due(r) <= now),
      today: open.filter((r) => r.due_at && due(r) > now && due(r).toDateString() === today),
      upcoming: open.filter((r) => r.due_at && due(r) > now && due(r).toDateString() !== today),
      nodate: open.filter((r) => !r.due_at),
      doneToday: list.filter(tickedToday).sort((a, b) => new Date(b.last_done_at) - new Date(a.last_done_at)),
      done: list.filter((r) => r.done),
    };
  }, [list, now]);

  const item = (r, overdue) => {
    if (editing === r.id) {
      return (
        <div key={r.id} className="todo-item editing">
          <ReminderForm value={{ id: r.id, title: r.title, notes: r.notes, due: toInput(r.due_at), repeat: r.repeat, project_id: r.project_id || "" }}
            projects={projects} submitLabel="Save" onCancel={() => setEditing(null)}
            onSubmit={(f) => run(() => api.updateReminder(r.id, toPayload(f))).then((ok) => { if (ok) setEditing(null); return ok; })} />
        </div>
      );
    }
    // a recurring todo ticked today jumps to its next occurrence: keep it ticked until then so the click is visible
    const doneToday = r.repeat !== "none" && !r.done && r.last_done_at && new Date(r.last_done_at).toDateString() === new Date(now).toDateString();
    return (
      <div key={r.id} className={`todo-item ${r.done || doneToday ? "done" : ""} ${overdue ? "overdue" : ""}`}>
        <input type="checkbox" checked={r.done || !!doneToday} disabled={!!doneToday}
          title={doneToday ? "Done today: it comes back at the next occurrence" : r.repeat !== "none" && !r.done ? "Done: moves to the next occurrence" : "Mark done"}
          onChange={() => run(() => api.doneReminder(r.id, !r.done))} />
        <div className="todo-main" onClick={() => setEditing(r.id)}>
          <span className="todo-title">{r.title}</span>
          <span className="todo-meta muted">
            {doneToday && <span className="due-ok">✓ done today · next</span>}
            {r.due_at && <span className={overdue ? "due-over" : ""}>⏰ {fmt(r.due_at)}</span>}
            {r.repeat !== "none" && <span>↻ {r.repeat}</span>}
            {r.project_id && projectName(r.project_id) && <span className="badge">{projectName(r.project_id)}</span>}
            {r.notes && <span className="clamp-1">{r.notes}</span>}
          </span>
        </div>
        {!r.done && r.due_at && (
          <select className="input todo-snooze" value="" title="Postpone"
            onChange={(e) => { const m = Number(e.target.value); if (m) run(() => api.snoozeReminder(r.id, m)); }}>
            <option value="">Snooze…</option>
            <option value="10">10 min</option>
            <option value="60">1 hour</option>
            <option value={minutesUntilTomorrow9()}>Tomorrow 9:00</option>
            <option value="10080">1 week</option>
          </select>
        )}
        <button className="btn small danger" title="Delete"
          onClick={async () => { if (await dialog.confirm(`Delete "${r.title}"?`, { danger: true, confirmText: "Delete" })) run(() => api.deleteReminder(r.id)); }}>✕</button>
      </div>
    );
  };

  const section = (title, items, overdue) => items.length > 0 && (
    <div className="todo-section">
      <h4 className={overdue ? "due-over" : ""}>{title} <span className="muted">{items.length}</span></h4>
      {items.map((r) => item(r, overdue))}
    </div>
  );

  const pending = groups.overdue.length + groups.today.length + groups.upcoming.length + groups.nodate.length;
  return (
    <div className="page wide">
      <div className="row" style={{ justifyContent: "space-between", alignItems: "flex-end" }}>
        <div>
          <h2 style={{ margin: 0 }}>Todo</h2>
          <span className="muted">Reminders with a date pop up as native macOS notifications (sent by the host bridge, even with this tab closed).</span>
        </div>
        <div className="todo-stats">
          <span className={`badge ${groups.overdue.length ? "fail" : ""}`}>{groups.overdue.length} overdue</span>
          <span className="badge">{pending} pending</span>
          <span className="badge ok">{groups.done.length + groups.doneToday.length} done</span>
        </div>
      </div>
      <div className="todo-layout">
        <div className="todo-list">
          {!loaded && [0, 1, 2].map((i) => <span key={i} className="skeleton" style={{ height: 52, display: "block", marginBottom: 8 }} />)}
          {section("Overdue", groups.overdue, true)}
          {section("Today", groups.today)}
          {section("Upcoming", groups.upcoming)}
          {section("No date", groups.nodate)}
          {loaded && pending === 0 && <div className="empty" style={{ padding: 40 }}>Nothing pending 🎉</div>}
          {groups.doneToday.length > 0 && (
            <div className="todo-section">
              <h4>Done today <span className="muted">{groups.doneToday.length}</span></h4>
              <div className={groups.doneToday.length > DONE_TODAY_MAX && !allToday ? "fade-bottom" : ""}>
                {(allToday ? groups.doneToday : groups.doneToday.slice(0, DONE_TODAY_MAX)).map((r) => item(r, false))}
              </div>
              {groups.doneToday.length > DONE_TODAY_MAX && (
                <button className="btn small" onClick={() => setAllToday(!allToday)}>
                  {allToday ? "Show fewer" : `Show all (${groups.doneToday.length})`}
                </button>
              )}
            </div>
          )}
          {groups.done.length > 0 && (
            <div className="todo-section">
              <h4><button className="btn small" onClick={() => setShowDone(!showDone)}>{showDone ? "Hide" : "Show"} done ({groups.done.length})</button></h4>
              {showDone && groups.done.map((r) => item(r, false))}
            </div>
          )}
        </div>
        <aside className="todo-new">
          <h4>New reminder</h4>
          <ReminderForm value={EMPTY} projects={projects} submitLabel="Add" onSubmit={(f) => run(() => api.createReminder(toPayload(f)))} />
        </aside>
      </div>
    </div>
  );
}
