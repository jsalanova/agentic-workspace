import React, { useEffect, useState } from "react";
import { motion } from "motion/react";
import { api } from "../api.js";

const SOURCE_LABELS = {
  verify_failure: { label: "Verify failure", cls: "fail" },
  decision: { label: "Decision", cls: "badge-active" },
  discarded: { label: "Discarded", cls: "warn" },
  review: { label: "Code review", cls: "warn" },
  ai_finding: { label: "AI finding", cls: "warn" },
  blocker: { label: "Blocker", cls: "fail" },
};

export default function LearningsModal({ task, onClose, onError }) {
  const [items, setItems] = useState(null);
  const [drafts, setDrafts] = useState({});
  const [applied, setApplied] = useState({});
  const [busyId, setBusyId] = useState("");
  const [localError, setLocalError] = useState("");
  const [loadFailed, setLoadFailed] = useState(false);

  const loadLearnings = () => {
    setLoadFailed(false);
    setLocalError("");
    setItems(null);
    api.taskLearnings(task.id)
      .then((list) => {
        setItems(list);
        setDrafts(Object.fromEntries(list.map((p) => [
          p.id,
          {
            title: p.title,
            content: p.content,
            dest: p.target === "guide" ? "guide:project" : "project_context",
          },
        ])));
      })
      .catch((e) => {
        setLoadFailed(true);
        setLocalError(e?.message || String(e));
      });
  };

  useEffect(() => {
    loadLearnings();
  }, [task.id]);

  useEffect(() => {
    const onKey = (e) => { if (e.key === "Escape") onClose?.(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const edit = (id, patch) => setDrafts((d) => ({ ...d, [id]: { ...d[id], ...patch } }));

  const promote = async (id) => {
    const d = drafts[id];
    if (!d || !d.title.trim() || !d.content.trim() || busyId) return;
    setBusyId(id);
    setLocalError("");
    onError?.("");
    try {
      const target = d.dest === "project_context" ? "project_context" : "guide";
      const scope = d.dest === "guide:global" ? "global" : "project";
      const res = await api.applyLearning(task.id, {
        target,
        scope,
        title: d.title.trim(),
        content: d.content.trim(),
      });
      setApplied((a) => ({ ...a, [id]: res.message }));
    } catch (e) {
      setLocalError(e?.message || String(e));
    } finally {
      setBusyId("");
    }
  };

  return (
    <motion.div className="modal-bg" onClick={onClose}
      initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
      <motion.div className="modal learn-modal" role="dialog" aria-modal="true" aria-labelledby="learn-modal-title" onClick={(e) => e.stopPropagation()}
        initial={{ opacity: 0, y: 20, scale: 0.97 }} animate={{ opacity: 1, y: 0, scale: 1 }}
        exit={{ opacity: 0, y: 20, scale: 0.97 }} transition={{ type: "spring", stiffness: 380, damping: 30 }}>
        <div className="learn-head">
          <div style={{ minWidth: 0 }}>
            <h2 id="learn-modal-title" style={{ margin: 0 }}>✦ Extract learnings <span className="muted">· Task #{task.id}</span></h2>
            <p className="muted" style={{ margin: "4px 0 0", fontSize: 12.5 }}>
              Grounded retrospective proposals extracted from verify failures, review feedback, blockers, and journal decisions. Nothing is saved until you approve it.
            </p>
          </div>
          <button type="button" className="btn small" style={{ flex: "none" }} onClick={onClose}>Close</button>
        </div>

        {localError && (
          <div className="error modal-error" role="alert">
            <span>{localError}</span>
            {loadFailed && <button type="button" className="btn small" onClick={loadLearnings}>Retry</button>}
          </div>
        )}

        <div className="learn-list">
          {!items && !loadFailed && (
            <>
              <span className="skeleton" style={{ height: 110 }} />
              <span className="skeleton" style={{ height: 110 }} />
            </>
          )}

          {items && items.length === 0 && (
            <div className="panel task-empty" style={{ margin: "8px 0" }}>
              <div className="task-empty-icon" aria-hidden="true">✦</div>
              <h3>No retrospective findings yet</h3>
              <p className="muted">
                Record architectural decisions or discarded approaches in <b>Notes</b>, run <b>Verify</b>, or leave code review comments — they will surface here automatically.
              </p>
            </div>
          )}

          {items && items.map((p) => {
            const d = drafts[p.id] || { title: p.title, content: p.content, dest: "guide:project" };
            const src = SOURCE_LABELS[p.source] || { label: p.source, cls: "" };
            const doneMsg = applied[p.id];
            return (
              <article key={p.id} className={`panel learn-card ${doneMsg ? "promoted" : ""}`}>
                <div className="row" style={{ justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}>
                  <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
                    <span className={`badge ${src.cls}`}>{src.label}</span>
                    <span className="muted" style={{ fontSize: 12 }}>{p.evidence}</span>
                  </div>
                  {doneMsg ? (
                    <span className="badge good">✓ {doneMsg}</span>
                  ) : (
                    <div className="row" style={{ gap: 6, flexWrap: "wrap" }}>
                      <select className="input" style={{ width: "auto", padding: "4px 8px", fontSize: 12 }}
                        value={d.dest} onChange={(e) => edit(p.id, { dest: e.target.value })}>
                        <option value="guide:project">Save as Project Guide</option>
                        <option value="guide:global">Save as Global Guide</option>
                        <option value="project_context">Append to Project Context</option>
                      </select>
                      <button type="button" className="btn small primary" disabled={busyId === p.id}
                        onClick={() => promote(p.id)}>
                        {busyId === p.id ? "Promoting…" : "Promote"}
                      </button>
                    </div>
                  )}
                </div>

                <input className="input" value={d.title} disabled={!!doneMsg}
                  onChange={(e) => edit(p.id, { title: e.target.value })}
                  aria-label="Learning title" />
                <textarea className="input mono" rows={4} value={d.content} disabled={!!doneMsg}
                  onChange={(e) => edit(p.id, { content: e.target.value })}
                  style={{ fontSize: 12 }} aria-label="Learning markdown" />
              </article>
            );
          })}
        </div>
      </motion.div>
    </motion.div>
  );
}
