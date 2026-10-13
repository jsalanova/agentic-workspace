import React, { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { api } from "../api.js";

// Botón que abre un modal con las skills activas de la épica; al elegir una, se la pide al agente.
export default function SkillMenu({ epicId, disabled, onPick }) {
  const [open, setOpen] = useState(false);
  const [skills, setSkills] = useState(null);
  const [q, setQ] = useState("");

  const show = () => {
    setQ("");
    setSkills(null);
    setOpen(true);
    api.epicSkills(epicId).then((d) => setSkills(d.effective)).catch(() => setSkills([]));
  };

  useEffect(() => {
    if (!open) return;
    const onKey = (e) => e.key === "Escape" && setOpen(false);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  const t = q.trim().toLowerCase();
  const shown = (skills || []).filter((s) => !t || `${s.name} ${s.description}`.toLowerCase().includes(t));

  return (
    <>
      <button className="btn small" disabled={disabled} onClick={show}
        title="Pedir al agente de la terminal activa que aplique una skill">✨ Aplicar skill</button>
      {open && createPortal(
        <div className="modal-bg" onClick={() => setOpen(false)}>
          <div className="modal skill-picker" onClick={(e) => e.stopPropagation()}>
            <div className="row" style={{ justifyContent: "space-between" }}>
              <h2 style={{ margin: 0 }}>Aplicar skill</h2>
              <button className="btn small" onClick={() => setOpen(false)}>✕</button>
            </div>
            <p className="muted">Se la pedirá al agente de la terminal activa.</p>
            {skills && skills.length > 0 && (
              <input className="input" autoFocus type="search" placeholder="Filtrar…" value={q} onChange={(e) => setQ(e.target.value)} />
            )}
            <div className="skill-picker-list">
              {skills === null && <p className="muted">Cargando…</p>}
              {skills && skills.length === 0 && <p className="muted">Esta épica no tiene skills activas. Asígnalas en la pestaña Detalles.</p>}
              {skills && skills.length > 0 && shown.length === 0 && <p className="muted">Ninguna coincide.</p>}
              {shown.map((s) => (
                <button key={s.id} className="mode-item" onClick={() => { setOpen(false); onPick(s.name); }}>
                  <span><b>{s.name}</b><small>{s.description}</small></span>
                </button>
              ))}
            </div>
          </div>
        </div>, document.body)}
    </>
  );
}
