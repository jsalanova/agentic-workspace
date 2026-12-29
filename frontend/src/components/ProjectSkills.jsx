import React, { useEffect, useMemo, useState } from "react";
import { api } from "../api.js";

const WORKFLOW_ORDER = [
  "aw-proposal",
  "aw-spec",
  "aw-design",
  "aw-subtasks",
  "aw-apply",
  "aw-tdd",
  "aw-ui-review",
  "aw-code-review-goldfish",
];

function sortWorkflow(a, b) {
  const ia = WORKFLOW_ORDER.indexOf(a.skill.name);
  const ib = WORKFLOW_ORDER.indexOf(b.skill.name);
  if (ia !== -1 && ib !== -1) return ia - ib;
  if (ia !== -1) return -1;
  if (ib !== -1) return 1;
  return a.skill.name.localeCompare(b.skill.name);
}

function SkillToggleCard({ row, busy, onToggle }) {
  const { skill, enabled } = row;
  const isWorkflow = skill.name.startsWith("aw-");
  return (
    <article className={`panel proj-skill-card ${enabled ? "on" : "off"}`}>
      <div className="proj-skill-head">
        <div className="row" style={{ gap: 7, minWidth: 0, flexWrap: "wrap" }}>
          <a href={`#/skills/${skill.id}`} className="proj-skill-name" title="Inspect skill in library">
            {skill.name}
          </a>
          {isWorkflow && <span className="skill-kind-tag">workflow</span>}
          {skill.file_count > 0 && (
            <span className="sk-item-refs">{skill.file_count} {skill.file_count === 1 ? "ref" : "refs"}</span>
          )}
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={enabled}
          disabled={busy}
          className={`proj-skill-toggle ${enabled ? "on" : ""}`}
          onClick={() => onToggle(row)}
          title={enabled ? `Disable "${skill.name}" for this project` : `Enable "${skill.name}" for this project`}
        >
          <span className="proj-skill-knob" aria-hidden="true" />
          <span>{enabled ? "Enabled" : "Disabled"}</span>
        </button>
      </div>
      <p className="muted clamp-2 proj-skill-desc">{skill.description || "No description."}</p>
    </article>
  );
}

