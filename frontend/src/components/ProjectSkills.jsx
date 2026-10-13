import React, { useEffect, useState } from "react";
import { api } from "../api.js";

export default function ProjectSkills({ projectId, version, onError }) {
  const [rows, setRows] = useState([]);
  const load = () => api.projectSkills(projectId).then(setRows).catch((e) => onError(e.message));
  useEffect(() => { load(); }, [projectId, version]);

  const toggle = async (r) => {
    try { onError(""); await api.setProjectSkill(projectId, r.skill.id, !r.enabled); load(); } catch (e) { onError(e.message); }
  };

  return (
    <div className="page">
      <p className="muted">Activa o desactiva skills para este proyecto. Las desactivadas no llegan a ningún agente de sus épicas.</p>
      {rows.length === 0 && <p className="muted">La biblioteca está vacía: impórtalas en <a href="#/skills">Skills</a>.</p>}
      {rows.map((r) => (
        <div key={r.skill.id} className="skill-card">
          <div className="row">
            <div>
              <h4>{r.skill.name}</h4>
              <div className="muted">{r.skill.description}</div>
            </div>
            <button className={`btn small ${r.enabled ? "good" : ""}`} onClick={() => toggle(r)}>
              {r.enabled ? "Activa" : "Desactivada"}
            </button>
          </div>
        </div>
      ))}
    </div>
  );
}
