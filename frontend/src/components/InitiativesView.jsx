import React, { useEffect, useState } from "react";
import { api } from "../api.js";
import { dialog } from "./Dialog.jsx";
import InitiativeDoc from "./InitiativeDoc.jsx";
import InitiativeExport from "./InitiativeExport.jsx";
import InitiativeFeatures from "./InitiativeFeatures.jsx";
import InitiativePreview from "./InitiativePreview.jsx";

const STAGES = ["IDEA", "PREP", "DISCOVERY", "PLAN", "SHIP", "TUNE", "DONE"];
const stageLabel = (s) => s.charAt(0) + s.slice(1).toLowerCase();

function Bar({ progress, override }) {
  const pct = override ?? progress.percent;
  return (
    <span className="progress-block">
      <span className="progress-bar"><span style={{ width: `${pct}%`, background: "var(--pine)" }} /></span>
      <span className="muted">{pct}%{override != null ? " (manual)" : ` · ${progress.done}/${progress.total} tasks`}</span>
    </span>
  );
}

function InitiativeForm({ initial, onSubmit, onCancel, label, templates }) {
  const [f, setF] = useState(initial);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  return (
    <form className="init-form panel" onSubmit={(e) => { e.preventDefault(); onSubmit(f); }}>
      <div className="ne-grid">
        <label className="field">Name<input className="input" autoFocus value={f.name} onChange={set("name")} required /></label>
        <label className="field">Jira ticket<input className="input" value={f.ticket} onChange={set("ticket")} placeholder="PROD-1234" /></label>
      </div>
      <label className="field">Summary
        <textarea className="input" rows={3} value={f.summary} onChange={set("summary")} placeholder="What is this initiative about and why?" />
      </label>
      <div className="ne-grid">
        <label className="field">Stage
          <select className="input" value={f.stage} onChange={set("stage")}>{STAGES.map((s) => <option key={s} value={s}>{stageLabel(s)}</option>)}</select>
        </label>
        <label className="field">Start<input className="input" type="date" value={f.start_date || ""} onChange={set("start_date")} /></label>
        <label className="field">Target<input className="input" type="date" value={f.target_date || ""} onChange={set("target_date")} /></label>
      </div>
      {templates && templates.length > 0 && (
        <label className="field">Document template
          <select className="input" value={f.template_id ?? templates[0].id} onChange={(e) => setF({ ...f, template_id: Number(e.target.value) })}>
            {templates.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
          </select>
          <small className="muted">Defines the sections of the initiative document. You can edit them afterwards.</small>
        </label>
      )}
      <div className="row ne-actions">
        <button className="btn primary">{label}</button>
        <button type="button" className="btn" onClick={onCancel}>Cancel</button>
      </div>
    </form>
  );
}

const clean = (f) => ({ ...f, start_date: f.start_date || null, target_date: f.target_date || null });
const EMPTY = { name: "", ticket: "", summary: "", stage: "IDEA", start_date: "", target_date: "" };

function List({ items, onOpen, onCreate, onError }) {
  const [creating, setCreating] = useState(false);
  const [templates, setTemplates] = useState([]);
  useEffect(() => { api.templates("initiative").then(setTemplates).catch(() => {}); }, []);
  const create = async (f) => {
    try { onError(""); const i = await api.createInitiative(clean(f)); setCreating(false); onCreate(i.id); } catch (e) { onError(e.message); }
  };
  return (
    <div className="page wide">
      <div className="row" style={{ justifyContent: "space-between", alignItems: "flex-end" }}>
        <div>
          <h2 style={{ margin: 0 }}>Initiatives</h2>
          <span className="muted">Big pieces of work. Each groups epics, and epics group tasks from any project.</span>
        </div>
        <button className="btn primary" onClick={() => setCreating(true)}>New initiative</button>
      </div>
      {creating && <InitiativeForm initial={EMPTY} templates={templates} label="Create" onSubmit={create} onCancel={() => setCreating(false)} />}
      {items === null ? <span className="skeleton" style={{ height: 80, marginTop: 18 }} /> : items.length === 0 && !creating ? (
        <div className="empty" style={{ marginTop: 60 }}>No initiatives yet.</div>
      ) : (
        <div className="init-grid">
          {items.map((i) => (
            <div key={i.id} className="init-card" onClick={() => onOpen(i.id)}>
              <div className="row" style={{ justifyContent: "space-between" }}>
                <b className="clamp-1">{i.name}</b>
                <span className="badge">{stageLabel(i.stage)}</span>
              </div>
              <div className="muted clamp-2">{i.summary || "No summary."}</div>
              <Bar progress={i.progress} override={i.progress_override} />
              <div className="muted init-meta">
                {i.ticket && <span>{i.ticket}</span>}
                <span>{i.epic_count} epic{i.epic_count === 1 ? "" : "s"}</span>
                <span>{i.project_ids.length} project{i.project_ids.length === 1 ? "" : "s"}</span>
                {i.target_date && <span>🎯 {i.target_date}</span>}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function Epic({ epic, projects, onChange, onError, onOpenTask }) {
  const [open, setOpen] = useState(false);
  const [detail, setDetail] = useState(null);
  const [editing, setEditing] = useState(false);
  const [f, setF] = useState({ name: epic.name, description: epic.description, start_date: epic.start_date || "", target_date: epic.target_date || "" });
  useEffect(() => { if (open) api.epic(epic.id).then(setDetail).catch((e) => onError(e.message)); }, [open, epic]);
  const pname = (id) => (projects.find((p) => p.id === id) || {}).name || `#${id}`;
  const save = async (e) => {
    e.preventDefault();
    try { onError(""); await api.updateEpic(epic.id, clean(f)); setEditing(false); onChange(); } catch (err) { onError(err.message); }
  };
  const remove = async () => {
    if (!(await dialog.confirm(`Delete epic "${epic.name}"? Its tasks are kept, just unassigned.`, { danger: true, confirmText: "Delete" }))) return;
    try { await api.deleteEpic(epic.id); onChange(); } catch (err) { onError(err.message); }
  };
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  return (
    <div className="epic">
      <div className="epic-head" onClick={() => setOpen(!open)}>
        <span className="epic-caret">{open ? "▾" : "▸"}</span>
        <b className="grow">{epic.name}</b>
        {epic.target_date && <span className="muted">🎯 {epic.target_date}</span>}
        <Bar progress={epic.progress} />
      </div>
      {open && (
        <div className="epic-body">
          {editing ? (
            <form className="init-form" onSubmit={save}>
              <label className="field">Name<input className="input" value={f.name} onChange={set("name")} required /></label>
              <label className="field">Description<textarea className="input" rows={3} value={f.description} onChange={set("description")} /></label>
              <div className="ne-grid">
                <label className="field">Start<input className="input" type="date" value={f.start_date} onChange={set("start_date")} /></label>
                <label className="field">Target<input className="input" type="date" value={f.target_date} onChange={set("target_date")} /></label>
              </div>
              <div className="row"><button className="btn primary small">Save</button><button type="button" className="btn small" onClick={() => setEditing(false)}>Cancel</button></div>
            </form>
          ) : (
            <>
              {epic.description && <p className="muted" style={{ whiteSpace: "pre-wrap" }}>{epic.description}</p>}
              {!detail ? <span className="skeleton" style={{ height: 40 }} /> : detail.tasks.length === 0 ? (
                <p className="muted">No tasks yet. Assign this epic when creating a task, or from a task's details.</p>
              ) : detail.tasks.map((t) => (
                <div key={t.id} className="epic-task" onClick={() => onOpenTask(t)}>
                  <span className={`badge status-${t.status}`}>{t.status.replace("_", " ")}</span>
                  <span className="grow clamp-1">{t.title}</span>
                  <span className="badge">{pname(t.project_id)}</span>
                </div>
              ))}
              <div className="row" style={{ marginTop: 8 }}>
                <button className="btn small" onClick={() => setEditing(true)}>Edit</button>
                <button className="btn small danger" onClick={remove}>Delete</button>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}

function Detail({ id, showDocument, projects, version, onOpen, onOpenTask, onOpenTerminal, onError }) {
  const [d, setD] = useState(null);
  const [editing, setEditing] = useState(false);
  const [newEpic, setNewEpic] = useState(null);
  const [tab, setTab] = useState(showDocument ? "doc" : "overview");
  const load = () => api.initiative(id).then(setD).catch((e) => onError(e.message));
  useEffect(() => { load(); }, [id, version]);
  if (!d) return <div className="page wide"><span className="skeleton" style={{ height: 120 }} /></div>;

  const patch = async (b) => { try { onError(""); setD(await api.updateInitiative(id, b)); } catch (e) { onError(e.message); } };
  const remove = async () => {
    if (!(await dialog.confirm(`Delete initiative "${d.name}" and its epics? Tasks are kept.`, { danger: true, confirmText: "Delete" }))) return;
    try { await api.deleteInitiative(id); onOpen(null); } catch (e) { onError(e.message); }
  };
  const addEpic = async (e) => {
    e.preventDefault();
    try { onError(""); await api.createEpic(id, clean(newEpic)); setNewEpic(null); load(); } catch (err) { onError(err.message); }
  };
  const setProgress = async () => {
    const v = await dialog.prompt("Manual progress % (empty = computed from tasks):", d.progress_override ?? "", { title: "Progress", confirmText: "Save" });
    if (v === null) return;
    const n = v.trim() === "" ? null : Number(v);
    if (n !== null && !(n >= 0 && n <= 100)) return onError("Enter a number from 0 to 100.");
    patch({ progress_override: n });
  };

  return (
    <div className="page wide">
      <div className="crumbs"><a href="#/initiatives">Initiatives</a> <span>›</span> <span>{d.name}</span></div>
      {editing ? (
        <InitiativeForm initial={{ name: d.name, ticket: d.ticket, summary: d.summary, stage: d.stage, start_date: d.start_date || "", target_date: d.target_date || "" }}
          label="Save" onCancel={() => setEditing(false)} onSubmit={async (f) => { await patch(clean(f)); setEditing(false); }} />
      ) : (
        <div className="init-head">
          <div className="row" style={{ justifyContent: "space-between", alignItems: "flex-start" }}>
            <h1 style={{ margin: 0 }}>{d.name}</h1>
            <div className="row">
              <button className="btn small" onClick={() => setEditing(true)}>Edit</button>
              <button className="btn small danger" onClick={remove}>Delete</button>
            </div>
          </div>
          <div className="project-meta">
            {d.ticket && <span className="badge">{d.ticket}</span>}
            {d.start_date && <span className="badge">▶ {d.start_date}</span>}
            {d.target_date && <span className="badge">🎯 {d.target_date}</span>}
            <span className="progress-block"><Bar progress={d.progress} override={d.progress_override} />
              <button className="btn small" onClick={setProgress}>Set</button></span>
          </div>
          <div className="stage-row">
            {STAGES.map((s) => (
              <button key={s} className={`stage ${d.stage === s ? "on" : STAGES.indexOf(s) < STAGES.indexOf(d.stage) ? "past" : ""}`} onClick={() => patch({ stage: s })}>{stageLabel(s)}</button>
            ))}
          </div>
          <p style={{ whiteSpace: "pre-wrap" }} className={d.summary ? "" : "muted"}>{d.summary || "No summary."}</p>
        </div>
      )}

      <div className="tabs" style={{ marginTop: 8 }}>
        <button className={`tab ${tab === "overview" ? "active" : ""}`} onClick={() => setTab("overview")}>Epics & projects</button>
        <button className={`tab ${tab === "features" ? "active" : ""}`} onClick={() => setTab("features")}>Features</button>
        <button className={`tab ${tab === "doc" ? "active" : ""}`} onClick={() => setTab("doc")}>Document</button>
        <button className={`tab ${tab === "preview" ? "active" : ""}`} onClick={() => setTab("preview")}>Preview</button>
        <button className={`tab ${tab === "export" ? "active" : ""}`} onClick={() => setTab("export")}>Review & export</button>
      </div>
      {tab === "doc" && <InitiativeDoc initiativeId={id} initiative={d} version={version} onOpenTerminal={onOpenTerminal} onError={onError} />}
      {tab === "features" && <InitiativeFeatures initiativeId={id} version={version} onEpics={() => setTab("overview")} onChange={load} onError={onError} />}
      {tab === "preview" && <InitiativePreview initiativeId={id} version={version} onError={onError} />}
      {tab === "export" && <InitiativeExport initiativeId={id} version={version} onOpenSection={() => setTab("doc")} onError={onError} />}
      {tab === "overview" && <div className="init-cols">
        <section>
          <div className="row" style={{ justifyContent: "space-between" }}>
            <h4>Epics</h4>
            <button className="btn small" onClick={() => setNewEpic({ name: "", description: "", start_date: "", target_date: "" })}>Add epic</button>
          </div>
          {newEpic && (
            <form className="init-form panel" onSubmit={addEpic}>
              <label className="field">Name<input className="input" autoFocus value={newEpic.name} onChange={(e) => setNewEpic({ ...newEpic, name: e.target.value })} required /></label>
              <label className="field">Description<textarea className="input" rows={2} value={newEpic.description} onChange={(e) => setNewEpic({ ...newEpic, description: e.target.value })} /></label>
              <div className="row"><button className="btn primary small">Create</button><button type="button" className="btn small" onClick={() => setNewEpic(null)}>Cancel</button></div>
            </form>
          )}
          {d.epics.length === 0 && !newEpic && <p className="muted">No epics yet.</p>}
          {d.epics.map((e) => <Epic key={e.id} epic={e} projects={projects} onChange={load} onError={onError} onOpenTask={onOpenTask} />)}
        </section>
        <aside className="panel">
          <h4 style={{ marginTop: 0 }}>Projects involved</h4>
          {d.projects.length === 0 ? <p className="muted">None yet. A project appears here once one of its tasks is assigned to an epic.</p> : d.projects.map((p) => (
            <a key={p.id} className="epic-task" href={`#/project/${p.id}`}>
              <span className="grow">{p.name}</span><span className="muted">{p.done}/{p.tasks} tasks</span>
            </a>
          ))}
        </aside>
      </div>}
    </div>
  );
}

export default function InitiativesView({ initiativeId, showDocument, projects, version, onOpen, onOpenTask, onOpenTerminal, onError }) {
  const [items, setItems] = useState(null);
  useEffect(() => { if (!initiativeId) api.initiatives().then(setItems).catch((e) => onError(e.message)); }, [initiativeId, version]);
  if (initiativeId) return <Detail id={initiativeId} showDocument={showDocument} projects={projects} version={version} onOpen={onOpen} onOpenTask={onOpenTask} onOpenTerminal={onOpenTerminal} onError={onError} />;
  return <List items={items} onOpen={onOpen} onCreate={onOpen} onError={onError} />;
}
