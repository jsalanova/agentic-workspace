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

export default function TerminalDock({ terms, activeId, open, height, pageTitle = "Agentic Workspace", onSelect, onClose, onCloseAll, onNew, onToggle, onHeight, onError,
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
    document.title = waiting ? `🔔 (${waiting}) ${pageTitle}` : pageTitle;
    return () => { document.title = pageTitle; };
  }, [waiting, pageTitle]);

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

  const clampHeight = (h) => Math.min(window.innerHeight - 160, Math.max(MIN_H, h));

  const startDrag = (e) => {
    if (dragging.current) return;
    e.preventDefault();
    const pointerId = e.pointerId;
    e.currentTarget?.setPointerCapture?.(pointerId);
    dragging.current = true;
    setIsDragging(true);
    const move = (ev) => {
      if (!dragging.current || ev.pointerId !== pointerId) return;
      onHeight(clampHeight(window.innerHeight - ev.clientY));
    };
    const cleanup = () => {
      dragging.current = false;
      setIsDragging(false);
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", cleanup);
      window.removeEventListener("pointercancel", cleanup);
      window.removeEventListener("blur", cleanup);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", cleanup);
    window.addEventListener("pointercancel", cleanup);
    window.addEventListener("blur", cleanup);
  };

  const onResizeKey = (e) => {
    if (e.key === "ArrowUp") { e.preventDefault(); onHeight(clampHeight(height + 32)); }
    else if (e.key === "ArrowDown") { e.preventDefault(); onHeight(clampHeight(height - 32)); }
    else if (e.key === "Home") { e.preventDefault(); onHeight(clampHeight(window.innerHeight - 160)); }
    else if (e.key === "End") { e.preventDefault(); onHeight(MIN_H); }
  };

  if (!terms.length) return null;

  return (
    <motion.div className="dock" initial={{ y: 40, opacity: 0, height: open ? height : BAR_H }}
      animate={{ y: 0, opacity: 1, height: open ? height : BAR_H }}
      transition={isDragging ? { duration: 0 } : { type: "spring", stiffness: 320, damping: 34 }}>
      {open && (
        <div
          className="dock-resize"
          role="separator"
          aria-orientation="horizontal"
          aria-label="Resize terminal dock"
          aria-valuemin={MIN_H}
          aria-valuemax={Math.max(MIN_H, window.innerHeight - 160)}
          aria-valuenow={Math.round(height)}
          tabIndex={0}
          onPointerDown={startDrag}
          onKeyDown={onResizeKey}
          title="Drag or press Up/Down arrows to resize"
        />
      )}
      <div className="dock-bar">
        <button type="button" className="btn small icon-only" onClick={onToggle} aria-expanded={open}
          title={open ? "Minimize terminals (Ctrl+`)" : "Open terminals (Ctrl+`)"} aria-label={open ? "Minimize terminals" : "Open terminals"}>
          <motion.span style={{ display: "inline-block" }} animate={{ rotate: open ? 0 : 180 }}>⌄</motion.span>
          {!open && waiting > 0 && <span className="dock-badge">{waiting}</span>}
        </button>
        <div className="dock-tabs" role="tablist" aria-label="Open terminals">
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
              <div key={t.id} className={`dock-tab ${t.id === activeId ? "active" : ""} ${isError ? "error-tab" : needsInput ? "attention" : isDone ? "done" : ""}`}>
                <button
                  type="button"
                  role="tab"
                  aria-selected={t.id === activeId}
                  className="dock-tab-btn"
                  title={tip}
                  onClick={() => {
                    onSelect(t.id);
                    if (!open) onToggle();
                    if (isDone) setAct(t.id)(null);
                  }}
                >
                  {isError
                    ? <span className="dock-err-icon" aria-label="disconnected">!</span>
                    : needsInput
                      ? <span className="bell" aria-label="needs input">🔔</span>
                      : isDone
                        ? <span className="dock-done-icon" aria-label="done">✓</span>
                        : <span className={`dot ${act === "working" ? "working" : status[t.id] || "idle"}`} />}
                  <span title={modeOf(t.mode).label} aria-hidden="true">{modeOf(t.mode).icon}</span>
                  <span className="dock-tab-title">{t.title}</span>
                </button>
                <button type="button" className="dock-x" aria-label={`Close ${t.title}`} title="Close and kill session" onClick={() => onClose(t.id)}>×</button>
              </div>
            );
          })}
        </div>
        {active && !active.initiativeId && <SkillMenu taskId={active.taskId} disabled={(status[active.id] || "idle") !== "running" || !open} onPick={applySkill} />}
        {active && !active.initiativeId && <ModeMenu up label="+ Terminal" title="New terminal for the active task" onPick={onNew} />}
        <div className="font-ctl hide-sm" title="Terminal text size (terminals only)">
          <button type="button" className="btn small icon-only" onClick={() => changeFont(-1)} disabled={fontSize <= FONT_MIN} aria-label="Smaller text">A−</button>
          <button type="button" className="font-val" onClick={() => changeFont(0)} title="Reset to default">{fontSize}</button>
          <button type="button" className="btn small icon-only" onClick={() => changeFont(1)} disabled={fontSize >= FONT_MAX} aria-label="Larger text">A+</button>
        </div>
        <button type="button" className="btn small danger hide-sm" onClick={closeAll} title="Kill all terminals">Kill all</button>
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
