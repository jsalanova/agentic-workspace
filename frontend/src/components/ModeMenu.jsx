import React, { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { MODES } from "../modes.js";

// Button with a mode dropdown. The menu is rendered in a portal so it isn't clipped inside the dock.
export default function ModeMenu({ label, title, className = "btn small", up = false, onPick }) {
  const btn = useRef(null);
  const [pos, setPos] = useState(null);

  useEffect(() => {
    if (!pos) return;
    const close = () => setPos(null);
    window.addEventListener("pointerdown", close);
    window.addEventListener("resize", close);
    return () => { window.removeEventListener("pointerdown", close); window.removeEventListener("resize", close); };
  }, [pos]);

  const toggle = () => {
    if (pos) return setPos(null);
    const r = btn.current.getBoundingClientRect();
    setPos(up ? { bottom: window.innerHeight - r.top + 6, right: window.innerWidth - r.right }
              : { top: r.bottom + 6, right: window.innerWidth - r.right });
  };

  return (
    <>
      <button ref={btn} className={className} title={title} onClick={toggle}
        onPointerDown={(e) => e.stopPropagation()}>{label} ▾</button>
      {pos && createPortal(
        <div className="mode-menu" style={pos} onPointerDown={(e) => e.stopPropagation()}>
          {MODES.filter((m) => !m.hidden).map((m) => (
            <button key={m.id} className="mode-item" onClick={() => { setPos(null); onPick(m.id); }}>
              <span className="mode-icon">{m.icon}</span>
              <span><b>{m.label}</b><small>{m.hint}</small></span>
            </button>
          ))}
        </div>, document.body)}
    </>
  );
}
