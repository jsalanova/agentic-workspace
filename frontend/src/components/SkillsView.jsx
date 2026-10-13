import React, { useEffect, useMemo, useState } from "react";
import { AnimatePresence } from "motion/react";
import { api } from "../api.js";
import SkillEditor from "./SkillEditor.jsx";

function SkillCard({ skill, onOpen, onDelete }) {
  return (
    <div className="skill-card">
      <div className="row">
        <div>
          <h4>{skill.name} <span className="badge">{skill.file_count} refs</span></h4>
          <div className="muted">{skill.description}</div>
          {skill.source && <small className="muted">{skill.source}</small>}
        </div>
        <div className="row">
          <button className="btn small" title="Ver" onClick={() => onOpen(skill, true)}>👁</button>
          <button className="btn small" title="Editar" onClick={() => onOpen(skill, false)}>🛠</button>
          <button className="btn small danger" title="Eliminar" onClick={() => onDelete(skill)}>🗑</button>
        </div>
      </div>
    </div>
  );
}

export default function SkillsView({ version, onError }) {
  const [skills, setSkills] = useState([]);
  const [url, setUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState(undefined); // undefined = cerrado, null = nueva, skill = abrir
  const [readOnly, setReadOnly] = useState(false);
  const [q, setQ] = useState("");
  const [src, setSrc] = useState("");
  const open = (s, ro) => { setReadOnly(ro); setEditing(s); };

  const load = () => api.skills().then(setSkills).catch((e) => onError(e.message));
  useEffect(() => { load(); }, [version]);

  const sources = useMemo(() => [...new Set(skills.map((s) => s.source).filter(Boolean))].sort(), [skills]);
  const shown = useMemo(() => {
    const t = q.trim().toLowerCase();
    return skills.filter((s) =>
      (!t || `${s.name} ${s.description || ""} ${s.source || ""}`.toLowerCase().includes(t)) &&
      (!src || (src === "__manual" ? !s.source : s.source === src)));
  }, [skills, q, src]);

  const importUrl = async (e) => {
    e.preventDefault();
    setBusy(true);
    try { onError(""); await api.importSkills(url.trim()); setUrl(""); load(); } catch (err) { onError(err.message); }
    setBusy(false);
  };

  const remove = async (s) => {
    if (!window.confirm(`¿Eliminar la skill "${s.name}" de la biblioteca?`)) return;
    try { onError(""); await api.deleteSkill(s.name); load(); } catch (err) { onError(err.message); }
  };

  return (
    <div className="page">
      <div className="row" style={{ justifyContent: "space-between" }}>
        <h2 style={{ margin: 0 }}>Skills</h2>
        <button className="btn primary" onClick={() => open(null, false)}>+ Nueva skill</button>
      </div>
      <p className="muted">
        Biblioteca global. Asígnalas a una épica o tarea y actívalas por proyecto; el agente las lee con <code>aw skill</code>.
        Impórtalas desde un repo git (carpetas con <code>SKILL.md</code>) o créalas y edítalas aquí. Reimportar una skill sobrescribe tus ediciones.
      </p>
      <form className="panel" onSubmit={importUrl}>
        <h4>Importar desde git (https)</h4>
        <div className="row">
          <input className="input grow" value={url} onChange={(e) => setUrl(e.target.value)} required
            placeholder="https://github.com/ramziddin/solid-skills" />
          <button className="btn primary" disabled={busy}>{busy ? "Importando…" : "Importar"}</button>
        </div>
      </form>
      {skills.length > 0 && (
        <div className="row filter-bar">
          <input className="input grow" type="search" value={q} onChange={(e) => setQ(e.target.value)}
            placeholder="Filtrar por nombre, descripción u origen…" />
          <select className="input" style={{ width: "auto" }} value={src} onChange={(e) => setSrc(e.target.value)}>
            <option value="">Todos los orígenes</option>
            <option value="__manual">Creadas a mano</option>
            {sources.map((x) => <option key={x} value={x}>{x}</option>)}
          </select>
          <span className="muted">{shown.length} / {skills.length}</span>
        </div>
      )}
      {skills.length === 0 && <p className="muted">Aún no hay skills.</p>}
      {skills.length > 0 && shown.length === 0 && <p className="muted">Ninguna skill coincide con el filtro.</p>}
      {shown.map((s) => <SkillCard key={s.id} skill={s} onOpen={open} onDelete={remove} />)}
      <AnimatePresence>
        {editing !== undefined && (
          <SkillEditor key={editing ? editing.name + readOnly : "new"} skill={editing} readOnly={readOnly} onError={onError}
            onClose={() => setEditing(undefined)} onSaved={() => { setEditing(undefined); load(); }} />
        )}
      </AnimatePresence>
    </div>
  );
}
