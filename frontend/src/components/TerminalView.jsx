import React, { useEffect, useRef, useState } from "react";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import "@xterm/xterm/css/xterm.css";

export const BRIDGE_HTTP = `http://${window.location.hostname}:8765`;
const BRIDGE_WS = `ws://${window.location.hostname}:8765`;

const css = (v) => getComputedStyle(document.documentElement).getPropertyValue(v).trim();
const themeColors = () => ({
  background: css("--base") || "#191724",
  foreground: css("--text") || "#e0def4",
  cursor: css("--text") || "#e0def4",
  selectionBackground: css("--hl-med") || "#403d52",
});

// One panel = one tmux session on the host. Closing the WebSocket only disconnects; killing it is explicit (Stop / close tab).
export default function TerminalView({ sessionKey, resume = false, epicId, mode = "executor", focus = "", visible, active = true, onStatus, registerSend }) {
  const host = useRef(null);
  const term = useRef(null);
  const fit = useRef(null);
  const socket = useRef(null);
  const cliRef = useRef(localStorage.getItem("cli") || "copilot");
  const [cli, setCli] = useState(cliRef.current);
  const [status, setStatus] = useState("idle");
  const [started, setStarted] = useState(false);

  const updateStatus = (s) => { setStatus(s); onStatus?.(s); };

  const connect = (resuming = false) => {
    socket.current?.close();
    const t = term.current;
    t.reset();
    fit.current.fit();
    updateStatus("connecting");
    setStarted(true);
    const ws = new WebSocket(`${BRIDGE_WS}/ws/terminal?epic=${epicId}&mode=${mode}&session=${sessionKey}${focus ? `&focus=${encodeURIComponent(focus)}` : ""}${resuming ? "&resume=1" : ""}&cli=${cliRef.current}&cols=${t.cols}&rows=${t.rows}`);
    socket.current = ws;
    ws.onopen = () => { updateStatus("running"); t.focus(); };
    ws.onmessage = (e) => t.write(e.data);
    ws.onclose = () => { if (socket.current === ws) updateStatus("idle"); };
    ws.onerror = () => {
      t.write("\r\n\x1b[31mCannot connect to the terminal bridge on your Mac.\x1b[0m\r\n" +
        "Start it with: \x1b[1m./host/run.sh\x1b[0m\r\n");
      updateStatus("idle");
    };
  };

  useEffect(() => {
    const t = new Terminal({
      fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace",
      fontSize: 13, cursorBlink: true, theme: themeColors(),
    });
    const f = new FitAddon();
    t.loadAddon(f);
    t.open(host.current);
    term.current = t; fit.current = f;
    const ro = new ResizeObserver(() => {
      if (!host.current || !host.current.offsetParent) return;
      f.fit();
      const ws = socket.current;
      if (ws && ws.readyState === 1) ws.send(JSON.stringify({ type: "resize", cols: t.cols, rows: t.rows }));
    });
    ro.observe(host.current);
    const sub = t.onData((data) => {
      const ws = socket.current;
      if (ws && ws.readyState === 1) ws.send(JSON.stringify({ type: "input", data }));
    });
    const mo = new MutationObserver(() => { t.options.theme = themeColors(); });
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    const timer = setTimeout(() => connect(resume), 50); // the timeout avoids a double start under StrictMode
    return () => {
      clearTimeout(timer); ro.disconnect(); mo.disconnect(); sub.dispose();
      const ws = socket.current; socket.current = null; ws?.close();
      t.dispose();
    };
  }, []);

  useEffect(() => {
    if (visible && fit.current) requestAnimationFrame(() => { fit.current.fit(); if (active) term.current.focus(); });
  }, [visible, active]);

  useEffect(() => {
    // Writes text into the pty as if the user typed it, then submits it with Enter.
    registerSend?.((text) => {
      const ws = socket.current;
      if (!ws || ws.readyState !== 1) return false;
      ws.send(JSON.stringify({ type: "input", data: text }));
      setTimeout(() => ws.readyState === 1 && ws.send(JSON.stringify({ type: "input", data: "\r" })), 200);
      term.current?.focus();
      return true;
    });
  }, []);

  const stop = async () => {
    try { await fetch(`${BRIDGE_HTTP}/sessions/${sessionKey}`, { method: "DELETE" }); } catch { /* bridge is down */ }
    socket.current?.close();
    updateStatus("idle");
  };
  const label = { running: "● running", connecting: "connecting…", idle: "no session" }[status];

  return (
    <div className="terminal-wrap" style={{ display: visible ? "flex" : "none" }}>
      <div className="terminal-bar">
        <select className="input" value={cli} disabled={status !== "idle"}
          onChange={(e) => { setCli(e.target.value); cliRef.current = e.target.value; localStorage.setItem("cli", e.target.value); }}>
          <option value="copilot">Copilot CLI</option>
          <option value="claude">Claude CLI</option>
          <option value="shell">Shell</option>
        </select>
        {status === "idle"
          ? <button className="btn primary small" onClick={() => connect(false)}>{started ? "Restart" : "Start"}</button>
          : <button className="btn danger small" onClick={stop}>Stop</button>}
        <span className="desc">{label}</span>
      </div>
      <div className="terminal-host"><div className="terminal-inner" ref={host} /></div>
    </div>
  );
}
