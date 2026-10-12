import React, { useEffect, useState } from "react";
import { api } from "../api.js";

export default function WorkspaceView({ projectId, version, onError }) {
  const [status, setStatus] = useState(null);
  const [form, setForm] = useState({ repo_path: "", verify_command: "", clone_url: "" });
  const [dirty, setDirty] = useState(false);
  const [runs, setRuns] = useState([]);
  const [open, setOpen] = useState(null);

  useEffect(() => { setDirty(false); }, [projectId]);

  useEffect(() => {
    api.workspace(projectId).then((s) => {
      setStatus(s);
      if (!dirty) setForm((f) => ({ ...f, repo_path: s.repo_path || "", verify_command: s.verify_command || "" }));
    }).catch((e) => onError(e.message));
    api.commands(projectId).then(setRuns).catch(() => {});
  }, [projectId, version]);

  const set = (k) => (e) => { setForm({ ...form, [k]: e.target.value }); setDirty(true); };

  const save = async () => {
    try {
      onError("");
      await api.saveWorkspace(projectId, {
        repo_path: form.repo_path.trim(),
        verify_command: form.verify_command.trim() || null,
        clone_url: form.clone_url.trim() || null,
      });
      setDirty(false);
    } catch (e) { onError(e.message); }
  };

  return (
    <div className="context">
      <div>
        <h4>Workspace del proyecto</h4>
        <label className="field">Carpeta del repositorio (dentro de /projects)
          <input className="input" value={form.repo_path} onChange={set("repo_path")} placeholder="mi-app" />
        </label>
        <label className="field">Comando de verificación (exit 0 = OK; se ejecuta al pasar a "En revisión")
          <input className="input" value={form.verify_command} onChange={set("verify_command")} placeholder="pytest -q && ruff check ." />
        </label>
        {!(status && status.is_repo) && (
          <label className="field">URL para clonar (opcional; si se omite se hace git init)
            <input className="input" value={form.clone_url} onChange={set("clone_url")} placeholder="https://github.com/org/repo.git" />
          </label>
        )}
        <div className="row">
          <button className="btn primary" onClick={save} disabled={!form.repo_path.trim()}>Guardar</button>
          {status && status.is_repo && (
            <span className="meta">
              rama <b>{status.current_branch}</b> · {status.clean ? "limpio" : "con cambios"}
            </span>
          )}
        </div>
      </div>

      <div>
        <h4>Historial de comandos</h4>
        {runs.length === 0 && <p style={{ color: "var(--muted)" }}>Sin actividad todavía.</p>}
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
    </div>
  );
}
