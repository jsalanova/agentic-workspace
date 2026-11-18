import React, { useEffect, useState } from "react";
import { api } from "../api.js";
import { dialog } from "./Dialog.jsx";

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

  const editVerify = async (r) => {
    const v = await dialog.prompt(`Verification command for "${r.name}" (empty = none):`, r.verify_command || "", { title: "Verify command", confirmText: "Save" });
    if (v !== null) run(() => api.updateRepo(r.id, { verify_command: v }));
  };

  return (
    <div className="page wide">
      <h2>Repositories</h2>
      <p className="muted">
        Repos must live inside the folder set as <code>WORKSPACE_REPOS_HOST</code> in <code>.env</code> (mounted at <code>{data.root || "/repos"}</code>).
        The path is relative to it, e.g. <code>my-org/monorepo/my-service</code>; the buttons below add the git repos found there.
      </p>

      <form className="panel" onSubmit={add}>
        <h4>Register repo</h4>
        <div className="row">
          <label className="field grow">Path (relative to {data.root || "/repos"})
            <input className="input" value={form.path} onChange={set("path")} placeholder="my-org/monorepo/service-search" required />
          </label>
          <label className="field grow">Name
            <input className="input" value={form.name} onChange={set("name")} placeholder="service-search" />
          </label>
        </div>
        <div className="row">
          <label className="field grow">Verification command (optional)
            <input className="input" value={form.verify_command} onChange={set("verify_command")} placeholder="pytest -q" />
          </label>
          <label className="field grow">Clone URL (optional)
            <input className="input" value={form.clone_url} onChange={set("clone_url")} placeholder="https://github.com/org/repo.git" />
          </label>
        </div>
        <button className="btn primary">Register</button>
      </form>

      {found.length > 0 && (
        <div className="panel">
          <h4>Detected in {data.root} (unregistered)</h4>
          <div className="chips">
            {found.map((f) => (
              <button key={f.path} className="chip" type="button"
                onClick={() => run(() => api.createRepo({ name: f.name, path: f.path }))}>+ {f.path}</button>
            ))}
          </div>
        </div>
      )}

      <table className="table">
        <thead><tr><th>Name</th><th>Path</th><th>Branch</th><th>Verification</th><th /></tr></thead>
        <tbody>
          {data.repos.map((r) => {
            const s = status[r.id];
            return (
              <tr key={r.id}>
                <td><b>{r.name}</b></td>
                <td><code>{r.path}</code></td>
                <td>{s ? (s.is_repo ? <>{s.current_branch} {s.clean ? "" : "· changes"}</> : <span className="badge fail">unavailable</span>) : "…"}</td>
                <td><code>{r.verify_command || "—"}</code> <button className="btn small" onClick={() => editVerify(r)}>edit</button></td>
                <td><button className="btn small danger" onClick={async () => (await dialog.confirm(`Remove "${r.name}" from the registry?`, { danger: true, confirmText: "Remove" })) && run(() => api.deleteRepo(r.id))}>Remove</button></td>
              </tr>
            );
          })}
          {data.repos.length === 0 && <tr><td colSpan="5" className="muted">No repos registered yet.</td></tr>}
        </tbody>
      </table>
    </div>
  );
}
