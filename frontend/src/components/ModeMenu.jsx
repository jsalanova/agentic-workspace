import React, { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { MODES } from "../modes.js";
import { BRIDGE_HTTP } from "./TerminalView.jsx";

const ALL_CLIS = [
  { id: "copilot", short: "Copilot", label: "Copilot CLI" },
  { id: "agy", short: "agy", label: "Antigravity CLI (agy)" },
  { id: "claude", short: "Claude", label: "Claude CLI" },
];

// Button with a mode dropdown and quick CLI switcher. Rendered in a portal so it isn't clipped inside the dock.
export default function ModeMenu({ label, title, className = "btn small", up = false, onPick }) {
  const btn = useRef(null);
  const [pos, setPos] = useState(null);
  const [cli, setCli] = useState(() => localStorage.getItem("cli") || "copilot");
  const [installed, setInstalled] = useState(null);

  const refreshHealth = () => {
    fetch(`${BRIDGE_HTTP}/health`).then((r) => r.json()).then((h) => {
      if (!h?.clis) return;
      setInstalled(h.clis);
      if (!localStorage.getItem("cli") && !h.clis[cli]) {
        const first = ALL_CLIS.find((c) => h.clis[c.id]);
        if (first) setCli(first.id);
      }
    }).catch(() => {});
  };

  useEffect(() => {
    refreshHealth();
    const onCli = (e) => { if (e.detail) setCli(e.detail); };
    window.addEventListener("aw:cli-changed", onCli);
    return () => window.removeEventListener("aw:cli-changed", onCli);
  }, []);

  useEffect(() => {
    if (!pos) return;
    const close = () => setPos(null);
    window.addEventListener("pointerdown", close);
    window.addEventListener("resize", close);
    return () => { window.removeEventListener("pointerdown", close); window.removeEventListener("resize", close); };
  }, [pos]);

  const toggle = () => {
    if (pos) return setPos(null);
    refreshHealth();
    const r = btn.current.getBoundingClientRect();
    setPos(up ? { bottom: window.innerHeight - r.top + 6, right: window.innerWidth - r.right }
              : { top: r.bottom + 6, right: window.innerWidth - r.right });
  };

  const selectCli = (id) => {
    setCli(id);
    localStorage.setItem("cli", id);
    window.dispatchEvent(new CustomEvent("aw:cli-changed", { detail: id }));
  };

  // Show installed CLIs (and keep the currently selected one visible even if unavailable).
  const visibleClis = installed
    ? ALL_CLIS.filter((c) => installed[c.id] || c.id === cli)
    : ALL_CLIS;
  const current = ALL_CLIS.find((c) => c.id === cli);

  return (
    <>
      <button ref={btn} className={className} title={title} onClick={toggle}
        onPointerDown={(e) => e.stopPropagation()}>
        {label}
        {current && <span className="mode-cli-pill">{current.short}</span>}
        {" ▾"}
      </button>
      {pos && createPortal(
        <div className="mode-menu" style={pos} onPointerDown={(e) => e.stopPropagation()}>
          <div className="mode-cli-bar">
            <span className="muted">CLI</span>
            <div className="mode-cli-seg">
              {visibleClis.map((c) => {
                const missing = installed && !installed[c.id];
                return (
                  <button key={c.id} type="button"
                    className={`mode-cli-btn ${cli === c.id ? "active" : ""} ${missing ? "missing" : ""}`}
                    title={missing ? `${c.label} (not found in host PATH)` : c.label}
                    onClick={() => selectCli(c.id)}>
                    <span className={`status-dot ${missing ? "off" : "ok"}`} />
                    {c.short}
                  </button>
                );
              })}
            </div>
          </div>
          {MODES.filter((m) => !m.hidden).map((m) => (
            <button key={m.id} className="mode-item" onClick={() => { setPos(null); onPick(m.id, cli); }}>
              <span className="mode-icon">{m.icon}</span>
              <span><b>{m.label}</b><small>{m.hint}</small></span>
            </button>
          ))}
        </div>, document.body)}
    </>
  );
}
