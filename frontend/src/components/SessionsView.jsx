import React, { useEffect, useState } from "react";
import { api } from "../api.js";
import { BRIDGE_HTTP } from "./TerminalView.jsx";
import { modeOf } from "../modes.js";
import { dialog } from "./Dialog.jsx";

// Agent terminals opened for this epic. Ended ones can be reopened: the CLI resumes its own conversation.
export default function SessionsView({ epicId, version, onReopen, onError }) {
  const [rows, setRows] = useState([]);
  const [live, setLive] = useState(null); // keys of the tmux sessions alive on the Mac; null = bridge unreachable

  const load = () => {
    api.terminalSessions(epicId).then(setRows).catch((e) => onError(e.message));
    fetch(`${BRIDGE_HTTP}/sessions`).then((r) => r.json()).then((l) => setLive(new Set(l.map((x) => x.key)))).catch(() => setLive(null));
  };
  useEffect(load, [epicId, version]);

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
    <div className="page">
      <div className="row">
        <h4 style={{ margin: 0 }}>Agent sessions of this epic</h4>
        <button className="btn small" onClick={load}>Refresh</button>
      </div>
      <p className="muted">Reopen a finished session and the CLI continues the same conversation, in the same mode.</p>
      {live === null && rows.length > 0 && <p className="muted">The terminal bridge is not reachable: status shown as ended.</p>}
      {rows.length === 0 && <p className="muted">No sessions yet. They are recorded when you open a Copilot or Claude terminal.</p>}
      {rows.map((r) => {
        const alive = isLive(r);
        const m = modeOf(r.mode);
        return (
          <div key={r.id} className="note">
            <small>
              {m.label || r.mode} · {r.cli}{r.model ? ` (${r.model})` : ""} · {alive ? "● running" : "ended"} · last opened {new Date(r.last_opened_at + "Z").toLocaleString()}
            </small>
            <div>{r.title}</div>
            <div className="row" style={{ marginTop: 6 }}>
              <button className="btn small primary" onClick={() => onReopen(r, alive)}>{alive ? "Open" : "Reopen"}</button>
              <button className="btn small danger" onClick={() => remove(r)}>Forget</button>
            </div>
          </div>
        );
      })}
    </div>
  );
}
