import React, { useEffect, useState } from "react";
import { api } from "../api.js";
import { dialog } from "./Dialog.jsx";
import { fmtBytes } from "./WorktreesModal.jsx";

const diffClass = (l) => (l.startsWith("+") && !l.startsWith("+++") ? "add" : l.startsWith("-") && !l.startsWith("---") ? "del" : "");
const cleanCmd = (cmd) => (cmd || "").replace(/\/repos\/\.aw-worktrees\//g, ".aw-worktrees/");

// Per-task git operations: one branch (or isolated worktree) per repo, commit, diff, overlaps, verification and command history.
export default function GitView({ task, version, onError }) {
  const [ws, setWs] = useState([]);
  const [overlaps, setOverlaps] = useState([]);
  const [runs, setRuns] = useState([]);
  const [diffs, setDiffs] = useState(null);
  const [verif, setVerif] = useState(null);
  const [msgs, setMsgs] = useState({});
  const [open, setOpen] = useState(null);
  const [busy, setBusy] = useState("");

  const load = () => {
    api.workspace(task.id).then(setWs).catch((e) => onError(e.message));
    api.taskOverlaps(task.id).then(setOverlaps).catch(() => {});
    api.commands(task.project_id, task.id).then(setRuns).catch(() => {});
  };
  useEffect(load, [task.id, version]);

  const hasWorktrees = ws.some((r) => Boolean(r.worktree_path));

  const cleanupWorktrees = async () => {
    if (!(await dialog.confirm("Remove isolated worktree directories for this task to free disk space? Git branches and commits are kept.", { confirmText: "Clean up" }))) return;
    setBusy("cleanup");
    try {
      onError("");
      await api.cleanupWorktrees(task.id, false);
      load();
    } catch (e) {
      if (String(e.message).toLowerCase().includes("uncommitted")) {
        const forceOk = await dialog.confirm(
          "This worktree has uncommitted changes. Force-remove it and discard local changes? (Committed work and the git branch remain safe.)",
          { danger: true, title: "Force remove dirty worktree", confirmText: "Force remove" },
        );
        if (forceOk) {
          try {
            await api.cleanupWorktrees(task.id, true);
            load();
          } catch (e2) {
            onError(e2.message);
          }
        }
      } else {
        onError(e.message);
      }
    } finally {
      setBusy("");
    }
  };

  const run = async (key, fn) => {
    setBusy(key);
    try {
      onError("");
      await fn();
      load();
    } catch (e) {
      onError(e.message);
    } finally {
      setBusy("");
    }
  };

  return (
    <div className="page wide">
      <div className="task-tab-head">
        <div>
          <h3>Git &amp; Verification</h3>
          <p className="muted">Task branches, local commits, diffs and verification gates across attached repositories.</p>
        </div>
        <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
          <button type="button" className="btn small primary" disabled={!!busy}
            onClick={() => run("branches", () => api.startBranches(task.id))}>
            {busy === "branches" ? "Working…" : task.use_worktrees ? "⎇ Create / open worktrees" : "⎇ Create / switch branches"}
          </button>
          <button type="button" className="btn small" disabled={!!busy}
            onClick={() => run("diff", async () => setDiffs(await api.diff(task.id)))}>
            {busy === "diff" ? "Loading…" : "View diff"}
          </button>
          <button type="button" className="btn small" disabled={!!busy}
            onClick={() => run("verify", async () => setVerif(await api.verify(task.id)))}>
            {busy === "verify" ? "Verifying…" : "Verify all"}
          </button>
          {hasWorktrees && (
            <button type="button" className="btn small" disabled={!!busy} onClick={cleanupWorktrees}
              title="Remove isolated worktree directories once changes are committed (branches are kept)">
              {busy === "cleanup" ? "Cleaning…" : "Clean up worktrees"}
            </button>
          )}
        </div>
      </div>

      {overlaps.length > 0 && (
        <div className="panel git-overlap-banner" role="alert">
          <div className="git-overlap-head">
            <span className="badge warn">⚠ File overlap detected</span>
            <span className="muted">Other active tasks are modifying the same files — coordinate before merging.</span>
          </div>
          <ul className="git-overlap-list">
            {overlaps.map((o) => (
              <li key={`${o.repo_id}-${o.other_task_id}`}>
                <a href={`#/project/${task.project_id}/task/${o.other_task_id}`}>
                  #{o.other_task_id} {o.other_task_title}
                </a>{" "}
                <span className="muted">in {o.repo_name}:</span>{" "}
                <code className="mono">{o.files.slice(0, 5).join(", ")}{o.files.length > 5 ? ` (+${o.files.length - 5} more)` : ""}</code>
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="git-repo-list">
        {ws.map((r) => (
          <article key={r.repo_id} className="panel git-repo-card">
            <div className="git-repo-top">
              <div className="git-repo-id">
                <span className="avatar repo-avatar" aria-hidden="true">{(r.repo_name || "?")[0].toUpperCase()}</span>
                <div style={{ minWidth: 0 }}>
                  <div className="git-repo-name">
                    {r.repo_name}
                    {r.worktree_path && (
                      <span className="badge badge-active" style={{ marginLeft: 8 }}>
                        worktree{r.worktree_size_bytes != null ? ` · ${fmtBytes(r.worktree_size_bytes)}` : ""}
                      </span>
                    )}
                  </div>
                  <div className="git-repo-path muted">{r.worktree_path ? cleanCmd(r.worktree_path) : r.path}</div>
                </div>
              </div>

              <div className="git-repo-pills">
                {!r.is_repo ? (
                  <span className="repo-git bad">unavailable</span>
                ) : (
                  <>
                    <span className={`repo-git ${r.clean ? "clean" : "dirty"}`}>
                      <span className={`dot ${r.clean ? "on" : "warn"}`} aria-hidden="true" />
                      <span>{r.current_branch}</span>
                      <span className="repo-git-state">{r.clean ? "clean" : "changes"}</span>
                    </span>
                    {r.task_branch ? (
                      <span className="badge src-git mono" title={`Base: ${r.base_branch}`}>
                        ⎇ {r.task_branch} ← {r.base_branch}
                      </span>
                    ) : (
                      <span className="badge">no task branch</span>
                    )}
                  </>
                )}
              </div>
            </div>

            <div className="git-repo-gate">
              <span className="repo-verify-label">Verify gate</span>
              {r.verify_command ? <code>{r.verify_command}</code> : <span className="muted">Not configured</span>}
            </div>

            {r.is_repo && (
              r.task_branch ? (
                <form className="git-commit-row" onSubmit={(e) => {
                  e.preventDefault();
                  const m = (msgs[r.repo_id] || "").trim();
                  if (m) run(`commit-${r.repo_id}`, async () => {
                    await api.commit(task.id, r.repo_id, m);
                    setMsgs({ ...msgs, [r.repo_id]: "" });
                    setDiffs(null);
                  });
                }}>
                  <input className="input" placeholder={`Commit message for ${r.task_branch}…`} value={msgs[r.repo_id] || ""}
                    onChange={(e) => setMsgs({ ...msgs, [r.repo_id]: e.target.value })} />
                  <button type="submit" className="btn small primary" disabled={!(msgs[r.repo_id] || "").trim() || !!busy}>
                    {busy === `commit-${r.repo_id}` ? "Committing…" : "Commit"}
                  </button>
                </form>
              ) : (
                <div className="git-commit-hint muted">
                  Create or switch to task branches above to commit changes for this task.
                </div>
              )
            )}
          </article>
        ))}
      </div>

      {verif && (
        <section className="panel git-result-panel">
          <div className="details-subhead">
            <h4>Verification result</h4>
            <button type="button" className="btn small" onClick={() => setVerif(null)}>Dismiss</button>
          </div>
          {verif.map((v) => (
            <div key={v.id} className="git-verif-row">
              <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
                <span className={`badge ${v.exit_code === 0 ? "ok" : "fail"}`}>{v.exit_code === 0 ? "Passed" : `Failed (${v.exit_code})`}</span>
                <code>{v.command}</code>
                <span className="muted mono" style={{ fontSize: 12 }}>{v.duration_ms} ms</span>
              </div>
              {v.output && <pre className="combined" style={{ marginTop: 8 }}>{v.output}</pre>}
            </div>
          ))}
        </section>
      )}

      {diffs && diffs.map((d) => (
        <section key={d.repo_id} className="panel git-result-panel">
          <div className="details-subhead">
            <h4>{d.repo_name}: <span className="mono">{d.branch} ← {d.base_branch}</span></h4>
            <span className="muted" style={{ fontSize: 12 }}>
              {d.commits.length} {d.commits.length === 1 ? "commit" : "commits"}
              {d.uncommitted_changes ? " · uncommitted changes" : ""}
              {d.truncated ? " · truncated" : ""}
            </span>
          </div>
          {d.commits.length > 0 && (
            <div className="git-commit-list">
              {d.commits.map((c) => (
                <div key={c.sha} className="git-commit-item">
                  <code>{c.sha}</code> <span>{c.subject}</span>
                </div>
              ))}
            </div>
          )}
          {d.diff ? (
            <pre className="combined diff">
              {d.diff.split("\n").map((l, i) => <div key={i} className={diffClass(l)}>{l || " "}</div>)}
            </pre>
          ) : (
            <p className="muted" style={{ margin: "6px 0 0", fontSize: 13 }}>No diff against base branch.</p>
          )}
        </section>
      ))}

      <section className="git-history-sec">
        <div className="todo-sec-head">
          <h4>Command history</h4>
          <span className="kb-topic-n muted">{runs.length}</span>
        </div>
        {runs.length === 0 ? (
          <div className="panel git-history-empty muted">
            No git or verification commands have run for this task yet.
          </div>
        ) : (
          runs.map((r) => (
            <div key={r.id} className="run" onClick={() => setOpen(open === r.id ? null : r.id)}>
              <div className="meta">
                <span className={`badge ${r.exit_code === 0 ? "ok" : "fail"}`}>{r.kind} · {r.exit_code}</span>
                <code>{cleanCmd(r.command)}</code>
                {r.subtask_id && <span className="badge">#{r.subtask_id}</span>}
                <span className="muted" style={{ marginLeft: "auto" }}>
                  {new Date(r.created_at + "Z").toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false })}
                </span>
              </div>
              {open === r.id && r.output && <pre className="combined" style={{ marginTop: 8 }}>{r.output}</pre>}
            </div>
          ))
        )}
      </section>
    </div>
  );
}
