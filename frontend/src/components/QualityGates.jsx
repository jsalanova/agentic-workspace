import React, { useState } from "react";
import { api } from "../api.js";

const rules = {
  verification: ["Current verification", "Every task repository needs a successful verification using its current command and unchanged code."],
  ai_review: ["Complete AI review", "The latest AI report must cover the entire current task diff."],
  findings: ["Critical and high findings", "Dismiss each open critical or high finding or convert it to a subtask. This rule alone does not require an AI report."],
};

export function ProjectQuality({ project, onSaved, onError }) {
  const [changes, setChanges] = useState({});
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const save = async (e) => {
    e.preventDefault();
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
    <form className="page quality-settings" onSubmit={save}>
      <h2>Definition of Done</h2>
      <p>Required checks block subtask approval. Warnings are advisory. Disabled checks are skipped.</p>
      {Object.entries(rules).map(([key, [title, description]]) => (
        <label className="panel quality-rule" key={key}>
          <span><strong>{title}</strong><small>{description}</small></span>
          <select className="input" aria-label={title} disabled={busy} value={changes[key] ?? project.quality_rules[key]}
            onChange={(e) => { setSaved(false); setChanges({ ...changes, [key]: e.target.value }); }}>
            <option value="warning">Warning</option>
            <option value="required">Required</option>
            <option value="disabled">Disabled</option>
          </select>
        </label>
      ))}
      <p className="meta">These rules apply to every task in this project. Existing verification before entering In review still runs.</p>
      <div className="row">
        <button className="btn primary" disabled={busy || !Object.keys(changes).length}>Save rules</button>
        {saved && <span role="status">Rules saved</span>}
      </div>
    </form>
  );
}

export function QualityGates({ quality }) {
  if (!quality) return null;
  const { gates, blockers } = quality;
  return (
    <section className="panel quality-gates">
      <div className="row">
        <strong>Definition of Done</strong>
        {blockers.length > 0 && <span className="badge fail">Approval blocked</span>}
      </div>
      {!gates.length && <p className="meta">All project checks are disabled.</p>}
      {gates.map(({ key, mode, issues }) => {
        const blocked = mode === "required";
        return (
          <div className="quality-rule" key={key}>
            <span>{rules[key][0]} <small>({mode})</small>
              {issues.map((issue) => <small key={issue}>{issue}</small>)}
            </span>
            <span className={`badge ${!issues.length ? "ok" : blocked ? "fail" : "warn"}`}>
              {!issues.length ? "Passed" : blocked ? "Blocked" : "Warning"}
            </span>
          </div>
        );
      })}
    </section>
  );
}
