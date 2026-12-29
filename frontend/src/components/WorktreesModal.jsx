import React, { useEffect, useState } from "react";
import { motion } from "motion/react";
import { api } from "../api.js";
import { dialog } from "./Dialog.jsx";

export function fmtBytes(bytes) {
  if (!bytes || bytes <= 0) return "0 B";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export default function WorktreesModal({ project, onClose, onChanged, onError }) {
  const [data, setData] = useState(null);
  const [busy, setBusy] = useState("");
  const [notice, setNotice] = useState("");

  const load = () => api.projectWorktrees(project.id).then(setData).catch((e) => onError(e.message));
  useEffect(() => { load(); }, [project.id]);

  const removeTask = async (item) => {
    setBusy(`task-${item.task_id}`);
    setNotice("");
    onError("");
    try {
      const res = await api.cleanupWorktrees(item.task_id, false);
      setNotice(`Removed worktree for #${item.task_id} (freed ${fmtBytes(res.freed_bytes)}).`);
      await load();
      onChanged?.();
    } catch (e) {
      if (String(e.message).toLowerCase().includes("uncommitted")) {
        const ok = await dialog.confirm(
          `Worktree for #${item.task_id} (${item.repo_name}) has uncommitted changes. Force-remove and discard local changes? (Git branch & commits stay intact.)`,
          { danger: true, title: "Force remove dirty worktree", confirmText: "Force remove" },
        );
        if (ok) {
          try {
            const res = await api.cleanupWorktrees(item.task_id, true);
            setNotice(`Force-removed worktree for #${item.task_id} (freed ${fmtBytes(res.freed_bytes)}).`);
            await load();
            onChanged?.();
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

  const prune = async (allClean) => {
    setBusy(allClean ? "prune-all" : "prune-done");
    setNotice("");
    onError("");
    try {
      const res = await api.pruneProjectWorktrees(project.id, allClean);
      setNotice(
        res.removed > 0
          ? `Cleaned ${res.removed} ${res.removed === 1 ? "worktree" : "worktrees"} · freed ${fmtBytes(res.freed_bytes)}${res.skipped_dirty ? ` (${res.skipped_dirty} dirty skipped)` : ""}.`
          : `Nothing to prune${res.skipped_dirty ? ` (${res.skipped_dirty} dirty worktree${res.skipped_dirty === 1 ? "" : "s"} kept safe)` : ""}.`,
      );
      await load();
      onChanged?.();
    } catch (e) {
      onError(e.message);
    } finally {
      setBusy("");
    }
  };

  const items = data?.items || [];
  const doneOrArchived = items.filter((i) => i.task_status === "DONE" || i.archived).length;
  const cleanCount = items.filter((i) => i.clean === true).length;

  return (
    <motion.div className="modal-bg" onClick={onClose}
      initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
      <motion.div className="modal wt-modal" onClick={(e) => e.stopPropagation()}
        initial={{ opacity: 0, y: 20, scale: 0.97 }} animate={{ opacity: 1, y: 0, scale: 1 }}
        exit={{ opacity: 0, y: 20, scale: 0.97 }} transition={{ type: "spring", stiffness: 380, damping: 30 }}>
        <div className="learn-head">
          <div style={{ minWidth: 0 }}>
            <h2 style={{ margin: 0 }}>⎇ Worktrees <span className="muted">· {project.name}</span></h2>
            <p className="muted" style={{ margin: "4px 0 0", fontSize: 12.5 }}>
              Isolated task directories under <code>.aw-worktrees/</code>. Clean worktrees are auto-pruned when a task is marked <b>Done</b> or archived; branches and commits are always preserved.
            </p>
          </div>
          <button type="button" className="btn small" style={{ flex: "none" }} onClick={onClose}>Close</button>
        </div>

        <div className="wt-summary">
          <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
            <span className="badge">{items.length} active {items.length === 1 ? "worktree" : "worktrees"}</span>
            <span className="badge mono">{fmtBytes(data?.total_bytes || 0)} on disk</span>
          </div>
          <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
            <button type="button" className="btn small" disabled={!!busy || doneOrArchived === 0}
              onClick={() => prune(false)}>
              {busy === "prune-done" ? "Pruning…" : `Prune done (${doneOrArchived})`}
            </button>
            <button type="button" className="btn small primary" disabled={!!busy || cleanCount === 0}
              onClick={() => prune(true)}>
              {busy === "prune-all" ? "Pruning…" : `Prune all clean (${cleanCount})`}
            </button>
          </div>
        </div>

        {notice && <div className="panel task-inline-notice ok" style={{ marginBottom: 8 }}>{notice}</div>}

        <div className="learn-list">
          {!data && <span className="skeleton" style={{ height: 64 }} />}
          {data && items.length === 0 && (
            <div className="panel task-empty" style={{ margin: "6px 0" }}>
              <div className="task-empty-icon" aria-hidden="true">✓</div>
              <h3>No active worktrees on disk</h3>
              <p className="muted">Zero extra disk space is currently used by isolated worktrees in this project.</p>
            </div>
          )}
          {items.map((item) => (
            <div key={`${item.task_id}-${item.repo_id}`} className="panel wt-row">
              <div style={{ minWidth: 0, flex: 1 }}>
                <div className="row" style={{ gap: 8, flexWrap: "wrap", marginBottom: 3 }}>
                  <a href={`#/project/${project.id}/task/${item.task_id}/git`} onClick={onClose} style={{ fontWeight: 600 }}>
                    #{item.task_id} {item.task_title}
                  </a>
                  <span className={`badge status-${item.task_status}`}>{item.task_status.replace("_", " ")}</span>
                  {item.archived && <span className="badge">archived</span>}
                  <span className={`badge ${item.clean ? "good" : "warn"}`}>
                    {item.clean === true ? "clean" : item.clean === false ? "uncommitted" : "missing"}
                  </span>
                </div>
                <div className="muted mono" style={{ fontSize: 11.5, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                  {item.repo_name} · ⎇ {item.branch} · {fmtBytes(item.size_bytes)}
                </div>
              </div>
              <button type="button" className={`btn small ${item.clean === false ? "danger" : ""}`}
                disabled={!!busy} onClick={() => removeTask(item)}>
                {busy === `task-${item.task_id}` ? "Removing…" : item.clean === false ? "Force remove…" : "Remove"}
              </button>
            </div>
          ))}
        </div>
      </motion.div>
    </motion.div>
  );
}
