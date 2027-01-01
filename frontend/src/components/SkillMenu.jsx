import React, { useCallback, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { api } from "../api.js";
import useFocusTrap from "../useFocusTrap.js";

// Button that opens a modal with the task's active skills; picking one asks the agent to apply it.
export default function SkillMenu({ taskId, disabled, onPick }) {
  const [open, setOpen] = useState(false);
  const [skills, setSkills] = useState(null);
  const [loadError, setLoadError] = useState("");
  const [q, setQ] = useState("");
  const modalRef = useRef(null);

  const loadSkills = useCallback(() => {
    setSkills(null);
    setLoadError("");
    api.taskSkills(taskId)
      .then((d) => setSkills(d.effective || []))
      .catch((e) => setLoadError(e?.message || "Could not load task skills."));
  }, [taskId]);

  const show = () => {
    setQ("");
    setOpen(true);
    loadSkills();
  };

  const close = useCallback(() => setOpen(false), []);
  useFocusTrap(modalRef, open, close);

  const t = q.trim().toLowerCase();
  const shown = (skills || []).filter((s) => !t || `${s.name} ${s.description}`.toLowerCase().includes(t));

  return (
    <>
      <button type="button" className="btn small" disabled={disabled} onClick={show}
        title="Ask the active terminal's agent to apply a skill">Apply skill</button>
      {open && createPortal(
        <div className="modal-bg" onClick={close}>
          <div ref={modalRef} className="modal skill-picker" role="dialog" aria-modal="true" aria-labelledby="skill-picker-title" tabIndex={-1} onClick={(e) => e.stopPropagation()}>
            <div className="row" style={{ justifyContent: "space-between" }}>
              <h2 id="skill-picker-title" style={{ margin: 0 }}>Apply skill</h2>
              <button type="button" className="icon-btn" aria-label="Close" onClick={close}>×</button>
            </div>
            <p className="muted">It will be requested from the active terminal&apos;s agent.</p>
            {loadError && (
              <div className="error modal-error" role="alert">
                <span>{loadError}</span>
                <button type="button" className="btn small" onClick={loadSkills}>Retry</button>
              </div>
            )}
            {skills && skills.length > 0 && (
              <input className="input" autoFocus type="search" placeholder="Filter skills…" value={q} onChange={(e) => setQ(e.target.value)} />
            )}
            <div className="skill-picker-list">
              {skills === null && !loadError && <p className="muted">Loading…</p>}
              {skills && skills.length === 0 && <p className="muted">This task has no active skills. Assign them in Settings → Details.</p>}
              {skills && skills.length > 0 && shown.length === 0 && <p className="muted">No matches.</p>}
              {shown.map((s) => (
                <button key={s.id} type="button" className="mode-item" onClick={() => { close(); onPick(s.name); }}>
                  <span><b>{s.name}</b><small>{s.description}</small></span>
                </button>
              ))}
            </div>
          </div>
        </div>, document.body)}
    </>
  );
}
