import React, { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { api } from "../api.js";

// Button that opens a modal with the epic's active skills; picking one asks the agent to apply it.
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
        title="Ask the active terminal's agent to apply a skill">✨ Apply skill</button>
      {open && createPortal(
        <div className="modal-bg" onClick={() => setOpen(false)}>
          <div className="modal skill-picker" onClick={(e) => e.stopPropagation()}>
            <div className="row" style={{ justifyContent: "space-between" }}>
              <h2 style={{ margin: 0 }}>Apply skill</h2>
              <button className="btn small" onClick={() => setOpen(false)}>✕</button>
            </div>
            <p className="muted">It will be requested from the active terminal's agent.</p>
            {skills && skills.length > 0 && (
              <input className="input" autoFocus type="search" placeholder="Filter…" value={q} onChange={(e) => setQ(e.target.value)} />
            )}
            <div className="skill-picker-list">
              {skills === null && <p className="muted">Loading…</p>}
              {skills && skills.length === 0 && <p className="muted">This epic has no active skills. Assign them in the Details tab.</p>}
              {skills && skills.length > 0 && shown.length === 0 && <p className="muted">No matches.</p>}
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
