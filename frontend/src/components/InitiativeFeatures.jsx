import React, { useEffect, useState } from "react";
import { api } from "../api.js";
import { dialog } from "./Dialog.jsx";

const STATUS = { PROPOSED: "Proposed", ACCEPTED: "Accepted", DEFERRED: "Deferred", REJECTED: "Rejected" };
const Mark = ({ ok, text }) => <span className={ok ? "cov-ok" : "cov-no"}>{text ?? (ok ? "✓" : "✗")}</span>;

function Row({ f, cov, onChanged, onError, onEpic }) {
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState(f);
  useEffect(() => { setForm(f); }, [f]);
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });
  const dirty = ["title", "description", "value", "criteria", "questions"].some((k) => form[k] !== f[k]);
  const run = async (fn) => { try { onError(""); await fn(); onChanged(); } catch (e) { onError(e.message); } };
  const remove = async () => {
    if (await dialog.confirm(`Delete the feature "${f.title}"? Its epic (if any) stays.`, { danger: true, confirmText: "Delete" }))
      run(() => api.deleteFeature(f.id));
  };
  return (
    <>
      <tr className={`feat-row ${f.status}`} onClick={() => setOpen(!open)}>
        <td><span className="epic-caret">{open ? "▾" : "▸"}</span> <b>{f.title}</b></td>
        <td><span className={`badge ${f.status === "ACCEPTED" ? "ok" : f.status === "PROPOSED" ? "warn" : ""}`}>{STATUS[f.status]}</span></td>
        <td><Mark ok={cov?.has_epic} /></td>
        <td><Mark ok={cov?.has_criteria} /></td>
        <td><Mark ok={cov?.has_dates} /></td>
        <td>{cov?.has_epic ? cov.task_count : "–"}</td>
        <td><Mark ok={cov?.in_sections.length > 0} text={cov?.in_sections.length ? cov.in_sections.length : "✗"} /></td>
      </tr>
      {open && (
        <tr><td colSpan={7} className="feat-body">
          <label className="field">Title<input className="input" value={form.title} onChange={set("title")} /></label>
          <label className="field">Description<textarea className="input" rows={3} value={form.description} onChange={set("description")} /></label>
          <label className="field">Value (why it matters)<textarea className="input" rows={2} value={form.value} onChange={set("value")} /></label>
          <label className="field">Acceptance criteria<textarea className="input" rows={3} value={form.criteria} onChange={set("criteria")} /></label>
          <label className="field">Open questions<textarea className="input" rows={2} value={form.questions} onChange={set("questions")} /></label>
          <div className="row">
            <button className="btn primary small" disabled={!dirty || !form.title.trim()}
              onClick={() => run(() => api.updateFeature(f.id, { title: form.title, description: form.description, value: form.value, criteria: form.criteria, questions: form.questions }))}>Save</button>
            {f.status !== "ACCEPTED" && <button className="btn small" onClick={() => run(() => api.acceptFeature(f.id))}>Accept → create epic</button>}
            {f.status !== "DEFERRED" && <button className="btn small" onClick={() => run(() => api.updateFeature(f.id, { status: "DEFERRED" }))}>Defer</button>}
            {f.status !== "REJECTED" && <button className="btn small" onClick={() => run(() => api.updateFeature(f.id, { status: "REJECTED" }))}>Reject</button>}
            {f.status !== "PROPOSED" && <button className="btn small" onClick={() => run(() => api.updateFeature(f.id, { status: "PROPOSED" }))}>Back to proposed</button>}
            {f.epic_id && <button className="btn small" onClick={() => onEpic?.()}>Go to epics</button>}
            <button className="btn small danger" style={{ marginLeft: "auto" }} onClick={remove}>Delete</button>
          </div>
        </td></tr>
      )}
    </>
  );
}

// Candidate features (e.g. from the PAL) and how well each one is covered: epic, criteria, dates, tasks and the document.
export default function InitiativeFeatures({ initiativeId, version, onEpics, onChange, onError }) {
  const [feats, setFeats] = useState(null);
  const [cov, setCov] = useState({});
  const [title, setTitle] = useState("");
  const load = () => Promise.all([api.features(initiativeId), api.coverage(initiativeId)])
    .then(([f, c]) => { setFeats(f); setCov(Object.fromEntries(c.map((x) => [x.feature_id, x]))); })
    .catch((e) => onError(e.message));
  useEffect(() => { load(); }, [initiativeId, version]);
  useEffect(() => { // the agent registers features from the host terminal
    const t = setInterval(() => { if (!document.hidden) load(); }, 5000);
    return () => clearInterval(t);
  }, [initiativeId]);
  const changed = () => { load(); onChange?.(); };
  const add = async (e) => {
    e.preventDefault();
    try { onError(""); await api.addFeature(initiativeId, { title: title.trim() }); setTitle(""); changed(); } catch (err) { onError(err.message); }
  };
  if (!feats) return <span className="skeleton" style={{ height: 120 }} />;
  const count = (s) => feats.filter((f) => f.status === s).length;
  return (
    <div style={{ marginTop: 12 }}>
      <p className="muted">
        {feats.length ? Object.keys(STATUS).map((s) => `${count(s)} ${STATUS[s].toLowerCase()}`).join(" · ")
          : "No features yet. Use “Import document” in the Document tab (the agent extracts the features it finds) or add them by hand."}
      </p>
      {feats.length > 0 && (
        <table className="feat-table">
          <thead><tr><th>Feature</th><th>Status</th><th title="Has an epic">Epic</th><th title="Has acceptance criteria">Criteria</th><th title="Its epic has dates">Dates</th><th>Tasks</th><th title="Sections of the document that mention it">In doc</th></tr></thead>
          <tbody>
            {feats.map((f) => <Row key={f.id} f={f} cov={cov[f.id]} onChanged={changed} onError={onError} onEpic={onEpics} />)}
          </tbody>
        </table>
      )}
      <form className="row" style={{ marginTop: 12 }} onSubmit={add}>
        <input className="input grow" placeholder="New feature title" value={title} onChange={(e) => setTitle(e.target.value)} />
        <button className="btn" disabled={!title.trim()}>Add feature</button>
      </form>
    </div>
  );
}