export default function ProjectSkills({ projectId, version, onError }) {
  const [rows, setRows] = useState([]);
  const [loaded, setLoaded] = useState(false);
  const [busyIds, setBusyIds] = useState({});
  const [bulkBusy, setBulkBusy] = useState(false);
  const [filter, setFilter] = useState("all"); // "all" | "workflow" | "general" | "enabled" | "disabled"
  const [q, setQ] = useState("");

  const load = () =>
    api.projectSkills(projectId)
      .then(setRows)
      .catch((e) => onError(e.message))
      .finally(() => setLoaded(true));

  useEffect(() => { load(); }, [projectId, version]);

  const toggle = async (r) => {
    const id = r.skill.id;
    const next = !r.enabled;
    setBusyIds((p) => ({ ...p, [id]: true }));
    setRows((prev) => prev.map((x) => (x.skill.id === id ? { ...x, enabled: next } : x)));
    try {
      onError("");
      await api.setProjectSkill(projectId, id, next);
    } catch (e) {
      setRows((prev) => prev.map((x) => (x.skill.id === id ? { ...x, enabled: !next } : x)));
      onError(e.message);
    } finally {
      setBusyIds((p) => { const n = { ...p }; delete n[id]; return n; });
    }
  };

  const setAll = async (enabled) => {
    const targets = rows.filter((r) => r.enabled !== enabled);
    if (!targets.length || bulkBusy) return;
    setBulkBusy(true);
    try {
      onError("");
      await Promise.all(targets.map((r) => api.setProjectSkill(projectId, r.skill.id, enabled)));
      setRows((prev) => prev.map((r) => ({ ...r, enabled })));
    } catch (e) {
      onError(e.message);
      load();
    } finally {
      setBulkBusy(false);
    }
  };

  const enabledCount = rows.filter((r) => r.enabled).length;
  const disabledCount = rows.length - enabledCount;
  const workflowCount = rows.filter((r) => r.skill.name.startsWith("aw-")).length;
  const generalCount = rows.length - workflowCount;

  const shown = useMemo(() => {
    const term = q.trim().toLowerCase();
    return rows.filter((r) => {
      if (filter === "workflow" && !r.skill.name.startsWith("aw-")) return false;
      if (filter === "general" && r.skill.name.startsWith("aw-")) return false;
      if (filter === "enabled" && !r.enabled) return false;
      if (filter === "disabled" && r.enabled) return false;
      if (term && !`${r.skill.name} ${r.skill.description || ""}`.toLowerCase().includes(term)) return false;
      return true;
    });
  }, [rows, filter, q]);

  const workflowShown = useMemo(() => shown.filter((r) => r.skill.name.startsWith("aw-")).sort(sortWorkflow), [shown]);
  const generalShown = useMemo(() => shown.filter((r) => !r.skill.name.startsWith("aw-")).sort((a, b) => a.skill.name.localeCompare(b.skill.name)), [shown]);

  return (
    <div className="page wide">
      <div className="task-tab-head">
        <div>
          <h3>Project skills</h3>
          <p className="muted">
            Choose which library skills reach agents in this project&apos;s tasks ·{" "}
            <span className="mono">{enabledCount}/{rows.length} enabled</span>
          </p>
        </div>
        <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
          {disabledCount > 0 && (
            <button type="button" className="btn small" disabled={bulkBusy} onClick={() => setAll(true)}>Enable all</button>
          )}
          {enabledCount > 0 && (
            <button type="button" className="btn small" disabled={bulkBusy} onClick={() => setAll(false)}>Disable all</button>
          )}
          <a href="#/skills" className="btn small">Manage library →</a>
        </div>
      </div>

      {!loaded && (
        <div className="proj-skills-grid">
          {[0, 1, 2, 3].map((i) => <span key={i} className="skeleton" style={{ height: 92 }} />)}
        </div>
      )}

      {loaded && rows.length === 0 && (
        <div className="panel task-empty">
          <div className="task-empty-icon" aria-hidden="true">☆</div>
          <h3>No skills in library</h3>
          <p className="muted">Import skills from git or create custom instructions in the Skills library first.</p>
          <a href="#/skills" className="btn small primary">Open Skills library</a>
        </div>
      )}

      {loaded && rows.length > 0 && (
        <>
          <div className="todo-filter-bar">
            <div className="kb-topics" role="tablist" aria-label="Filter project skills" style={{ margin: 0 }}>
              {[
                ["all", "All", rows.length],
                ["workflow", "Workflow", workflowCount],
                ["general", "General", generalCount],
                ...(disabledCount > 0 ? [["enabled", "Enabled", enabledCount], ["disabled", "Disabled", disabledCount]] : []),
              ].map(([k, l, c]) => (
                <button key={k} type="button" role="tab" aria-selected={filter === k}
                  className={`kb-topic-chip ${filter === k ? "active" : ""}`}
                  onClick={() => setFilter(k)}>
                  {l} <span className="kb-topic-n">{c}</span>
                </button>
              ))}
            </div>
            <div className="kb-filter-wrap">
              <input className="input kb-filter-input" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Filter skills…" />
              {q && <button type="button" className="kb-filter-clear" aria-label="Clear filter" onClick={() => setQ("")}>×</button>}
            </div>
          </div>

          {shown.length === 0 ? (
            <div className="panel git-history-empty muted">No skill matches your filter.</div>
          ) : (
            <div className="proj-skills-groups">
              {workflowShown.length > 0 && (
                <section>
                  <div className="todo-sec-head">
                    <h4>Workflow pipeline</h4>
                    <span className="kb-topic-n muted">{workflowShown.length}</span>
                  </div>
                  <div className="proj-skills-grid">
                    {workflowShown.map((r) => (
                      <SkillToggleCard key={r.skill.id} row={r} busy={Boolean(busyIds[r.skill.id]) || bulkBusy} onToggle={toggle} />
                    ))}
                  </div>
                </section>
              )}

              {generalShown.length > 0 && (
                <section>
                  <div className="todo-sec-head">
                    <h4>General &amp; custom</h4>
                    <span className="kb-topic-n muted">{generalShown.length}</span>
                  </div>
                  <div className="proj-skills-grid">
                    {generalShown.map((r) => (
                      <SkillToggleCard key={r.skill.id} row={r} busy={Boolean(busyIds[r.skill.id]) || bulkBusy} onToggle={toggle} />
                    ))}
                  </div>
                </section>
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
}
