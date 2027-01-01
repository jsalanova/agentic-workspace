import React, { useEffect, useRef, useState } from "react";
import { motion } from "motion/react";
import { api } from "../api.js";
import AutoTextarea from "./AutoTextarea.jsx";
import Icon from "./Icon.jsx";
import Markdown from "./Markdown.jsx";
import SkillSelect from "./SkillSelect.jsx";
import TaskDocs from "./TaskDocs.jsx";
import { dialog } from "./Dialog.jsx";
import { fmtShortDateTime, parseUtc } from "../time.js";

const PRIORITIES = ["LOW", "MEDIUM", "HIGH", "CRITICAL"];
const STATUS = { TODO: "To do", IN_PROGRESS: "In progress", BLOCKED: "Blocked", IN_REVIEW: "In review", DONE: "Done" };

function Status({ value }) {
  return <span className={`badge state-${value}`}>{STATUS[value]}</span>;
}

function Activity({ notes }) {
  if (!notes.length) return <p className="muted">No execution notes yet.</p>;
  return (
    <ol className="execution-log">
      {notes.map((n) => (
        <li key={n.id} className={n.author}>
          <div className="row">
            <strong>{n.author}</strong>
            <time dateTime={parseUtc(n.created_at).toISOString()}>{fmtShortDateTime(n.created_at)}</time>
          </div>
          <Markdown>{n.content}</Markdown>
        </li>
      ))}
    </ol>
  );
}

function editValues(t) {
  return {
    title: t.title,
    description: t.description,
    priority: t.priority,
    criteria: t.acceptance_criteria.join("\n"),
    depends_on: [...(t.depends_on || [])].sort((a, b) => a - b),
  };
}

