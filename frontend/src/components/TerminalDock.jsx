import React, { useEffect, useRef, useState } from "react";
import { motion } from "motion/react";
import SkillMenu from "./SkillMenu.jsx";
import ModeMenu from "./ModeMenu.jsx";
import TerminalView, { BRIDGE_HTTP } from "./TerminalView.jsx";
import { modeOf } from "../modes.js";
import { dialog } from "./Dialog.jsx";

const MIN_H = 160;
const BAR_H = 47;
const FONT_MIN = 9, FONT_MAX = 24, FONT_DEFAULT = 13;
const BASE_TITLE = document.title;

export default function TerminalDock({ terms, activeId, open, height, onSelect, onClose, onCloseAll, onNew, onToggle, onHeight }) {
  const [status, setStatus] = useState({}); // id -> idle | connecting | running
  const [activity, setActivity] = useState({}); // id -> "working" | "waiting"
  const [fontSize, setFontSize] = useState(() => Math.min(FONT_MAX, Math.max(FONT_MIN, Number(localStorage.getItem("termFont")) || FONT_DEFAULT)));
  const senders = useRef({});
  const dragging = useRef(false);
  const [isDragging, setIsDragging] = useState(false);

  const setOne = (id) => (s) => setStatus((prev) => ({ ...prev, [id]: s }));
  const setAct = (id) => (a) => setActivity((prev) => {
    if (!a) { const { [id]: _gone, ...rest } = prev; return rest; }
    return { ...prev, [id]: a };
  });
  const waiting = terms.filter((t) => activity[t.id] === "waiting").length;

  useEffect(() => {
    document.title = waiting ? `🔔 (${waiting}) ${BASE_TITLE}` : BASE_TITLE;
    return () => { document.title = BASE_TITLE; };
  }, [waiting]);

  const changeFont = (delta) => {
    const next = delta === 0 ? FONT_DEFAULT : Math.min(FONT_MAX, Math.max(FONT_MIN, fontSize + delta));
    setFontSize(next);
    localStorage.setItem("termFont", String(next));
  };

  const active = terms.find((t) => t.id === activeId);
  const applySkill = (name) => {
    const ok = senders.current[activeId]?.(`Apply skill ${name}: read it with \`aw skill ${name}\` and follow it for this subtask.`);
    if (!ok) dialog.alert("The active terminal has no running session.", { title: "No session" });
  };

  const close = async (t) => {
    if (status[t.id] && status[t.id] !== "idle" && !(await dialog.confirm(`Session "${t.title}" is still running. Kill it?`, { danger: true, confirmText: "Kill session" }))) return;
    try { await fetch(`${BRIDGE_HTTP}/sessions/${t.id}`, { method: "DELETE" }); } catch { /* bridge is down */ }
    setStatus((prev) => { const n = { ...prev }; delete n[t.id]; return n; });
    setAct(t.id)(null);
    onClose(t.id);
  };

  const closeAll = async () => {
    if (!(await dialog.confirm(`Kill all ${terms.length} terminals (and any orphaned bridge processes)?`, { danger: true, confirmText: "Kill all" }))) return;
    onCloseAll();
    setStatus({});
    setActivity({});
    try { await fetch(`${BRIDGE_HTTP}/sessions`, { method: "DELETE" }); } catch { /* bridge is down */ }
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
      {open && <div className="dock-resize" onPointerDown={startDrag} title="Drag to resize" />}
      <div className="dock-bar">
        <button className="btn small icon-only" onClick={onToggle} title={open ? "Minimize" : "Open terminals"}>
          <motion.span style={{ display: "inline-block" }} animate={{ rotate: open ? 0 : 180 }}>⌄</motion.span>
          {!open && waiting > 0 && <span className="dock-badge">{waiting}</span>}
        </button>
        <div className="dock-tabs">
          {terms.map((t) => (
            <div key={t.id} className={`dock-tab ${t.id === activeId ? "active" : ""} ${activity[t.id] === "waiting" ? "attention" : ""}`}
              title={activity[t.id] === "waiting" ? "Stopped: waiting for you" : activity[t.id] === "working" ? "Working…" : undefined}
              onClick={() => { onSelect(t.id); if (!open) onToggle(); }}>
              {activity[t.id] === "waiting"
                ? <span className="bell" aria-label="waiting for input">🔔</span>
                : <span className={`dot ${activity[t.id] === "working" ? "working" : status[t.id] || "idle"}`} />}
              <span title={modeOf(t.mode).label}>{modeOf(t.mode).icon}</span>
              <span className="dock-tab-title">{t.title}</span>
              <button className="dock-x" title="Close and kill session" onClick={(e) => { e.stopPropagation(); close(t); }}>×</button>
            </div>
          ))}
        </div>
        {active && !active.initiativeId && <SkillMenu taskId={active.taskId} disabled={(status[active.id] || "idle") !== "running" || !open} onPick={applySkill} />}
        <ModeMenu up label="+ Terminal" title="New terminal for the active task" onPick={onNew} />
        <div className="font-ctl" title="Terminal text size (terminals only)">
          <button className="btn small icon-only" onClick={() => changeFont(-1)} disabled={fontSize <= FONT_MIN} aria-label="Smaller text">A−</button>
          <button className="font-val" onClick={() => changeFont(0)} title="Reset to default">{fontSize}</button>
          <button className="btn small icon-only" onClick={() => changeFont(1)} disabled={fontSize >= FONT_MAX} aria-label="Larger text">A+</button>
        </div>
        <button className="btn small danger" onClick={closeAll} title="Kill all terminals">Kill all</button>
      </div>
      <div className="dock-body">
        {terms.map((t) => (
          <TerminalView key={t.id} sessionKey={t.id} resume={t.resume} reopen={t.reopen} title={t.title} taskId={t.taskId} initiativeId={t.initiativeId} mode={t.mode} focus={t.focus} visible={t.id === activeId} active={open} fontSize={fontSize} onStatus={setOne(t.id)} onActivity={setAct(t.id)}
            registerSend={(fn) => { senders.current[t.id] = fn; }} />
        ))}
      </div>
    </motion.div>
  );
}
