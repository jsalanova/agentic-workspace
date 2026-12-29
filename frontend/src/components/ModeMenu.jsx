import React, { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { api } from "../api.js";
import { MODES } from "../modes.js";
import { BRIDGE_HTTP } from "./TerminalView.jsx";
import { CLI_LABELS, budgetAlert, providerUsagePct } from "../budget.js";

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
  const [explicitCli, setExplicitCli] = useState(false);
  const [installed, setInstalled] = useState(null);
  const [routing, setRouting] = useState(null);
  const [alert, setAlert] = useState(null);

  const refreshHealth = () => {
    Promise.all([
      fetch(`${BRIDGE_HTTP}/health`).then((r) => r.json()).catch(() => null),
      api.routing().catch(() => null),
      api.usage().catch(() => null),
      fetch(`${BRIDGE_HTTP}/accounts`).then((r) => r.json()).catch(() => ({})),
    ]).then(([h, r, u, acc]) => {
      if (h?.clis) {
        setInstalled(h.clis);
        if (!localStorage.getItem("cli") && !h.clis[cli]) {
          const first = ALL_CLIS.find((c) => h.clis[c.id]);
          if (first) setCli(first.id);
        }
      }
      if (r) setRouting(r);
      if (u) {
        const curCli = localStorage.getItem("cli") || cli;
        setAlert(budgetAlert(curCli, providerUsagePct(u, acc?.active), r?.budget_warn_pct ?? 80, h?.clis || null));
      }
    });
  };

  useEffect(() => {
    refreshHealth();
    const onCli = (e) => { if (e.detail) { setCli(e.detail); setExplicitCli(false); } };
    const onRoute = (e) => { if (e.detail) setRouting(e.detail); };
    window.addEventListener("aw:cli-changed", onCli);
    window.addEventListener("aw:routing-changed", onRoute);
    return () => {
      window.removeEventListener("aw:cli-changed", onCli);
      window.removeEventListener("aw:routing-changed", onRoute);
    };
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
    setExplicitCli(true);
    localStorage.setItem("cli", id);
    window.dispatchEvent(new CustomEvent("aw:cli-changed", { detail: id }));
    setAlert((a) => (a && a.cli !== id ? null : a));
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
          {alert && alert.cli === cli && (
            <div className="mode-budget-warn">
              <span>⚠ {CLI_LABELS[alert.cli]} at {alert.pct}%</span>
              {alert.recommended && (
                <button type="button" className="btn small" onClick={() => selectCli(alert.recommended)}>
                  Use {ALL_CLIS.find((c) => c.id === alert.recommended)?.short || alert.recommended}
                </button>
              )}
            </div>
          )}
          {MODES.filter((m) => !m.hidden).map((m) => {
            const routed = !explicitCli && routing?.modes?.[m.id];
            const effectiveCli = routed || cli;
            const routedShort = routed ? (ALL_CLIS.find((c) => c.id === routed)?.short || routed) : null;
            return (
              <button key={m.id} className="mode-item" onClick={() => { setPos(null); onPick(m.id, effectiveCli); }}>
                <span className="mode-icon">{m.icon}</span>
                <span style={{ flex: 1, minWidth: 0 }}>
                  <b>
                    {m.label}
                    {routedShort && <span className="mode-route-tag">→ {routedShort}</span>}
                  </b>
                  <small>{m.hint}</small>
                </span>
              </button>
            );
          })}
        </div>, document.body)}
    </>
  );
}