export default function SubtaskDrawer({ subtaskId, subtasks, version, onClose, onOpen, onReview, onError }) {
  const [task, setTask] = useState(null);
  const [form, setForm] = useState(null);
  const [tab, setTab] = useState("Overview");
  const [expanded, setExpanded] = useState(false);
  const [note, setNote] = useState("");
  const [depQuery, setDepQuery] = useState("");
  const [reload, setReload] = useState(0);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const drawer = useRef(null);
  const body = useRef(null);

  useEffect(() => {
    let active = true;
    api.subtask(subtaskId).then((data) => { if (active) setTask(data); })
      .catch((e) => {
        if (!active) return;
        if (task) setError(e.message);
        else { onClose(); onError(e.message); }
      });
    return () => { active = false; };
  }, [subtaskId, version, reload]);

  useEffect(() => {
    if (!drawer.current) return;
    const previous = document.activeElement;
    drawer.current.focus();
    return () => previous?.focus();
  }, [!!task]);

  useEffect(() => {
    if (!body.current) return;
    body.current.scrollTop = 0;
    if (form) body.current.querySelector("textarea")?.focus();
    else if (document.activeElement === document.body) drawer.current.focus();
  }, [tab, !!form]);

  if (!task) return null;
  const dirty = form && JSON.stringify(form) !== JSON.stringify(editValues(task));
  const run = async (fn) => {
    setBusy(true);
    setError("");
    try { await fn(); }
    catch (e) { setError(e.message); }
    finally { setBusy(false); }
  };
  const leave = async (go) => {
    if (busy) return;
    if ((dirty || note.trim()) && !await dialog.confirm("Discard unsaved changes or comments?", { danger: true, confirmText: "Discard" })) return;
    go();
  };
  const cancel = async () => {
    if (dirty && !await dialog.confirm("Discard your edits?", { danger: true, confirmText: "Discard" })) return;
    setForm(null);
    setError("");
  };
  const handleKey = (event) => {
    if (event.defaultPrevented) return;
    if (event.key === "Escape" && !busy) {
      event.preventDefault();
      if (form) cancel();
      else leave(onClose);
    }
    if (event.key !== "Tab") return;
    const focusable = [...drawer.current.querySelectorAll("button, input, select, textarea, a[href]")]
      .filter((el) => !el.disabled && el.getClientRects().length);
    const first = focusable[0], last = focusable.at(-1);
    if (event.shiftKey ? [drawer.current, first].includes(event.target) : event.target === last) {
      event.preventDefault();
      (event.shiftKey ? last : first)?.focus();
    }
  };
  const set = (key) => (e) => setForm({ ...form, [key]: e.target.value });
  const toggleDep = (depId) => {
    setForm((prev) => {
      const has = prev.depends_on.includes(depId);
      const next = has ? prev.depends_on.filter((x) => x !== depId) : [...prev.depends_on, depId].sort((a, b) => a - b);
      return { ...prev, depends_on: next };
    });
  };
  const save = () => run(async () => {
    const updated = await api.updateSubtask(task.id, {
      title: form.title, description: form.description, priority: form.priority,
      acceptance_criteria: form.criteria.split("\n").map((s) => s.trim()).filter(Boolean),
      depends_on: form.depends_on,
    });
    setTask((t) => ({ ...t, ...updated }));
    setForm(null);
    setDepQuery("");
    setTab("Overview");
  });
  const remove = () => run(async () => {
    if (!await dialog.confirm(`Delete subtask #${task.id} and all its notes?`, { danger: true, confirmText: "Delete" })) return;
    await api.deleteSubtask(task.id);
    onClose();
  });
  const send = (e) => {
    e.preventDefault();
    if (!note.trim() || busy) return;
    run(async () => {
      await api.addNote(task.id, note.trim());
      setNote("");
      setTab("Activity");
      setReload((n) => n + 1);
    });
  };
  const changeStatus = (target, message, label) => run(async () => {
    if (!await dialog.confirm(message, { confirmText: label })) return;
    const updated = target === "DONE" ? await api.approve(task.id) : await api.setStatus(task.id, target);
    setTask((t) => ({ ...t, ...updated }));
  });
  const pickStatus = (target) => run(async () => {
    if (target === task.status) return;
    if (target === "DONE") {
      if (task.status !== "IN_REVIEW") throw new Error("Only subtasks in review can be approved (DONE).");
      if (!await dialog.confirm("Approve this subtask and mark it done?", { confirmText: "Approve" })) return;
      const updated = await api.approve(task.id);
      setTask((t) => ({ ...t, ...updated }));
      return;
    }
    let reason;
    if (target === "BLOCKED") {
      reason = await dialog.prompt("Block reason:", "", { title: "Block subtask", confirmText: "Block" });
      if (!reason) return;
    }
    const updated = await api.setStatus(task.id, target, reason);
    setTask((t) => ({ ...t, ...updated }));
  });
  const dependencies = task.depends_on.map((id) => subtasks.find((s) => s.id === id));
  const notes = [...task.notes].reverse();
  const latest = notes[0];
  const latestActivity = latest && (
    <section>
      <h3>Latest activity</h3>
      {latest.content.length > 400 ? <>
        <div className="activity-preview-clamp">
          <Activity notes={[latest]} />
        </div>
        <button type="button" className="btn small" style={{ marginTop: 8 }} onClick={() => setTab("Activity")}>Read full note</button>
      </> : <Activity notes={[latest]} />}
    </section>
  );
  const siblingCandidates = subtasks.filter((s) => s.id !== task.id);
  const depNeedle = depQuery.trim().toLowerCase().replace(/^#/, "");
  const filteredSiblings = siblingCandidates.filter((s) => !depNeedle || `#${s.id} ${s.title}`.toLowerCase().includes(depNeedle));
  const expandLabel = expanded ? "Exit full screen" : "Full screen";

  return (
    <motion.div className="overlay" onClick={() => leave(onClose)}
      initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
      <motion.div className={`drawer${expanded ? " expanded" : ""}`} onClick={(e) => e.stopPropagation()}
        ref={drawer} role="dialog" aria-modal="true" aria-labelledby="subtask-title" tabIndex={-1} onKeyDown={handleKey}
        initial={{ x: 80, opacity: 0 }} animate={{ x: 0, opacity: 1 }} exit={{ x: 80, opacity: 0 }}
        transition={{ type: "spring", stiffness: 380, damping: 36 }}>
        <div className="drawer-head">
          <span>Task #{task.task_id} / <b>Subtask #{task.id}</b></span>
          {!form && <button type="button" className="btn small" onClick={() => setForm(editValues(task))} disabled={busy}>Edit</button>}
          {!form && <button type="button" className="btn small danger" onClick={remove} disabled={busy}>Delete</button>}
          <button type="button" className="icon-btn drawer-expand" title={expandLabel} aria-label={expandLabel} onClick={() => setExpanded(!expanded)}>
            <Icon name={expanded ? "minimize" : "maximize"} />
          </button>
          <button type="button" className="icon-btn" aria-label="Close subtask" title="Close (Esc)" onClick={() => leave(onClose)}><Icon name="close" /></button>
        </div>
        {error && <div className="error" role="alert">{error}</div>}
        <div className="drawer-body" ref={body}>
          {form ? <>
            <h2 id="subtask-title">Edit subtask</h2>
            <label className="field">Title<AutoTextarea rows={1} minHeight={42} value={form.title} onChange={set("title")} /></label>
            <label className="field">Description (Markdown)<AutoTextarea minHeight={140} value={form.description} onChange={set("description")} /></label>
            <label className="field">Acceptance criteria (one per line)<AutoTextarea minHeight={100} value={form.criteria} onChange={set("criteria")} /></label>
            <label className="field">Priority
              <select className="input" value={form.priority} onChange={set("priority")}>
                {PRIORITIES.map((p) => <option key={p}>{p}</option>)}
              </select>
            </label>
            <div className="field">
              <span>Dependencies ({form.depends_on.length} selected)</span>
              {siblingCandidates.length === 0 ? (
                <span className="muted" style={{ fontSize: 12 }}>No other subtasks in this task yet.</span>
              ) : (
                <div className="dep-picker">
                  <input className="input" type="search" aria-label="Filter sibling subtasks" placeholder="Filter subtasks by title or #id…"
                    value={depQuery} onChange={(e) => setDepQuery(e.target.value)} />
                  <div className="dep-picker-list" role="group" aria-label="Select dependencies">
                    {filteredSiblings.map((s) => {
                      const checked = form.depends_on.includes(s.id);
                      return (
                        <label key={s.id} className={`dep-picker-item ${checked ? "on" : ""}`}>
                          <input type="checkbox" checked={checked} onChange={() => toggleDep(s.id)} />
                          <span className="mono muted">#{s.id}</span>
                          <span className="dep-picker-title">{s.title}</span>
                          <Status value={s.status} />
                        </label>
                      );
                    })}
                    {filteredSiblings.length === 0 && <div className="muted" style={{ fontSize: 12, padding: 6 }}>No matching subtasks.</div>}
                  </div>
                </div>
              )}
            </div>
          </> : <>
            <h2 id="subtask-title">{task.title}</h2>
            <div className="row subtask-meta">
              <Status value={task.status} />
              <select className="input subtask-status-select" aria-label="Change subtask status" value={task.status} disabled={busy}
                onChange={(e) => pickStatus(e.target.value)}>
                {Object.entries(STATUS).map(([k, label]) => (
                  <option key={k} value={k} disabled={k === "DONE" && task.status !== "IN_REVIEW"}>{label}</option>
                ))}
              </select>
              <span className={`prio-${task.priority}`}>{task.priority.toLowerCase()} priority</span>
              {dependencies.length > 0 && <span>Dependencies: {dependencies.filter((dep) => dep?.status === "DONE").length}/{dependencies.length} done</span>}
              {task.status === "TODO" && dependencies.every((dep) => dep?.status === "DONE") &&
                <button className="btn small" disabled={busy} onClick={() => changeStatus("IN_PROGRESS", "Move this subtask to In progress?", "Start")}>Start</button>}
              {task.status === "IN_PROGRESS" &&
                <button className="btn small" disabled={busy} onClick={() => changeStatus("IN_REVIEW", "Run configured checks and move to In review?", "Submit")}>Submit for review</button>}
              {task.status === "IN_REVIEW" && <>
                <button className="btn small" onClick={() => leave(onReview)}>Review code</button>
                <button className="btn good small" disabled={busy} onClick={() => changeStatus("DONE", "Approve this subtask and mark it done?", "Approve")}>Approve</button>
              </>}
            </div>
            {task.status === "BLOCKED" && <div className="subtask-block">
              <Icon name="alert" />
              <div>{task.blocked_reason}</div>
              <button className="btn small" disabled={busy} onClick={() => changeStatus("TODO", "Clear the block reason and move this subtask back to To do?", "Unblock")}>Unblock</button>
            </div>}
            <div className="tabs" role="tablist" aria-label="Subtask sections">
              {["Overview", "Activity", "Resources"].map((name) => (
                <button key={name} type="button" role="tab" className={`tab ${tab === name ? "active" : ""}`} aria-selected={tab === name} onClick={() => setTab(name)}>
                  {name}{name === "Activity" && ` (${notes.length})`}
                </button>
              ))}
            </div>
            {tab === "Overview" && <>
              {task.status === "BLOCKED" && latestActivity}
              <section><h3>Description</h3>
                {task.description ? <Markdown>{task.description}</Markdown> : <span className="muted">No description yet.</span>}
              </section>
              <section><h3>Acceptance criteria</h3>
                {task.acceptance_criteria.length ? <ul className="criteria-list">
                  {task.acceptance_criteria.map((text, i) => <li key={i}><Markdown>{text}</Markdown></li>)}
                </ul> : <span className="muted">No criteria defined.</span>}
              </section>
              {dependencies.length > 0 && <section><h3>Dependencies</h3>
                {dependencies.map((dep, i) => dep ? (
                  <button key={dep.id} className="btn subtask-link" onClick={() => leave(() => onOpen(dep.id))}>
                    <span>#{dep.id}</span><b>{dep.title}</b><Status value={dep.status} /><Icon name="expand" size={15} />
                  </button>
                ) : <p key={task.depends_on[i]}>#{task.depends_on[i]} unavailable</p>)}
              </section>}
              {task.status !== "BLOCKED" && latestActivity}
            </>}
            {tab === "Activity" && <Activity notes={notes} />}
            {tab === "Resources" && <>
              <section><h3>Task documents</h3><TaskDocs taskId={task.task_id} version={version} /></section>
              <section><h3>Subtask skills</h3>
                <SkillSelect version={version} onError={setError} inheritHint
                  load={() => api.subtaskSkills(task.id)} save={(ids) => api.setSubtaskSkills(task.id, ids)} />
              </section>
            </>}
          </>}
        </div>
        {form ? <div className="drawer-footer">
          <button className="btn danger" disabled={busy} onClick={remove}>Delete</button>
          <button className="btn" disabled={busy} onClick={cancel}>Cancel</button>
          <button className="btn primary" disabled={busy || !dirty || !form.title.trim()} onClick={save}>Save</button>
        </div> : <form onSubmit={send} className="drawer-footer">
          <AutoTextarea rows={1} aria-label="Add a comment" placeholder="Add a comment…" minHeight={38} maxHeight={112} value={note}
            disabled={busy} onChange={(e) => setNote(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) send(e); }} />
          <button className="btn primary" disabled={busy || !note.trim()}>Send</button>
        </form>}
      </motion.div>
    </motion.div>
  );
}
