import React, { useEffect, useMemo, useState } from "react";
import { AnimatePresence } from "motion/react";
import { api } from "../api.js";
import SkillEditor from "./SkillEditor.jsx";
import { dialog } from "./Dialog.jsx";

function SkillCard({ skill, onOpen, onDelete }) {
  const [menu, setMenu] = useState(false);
  const gitSrc = skill.source && skill.source !== "manual";
  useEffect(() => {
    if (!menu) return;
    const close = () => setMenu(false);
    window.addEventListener("click", close);
    return () => window.removeEventListener("click", close);
  }, [menu]);
  return (
    <div className="skill-card skill-tile" onClick={() => onOpen(skill, true)}>
      <div className="skill-head">
        <h4>{skill.name}</h4>
        <span className="menu-wrap" onClick={(e) => e.stopPropagation()}>
          <button className="icon-btn" title="More" onClick={() => setMenu(!menu)}>⋯</button>
          {menu && (
            <div className="menu">
              <button className="menu-item" onClick={() => { setMenu(false); onOpen(skill, false); }}>Edit</button>
              <button className="menu-item danger" onClick={() => { setMenu(false); onDelete(skill); }}>Delete…</button>
            </div>
          )}
        </span>
      </div>
      <p className="muted clamp">{skill.description || "No description."}</p>
      <div className="skill-foot">
        <span className={`badge ${gitSrc ? "src-git" : ""}`} title={skill.source || "Created in this workspace"}>{gitSrc ? "⎇ " + skill.source.replace(/^https?:\/\/(www\.)?github\.com\//, "") : "manual"}</span>
        {skill.file_count > 0 && <span className="badge" title="Extra files bundled with the skill (references)">📎 {skill.file_count}</span>}
      </div>
    </div>
  );
}

export default function SkillsView({ skillId, version, onError }) {
  const [skills, setSkills] = useState([]);
  const [url, setUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState(undefined); // undefined = closed, null = new, skill = open
  const [readOnly, setReadOnly] = useState(false);
  const [q, setQ] = useState("");
  const [src, setSrc] = useState("");
  const [loaded, setLoaded] = useState(false);
  const [importing, setImporting] = useState(false);
  const open = (s, ro) => { setReadOnly(ro); setEditing(s); };

  const load = () => api.skills().then(setSkills).catch((e) => onError(e.message)).finally(() => setLoaded(true));
  useEffect(() => { load(); }, [version]);
  useEffect(() => {
    if (!loaded || !skillId) return;
    const skill = skills.find((s) => s.id === skillId);
    if (skill) open(skill, true);
    else onError("Skill not found.");
  }, [loaded, skillId]);

  const sources = useMemo(() => [...new Set(skills.map((s) => s.source).filter((x) => x && x !== "manual"))].sort(), [skills]);
  const shown = useMemo(() => {
    const t = q.trim().toLowerCase();
    return skills.filter((s) =>
      (!t || `${s.name} ${s.description || ""} ${s.source || ""}`.toLowerCase().includes(t)) &&
      (!src || (src === "__manual" ? !s.source || s.source === "manual" : s.source === src)));
  }, [skills, q, src]);

  const importUrl = async (e) => {
    e.preventDefault();
    setBusy(true);
    try { onError(""); await api.importSkills(url.trim()); setUrl(""); load(); } catch (err) { onError(err.message); }
    setBusy(false);
  };

  const remove = async (s) => {
    if (!(await dialog.confirm(`Delete skill "${s.name}" from the library?`, { danger: true, confirmText: "Delete" }))) return;
    try { onError(""); await api.deleteSkill(s.name); load(); } catch (err) { onError(err.message); }
  };

  return (
    <div className="page wide">
      <div className="row" style={{ justifyContent: "space-between" }}>
        <div>
          <h2 style={{ margin: 0 }}>Skills</h2>
          <span className="muted">Reusable instructions for agents, read with <code>aw skill</code>. Assign them to a task or subtask and enable them per project.</span>
        </div>
        <span className="row">
          <button className="btn" onClick={() => setImporting(!importing)}>⎇ Import from git…</button>
          <button className="btn primary" onClick={() => open(null, false)}>+ New skill</button>
        </span>
      </div>
      {importing && (
        <form className="panel" style={{ marginTop: 12 }} onSubmit={importUrl}>
          <div className="row">
            <input className="input grow" value={url} onChange={(e) => setUrl(e.target.value)} required autoFocus
              placeholder="https://github.com/ramziddin/solid-skills (folders with SKILL.md)" />
            <button className="btn primary" disabled={busy}>{busy ? "Importing…" : "Import"}</button>
          </div>
          <small className="muted">Re-importing a skill overwrites your edits.</small>
        </form>
      )}
      <div className="row filter-bar">
        <input className="input grow" type="search" value={q} onChange={(e) => setQ(e.target.value)}
          placeholder="Filter by name, description or source…" />
        <span className="chips">
          {[["", "All"], ["__manual", "Manual"], ...sources.map((x) => [x, x.replace(/^https?:\/\/(www\.)?github\.com\//, "")])].map(([k, l]) => (
            <button key={k} className={`chip ${src === k ? "on" : ""}`} onClick={() => setSrc(k)}>{l}</button>
          ))}
        </span>
        <span className="muted">{shown.length} / {skills.length}</span>
      </div>
      <div className="tile-grid">
        {!loaded && [0, 1, 2, 3].map((i) => <span key={i} className="skeleton" style={{ height: 150 }} />)}
        {loaded && shown.map((s) => <SkillCard key={s.id} skill={s} onOpen={open} onDelete={remove} />)}
      </div>
      {loaded && skills.length === 0 && <div className="empty">No skills yet. Import a git repo or create one.</div>}
      {loaded && skills.length > 0 && shown.length === 0 && <div className="empty">No skill matches the filter.</div>}
      <AnimatePresence>
        {editing !== undefined && (
          <SkillEditor key={editing ? editing.name + readOnly : "new"} skill={editing} readOnly={readOnly} onError={onError}
            onClose={() => setEditing(undefined)} onSaved={() => { setEditing(undefined); load(); }} />
        )}
      </AnimatePresence>
    </div>
  );
}
