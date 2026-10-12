import React, { useEffect, useState } from "react";
import { api } from "../api.js";

const diffClass = (l) => (l.startsWith("+") && !l.startsWith("+++") ? "add" : l.startsWith("-") && !l.startsWith("---") ? "del" : "");

// Per-epic git operations: one branch per repo, commit, diff, verification and command history.
export default function GitView({ epic, version, onError }) {
  const [ws, setWs] = useState([]);
  const [runs, setRuns] = useState([]);
  const [diffs, setDiffs] = useState(null);
  const [verif, setVerif] = useState(null);
  const [msgs, setMsgs] = useState({});
  const [open, setOpen] = useState(null);

  const load = () => {
    api.workspace(epic.id).then(setWs).catch((e) => onError(e.message));
    api.commands(epic.project_id, epic.id).then(setRuns).catch(() => {});
  };
  useEffect(load, [epic.id, version]);

  const run = async (fn) => { try { onError(""); await fn(); load(); } catch (e) { onError(e.message); } };

  return (
    <div className="page">
      <div className="row" style={{ marginBottom: 12 }}>
        <button className="btn primary" onClick={() => run(() => api.startBranches(epic.id))}>Crear / cambiar a ramas de la épica</button>
        <button className="btn" onClick={() => run(async () => setDiffs(await api.diff(epic.id)))}>Ver diff</button>
        <button className="btn" onClick={() => run(async () => setVerif(await api.verify(epic.id)))}>Verificar todo</button>
      </div>

      {ws.map((r) => (
        <div key={r.repo_id} className="panel">
          <div className="row" style={{ justifyContent: "space-between" }}>
            <div><b>{r.repo_name}</b> <code>{r.path}</code></div>
            <div className="meta">
              {!r.is_repo ? <span className="badge fail">no disponible</span> : (
                <>
                  <span>rama actual <b>{r.current_branch}</b></span>
                  <span>{r.clean ? "limpio" : "con cambios"}</span>
                  {r.epic_branch ? <span>🌿 {r.epic_branch} ← {r.base_branch}</span> : <span>sin rama de épica</span>}
                </>
              )}
            </div>
          </div>
          <div className="meta">verificación: <code>{r.verify_command || "—"}</code></div>
          <form className="row" style={{ marginTop: 8 }} onSubmit={(e) => {
            e.preventDefault();
            const m = (msgs[r.repo_id] || "").trim();
            if (m) run(async () => { await api.commit(epic.id, r.repo_id, m); setMsgs({ ...msgs, [r.repo_id]: "" }); setDiffs(null); });
          }}>
            <input className="input" placeholder="Mensaje de commit…" value={msgs[r.repo_id] || ""}
              onChange={(e) => setMsgs({ ...msgs, [r.repo_id]: e.target.value })} />
            <button className="btn small" disabled={!r.epic_branch}>Commit</button>
          </form>
        </div>
      ))}

      {verif && (
        <div className="panel">
          <h4>Resultado de verificación</h4>
          {verif.map((v) => (
            <div key={v.id}>
              <span className={`badge ${v.exit_code === 0 ? "ok" : "fail"}`}>{v.exit_code === 0 ? "OK" : `falló (${v.exit_code})`}</span>{" "}
              <code>{v.command}</code> <span className="meta">{v.duration_ms} ms</span>
              {v.output && <pre className="combined">{v.output}</pre>}
            </div>
          ))}
        </div>
      )}

      {diffs && diffs.map((d) => (
        <div key={d.repo_id} className="panel">
          <h4>{d.repo_name}: {d.branch} ← {d.base_branch}</h4>
          <div className="meta">
            {d.commits.length} commit(s){d.uncommitted_changes && " · cambios sin commit"}{d.truncated && " · diff truncado"}
          </div>
          {d.commits.map((c) => <div key={c.sha} className="meta"><code>{c.sha}</code> {c.subject}</div>)}
          {d.diff && (
            <pre className="combined diff">
              {d.diff.split("\n").map((l, i) => <div key={i} className={diffClass(l)}>{l || " "}</div>)}
            </pre>
          )}
        </div>
      ))}

      <h4>Historial de comandos</h4>
      {runs.length === 0 && <p className="muted">Sin actividad todavía.</p>}
      {runs.map((r) => (
        <div key={r.id} className="run" onClick={() => setOpen(open === r.id ? null : r.id)}>
          <div className="meta">
            <span className={`badge ${r.exit_code === 0 ? "ok" : "fail"}`}>{r.kind} · {r.exit_code}</span>
            <code>{r.command}</code>
            {r.task_id && <span>#{r.task_id}</span>}
            <span>{new Date(r.created_at + "Z").toLocaleTimeString()}</span>
          </div>
          {open === r.id && r.output && <pre className="combined">{r.output}</pre>}
        </div>
      ))}
    </div>
  );
}
