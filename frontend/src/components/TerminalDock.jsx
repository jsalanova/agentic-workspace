import React, { useEffect, useRef, useState } from "react";
import { motion } from "motion/react";
import SkillMenu from "./SkillMenu.jsx";
import ModeMenu from "./ModeMenu.jsx";
import TerminalView, { BRIDGE_HTTP } from "./TerminalView.jsx";
import { modeOf } from "../modes.js";

const MIN_H = 160;
const BAR_H = 47;

export default function TerminalDock({ terms, activeId, open, height, onSelect, onClose, onCloseAll, onNew, onToggle, onHeight }) {
  const [status, setStatus] = useState({}); // id -> idle | connecting | running
  const senders = useRef({});
  const dragging = useRef(false);
  const [isDragging, setIsDragging] = useState(false);
  const running = Object.values(status).filter((s) => s !== "idle").length;

  useEffect(() => {
    if (!running) return;
    const warn = (e) => { e.preventDefault(); e.returnValue = ""; };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [running]);

  const setOne = (id) => (s) => setStatus((prev) => ({ ...prev, [id]: s }));

  const active = terms.find((t) => t.id === activeId);
  const applySkill = (name) => {
    const ok = senders.current[activeId]?.(`Aplica la skill ${name}: léela con \`aw skill ${name}\` y síguela para esta tarea.`);
    if (!ok) window.alert("La terminal activa no tiene una sesión en ejecución.");
  };

  const close = (t) => {
    if (status[t.id] && status[t.id] !== "idle" && !window.confirm(`La sesión «${t.title}» sigue en ejecución. ¿Matarla?`)) return;
    setStatus((prev) => { const n = { ...prev }; delete n[t.id]; return n; });
    onClose(t.id);
  };

  const closeAll = async () => {
    if (!window.confirm(`¿Matar las ${terms.length} terminales (y cualquier proceso huérfano del puente)?`)) return;
    onCloseAll();
    setStatus({});
    try { await fetch(`${BRIDGE_HTTP}/sessions`, { method: "DELETE" }); } catch { /* puente apagado */ }
  };

  const startDrag = (e) => {
    e.preventDefault();
    dragging.current = true;
    setIsDragging(true);
    const move = (ev) => {
      if (!dragging.current) return;
      onHeight(Math.min(window.innerHeight - 160, Math.max(MIN_H, window.innerHeight - ev.clientY)));
    };
    const up = () => { dragging.current = false; setIsDragging(false); window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", up); };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };

  if (!terms.length) return null;

  return (
    <motion.div className="dock" initial={{ y: 40, opacity: 0, height: open ? height : BAR_H }}
      animate={{ y: 0, opacity: 1, height: open ? height : BAR_H }}
      transition={isDragging ? { duration: 0 } : { type: "spring", stiffness: 320, damping: 34 }}>
      {open && <div className="dock-resize" onPointerDown={startDrag} title="Arrastra para cambiar el alto" />}
      <div className="dock-bar">
        <button className="btn small icon-only" onClick={onToggle} title={open ? "Minimizar" : "Abrir terminales"}>
          <motion.span style={{ display: "inline-block" }} animate={{ rotate: open ? 0 : 180 }}>⌄</motion.span>
        </button>
        <div className="dock-tabs">
          {terms.map((t) => (
            <div key={t.id} className={`dock-tab ${t.id === activeId ? "active" : ""}`}
              onClick={() => { onSelect(t.id); if (!open) onToggle(); }}>
              <span className={`dot ${status[t.id] || "idle"}`} />
              <span title={modeOf(t.mode).label}>{modeOf(t.mode).icon}</span>
              <span className="dock-tab-title">{t.title}</span>
              <button className="dock-x" title="Cerrar y matar sesión" onClick={(e) => { e.stopPropagation(); close(t); }}>×</button>
            </div>
          ))}
        </div>
        {active && <SkillMenu epicId={active.epicId} disabled={(status[active.id] || "idle") !== "running" || !open} onPick={applySkill} />}
        <ModeMenu up label="+ Terminal" title="Nueva terminal para la épica activa" onPick={onNew} />
        <button className="btn small danger" onClick={closeAll} title="Matar todas las terminales">Matar todas</button>
      </div>
      <div className="dock-body">
        {terms.map((t) => (
          <TerminalView key={t.id} epicId={t.epicId} mode={t.mode} visible={t.id === activeId} active={open} onStatus={setOne(t.id)}
            registerSend={(fn) => { senders.current[t.id] = fn; }} />
        ))}
      </div>
    </motion.div>
  );
}
