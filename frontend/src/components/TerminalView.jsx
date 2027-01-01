import React, { useEffect, useRef, useState } from "react";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import "@xterm/xterm/css/xterm.css";
import { api } from "../api.js";
import { createTerminalStateTracker } from "../terminalState.js";
import { dialog } from "./Dialog.jsx";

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
// Output that follows a reconnect or a resize is the TUI redrawing, not the agent working.
const REDRAW_GRACE_MS = 2500;
// Faster settle when the output already looks like an interactive confirmation / permission prompt.
const NEEDS_INPUT_SETTLE_MS = 1400;
// Normal silence settle after active output.
const QUIET_MS = 3200;
// If the terminal stays completely silent while displaying a static "Thinking..." banner, settle after this.
const STALE_WORKING_MS = 12000;

const AI_CLI_ORDER = ["copilot", "agy", "claude"];
const EFFORTS_BY_CLI = {
  copilot: ["minimal", "low", "medium", "high", "xhigh", "max"],
  agy: ["none", "low", "medium", "high", "xhigh", "max"],
};

export default function TerminalView({ sessionKey, initialCli = "", resume = false, reopen = false, title = "", taskId, initiativeId, mode = "executor", focus = "", visible, active = true, fontSize = 13, onStatus, onActivity, registerSend }) {
  const host = useRef(null);
  const term = useRef(null);
  const fit = useRef(null);
  const socket = useRef(null);
  const savedCli = initialCli || localStorage.getItem("cli");
  const cliRef = useRef(savedCli || "copilot");
  const [cli, setCli] = useState(cliRef.current);
  const [installedClis, setInstalledClis] = useState(null);
  // Model options of this session; they start from the mode's defaults for the selected CLI.
  const [opts, setOpts] = useState({});
  const optsRef = useRef(opts);
  const setOpt = (k) => (e) => {
    const next = { ...optsRef.current, [k]: e.target.value };
    optsRef.current = next; setOpts(next);
  };
  const [catalog, setCatalog] = useState({});
  useEffect(() => { api.modelCatalog().then(setCatalog).catch(() => {}); }, []);
  const loadSessionOptions = async (targetCli) => {
    if (targetCli === "shell") {
      optsRef.current = {};
      setOpts({});
      return {};
    }
    const [all, taskCfg] = await Promise.all([
      api.modeSettings(targetCli).catch(() => []),
      taskId && !initiativeId ? api.taskAgentConfig(taskId, targetCli).catch(() => null) : Promise.resolve(null),
    ]);
    const d = (all || []).find((s) => s.mode === mode);
    const eff = taskCfg?.effective?.[mode];
    const useEff = eff && (!eff.cli || eff.cli === targetCli);
    const next = {
      model: (useEff && eff.model) || d?.model || "",
      effort: (useEff && eff.effort) || d?.effort || "",
      credits: targetCli === "copilot" ? ((useEff && eff.max_credits) || d?.max_credits || "") : "",
      account: targetCli === "copilot" ? ((useEff && eff.account) || "") : "",
    };
    optsRef.current = next;
    setOpts(next);
    return next;
  };
  const didBoot = useRef(false);
  useEffect(() => { // reload mode defaults when the user manually switches CLI while idle
    if (!didBoot.current) return;
    let cancelled = false;
    loadSessionOptions(cli).then((next) => { if (!cancelled) setOpts(next); }).catch(() => {});
    return () => { cancelled = true; };
  }, [cli, mode]);
  const [status, setStatus] = useState("idle");
  const [actState, setActState] = useState(null); // null | "working" | "needs_input" | "done" | "error"
  const [started, setStarted] = useState(false);
  const socketFailed = useRef(false);
  const seen = useRef(true); // the user is looking at this terminal (dock open and tab selected)
  seen.current = visible && active;
  const activity = useRef(null); // null | "working" | "needs_input" | "done" | "error"
  const quietTimer = useRef(0);
  const staleTimer = useRef(0);
  const ignoreUntil = useRef(0);
  const fontSizeRef = useRef(fontSize);
  fontSizeRef.current = fontSize;
  const tracker = useRef(null);
  if (!tracker.current) tracker.current = createTerminalStateTracker();

  const setActivity = (a) => {
    if (activity.current !== a) {
      activity.current = a;
      setActState(a);
      onActivity?.(a);
    }
  };
  const clearTimers = () => {
    clearTimeout(quietTimer.current);
    clearTimeout(staleTimer.current);
  };
  const settle = (isClosed = false) => {
    clearTimers();
    const verdict = tracker.current.classify({ cli: cliRef.current, isClosed });
    if (verdict === "needs_input") {
      setActivity("needs_input");
    } else if (verdict === "working" && !isClosed) {
      setActivity("working");
      staleTimer.current = setTimeout(() => {
        const recheck = tracker.current.classify({ cli: cliRef.current, isClosed: false });
        setActivity(recheck === "needs_input" ? "needs_input" : "done");
      }, STALE_WORKING_MS);
    } else if (isClosed || activity.current === "working") {
      setActivity("done");
    }
  };

  const updateStatus = (s) => { setStatus(s); onStatus?.(s); };

  const connect = (resuming = false, reopening = false) => {
    socket.current?.close();
    clearTimers();
    tracker.current.reset();
    socketFailed.current = false;
    setActivity(null);
    const t = term.current;
    t.reset();
    fit.current.fit();
    updateStatus("connecting");
    setStarted(true);
    ignoreUntil.current = Date.now() + REDRAW_GRACE_MS;
    const ws = new WebSocket(`${BRIDGE_WS}/ws/terminal?${initiativeId ? `initiative=${initiativeId}` : `task=${taskId}`}&mode=${mode}&session=${sessionKey}${focus ? `&focus=${encodeURIComponent(focus)}` : ""}${resuming ? "&resume=1" : ""}${reopening ? `&reopen=1${typeof reopening === "number" ? `&rec=${reopening}` : ""}` : ""}${title ? `&title=${encodeURIComponent(title)}` : ""}${typeof reopening === "number" ? "" : ["model", "effort", "credits", "account"].map((k) => optsRef.current[k] ? `&${k}=${encodeURIComponent(optsRef.current[k])}` : "").join("")}&cli=${cliRef.current}&cols=${t.cols}&rows=${t.rows}`);
    socket.current = ws;
    ws.onopen = () => { socketFailed.current = false; updateStatus("running"); t.focus(); };
    ws.onmessage = (e) => {
      t.write(e.data);
      const hasVisible = tracker.current.push(e.data);
      if (!hasVisible || Date.now() < ignoreUntil.current) return;
      const instant = tracker.current.classify({ cli: cliRef.current, isClosed: false });
      setActivity("working");
      clearTimers();
      const delay = instant === "needs_input" ? NEEDS_INPUT_SETTLE_MS : QUIET_MS;
      quietTimer.current = setTimeout(() => settle(false), delay);
    };
    ws.onclose = (ev) => {
      if (socket.current !== ws) return;
      updateStatus("idle");
      if (socketFailed.current || (!ev.wasClean && ev.code !== 1000)) {
        clearTimers();
        setActivity("error");
        return;
      }
      settle(true);
    };
    ws.onerror = () => {
      socketFailed.current = true;
      clearTimers();
      t.write("\r\n\x1b[31mCannot connect to the host terminal bridge.\x1b[0m\r\n" +
        "Start it with: \x1b[1m./host/run.sh\x1b[0m\r\n");
      updateStatus("idle");
      setActivity("error");
    };
  };

  useEffect(() => {
    const t = new Terminal({
      fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace",
      fontSize, cursorBlink: true, theme: themeColors(),
    });
    const f = new FitAddon();
    t.loadAddon(f);
    t.open(host.current);
    term.current = t; fit.current = f;
    const ro = new ResizeObserver(() => {
      if (!host.current || !host.current.offsetParent) return;
      ignoreUntil.current = Date.now() + 1500;
      f.fit();
      const ws = socket.current;
      if (ws && ws.readyState === 1) ws.send(JSON.stringify({ type: "resize", cols: t.cols, rows: t.rows }));
    });
    ro.observe(host.current);
    const sub = t.onData((data) => {
      const ws = socket.current;
      if (ws && ws.readyState === 1) {
        ws.send(JSON.stringify({ type: "input", data }));
        // User answered or typed a new prompt: clear needs_input / done immediately.
        if (activity.current === "needs_input" || activity.current === "done") setActivity(null);
      }
    });
    // Route wheel / Mac trackpad scrolling to tmux (scrollback or inner TUI mouse) instead of letting
    // xterm.js translate wheel events in tmux's alternate buffer into Up/Down arrow keys in the input box.
    let wheelPx = 0;
    let pendingLines = 0;
    let pendingPos = { col: 1, row: 1 };
    let wheelTimer = 0;
    const sendScroll = (lines, col = 1, row = 1) => {
      const ws = socket.current;
      if (!lines || !ws || ws.readyState !== 1) return;
      ignoreUntil.current = Math.max(ignoreUntil.current, Date.now() + 900);
      ws.send(JSON.stringify({ type: "scroll", lines, col, row }));
    };
    const flushWheel = () => {
      wheelTimer = 0;
      const lines = pendingLines;
      pendingLines = 0;
      sendScroll(lines, pendingPos.col, pendingPos.row);
    };
    t.attachCustomWheelEventHandler((ev) => {
      if (ev.ctrlKey || ev.metaKey || ev.deltaY === 0) return true; // keep browser zoom and horizontal scroll
      const ws = socket.current;
      if (!ws || ws.readyState !== 1) return true;
      ev.preventDefault();
      let lines = 0;
      if (ev.deltaMode === 1) {
        lines = Math.trunc(ev.deltaY) || Math.sign(ev.deltaY);
      } else if (ev.deltaMode === 2) {
        lines = Math.sign(ev.deltaY) * Math.max(1, t.rows - 2);
      } else {
        const linePx = Math.max(16, fontSizeRef.current * 1.4);
        if (wheelPx * ev.deltaY < 0) wheelPx = 0;
        wheelPx += ev.deltaY;
        lines = Math.trunc(wheelPx / linePx);
        wheelPx -= lines * linePx;
      }
      if (lines !== 0) {
        const screen = host.current?.querySelector(".xterm-screen");
        if (screen) {
          const rect = screen.getBoundingClientRect();
          if (rect.width > 0 && rect.height > 0) {
            pendingPos = {
              col: Math.max(1, Math.min(t.cols, Math.floor(((ev.clientX - rect.left) / rect.width) * t.cols) + 1)),
              row: Math.max(1, Math.min(t.rows, Math.floor(((ev.clientY - rect.top) / rect.height) * t.rows) + 1)),
            };
          }
        }
        pendingLines += lines;
        if (!wheelTimer) wheelTimer = setTimeout(flushWheel, 24);
      }
      return false;
    });
    t.attachCustomKeyEventHandler((ev) => {
      if (ev.type === "keydown" && ev.shiftKey && !ev.ctrlKey && !ev.metaKey && !ev.altKey) {
        if (ev.key === "PageUp") {
          sendScroll(-Math.max(1, t.rows - 2));
          return false;
        }
        if (ev.key === "PageDown") {
          sendScroll(Math.max(1, t.rows - 2));
          return false;
        }
      }
      return true;
    });
    const mo = new MutationObserver(() => { t.options.theme = themeColors(); });
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    let disposed = false;
    const timer = setTimeout(async () => { // avoids a double start under StrictMode and detects installed CLIs first
      try {
        const h = await fetch(`${BRIDGE_HTTP}/health`).then((r) => r.json());
        if (!disposed && h?.clis) {
          setInstalledClis(h.clis);
          if (!savedCli && !resume && !reopen && !h.clis[cliRef.current]) {
            const avail = AI_CLI_ORDER.find((c) => h.clis[c]);
            if (avail) {
              cliRef.current = avail;
              setCli(avail);
            }
          }
        }
      } catch { /* bridge unreachable: connect will report the error */ }
      if (!disposed) {
        try { await loadSessionOptions(cliRef.current); } catch { /* fall back to defaults */ }
        didBoot.current = true;
      }
      if (!disposed) connect(resume, reopen);
    }, 50);
    return () => {
      disposed = true;
      clearTimeout(timer); clearTimeout(wheelTimer); clearTimers(); ro.disconnect(); mo.disconnect(); sub.dispose();
      const ws = socket.current; socket.current = null; ws?.close();
      t.dispose();
    };
  }, []);

  useEffect(() => {
    if (visible && fit.current) requestAnimationFrame(() => { fit.current.fit(); if (active) term.current.focus(); });
  }, [visible, active]);

  useEffect(() => {
    const t = term.current;
    if (!t || t.options.fontSize === fontSize) return;
    t.options.fontSize = fontSize;
    if (host.current?.offsetParent) {
      fit.current.fit();
      const ws = socket.current;
      if (ws && ws.readyState === 1) ws.send(JSON.stringify({ type: "resize", cols: t.cols, rows: t.rows }));
    }
  }, [fontSize]);

  useEffect(() => {
    // Writes text into the pty as if the user typed it, then submits it with Enter.
    registerSend?.((text) => {
      const ws = socket.current;
      if (!ws || ws.readyState !== 1) return false;
      if (activity.current === "needs_input" || activity.current === "done") setActivity(null);
      ws.send(JSON.stringify({ type: "input", data: text }));
      setTimeout(() => ws.readyState === 1 && ws.send(JSON.stringify({ type: "input", data: "\r" })), 200);
      term.current?.focus();
      return true;
    });
  }, []);

  const stop = async () => {
    if (!(await dialog.confirm(`Stop terminal session "${title || sessionKey}"?`, { danger: true, confirmText: "Stop session" }))) return;
    try {
      const res = await fetch(`${BRIDGE_HTTP}/sessions/${encodeURIComponent(sessionKey)}`, { method: "DELETE" });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
    } catch (e) {
      term.current?.write(`\r\n\x1b[31mCould not stop session on the host bridge (${e?.message || "bridge unreachable"}). Verify tmux on the host.\x1b[0m\r\n`);
      setActivity("error");
      return;
    }
    socket.current?.close(1000, "Stopped by user");
    updateStatus("idle");
  };
  const stateChip = actState === "error"
    ? { cls: "fail", text: "✕ disconnected" }
    : actState === "needs_input"
      ? { cls: "warn", text: "🔔 needs input" }
      : actState === "working"
        ? { cls: "working", text: "● working…" }
        : actState === "done"
          ? { cls: "good", text: "✓ done" }
          : { cls: "", text: { running: "● running", connecting: "connecting…", idle: "no session" }[status] };

  return (
    <div className="terminal-wrap" style={{ display: visible ? "flex" : "none" }}>
      <div className="terminal-bar">
        <select className="input" aria-label="Terminal CLI" value={cli} disabled={status !== "idle"}
          title={status !== "idle" ? "Stop the running session to change CLI or model settings" : "CLI provider"}
          onChange={(e) => {
            const nextCli = e.target.value;
            setCli(nextCli);
            cliRef.current = nextCli;
            localStorage.setItem("cli", nextCli);
            window.dispatchEvent(new CustomEvent("aw:cli-changed", { detail: nextCli }));
            optsRef.current = {};
            setOpts({});
          }}>
          <option value="copilot">Copilot CLI{installedClis && !installedClis.copilot ? " (not found)" : ""}</option>
          <option value="agy">Antigravity CLI (agy){installedClis && !installedClis.agy ? " (not found)" : ""}</option>
          <option value="claude">Claude CLI{installedClis && !installedClis.claude ? " (not found)" : ""}</option>
          <option value="shell">Shell</option>
        </select>
        {cli !== "shell" && (
          <>
            {cli === "copilot" && opts.account && (
              <span className="badge mono" title="Active Copilot account for this session">@{opts.account}</span>
            )}
            <input className="input model-in" list={`aw-models-${sessionKey}`} placeholder="model (default)"
              title={status !== "idle" ? "Stop the running session to change model" : "Model for this mode, e.g. a lighter one to save quota"}
              value={opts.model || ""} onChange={setOpt("model")} disabled={status !== "idle"} />
            {EFFORTS_BY_CLI[cli] && (
              <select className="input" aria-label="Reasoning effort" value={opts.effort || ""} onChange={setOpt("effort")} disabled={status !== "idle"}
                title={status !== "idle" ? "Stop the running session to change effort" : "Reasoning effort"}>
                <option value="">effort</option>
                {EFFORTS_BY_CLI[cli].map((x) => <option key={x}>{x}</option>)}
              </select>
            )}
            {cli === "copilot" && (
              <input className="input credits-in" type="number" min="0" step="1" placeholder="max AIC"
                title={status !== "idle" ? "Stop the running session to change credit limit" : "Maximum AI credits (AIC) for this session"}
                value={opts.credits || ""} onChange={setOpt("credits")} disabled={status !== "idle"} />
            )}
          </>
        )}
        {status === "idle"
          ? <>
              <button className="btn primary small" onClick={() => connect(false)}>
                {actState === "error" ? "Retry connection" : started ? "Restart" : "Start"}
              </button>
              {started && cli !== "shell" && actState !== "error" && (
                <button className="btn small" title="Reopen the same conversation where it left off"
                  onClick={() => connect(false, true)}>Continue</button>
              )}
            </>
          : <button className="btn danger small" onClick={stop}>Stop</button>}
        <span className={`term-state-pill ${stateChip.cls}`}>{stateChip.text}</span>
      </div>
      <datalist id={`aw-models-${sessionKey}`}>
        {(catalog[cli] || []).map((m) => <option key={m.model_id} value={m.model_id}>{m.label}</option>)}
      </datalist>
      <div className="terminal-host"><div className="terminal-inner" ref={host} /></div>
    </div>
  );
}
