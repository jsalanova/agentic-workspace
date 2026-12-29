import React, { useEffect, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { api } from "../api.js";
import { dialog } from "./Dialog.jsx";
import Icon from "./Icon.jsx";

function RegisterRepoModal({ root, onClose, onCreated, onError }) {
  const [form, setForm] = useState({ name: "", path: "", verify_command: "", clone_url: "" });
  const [saving, setSaving] = useState(false);
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });

  useEffect(() => {
    const onKey = (e) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const inferredName = form.path.trim().split("/").filter(Boolean).pop() || "";

  const submit = async (e) => {
    e.preventDefault();
    setSaving(true);
    try {
      onError("");
      await api.createRepo({
        name: form.name.trim() || inferredName,
        path: form.path.trim(),
        verify_command: form.verify_command.trim() || null,
        clone_url: form.clone_url.trim() || null,
      });
      onCreated();
    } catch (err) {
      onError(err.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <motion.div className="modal-bg" onClick={onClose}
      initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
      <motion.form className="modal" onClick={(e) => e.stopPropagation()} onSubmit={submit}
        initial={{ opacity: 0, y: 20, scale: 0.97 }} animate={{ opacity: 1, y: 0, scale: 1 }}
        exit={{ opacity: 0, y: 20, scale: 0.97 }} transition={{ type: "spring", stiffness: 380, damping: 30 }}>
        <h2>Register repository</h2>
        <p className="muted" style={{ marginTop: 0, marginBottom: 14, fontSize: 13 }}>
          Paths are relative to <code>WORKSPACE_REPOS_HOST</code> (mounted at <code>{root || "/repos"}</code>).
          For monorepos, point to a subfolder such as <code>my-org/monorepo/service</code>.
        </p>
        <label className="field"><span>Path <span className="field-opt">relative to {root || "/repos"}</span></span>
          <input className="input" autoFocus value={form.path} onChange={set("path")} placeholder="my-org/monorepo/service-search" required />
        </label>
        <label className="field"><span>Display name <span className="field-opt">optional</span></span>
          <input className="input" value={form.name} onChange={set("name")} placeholder={inferredName || "Defaults to folder name"} />
        </label>
        <label className="field"><span>Verification command <span className="field-opt">optional</span></span>
          <input className="input" value={form.verify_command} onChange={set("verify_command")} placeholder="pytest -q" />
        </label>
        <label className="field"><span>Clone URL <span className="field-opt">optional — clones into Path if missing</span></span>
          <input className="input" value={form.clone_url} onChange={set("clone_url")} placeholder="https://github.com/org/repo.git" />
        </label>
        <div className="row" style={{ justifyContent: "flex-end", marginTop: 6 }}>
          <button type="button" className="btn" onClick={onClose} disabled={saving}>Cancel</button>
          <button className="btn primary" disabled={saving}>{saving ? "Registering…" : "Register repository"}</button>
        </div>
      </motion.form>
    </motion.div>
  );
}

export default function ReposView({ version, onError }) {
  const [data, setData] = useState({ root: "", repos: [] });
  const [loaded, setLoaded] = useState(false);
  const [found, setFound] = useState([]);
  const [status, setStatus] = useState({});
  const [refreshing, setRefreshing] = useState(false);
  const [addingPath, setAddingPath] = useState("");
  const [creating, setCreating] = useState(false);
  const [editingId, setEditingId] = useState(null);
  const [verifyDraft, setVerifyDraft] = useState("");
  const [savingVerify, setSavingVerify] = useState(false);
  const [filter, setFilter] = useState("");

  const load = async (manual = false) => {
    if (manual) setRefreshing(true);
    try {
      const [d, disc] = await Promise.all([
        api.repos(),
        api.discoverRepos().catch(() => []),
      ]);
      setData(d);
      setFound(disc);
      setLoaded(true);
      await Promise.all(d.repos.map((r) =>
        api.repoStatus(r.id)
          .then((s) => setStatus((st) => ({ ...st, [r.id]: s })))
          .catch(() => setStatus((st) => ({ ...st, [r.id]: { is_repo: false } })))
      ));
    } catch (e) {
      onError(e.message);
      setLoaded(true);
    } finally {
      if (manual) setRefreshing(false);
    }
  };
  useEffect(() => { load(); }, [version]);

  const quickAdd = async (f) => {
    setAddingPath(f.path);
    try {
      onError("");
      await api.createRepo({ name: f.name, path: f.path });
      await load();
    } catch (e) {
      onError(e.message);
    } finally {
      setAddingPath("");
    }
  };

  const startEdit = (r) => {
    setEditingId(r.id);
    setVerifyDraft(r.verify_command || "");
  };

  const saveVerify = async (r) => {
    setSavingVerify(true);
    try {
      onError("");
      await api.updateRepo(r.id, { verify_command: verifyDraft.trim() || "" });
      setEditingId(null);
      await load();
    } catch (e) {
      onError(e.message);
    } finally {
      setSavingVerify(false);
    }
  };

  const removeRepo = async (r) => {
    if (!(await dialog.confirm(`Remove "${r.name}" from the registry? Local files on disk are not deleted.`, { danger: true, confirmText: "Remove" }))) return;
    try {
      onError("");
      await api.deleteRepo(r.id);
      await load();
    } catch (e) {
      onError(e.message);
    }
  };

  const q = filter.trim().toLowerCase();
  const visibleRepos = q
    ? data.repos.filter((r) => r.name.toLowerCase().includes(q) || r.path.toLowerCase().includes(q))
    : data.repos;

  const root = data.root || "/repos";

  return (
    <div className="repos-page">
      <div className="topbar repos-topbar">
        <div className="repos-top-row">
          <div>
            <h1>Repositories</h1>
            <p className="muted" style={{ margin: "2px 0 0" }}>
              Workspace mount: <code>{root}</code> · {data.repos.length} registered{found.length > 0 ? ` · ${found.length} detected` : ""}
            </p>
          </div>
          <div className="row" style={{ gap: 8 }}>
            <button type="button" className="btn small" onClick={() => load(true)} disabled={refreshing}>
              {refreshing ? "Refreshing…" : "↻ Refresh"}
            </button>
            <button type="button" className="btn small primary" onClick={() => setCreating(true)}>
              + Register repo
            </button>
          </div>
        </div>
      </div>

      <div className="page wide repos-content">
        <div className="section-toolbar">
          <div>
            <h4 style={{ margin: 0 }}>Registered repositories</h4>
            <span className="muted" style={{ fontSize: 12 }}>
              Projects and tasks attach to these repositories for branching, diffs, checkpoints, and verification gates.
            </span>
          </div>
          {data.repos.length >= 4 && (
            <input className="input repo-filter" placeholder="Filter repositories…" value={filter} onChange={(e) => setFilter(e.target.value)} />
          )}
        </div>

        {!loaded ? (
          <div className="repo-list">
            <div className="panel"><div className="skeleton" style={{ height: 74 }} /></div>
            <div className="panel"><div className="skeleton" style={{ height: 74 }} /></div>
          </div>
        ) : visibleRepos.length === 0 ? (
          <div className="panel repo-empty">
            {data.repos.length === 0 ? (
              <>
                <div style={{ fontWeight: 600, marginBottom: 4 }}>No repositories registered yet</div>
                <p className="muted" style={{ margin: "0 0 12px" }}>
                  {found.length > 0
                    ? "Pick any detected repository below to add it in one click, or register a custom path / monorepo subfolder."
                    : `Add a git repository located under ${root} (configured via WORKSPACE_REPOS_HOST in .env).`}
                </p>
                <button type="button" className="btn small primary" onClick={() => setCreating(true)}>+ Register repo</button>
              </>
            ) : (
              <div className="muted">No repositories match "{filter}".</div>
            )}
          </div>
        ) : (
          <div className="repo-list">
            {visibleRepos.map((r) => {
              const s = status[r.id];
              const isEditing = editingId === r.id;
              return (
                <article key={r.id} className="panel repo-card">
                  <div className="repo-card-head">
                    <span className="avatar repo-avatar">{r.name.slice(0, 1).toUpperCase()}</span>
                    <div className="repo-card-id">
                      <strong className="repo-name">{r.name}</strong>
                      <div className="repo-path-sub" title={r.path}>{r.path}</div>
                    </div>
                    <div className="repo-card-right">
                      {!s ? (
                        <span className="repo-git muted">checking…</span>
                      ) : !s.is_repo ? (
                        <span className="repo-git bad">unavailable</span>
                      ) : s.clean ? (
                        <span className="repo-git clean" title={`Branch ${s.current_branch} (clean working tree)`}>
                          <span className="status-dot ok" />
                          <span>{s.current_branch}</span>
                          <span className="repo-git-state">clean</span>
                        </span>
                      ) : (
                        <span className="repo-git dirty" title={`Branch ${s.current_branch} (uncommitted changes)`}>
                          <span className="status-dot warn" />
                          <span>{s.current_branch}</span>
                          <span className="repo-git-state">changes</span>
                        </span>
                      )}
                      <button type="button" className="btn small repo-remove" title={`Remove ${r.name} from registry`} onClick={() => removeRepo(r)}>
                        Remove
                      </button>
                    </div>
                  </div>

                  <div className="repo-verify-bar">
                    <span className="repo-verify-label">
                      <span className={`status-dot ${r.verify_command ? "ok" : "off"}`} />
                      Verify gate
                    </span>
                    {isEditing ? (
                      <form className="repo-verify-form" onSubmit={(e) => { e.preventDefault(); saveVerify(r); }}>
                        <input className="input repo-verify-input" autoFocus value={verifyDraft}
                          placeholder="e.g. cd backend && pytest -q (empty = no gate)"
                          onChange={(e) => setVerifyDraft(e.target.value)}
                          onKeyDown={(e) => { if (e.key === "Escape") setEditingId(null); }} />
                        <button type="submit" className="btn small primary" disabled={savingVerify}>
                          {savingVerify ? "Saving…" : "Save"}
                        </button>
                        {verifyDraft && (
                          <button type="button" className="btn small" onClick={() => setVerifyDraft("")} disabled={savingVerify}>
                            Clear
                          </button>
                        )}
                        <button type="button" className="btn small" onClick={() => setEditingId(null)} disabled={savingVerify}>
                          Cancel
                        </button>
                      </form>
                    ) : (
                      <div className="repo-verify-display">
                        {r.verify_command ? (
                          <code className="repo-verify-cmd">{r.verify_command}</code>
                        ) : (
                          <span className="muted" style={{ fontSize: 12 }}>None configured</span>
                        )}
                        <button type="button" className="btn small" onClick={() => startEdit(r)}>
                          {r.verify_command ? "Edit" : "+ Add command"}
                        </button>
                      </div>
                    )}
                  </div>
                </article>
              );
            })}
          </div>
        )}

        {found.length > 0 && (
          <section className="panel discover-panel">
            <div className="discover-head">
              <div>
                <div className="row" style={{ gap: 8 }}>
                  <h4 style={{ margin: 0 }}>Detected in <code>{root}</code></h4>
                  <span className="badge">{found.length} unregistered</span>
                </div>
                <span className="muted" style={{ fontSize: 12 }}>
                  Git repositories found inside <code>WORKSPACE_REPOS_HOST</code>. Click to register.
                </span>
              </div>
            </div>
            <div className="discover-grid">
              {found.map((f) => {
                const busy = addingPath === f.path;
                return (
                  <button key={f.path} type="button" className="discover-item" disabled={!!addingPath} onClick={() => quickAdd(f)}>
                    <span className="discover-icon"><Icon name="repo" size={15} /></span>
                    <div className="discover-item-info">
                      <span className="discover-item-name">{f.name}</span>
                      <span className="discover-item-path">{root}/{f.path}</span>
                    </div>
                    <span className="discover-add">{busy ? "Adding…" : "+ Add"}</span>
                  </button>
                );
              })}
            </div>
          </section>
        )}
      </div>

      <AnimatePresence>
        {creating && (
          <RegisterRepoModal root={root} onClose={() => setCreating(false)}
            onCreated={() => { setCreating(false); load(); }} onError={onError} />
        )}
      </AnimatePresence>
    </div>
  );
}
