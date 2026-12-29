import React, { useEffect, useState } from "react";
import { api } from "../api.js";
import { BRIDGE_HTTP } from "./TerminalView.jsx";
import { modeOf } from "../modes.js";
import { dialog } from "./Dialog.jsx";

// Agent terminals opened for this task. Ended ones can be reopened: the CLI resumes its own conversation.
export default function SessionsView({ taskId, version, onReopen, onStartTerminal, onError }) {
  const [rows, setRows] = useState([]);
  const [live, setLive] = useState(null); // keys of live tmux sessions on the host; null = bridge unreachable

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
      <div className="task-tab-head">
        <div>
          <h3>Agent sessions</h3>
          <p className="muted">Reopen a finished session and the CLI resumes the same conversation in the same mode.</p>
        </div>
        <button type="button" className="btn small" onClick={load}>↻ Refresh</button>
      </div>

      {live === null && rows.length > 0 && (
        <div className="panel task-inline-notice">
          Host terminal bridge is unreachable — live status is shown as ended.
        </div>
      )}

      {rows.length === 0 ? (
        <div className="panel task-empty">
          <div className="task-empty-icon" aria-hidden="true">▸</div>
          <h3>No agent sessions yet</h3>
          <p className="muted">
            Sessions are recorded automatically when you launch a Copilot, Antigravity (<code>agy</code>), or Claude terminal for this task.
          </p>
          {onStartTerminal && (
            <button type="button" className="btn small primary" onClick={onStartTerminal}>
              ▸ Start executor terminal
            </button>
          )}
        </div>
      ) : (
        <div className="session-grid">
          {rows.map((r) => {
            const alive = isLive(r);
            const m = modeOf(r.mode);
            return (
              <article key={r.id} className="panel session-card">
                <div className="session-card-head">
                  <div className="row" style={{ gap: 7, minWidth: 0 }}>
                    <b>{m.icon} {m.label || r.mode}</b>
                    <span className="badge mono">{r.cli}</span>
                  </div>
                  <span className={alive ? "badge badge-active" : "badge"}>
                    {alive && <span className="live-dot on" />} {alive ? "running" : "ended"}
                  </span>
                </div>
                <div className="session-title">{r.title}</div>
                <div className="muted session-meta">
                  {[r.model, r.usage_aic ? `${r.usage_aic.toFixed(2)} AIC` : "", r.account].filter(Boolean).join(" · ")}
                  <div>Last opened {new Date(r.last_opened_at + "Z").toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hour12: false })}</div>
                </div>
                <div className="session-card-foot">
                  <button type="button" className="btn small primary" onClick={() => onReopen(r, alive)}>
                    {alive ? "Open terminal" : "Reopen session"}
                  </button>
                  <button type="button" className="btn small danger" onClick={() => remove(r)}>Forget</button>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
