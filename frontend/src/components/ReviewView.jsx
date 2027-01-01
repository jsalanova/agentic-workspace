import React, { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../api.js";
import { dialog } from "./Dialog.jsx";
import { QualityGates } from "./QualityGates.jsx";
import { fmtShortDateTime } from "../time.js";
import useFocusTrap from "../useFocusTrap.js";

function Check({ repo }) {
  const run = repo.check;
  if (!run) {
    return (
      <div className="review-verif-row">
        <span className="review-verif-name">{repo.name}</span>
        <span className="badge">not recorded</span>
      </div>
    );
  }
  return (
    <details className="review-check">
      <summary>
        <span className={`badge ${run.exit_code ? "fail" : "ok"}`}>{run.exit_code ? `Failed (${run.exit_code})` : "Passed"}</span>
        <strong>{repo.name}</strong>
        <span className="muted">
          {fmtShortDateTime(run.created_at)} · {run.duration_ms} ms
          {run.subtask_id && ` · #${run.subtask_id}`}
        </span>
      </summary>
      <pre className="combined">{run.command}{"\n"}{run.output}</pre>
    </details>
  );
}

function Findings({ report, files, onView, onDecide, busy }) {
  const [showHandled, setShowHandled] = useState(false);
  if (!report) {
    return (
      <section className="panel review-ai-empty">
        <div className="row" style={{ justifyContent: "space-between", flexWrap: "wrap", gap: 8 }}>
          <div>
            <strong>AI Review</strong>
            <div className="muted" style={{ fontSize: 12.5, marginTop: 2 }}>
              No AI report published yet. Once changes exist on a task branch, run AI Review to launch a Reviewer session.
            </div>
          </div>
          <span className="badge">no report</span>
        </div>
      </section>
    );
  }
  const open = report.findings.filter((f) => f.state === "open");
  return (
    <section className="panel ai-report">
      <div className="review-bar">
        <strong>AI review · {open.length} open</strong>
        {["CRITICAL", "HIGH", "MEDIUM", "LOW"].map((level) => {
          const count = open.filter((f) => f.severity === level).length;
          return count > 0 && <span key={level} className={`badge prio-${level}`}>{count} {level}</span>;
        })}
        {open.length !== report.findings.length && (
          <button type="button" className="btn small" onClick={() => setShowHandled(!showHandled)}>
            {showHandled ? "Hide handled" : `Show handled (${report.findings.length - open.length})`}
          </button>
        )}
      </div>
      <div className="meta">
        Last report · {fmtShortDateTime(report.created_at)}
        {report.partial && <span className="badge warn">Partial diff</span>}
      </div>
      {!report.findings.length && <p className="muted" style={{ margin: "8px 0 0" }}>No findings reported for the reviewed changes.</p>}
      {report.findings.map((item, index) => {
        if (!showHandled && item.state !== "open") return null;
        const a = item.anchor;
        const file = files.find((f) => f.repo_id === a.repo_id && f.path === a.path && f.revision === a.revision);
        return (
          <article key={index}>
            <div className="meta">
              <span className={`badge prio-${item.severity}`}>{item.severity}</span>
              <span className="mono">{item.repo}/{a.path}:{a.line} ({a.side})</span>
              {!file && <span className="badge warn">Diff changed or unavailable</span>}
            </div>
            <strong>{item.title}</strong>
            <p>{item.detail}</p>
            <p><b>Acceptance criterion:</b> {item.criterion}</p>
            <div className="agent-actions">
              {file && item.state === "open" && <button type="button" className="btn small" onClick={() => onView(file, index)}>View code</button>}
              {item.state === "open" ? (
                <>
                  <button type="button" className="btn small primary" disabled={busy || !file} onClick={() => onDecide(index, "create")}>Create subtask</button>
                  <button type="button" className="btn small" disabled={busy} onClick={() => onDecide(index, "dismiss")}>Dismiss</button>
                </>
              ) : (
                <span className="badge">{item.state === "created" ? `Subtask #${item.subtask_id}` : "Dismissed"}</span>
              )}
            </div>
          </article>
        );
      })}
    </section>
  );
}

function FileDiff({ file, notes, report, onComment }) {
  const comments = new Map();
  for (const note of notes) {
    const anchor = note.review_anchor;
    if (anchor.repo_id !== file.repo_id || anchor.revision !== file.revision || anchor.path !== file.path) continue;
    const key = `${anchor.side}:${anchor.line}`;
    if (!comments.has(key)) comments.set(key, []);
    comments.get(key).push(note);
  }
  const findings = new Map();
  report?.findings.forEach((finding, index) => {
    const a = finding.anchor;
    if (finding.state !== "open" || a.repo_id !== file.repo_id || a.revision !== file.revision || a.path !== file.path) return;
    const key = `${a.side}:${a.line}`;
    if (!findings.has(key)) findings.set(key, []);
    findings.get(key).push({ ...finding, index });
  });
  return (
    <section className="review-patch">
      <header>
        <strong className="mono">{file.path}</strong>
        <span className="meta">{file.name} · {file.branch} ← {file.base}</span>
      </header>
      <div className="review-code">
        {file.rows.map((row, i) => {
          const side = row.new == null ? "old" : "new";
          const line = row[side];
          const kind = !line ? "info" : !row.old ? "added" : !row.new ? "removed" : "";
          return (
            <React.Fragment key={i}>
              <div className={`review-line ${kind}`}>
                <span>{row.old}</span><span>{row.new}</span>
                {line && onComment
                  ? <button type="button" aria-label={`Comment on ${side} line ${line}`} title="Add line comment"
                      onClick={() => onComment({ repo_id: file.repo_id, path: file.path, revision: file.revision, side, line })}>+</button>
                  : <span />}
                <code>{row.text}</code>
              </div>
              {comments.get(`${side}:${line}`)?.map((n) => <div className="review-comment" key={n.id}>{n.content}</div>)}
              {findings.get(`${side}:${line}`)?.map((f) => (
                <div key={f.index} className="review-comment" id={`finding-${f.index}`} tabIndex={-1}>
                  <span className={`badge prio-${f.severity}`}>AI · {f.severity}</span> <strong>{f.title}</strong>
                  <div>{f.detail}</div>
                </div>
              ))}
            </React.Fragment>
          );
        })}
      </div>
    </section>
  );
}

function explainGitError(raw) {
  if (!raw) return "";
  const m = raw.match(/Not a valid object name\s+(\S+)/i);
  if (m) {
    return `Could not compute diff because base branch "${m[1]}" was not found in this repository. Check the base branch or commit history in the Git tab.`;
  }
  return "Could not compute the repository diff. Check the branch and repository status in the Git tab.";
}

export default function ReviewView({ task, subtasks, target, onSelect, version, onError, onDecision, onReview, onOpenGit }) {
  const [quality, setQuality] = useState(null);
  const repos = quality?.repos;
  const [fileKey, setFileKey] = useState("");
  const [detail, setDetail] = useState(null);
  const [refresh, setRefresh] = useState(0);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState("");
  const [draft, setDraft] = useState(null);
  const [report, setReport] = useState(null);
  const [jump, setJump] = useState(null);
  const modalRef = useRef(null);
  const closeDraft = useCallback(() => { if (!busy) setDraft(null); }, [busy]);
  useFocusTrap(modalRef, Boolean(draft), closeDraft);
  const subtask = target ? subtasks.find((s) => s.id === target)
    : subtasks.find((s) => s.status === "IN_REVIEW") || subtasks[0];
  const id = subtask?.id;

  useEffect(() => {
    if (!target && id) onSelect(id);
  }, [target, id, onSelect]);

  useEffect(() => {
    let disposed = false;
    api.aiReview(task.id).then((data) => { if (!disposed) setReport(data); })
      .catch((e) => { if (!disposed) onError(e.message); });
    return () => { disposed = true; };
  }, [task.id, version, refresh]);

  useEffect(() => {
    if (jump == null) return;
    const node = document.getElementById(`finding-${jump}`);
    node?.focus({ preventScroll: true });
    node?.scrollIntoView({ block: "center" });
    setJump(null);
  }, [jump]);

  useEffect(() => {
    let disposed = false;
    api.quality(task.id).then((data) => { if (!disposed) setQuality(data); })
      .catch((e) => { if (!disposed) { setQuality(false); onError(e.message); } });
    return () => { disposed = true; };
  }, [task.id, refresh, version]);

  useEffect(() => {
    if (!id) return;
    let disposed = false;
    api.subtask(id).then((data) => { if (!disposed) setDetail(data); })
      .catch((e) => { if (!disposed) onError(e.message); });
    return () => { disposed = true; };
  }, [id, version, refresh]);

  const files = (repos || []).flatMap((repo) => repo.files.map((f) => ({
    ...f, repo_id: repo.repo_id, name: repo.name, branch: repo.branch, base: repo.base, key: `${repo.repo_id}:${f.path}`,
  })));
  const repoErrors = (repos || []).filter((repo) => repo.error);
  const file = files.find((f) => f.key === fileKey) || files[0];
  const notes = detail && detail.id === id ? detail.notes.filter((n) => n.review_anchor) : [];
  const pending = subtask?.status === "IN_REVIEW";
  const run = async (action) => {
    setBusy(true); setResult(""); onError("");
    try { await action(); }
    catch (e) {
      if (draft) setDraft((d) => d && { ...d, error: e.message });
      onError(e.message);
    }
    finally { setBusy(false); }
  };
  const decide = async () => {
    if (!(await dialog.confirm(`Approve #${id} "${subtask.title}" and mark it done?`, { confirmText: "Approve" }))) return;
    await run(async () => {
      try { await api.approve(id); }
      finally { setRefresh((n) => n + 1); }
      setResult(`Subtask #${id} approved.`);
      await onDecision();
    });
  };
  const startReview = async () => {
    if (localStorage.getItem("cli") === "shell") {
      onError("Choose Copilot, Antigravity (agy), or Claude in the terminal before starting an AI review.");
      return;
    }
    if (report && !(await dialog.confirm("The next published report will replace this one. Created subtasks will remain.", { confirmText: "Run AI Review" }))) return;
    onError("");
    onReview();
  };
  const decideFinding = async (index, action) => {
    const item = report.findings[index];
    const label = action === "create" ? "Create subtask" : "Dismiss";
    if (!(await dialog.confirm(`${label}: "${item.title}"?`, { confirmText: label }))) return;
    await run(async () => {
      const data = await api.decideFinding(task.id, index, report.report_id, action);
      setReport(data);
      setRefresh((n) => n + 1);
      if (action === "create") {
        setResult(`Created subtask #${data.findings[index].subtask_id}.`);
        await onDecision();
      } else setResult("Finding dismissed.");
    });
  };
  const submit = (e) => {
    e.preventDefault();
    const { anchor, content, subtaskId } = draft;
    run(async () => {
      if (anchor) {
        await api.reviewComment(subtaskId, anchor, content);
        setResult(`Comment saved to subtask #${subtaskId}.`);
      } else {
        await api.requestChanges(subtaskId, content);
        setResult(`Subtask #${subtaskId} returned to To do. The Executor can read your feedback with aw show ${subtaskId}.`);
      }
      setDraft(null);
      setRefresh((n) => n + 1);
      if (!anchor) await onDecision();
    });
  };

  return (
    <div className="page wide review">
      <div className="task-tab-head">
        <div>
          <h2>Code review</h2>
          <p className="muted">Quality gates, AI review findings, subtask approval and line-by-line diff inspection.</p>
        </div>
        <div className="row review-head-actions" style={{ gap: 8, flexWrap: "wrap", justifyContent: "flex-end" }}>
          {!files.length && repos && (
            <span className="muted" style={{ fontSize: 12 }}>
              {repoErrors.length ? "Fix git diff error to run AI review" : "Make changes on a task branch to run AI review"}
            </span>
          )}
          <button type="button" className="btn small" disabled={busy} onClick={() => { onError(""); setRefresh((n) => n + 1); }}>
            ↻ Refresh
          </button>
          <button type="button" className="btn small primary" disabled={busy || !files.length} onClick={startReview}
            title={!files.length ? (repoErrors.length ? "Resolve git diff error first" : "Requires file changes on a task branch") : "Launch Reviewer agent session"}>
            Run AI Review
          </button>
        </div>
      </div>

      {quality === null && <span className="skeleton" style={{ height: 140, marginBottom: 14 }} />}

      <div className="review-top-grid">
        <QualityGates quality={quality} />

        <div className="review-side-stack">
          <section className="panel review-card">
            <div className="details-subhead">
              <h4>Subtask decision</h4>
              {subtask && <span className={`badge status-${subtask.status}`}>{subtask.status.replace("_", " ")}</span>}
            </div>
            <div className="review-subtask-bar">
              <select className="input" aria-label="Review subtask" value={id || ""} disabled={busy || !!draft || subtasks.length === 0}
                onChange={(e) => { onSelect(Number(e.target.value)); setResult(""); }}>
                {!id && <option value="">{subtasks.length === 0 ? "No subtasks yet" : "Select a subtask"}</option>}
                {subtasks.map((s) => <option key={s.id} value={s.id}>#{s.id} · {s.title} · {s.status.replace("_", " ")}</option>)}
              </select>
              {pending && (
                <div className="row" style={{ gap: 6, flex: "none" }}>
                  <button type="button" className="btn small" disabled={busy || !!draft} onClick={() => setDraft({ subtaskId: id, content: "" })}>Request changes</button>
                  <button type="button" className="btn small good" disabled={busy || !!draft || !quality || quality.blockers.length > 0} onClick={decide}>Approve</button>
                </div>
              )}
            </div>
            {subtask && (
              <p className="review-subtask-full-title" title={subtask.title}>
                <b>#{subtask.id}</b> {subtask.title}
              </p>
            )}
            {subtask?.acceptance_criteria.length > 0 && (
              <details className="review-details">
                <summary>Acceptance criteria ({subtask.acceptance_criteria.length})</summary>
                <ul>{subtask.acceptance_criteria.map((c, i) => <li key={i}>{c}</li>)}</ul>
              </details>
            )}
            {notes.length > 0 && (
              <details className="review-details">
                <summary>Line comments on #{id} ({notes.length})</summary>
                {notes.map((n) => <div className="review-comment" key={n.id}>{n.content}</div>)}
              </details>
            )}
            {result && <div className="ctx-status saved" role="status" style={{ marginTop: 8 }}>{result}</div>}
          </section>

          <section className="panel review-card">
            <div className="details-subhead">
              <h4>Last verification</h4>
              <span className="muted" style={{ fontSize: 11.5 }}>Recorded runs</span>
            </div>
            <div className="review-verif-list">
              {repos?.map((repo) => <Check key={repo.repo_id} repo={repo} />)}
            </div>
          </section>
        </div>
      </div>

      <Findings key={report?.report_id} report={report} files={files} busy={busy}
        onView={(f, index) => { setFileKey(f.key); setJump(index); }} onDecide={decideFinding} />

      <section className="review-diff-section">
        <div className="review-scope-bar">
          <div className="todo-sec-head" style={{ margin: 0 }}>
            <h4>Changed files</h4>
            <span className="kb-topic-n muted">{files.length}</span>
          </div>
          <div className="review-scope-pills">
            {repos?.map((repo) => (
              <span key={repo.repo_id} className={`badge ${repo.error ? "fail" : ""}`}>
                <b>{repo.name}</b> · {repo.error ? "diff unavailable" : !repo.branch ? "no task branch" :
                  repo.working ? "commits + working tree" : "commits only"}
                {repo.truncated ? " · partial" : ""}
              </span>
            ))}
          </div>
        </div>

        {repoErrors.length > 0 && (
          <div className="panel review-error-alert" role="alert">
            <div className="row" style={{ justifyContent: "space-between", alignItems: "flex-start", gap: 12, flexWrap: "wrap" }}>
              <div style={{ flex: "1 1 280px", minWidth: 0 }}>
                <strong>Diff unavailable for {repoErrors.map((r) => r.name).join(", ")}</strong>
                {repoErrors.map((r) => (
                  <div key={r.repo_id} style={{ marginTop: 4 }}>
                    <p style={{ margin: 0, fontSize: 13 }}>{explainGitError(r.error)}</p>
                    <details style={{ marginTop: 4 }}>
                      <summary className="muted" style={{ fontSize: 12, cursor: "pointer" }}>Technical details ({r.name})</summary>
                      <code style={{ fontSize: 12, display: "block", marginTop: 4 }}>{r.error}</code>
                    </details>
                  </div>
                ))}
              </div>
              {onOpenGit && (
                <button type="button" className="btn small" onClick={onOpenGit}>Open Git tab</button>
              )}
            </div>
          </div>
        )}

        {repos && !files.length && !repoErrors.length && (
          <div className="panel git-history-empty muted">
            No file changes to display. Create a task branch in <b>Git</b> and make changes to review them here.
          </div>
        )}

        {file && (
          <div className="review-layout">
            <nav aria-label="Changed files">
              {files.map((f) => (
                <button key={f.key} type="button" className={`btn ${file.key === f.key ? "active" : ""}`} onClick={() => setFileKey(f.key)}>
                  <small>{f.name}</small>{f.path}
                </button>
              ))}
            </nav>
            <FileDiff key={file.key} file={file} notes={notes} report={report}
              onComment={id && !busy ? (anchor) => setDraft({ subtaskId: id, anchor, content: "" }) : null} />
          </div>
        )}
      </section>

      {draft && (
        <div className="modal-bg" onClick={closeDraft}>
          <form ref={modalRef} className="modal" role="dialog" aria-modal="true" aria-labelledby="review-draft-title" tabIndex={-1} onClick={(e) => e.stopPropagation()} onSubmit={submit}>
            <h2 id="review-draft-title">{draft.anchor ? "Line comment" : "Request changes"} · #{draft.subtaskId}</h2>
            <p className="muted">
              {draft.anchor ? `${draft.anchor.path}:${draft.anchor.line} (${draft.anchor.side})` :
                "Return this subtask to To do with feedback for the Executor. No agent will start automatically."}
            </p>
            {draft.error && <p role="alert" style={{ color: "var(--love)" }}>{draft.error}</p>}
            <textarea autoFocus required maxLength={5000} className="input" rows={4} aria-label="Review feedback" value={draft.content}
              onChange={(e) => setDraft({ ...draft, content: e.target.value })} />
            <div className="row" style={{ justifyContent: "flex-end" }}>
              <button type="button" className="btn" disabled={busy} onClick={() => setDraft(null)}>Cancel</button>
              <button type="submit" className="btn primary" disabled={busy || !draft.content.trim()}>
                {draft.anchor ? "Save comment" : "Request changes"}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
