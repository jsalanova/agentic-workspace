import React, { useEffect, useMemo, useState } from "react";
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

function InitiativeForm({ title, initial, onSubmit, onCancel, label, templates }) {
  const [f, setF] = useState(initial);
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!f.name.trim() || busy) return;
    setBusy(true);
    try { await onSubmit(f); } finally { setBusy(false); }
  };

  return (
    <form className="init-form panel" onSubmit={handleSubmit}>
      {title && (
        <div className="todo-new-head" style={{ marginBottom: 4 }}>
          <h4>{title}</h4>
          <button type="button" className="btn small" onClick={onCancel}>Cancel</button>
        </div>
      )}
      <div className="ne-grid">
        <label className="field" style={{ margin: 0 }}>
          <span>Name</span>
          <input className="input" autoFocus value={f.name} onChange={set("name")} placeholder="e.g. Multi-CLI Workspace v2" required />
        </label>
        <label className="field" style={{ margin: 0 }}>
          <span>Ticket <span className="field-opt">optional</span></span>
          <input className="input" value={f.ticket} onChange={set("ticket")} placeholder="PROD-1234" />
        </label>
      </div>
      <label className="field" style={{ margin: 0 }}>
        <span>Summary <span className="field-opt">optional</span></span>
        <textarea className="input" rows={3} value={f.summary} onChange={set("summary")} placeholder="What is this initiative about and why?" />
      </label>
      <div className="init-date-grid">
        <label className="field" style={{ margin: 0 }}>
          <span>Stage</span>
          <select className="input" value={f.stage} onChange={set("stage")}>
            {STAGES.map((s) => <option key={s} value={s}>{stageLabel(s)}</option>)}
          </select>
        </label>
        <label className="field" style={{ margin: 0 }}>
          <span>Start date <span className="field-opt">optional</span></span>
          <input className="input" type="date" value={f.start_date || ""} onChange={set("start_date")} />
        </label>
        <label className="field" style={{ margin: 0 }}>
          <span>Target date <span className="field-opt">optional</span></span>
          <input className="input" type="date" value={f.target_date || ""} onChange={set("target_date")} />
        </label>
      </div>
      {templates && templates.length > 0 && (
        <label className="field" style={{ margin: 0 }}>
          <span>Document template</span>
          <select className="input" value={f.template_id ?? templates[0].id} onChange={(e) => setF({ ...f, template_id: Number(e.target.value) })}>
            {templates.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
          </select>
          <small className="muted">Defines the sections of the initiative document. You can edit them afterwards.</small>
        </label>
      )}
      <div className="row" style={{ justifyContent: "flex-end", gap: 8, paddingTop: 6, borderTop: "1px solid var(--hl-low)" }}>
        <button type="button" className="btn small" disabled={busy} onClick={onCancel}>Cancel</button>
        <button type="submit" className="btn small primary" disabled={busy || !f.name.trim()}>
          {busy ? "Saving…" : label}
        </button>
      </div>
    </form>
  );
}

const clean = (f) => ({ ...f, start_date: f.start_date || null, target_date: f.target_date || null });
const EMPTY = { name: "", ticket: "", summary: "", stage: "IDEA", start_date: "", target_date: "" };

