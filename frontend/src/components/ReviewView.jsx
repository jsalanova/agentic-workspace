import React, { useEffect, useState } from "react";
import { api } from "../api.js";
import { dialog } from "./Dialog.jsx";
import { QualityGates } from "./QualityGates.jsx";

function Check({ repo }) {
  const run = repo.check;
  if (!run) return <div className="meta">{repo.name} · No verification recorded</div>;
  return (
    <details className="review-check">
      <summary>
        <span className={`badge ${run.exit_code ? "fail" : "ok"}`}>{run.exit_code ? `Failed (${run.exit_code})` : "Passed"}</span>
        {" "}{repo.name} · {new Date(`${run.created_at}Z`).toLocaleString()} · {run.duration_ms} ms
        {run.subtask_id && ` · Subtask #${run.subtask_id}`}
      </summary>
      <pre className="combined">{run.command}{"\n"}{run.output}</pre>
    </details>
  );
}

function Findings({ report, files, onView, onDecide, busy }) {
  const [showHandled, setShowHandled] = useState(false);
  if (!report) return <p className="meta">No AI report yet. Run AI Review to open a Reviewer session.</p>;
  const open = report.findings.filter((f) => f.state === "open");
  return (
    <section className="panel ai-report">
      <div className="review-bar">
        <strong>AI review · {open.length} open</strong>
        {["CRITICAL", "HIGH", "MEDIUM", "LOW"].map((level) => {
          const count = open.filter((f) => f.severity === level).length;
          return count > 0 && <span key={level} className={`badge prio-${level}`}>{count} {level}</span>;
        })}
        {open.length !== report.findings.length && <button className="btn small" onClick={() => setShowHandled(!showHandled)}>
          {showHandled ? "Hide handled" : `Show handled (${report.findings.length - open.length})`}
        </button>}
      </div>
      <div className="meta">Last report · {new Date(`${report.created_at}Z`).toLocaleString()}
        {report.partial && <span className="badge warn">Partial diff</span>}
      </div>
      {!report.findings.length && <p>No findings reported for the reviewed changes.</p>}
      {report.findings.map((item, index) => {
        if (!showHandled && item.state !== "open") return null;
        const a = item.anchor;
        const file = files.find((f) => f.repo_id === a.repo_id && f.path === a.path && f.revision === a.revision);
        return (
          <article key={index}>
            <div className="meta">
              <span className={`badge prio-${item.severity}`}>{item.severity}</span>
              {item.repo}/{a.path}:{a.line} ({a.side})
              {!file && <span className="badge warn">Diff changed or unavailable</span>}
            </div>
            <strong>{item.title}</strong>
            <p>{item.detail}</p>
            <p><b>Acceptance criterion:</b> {item.criterion}</p>
            <div className="agent-actions">
              {file && item.state === "open" && <button className="btn" onClick={() => onView(file, index)}>View code</button>}
              {item.state === "open" ? <>
                <button className="btn primary" disabled={busy || !file} onClick={() => onDecide(index, "create")}>Create subtask</button>
                <button className="btn" disabled={busy} onClick={() => onDecide(index, "dismiss")}>Dismiss</button>
              </> : <span className="badge">{item.state === "created" ? `Subtask #${item.subtask_id}` : "Dismissed"}</span>}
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
      <header><strong>{file.path}</strong><span className="meta">{file.name} · {file.branch} ← {file.base}</span></header>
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
                  ? <button aria-label={`Comment on ${side} line ${line}`} title="Add line comment"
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

export default function ReviewView({ task, subtasks, target, onSelect, version, onError, onDecision, onReview }) {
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
      <div className="review-bar">
        <h2>Code review</h2>
        <button className="btn primary" disabled={busy || !files.length} onClick={startReview}>Run AI Review</button>
        <button className="btn" disabled={busy} onClick={() => { onError(""); setRefresh((n) => n + 1); }}>Refresh diff & checks</button>
      </div>
      {quality === null && <p role="status">Loading changes and checks…</p>}
      <QualityGates quality={quality} />
      <Findings key={report?.report_id} report={report} files={files} busy={busy}
        onView={(f, index) => { setFileKey(f.key); setJump(index); }} onDecide={decideFinding} />
      <div className="panel">
        <div className="review-bar">
          <select className="input" aria-label="Review subtask" value={id || ""} disabled={busy || !!draft}
            onChange={(e) => { onSelect(Number(e.target.value)); setResult(""); }}>
            {!id && <option value="">Select a subtask</option>}
            {subtasks.map((s) => <option key={s.id} value={s.id}>#{s.id} · {s.title} · {s.status.replace("_", " ")}</option>)}
          </select>
          {pending && <>
            <button className="btn" disabled={busy || !!draft} onClick={() => setDraft({ subtaskId: id, content: "" })}>Request changes</button>
            <button className="btn good" disabled={busy || !!draft || !quality || quality.blockers.length > 0} onClick={decide}>Approve</button>
          </>}
        </div>
        {subtask?.acceptance_criteria.length > 0 && <details>
          <summary>Acceptance criteria ({subtask.acceptance_criteria.length})</summary>
          <ul>{subtask.acceptance_criteria.map((c, i) => <li key={i}>{c}</li>)}</ul>
        </details>}
        {notes.length > 0 && <details>
          <summary>All line comments on #{id} ({notes.length}), including earlier diffs</summary>
          {notes.map((n) => <div className="review-comment" key={n.id}>{n.content}</div>)}
        </details>}
        {result && <div role="status">{result}</div>}
      </div>
      <div className="panel">
        <strong>Last verification by repository</strong>
        <p className="meta">Recorded runs may predate these changes.</p>
        {repos?.map((repo) => <Check key={repo.repo_id} repo={repo} />)}
      </div>
      {repos?.map((repo) => <div key={repo.repo_id} className="review-scope">
        <b>{repo.name}</b> · {repo.error ? <span role="alert">{repo.error}</span> : !repo.branch ? "No task branch" :
          repo.working ? "Commits and local changes" : "Commits only · another branch is checked out"}
        {repo.truncated && <span role="alert"> · Partial diff: not all changes are shown</span>}
      </div>)}
      {repos && !files.length && <p>No file changes to display.</p>}
      {file && <div className="review-layout">
        <nav aria-label="Changed files">
          {files.map((f) => <button key={f.key} className={`btn ${file.key === f.key ? "active" : ""}`} onClick={() => setFileKey(f.key)}>
            <small>{f.name}</small>{f.path}
          </button>)}
        </nav>
        <FileDiff key={file.key} file={file} notes={notes} report={report}
          onComment={id && !busy ? (anchor) => setDraft({ subtaskId: id, anchor, content: "" }) : null} />
      </div>}
      {draft && <div className="modal-bg">
        <form className="modal" onSubmit={submit}>
          <h2>{draft.anchor ? "Line comment" : "Request changes"} · #{draft.subtaskId}</h2>
          <p>{draft.anchor ? `${draft.anchor.path}:${draft.anchor.line} (${draft.anchor.side})` :
            "Return this subtask to To do with feedback for the Executor. No agent will start automatically."}</p>
          {draft.error && <p role="alert">{draft.error}</p>}
          <textarea autoFocus required maxLength={5000} className="input" aria-label="Review feedback" value={draft.content}
            onChange={(e) => setDraft({ ...draft, content: e.target.value })} />
          <div className="row">
            <button type="button" className="btn" disabled={busy} onClick={() => setDraft(null)}>Cancel</button>
            <button className="btn primary" disabled={busy || !draft.content.trim()}>{draft.anchor ? "Save comment" : "Request changes"}</button>
          </div>
        </form>
      </div>}
    </div>
  );
}
