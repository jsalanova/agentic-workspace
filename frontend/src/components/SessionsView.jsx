import React, { useEffect, useState } from "react";
import { api } from "../api.js";
import { BRIDGE_HTTP } from "./TerminalView.jsx";
import { modeOf } from "../modes.js";
import { dialog } from "./Dialog.jsx";

// Agent terminals opened for this task. Ended ones can be reopened: the CLI resumes its own conversation.
export default function SessionsView({ taskId, version, onReopen, onError }) {
  const [rows, setRows] = useState([]);
  const [live, setLive] = useState(null); // keys of the tmux sessions alive on the Mac; null = bridge unreachable

  const load = () => {
    api.terminalSessions(taskId).then(setRows).catch((e) => onError(e.message));
    fetch(`${BRIDGE_HTTP}/sessions`).then((r) => r.json()).then((l) => setLive(new Set(l.map((x) => x.key)))).catch(() => setLive(null));
  };
  useEffect(load, [taskId, version]);

  const latest = new Set();
  const isLive = (r) => {
    const first = !latest.has(r.key); // a key can be reused by "Restart": only its newest conversation is the live one
    latest.add(r.key);
    return first && live?.has(r.key);
  };
  const remove = async (r) => {
    if (!(await dialog.confirm("Forget this session? The CLI keeps its own history.", { danger: true, confirmText: "Forget" }))) return;
    try { await api.deleteTerminalSession(r.id); load(); } catch (e) { onError(e.message); }
  };

  return (
    <div className="page wide">
      <div className="row">
        <h4 style={{ margin: 0 }}>Agent sessions of this task</h4>
        <button className="btn small" onClick={load}>Refresh</button>
        <span className="muted" style={{ marginLeft: "auto" }}>Reopen a finished session and the CLI continues the same conversation, in the same mode.</span>
      </div>
      {live === null && rows.length > 0 && <p className="muted">The terminal bridge is not reachable: status shown as ended.</p>}
      {rows.length === 0 && <div className="empty">No sessions yet. They are recorded when you open a Copilot, Antigravity (agy), or Claude terminal.</div>}
      <div className="session-grid">
        {rows.map((r) => {
          const alive = isLive(r);
          const m = modeOf(r.mode);
          return (
            <div key={r.id} className="panel session-card">
              <div className="row" style={{ justifyContent: "space-between" }}>
                <b>{m.icon} {m.label || r.mode}</b>
                <span className={alive ? "badge badge-active" : "badge"}>{alive && <span className="live-dot on" />} {alive ? "running" : "ended"}</span>
              </div>
              <div className="session-title">{r.title}</div>
              <div className="muted session-meta">
                {r.cli}{r.model ? ` · ${r.model}` : ""}{r.usage_aic ? ` · ${r.usage_aic.toFixed(2)} AIC` : ""}{r.account ? ` · ${r.account}` : ""}
                <br />last opened {new Date(r.last_opened_at + "Z").toLocaleString()}
              </div>
              <div className="row" style={{ marginTop: "auto" }}>
                <button className="btn small primary" onClick={() => onReopen(r, alive)}>{alive ? "Open" : "Reopen"}</button>
                <button className="btn small danger" onClick={() => remove(r)}>Forget</button>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
