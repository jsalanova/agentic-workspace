import React, { useEffect, useState } from "react";
import { api } from "../api.js";

export default function ReposView({ version, onError }) {
  const [data, setData] = useState({ root: "", repos: [] });
  const [found, setFound] = useState([]);
  const [form, setForm] = useState({ name: "", path: "", verify_command: "", clone_url: "" });
  const [status, setStatus] = useState({});

  const load = () => {
    api.repos().then((d) => {
      setData(d);
      d.repos.forEach((r) => api.repoStatus(r.id).then((s) => setStatus((st) => ({ ...st, [r.id]: s }))).catch(() => {}));
    }).catch((e) => onError(e.message));
    api.discoverRepos().then(setFound).catch(() => {});
  };
  useEffect(load, [version]);

  const run = async (fn) => { try { onError(""); await fn(); load(); } catch (e) { onError(e.message); } };
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });

  const add = (e) => {
    e.preventDefault();
    run(async () => {
      await api.createRepo({
        name: form.name.trim() || form.path.trim().split("/").pop(),
        path: form.path.trim(),
        verify_command: form.verify_command.trim() || null,
        clone_url: form.clone_url.trim() || null,
      });
      setForm({ name: "", path: "", verify_command: "", clone_url: "" });
    });
  };

  const editVerify = (r) => {
    const v = window.prompt(`Comando de verificación de "${r.name}" (vacío = ninguno):`, r.verify_command || "");
    if (v !== null) run(() => api.updateRepo(r.id, { verify_command: v }));
  };

  return (
    <div className="page">
      <h2>Repositorios</h2>
      <p className="muted">
        Acceso controlado desde <code>docker-compose.yml</code>: cada repo se monta bajo <code>{data.root || "/repos"}</code>.
        El path es relativo a esa carpeta; para un monorepo usa <code>monorepo/mi-servicio</code>.
      </p>

      <form className="panel" onSubmit={add}>
        <h4>Registrar repo</h4>
        <div className="row">
          <label className="field grow">Path (relativo a {data.root || "/repos"})
            <input className="input" value={form.path} onChange={set("path")} placeholder="monorepo/service-search" required />
          </label>
          <label className="field grow">Nombre
            <input className="input" value={form.name} onChange={set("name")} placeholder="service-search" />
          </label>
        </div>
        <div className="row">
          <label className="field grow">Comando de verificación (opcional)
            <input className="input" value={form.verify_command} onChange={set("verify_command")} placeholder="pytest -q" />
          </label>
          <label className="field grow">URL para clonar (opcional)
            <input className="input" value={form.clone_url} onChange={set("clone_url")} placeholder="https://github.com/org/repo.git" />
          </label>
        </div>
        <button className="btn primary">Registrar</button>
      </form>

      {found.length > 0 && (
        <div className="panel">
          <h4>Detectados en {data.root} (sin registrar)</h4>
          <div className="chips">
            {found.map((f) => (
              <button key={f.path} className="chip" type="button"
                onClick={() => run(() => api.createRepo({ name: f.name, path: f.path }))}>+ {f.path}</button>
            ))}
          </div>
        </div>
      )}

      <table className="table">
        <thead><tr><th>Nombre</th><th>Path</th><th>Rama</th><th>Verificación</th><th /></tr></thead>
        <tbody>
          {data.repos.map((r) => {
            const s = status[r.id];
            return (
              <tr key={r.id}>
                <td><b>{r.name}</b></td>
                <td><code>{r.path}</code></td>
                <td>{s ? (s.is_repo ? <>{s.current_branch} {s.clean ? "" : "· cambios"}</> : <span className="badge fail">no disponible</span>) : "…"}</td>
                <td><code>{r.verify_command || "—"}</code> <button className="btn small" onClick={() => editVerify(r)}>editar</button></td>
                <td><button className="btn small danger" onClick={() => window.confirm(`¿Quitar "${r.name}" del registro?`) && run(() => api.deleteRepo(r.id))}>Quitar</button></td>
              </tr>
            );
          })}
          {data.repos.length === 0 && <tr><td colSpan="5" className="muted">Aún no hay repos registrados.</td></tr>}
        </tbody>
      </table>
    </div>
  );
}
