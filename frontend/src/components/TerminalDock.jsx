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

export default function TerminalDock({ terms, activeId, open, height, onSelect, onClose, onCloseAll, onNew, onToggle, onHeight, onError,
  status, setStatus, activity, setActivity }) {
  const [fontSize, setFontSize] = useState(() => Math.min(FONT_MAX, Math.max(FONT_MIN, Number(localStorage.getItem("termFont")) || FONT_DEFAULT)));
  const senders = useRef({});
  const dragging = useRef(false);
  const [isDragging, setIsDragging] = useState(false);

  const setOne = (id) => (s) => setStatus((prev) => ({ ...prev, [id]: s }));
  const setAct = (id) => (a) => setActivity((prev) => {
    if (!a) { const { [id]: _gone, ...rest } = prev; return rest; }
    return { ...prev, [id]: a };
  });
  const isNeedsInput = (a) => a === "needs_input" || a === "waiting";
  const waiting = terms.filter((t) => isNeedsInput(activity[t.id])).length;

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

  const closeAll = async () => {
    if (!(await dialog.confirm(`Kill all ${terms.length} terminals (and any orphaned bridge processes)?`, { danger: true, confirmText: "Kill all" }))) return;
    try {
      const res = await fetch(`${BRIDGE_HTTP}/sessions`, { method: "DELETE" });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
    } catch (e) {
      onError?.(`Could not reach host terminal bridge to stop all sessions (${e?.message || "bridge unreachable"}). Terminals were kept open so running agents are not hidden.`);
      return;
    }
    onCloseAll();
    setStatus({});
    setActivity({});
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
          {terms.map((t) => {
            const act = activity[t.id];
            const needsInput = isNeedsInput(act);
            const isDone = act === "done";
            const isError = act === "error";
            const tip = isError
              ? "Disconnected — click to retry"
              : needsInput
                ? "Needs your input"
                : act === "working"
                  ? "Working…"
                  : isDone
                    ? "Finished — ready for next prompt"
                    : undefined;
            return (
              <div key={t.id} className={`dock-tab ${t.id === activeId ? "active" : ""} ${isError ? "error-tab" : needsInput ? "attention" : isDone ? "done" : ""}`}
                title={tip}
                onClick={() => {
                  onSelect(t.id);
                  if (!open) onToggle();
                  if (isDone) setAct(t.id)(null);
                }}>
                {isError
                  ? <span className="dock-err-icon" aria-label="disconnected">!</span>
                  : needsInput
                    ? <span className="bell" aria-label="needs input">🔔</span>
                    : isDone
                      ? <span className="dock-done-icon" aria-label="done">✓</span>
                      : <span className={`dot ${act === "working" ? "working" : status[t.id] || "idle"}`} />}
                <span title={modeOf(t.mode).label}>{modeOf(t.mode).icon}</span>
                <span className="dock-tab-title">{t.title}</span>
                <button className="dock-x" title="Close and kill session" onClick={(e) => { e.stopPropagation(); onClose(t.id); }}>×</button>
              </div>
            );
          })}
        </div>
        {active && !active.initiativeId && <SkillMenu taskId={active.taskId} disabled={(status[active.id] || "idle") !== "running" || !open} onPick={applySkill} />}
        {active && !active.initiativeId && <ModeMenu up label="+ Terminal" title="New terminal for the active task" onPick={onNew} />}
        <div className="font-ctl" title="Terminal text size (terminals only)">
          <button className="btn small icon-only" onClick={() => changeFont(-1)} disabled={fontSize <= FONT_MIN} aria-label="Smaller text">A−</button>
          <button className="font-val" onClick={() => changeFont(0)} title="Reset to default">{fontSize}</button>
          <button className="btn small icon-only" onClick={() => changeFont(1)} disabled={fontSize >= FONT_MAX} aria-label="Larger text">A+</button>
        </div>
        <button className="btn small danger" onClick={closeAll} title="Kill all terminals">Kill all</button>
      </div>
      <div className="dock-body">
        {terms.map((t) => (
          <TerminalView key={t.id} sessionKey={t.id} initialCli={t.cli} resume={t.resume} reopen={t.reopen} title={t.title} taskId={t.taskId} initiativeId={t.initiativeId} mode={t.mode} focus={t.focus} visible={t.id === activeId} active={open} fontSize={fontSize} onStatus={setOne(t.id)} onActivity={setAct(t.id)}
            registerSend={(fn) => { senders.current[t.id] = fn; }} />
        ))}
      </div>
    </motion.div>
  );
}
