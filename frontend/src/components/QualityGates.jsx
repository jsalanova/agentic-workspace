import React, { useState } from "react";
import { api } from "../api.js";

const rules = {
  verification: ["Current verification", "Every task repository needs a successful verification using its current command and unchanged code."],
  ai_review: ["Complete AI review", "The latest AI report must cover the entire current task diff."],
  findings: ["Critical and high findings", "Dismiss each open critical or high finding or convert it to a subtask. This rule alone does not require an AI report."],
};

const MODES = [
  ["required", "Required"],
  ["warning", "Warning"],
  ["disabled", "Disabled"],
];

export function ProjectQuality({ project, onSaved, onError }) {
  const [changes, setChanges] = useState({});
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);

  const dirty = Object.entries(changes).some(([k, v]) => project.quality_rules[k] !== v);

  const pick = (key, val) => {
    setSaved(false);
    setChanges((prev) => {
      const next = { ...prev, [key]: val };
      if (next[key] === project.quality_rules[key]) delete next[key];
      return next;
    });
  };

  const save = async (e) => {
    e.preventDefault();
    if (!dirty || busy) return;
    setBusy(true);
    onError("");
    try {
      const updated = await api.updateProject(project.id, { quality_rules: changes });
      onSaved({ ...project, ...updated });
      setChanges({});
      setSaved(true);
    } catch (e) { onError(e.message); }
    finally { setBusy(false); }
  };

  return (
    <form className="page wide quality-settings" onSubmit={save}>
      <div className="task-tab-head">
        <div>
          <h3>Definition of Done</h3>
          <p className="muted">
            Required checks block subtask approval. Warnings are advisory. Disabled checks are skipped.
          </p>
        </div>
        <div className="row" style={{ gap: 10 }}>
          {dirty && <span className="ctx-status dirty">Unsaved changes</span>}
          {!dirty && saved && <span className="ctx-status saved" role="status">Rules saved</span>}
          <button type="submit" className="btn small primary" disabled={busy || !dirty}>
            {busy ? "Saving…" : "Save rules"}
          </button>
        </div>
      </div>

      <div className="quality-card-list">
        {Object.entries(rules).map(([key, [title, description]]) => {
          const val = changes[key] ?? project.quality_rules[key];
          return (
            <div className="panel quality-setting-row" key={key}>
              <div className="quality-setting-copy">
                <div className="quality-setting-title">{title}</div>
                <p className="muted">{description}</p>
              </div>
              <div className="quality-seg" role="radiogroup" aria-label={title}>
                {MODES.map(([m, label]) => (
                  <button
                    key={m}
                    type="button"
                    role="radio"
                    aria-checked={val === m}
                    disabled={busy}
                    className={`quality-seg-btn ${val === m ? `on mode-${m}` : ""}`}
                    onClick={() => pick(key, m)}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
          );
        })}
      </div>

      <div className="panel quality-footnote muted">
        These rules apply to every task in <b>{project.name}</b>. Existing verification before entering <i>In review</i> still runs.
      </div>
    </form>
  );
}

export function QualityGates({ quality }) {
  if (!quality) return null;
  const { gates, blockers } = quality;
  const warningCount = gates.filter((g) => g.mode === "warning" && g.issues.length > 0).length;
  const headerBadge = blockers.length > 0
    ? <span className="badge fail">Approval blocked</span>
    : warningCount > 0
      ? <span className="badge warn">Ready with warnings ({warningCount})</span>
      : <span className="badge ok">All checks passed</span>;
  return (
    <section className="panel quality-gates review-card">
      <div className="details-subhead">
        <h4>Definition of Done</h4>
        {headerBadge}
      </div>
      {!gates.length && <p className="muted" style={{ margin: 0, fontSize: 13 }}>All project checks are disabled.</p>}
      <div className="quality-rules-list">
        {gates.map(({ key, mode, issues }) => {
          const blocked = mode === "required";
          return (
            <div className="quality-rule" key={key}>
              <div className="quality-rule-copy">
                <div className="quality-rule-title">
                  <span>{rules[key][0]}</span>
                  <span className="muted" style={{ fontSize: 11.5 }}>({mode})</span>
                </div>
                {issues.map((issue) => <div className="quality-rule-issue muted" key={issue}>{issue}</div>)}
              </div>
              <span className={`badge ${!issues.length ? "ok" : blocked ? "fail" : "warn"}`}>
                {!issues.length ? "Passed" : blocked ? "Blocked" : "Warning"}
              </span>
            </div>
          );
        })}
      </div>
    </section>
  );
}