function List({ items, onOpen, onCreate, onError }) {
  const [creating, setCreating] = useState(false);
  const [templates, setTemplates] = useState([]);
  const [stageFilter, setStageFilter] = useState("ALL");
  const [q, setQ] = useState("");

  useEffect(() => { api.templates("initiative").then(setTemplates).catch(() => {}); }, []);

  const create = async (f) => {
    try {
      onError("");
      const i = await api.createInitiative(clean(f));
      setCreating(false);
      onCreate(i.id);
    } catch (e) { onError(e.message); }
  };

  const shown = useMemo(() => {
    if (!items) return [];
    const term = q.trim().toLowerCase();
    return items.filter((i) => {
      if (stageFilter !== "ALL" && i.stage !== stageFilter) return false;
      if (term && !`${i.name} ${i.summary || ""} ${i.ticket || ""}`.toLowerCase().includes(term)) return false;
      return true;
    });
  }, [items, stageFilter, q]);

  return (
    <div className="init-page">
      <div className="topbar todo-topbar">
        <div className="todo-top-row">
          <div>
            <h1>Initiatives</h1>
            <p className="muted" style={{ margin: "2px 0 0" }}>
              Strategic milestones spanning epics and tasks across projects, with structured discovery docs.
            </p>
          </div>
          <div className="todo-top-right">
            {items && items.length > 0 && <span className="todo-kpi">{items.length} {items.length === 1 ? "initiative" : "initiatives"}</span>}
            <button type="button" className="btn small primary" onClick={() => setCreating(!creating)}>
              {creating ? "Close" : "+ New initiative"}
            </button>
          </div>
        </div>
      </div>

      <div className="page wide init-content">
        {creating && (
          <InitiativeForm title="New initiative" initial={EMPTY} templates={templates} label="Create initiative"
            onSubmit={create} onCancel={() => setCreating(false)} />
        )}

        {items === null ? (
          <div className="init-grid">
            {[0, 1, 2].map((i) => <span key={i} className="skeleton" style={{ height: 150 }} />)}
          </div>
        ) : items.length === 0 && !creating ? (
          <div className="panel task-empty">
            <div className="task-empty-icon" aria-hidden="true">◈</div>
            <h3>No initiatives yet</h3>
            <p className="muted">
              Organize cross-project goals in three layers: <b>Initiative → Epics → Tasks</b>, with living discovery documents and feature matrices.
            </p>
            <button type="button" className="btn small primary" onClick={() => setCreating(true)}>+ New initiative</button>
          </div>
        ) : items.length > 0 && (
          <>
            <div className="todo-filter-bar">
              <div className="kb-topics" role="tablist" aria-label="Filter by stage" style={{ margin: 0 }}>
                <button type="button" role="tab" aria-selected={stageFilter === "ALL"}
                  className={`kb-topic-chip ${stageFilter === "ALL" ? "active" : ""}`}
                  onClick={() => setStageFilter("ALL")}>
                  All <span className="kb-topic-n">{items.length}</span>
                </button>
                {STAGES.filter((s) => items.some((i) => i.stage === s)).map((s) => (
                  <button key={s} type="button" role="tab" aria-selected={stageFilter === s}
                    className={`kb-topic-chip ${stageFilter === s ? "active" : ""}`}
                    onClick={() => setStageFilter(s)}>
                    {stageLabel(s)} <span className="kb-topic-n">{items.filter((i) => i.stage === s).length}</span>
                  </button>
                ))}
              </div>
              <div className="kb-filter-wrap">
                <input className="input kb-filter-input" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Filter initiatives…" />
                {q && <button type="button" className="kb-filter-clear" aria-label="Clear filter" onClick={() => setQ("")}>×</button>}
              </div>
            </div>

            {shown.length === 0 ? (
              <div className="panel git-history-empty muted">No initiative matches your filter.</div>
            ) : (
              <div className="init-grid">
                {shown.map((i) => (
                  <article key={i.id} className="init-card" onClick={() => onOpen(i.id)}>
                    <div className="row" style={{ justifyContent: "space-between", gap: 8 }}>
                      <b className="clamp-1">{i.name}</b>
                      <span className="badge">{stageLabel(i.stage)}</span>
                    </div>
                    <div className="muted clamp-2" style={{ fontSize: 13 }}>{i.summary || "No summary."}</div>
                    <Bar progress={i.progress} override={i.progress_override} />
                    <div className="muted init-meta">
                      {i.ticket && <span className="mono">{i.ticket}</span>}
                      <span>{i.epic_count} {i.epic_count === 1 ? "epic" : "epics"}</span>
                      <span>{i.project_ids.length} {i.project_ids.length === 1 ? "project" : "projects"}</span>
                      {i.target_date && <span>Target {i.target_date}</span>}
                      <span className="home-card-open">Open →</span>
                    </div>
                  </article>
                ))}
              </div>
            )}
          </>
        )}
      </div>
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
        {epic.target_date && <span className="muted" style={{ fontSize: 12 }}>Target {epic.target_date}</span>}
        <Bar progress={epic.progress} />
      </div>
      {open && (
        <div className="epic-body">
          {editing ? (
            <form className="init-form" style={{ margin: "8px 0 0", padding: 0 }} onSubmit={save}>
              <label className="field" style={{ margin: 0 }}><span>Name</span><input className="input" value={f.name} onChange={set("name")} required /></label>
              <label className="field" style={{ margin: 0 }}><span>Description</span><textarea className="input" rows={3} value={f.description} onChange={set("description")} /></label>
              <div className="ne-grid">
                <label className="field" style={{ margin: 0 }}><span>Start</span><input className="input" type="date" value={f.start_date} onChange={set("start_date")} /></label>
                <label className="field" style={{ margin: 0 }}><span>Target</span><input className="input" type="date" value={f.target_date} onChange={set("target_date")} /></label>
              </div>
              <div className="row" style={{ justifyContent: "flex-end" }}>
                <button type="button" className="btn small" onClick={() => setEditing(false)}>Cancel</button>
                <button type="submit" className="btn primary small">Save</button>
              </div>
            </form>
          ) : (
            <>
              {epic.description && <p className="muted" style={{ whiteSpace: "pre-wrap", fontSize: 13 }}>{epic.description}</p>}
              {!detail ? <span className="skeleton" style={{ height: 40 }} /> : detail.tasks.length === 0 ? (
                <p className="muted" style={{ fontSize: 13 }}>No tasks yet. Assign this epic when creating a task, or from a task&apos;s Details tab.</p>
              ) : detail.tasks.map((t) => (
                <div key={t.id} className="epic-task" onClick={() => onOpenTask(t)}>
                  <span className={`badge status-${t.status}`}>{t.status.replace("_", " ")}</span>
                  <span className="grow clamp-1">{t.title}</span>
                  <span className="badge">{pname(t.project_id)}</span>
                </div>
              ))}
              <div className="row" style={{ marginTop: 10 }}>
                <button type="button" className="btn small" onClick={() => setEditing(true)}>Edit</button>
                <button type="button" className="btn small danger" onClick={remove}>Delete</button>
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
  if (!d) return <div className="topbar task-topbar" style={{ minHeight: 150 }}><span className="skeleton" style={{ height: 24, width: 260 }} /></div>;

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
    <>
      <div className="topbar task-topbar">
        <div className="task-title-row">
          <div className="task-title">
            <div className="crumbs"><a href="#/initiatives">Initiatives</a> <span>›</span> <span>{d.name}</span></div>
            <h1>{d.name}</h1>
            {d.summary && <div className="desc">{d.summary}</div>}
            <div className="project-meta">
              {d.ticket && <span className="badge mono">{d.ticket}</span>}
              {d.start_date && <span className="badge">Start {d.start_date}</span>}
              {d.target_date && <span className="badge">Target {d.target_date}</span>}
              <span className="progress-block">
                <Bar progress={d.progress} override={d.progress_override} />
                <button type="button" className="btn small" onClick={setProgress}>Set %</button>
              </span>
            </div>
            <div className="stage-row" style={{ margin: "10px 0 2px" }}>
              {STAGES.map((s) => (
                <button key={s} type="button"
                  className={`stage ${d.stage === s ? "on" : STAGES.indexOf(s) < STAGES.indexOf(d.stage) ? "past" : ""}`}
                  onClick={() => patch({ stage: s })}>
                  {stageLabel(s)}
                </button>
              ))}
            </div>
          </div>
          <div className="row task-actions">
            <button type="button" className="btn small" onClick={() => setEditing(!editing)}>{editing ? "Close" : "Edit"}</button>
            <button type="button" className="btn small danger" onClick={remove}>Delete</button>
          </div>
        </div>

        <div className="tabs task-tabs-bar" role="tablist">
          <button type="button" role="tab" aria-selected={tab === "overview"} className={`tab ${tab === "overview" ? "active" : ""}`} onClick={() => setTab("overview")}>
            Epics &amp; projects{d.epics.length > 0 ? <span className="tab-count">{d.epics.length}</span> : null}
          </button>
          <button type="button" role="tab" aria-selected={tab === "features"} className={`tab ${tab === "features" ? "active" : ""}`} onClick={() => setTab("features")}>Features</button>
          <button type="button" role="tab" aria-selected={tab === "doc"} className={`tab ${tab === "doc" ? "active" : ""}`} onClick={() => setTab("doc")}>Document</button>
          <button type="button" role="tab" aria-selected={tab === "preview"} className={`tab ${tab === "preview" ? "active" : ""}`} onClick={() => setTab("preview")}>Preview</button>
          <button type="button" role="tab" aria-selected={tab === "export"} className={`tab ${tab === "export" ? "active" : ""}`} onClick={() => setTab("export")}>Review &amp; export</button>
        </div>
      </div>

      <div className="page wide">
        {editing && (
          <InitiativeForm title="Edit initiative"
            initial={{ name: d.name, ticket: d.ticket, summary: d.summary, stage: d.stage, start_date: d.start_date || "", target_date: d.target_date || "" }}
            label="Save changes" onCancel={() => setEditing(false)}
            onSubmit={async (f) => { await patch(clean(f)); setEditing(false); }} />
        )}

        {tab === "doc" && <InitiativeDoc initiativeId={id} initiative={d} version={version} onOpenTerminal={onOpenTerminal} onError={onError} />}
        {tab === "features" && <InitiativeFeatures initiativeId={id} version={version} onEpics={() => setTab("overview")} onChange={load} onError={onError} />}
        {tab === "preview" && <InitiativePreview initiativeId={id} version={version} onError={onError} />}
        {tab === "export" && <InitiativeExport initiativeId={id} version={version} onOpenSection={() => setTab("doc")} onError={onError} />}
        {tab === "overview" && (
          <div className="init-cols">
            <section>
              <div className="details-subhead">
                <h4>Epics</h4>
                <button type="button" className="btn small primary" onClick={() => setNewEpic({ name: "", description: "", start_date: "", target_date: "" })}>+ Add epic</button>
              </div>
              {newEpic && (
                <form className="init-form panel" onSubmit={addEpic}>
                  <label className="field" style={{ margin: 0 }}><span>Name</span><input className="input" autoFocus value={newEpic.name} onChange={(e) => setNewEpic({ ...newEpic, name: e.target.value })} required /></label>
                  <label className="field" style={{ margin: 0 }}><span>Description <span className="field-opt">optional</span></span><textarea className="input" rows={2} value={newEpic.description} onChange={(e) => setNewEpic({ ...newEpic, description: e.target.value })} /></label>
                  <div className="row" style={{ justifyContent: "flex-end" }}>
                    <button type="button" className="btn small" onClick={() => setNewEpic(null)}>Cancel</button>
                    <button type="submit" className="btn primary small">Create epic</button>
                  </div>
                </form>
              )}
              {d.epics.length === 0 && !newEpic && (
                <div className="panel git-history-empty muted">No epics yet. Add one above to group tasks across projects.</div>
              )}
              {d.epics.map((e) => <Epic key={e.id} epic={e} projects={projects} onChange={load} onError={onError} onOpenTask={onOpenTask} />)}
            </section>
            <aside className="panel review-card">
              <div className="details-subhead">
                <h4>Projects involved</h4>
                <span className="kb-topic-n muted">{d.projects.length}</span>
              </div>
              {d.projects.length === 0 ? (
                <p className="muted" style={{ margin: 0, fontSize: 13 }}>
                  None yet. A project appears here once one of its tasks is assigned to an epic.
                </p>
              ) : d.projects.map((p) => (
                <a key={p.id} className="epic-task" href={`#/project/${p.id}`}>
                  <span className="grow">{p.name}</span><span className="muted">{p.done}/{p.tasks} tasks</span>
                </a>
              ))}
            </aside>
          </div>
        )}
      </div>
    </>
  );
}

export default function InitiativesView({ initiativeId, showDocument, projects, version, onOpen, onOpenTask, onOpenTerminal, onError }) {
  const [items, setItems] = useState(null);
  useEffect(() => { if (!initiativeId) api.initiatives().then(setItems).catch((e) => onError(e.message)); }, [initiativeId, version]);
  if (initiativeId) return <Detail id={initiativeId} showDocument={showDocument} projects={projects} version={version} onOpen={onOpen} onOpenTask={onOpenTask} onOpenTerminal={onOpenTerminal} onError={onError} />;
  return <List items={items} onOpen={onOpen} onCreate={onOpen} onError={onError} />;
}
