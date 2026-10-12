import React, { useEffect, useRef, useState } from "react";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import "@xterm/xterm/css/xterm.css";

const BRIDGE = `ws://${window.location.hostname}:8765`;

const css = (v) => getComputedStyle(document.documentElement).getPropertyValue(v).trim();
const themeColors = () => ({
  background: css("--base") || "#191724",
  foreground: css("--text") || "#e0def4",
  cursor: css("--text") || "#e0def4",
  selectionBackground: css("--hl-med") || "#403d52",
});

export default function TerminalView({ epicId, visible }) {
  const host = useRef(null);
  const term = useRef(null);
  const fit = useRef(null);
  const socket = useRef(null);
  const [cli, setCli] = useState(localStorage.getItem("cli") || "copilot");
  const [status, setStatus] = useState("idle");
  const [session, setSession] = useState(0);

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
      if (!host.current.offsetParent) return;
      f.fit();
      const ws = socket.current;
      if (ws && ws.readyState === 1) ws.send(JSON.stringify({ type: "resize", cols: t.cols, rows: t.rows }));
    });
    ro.observe(host.current);
    const sub = t.onData((data) => {
      const ws = socket.current;
      if (ws && ws.readyState === 1) ws.send(JSON.stringify({ type: "input", data }));
    });
    return () => { ro.disconnect(); sub.dispose(); socket.current?.close(); t.dispose(); };
  }, []);

  useEffect(() => {
    const mo = new MutationObserver(() => {
      if (term.current) term.current.options.theme = themeColors();
    });
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    return () => mo.disconnect();
  }, []);

  useEffect(() => {
    if (visible && fit.current) requestAnimationFrame(() => fit.current.fit());
  }, [visible]);

  const connect = () => {
    socket.current?.close();
    const t = term.current;
    t.reset();
    fit.current.fit();
    setStatus("connecting");
    const ws = new WebSocket(`${BRIDGE}/ws/terminal?epic=${epicId}&cli=${cli}&cols=${t.cols}&rows=${t.rows}`);
    socket.current = ws;
    ws.onopen = () => { setStatus("running"); t.focus(); };
    ws.onmessage = (e) => t.write(e.data);
    ws.onclose = () => { if (socket.current === ws) setStatus("idle"); };
    ws.onerror = () => {
      t.write("\r\n\x1b[31mNo puedo conectar con el puente de terminal en tu Mac.\x1b[0m\r\n" +
        "Arráncalo con: \x1b[1m./host/run.sh\x1b[0m\r\n");
      setStatus("idle");
    };
    setSession((s) => s + 1);
  };

  const stop = () => { socket.current?.close(); setStatus("idle"); };

  return (
    <div className="terminal-wrap" style={{ display: visible ? "flex" : "none" }}>
      <div className="terminal-bar">
        <select className="input" value={cli} disabled={status !== "idle"}
          onChange={(e) => { setCli(e.target.value); localStorage.setItem("cli", e.target.value); }}>
          <option value="copilot">Copilot CLI</option>
          <option value="claude">Claude CLI</option>
          <option value="shell">Shell</option>
        </select>
        {status === "idle"
          ? <button className="btn primary small" onClick={connect}>{session ? "Reiniciar sesión" : "Iniciar sesión"}</button>
          : <button className="btn danger small" onClick={stop}>Detener</button>}
        <span className="desc">{status === "running" ? "● en ejecución" : status === "connecting" ? "conectando…" : "sin sesión"}
          {" · se abre en la carpeta del repo, con el contexto de la épica"}</span>
      </div>
      <div className="terminal-host"><div className="terminal-inner" ref={host} /></div>
    </div>
  );
}
