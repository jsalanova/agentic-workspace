import React, { useEffect, useState } from "react";
import { AnimatePresence } from "motion/react";
import { api } from "../api.js";
import KanbanBoard from "./KanbanBoard.jsx";
import NotesView from "./NotesView.jsx";
import DocsView from "./DocsView.jsx";
import TaskDocs from "./TaskDocs.jsx";
import SessionsView from "./SessionsView.jsx";
import GitView from "./GitView.jsx";
import ReviewView from "./ReviewView.jsx";
import Checkpoints from "./Checkpoints.jsx";
import { AutopilotMenu, AutopilotStrip, TaskAgentConfigModal } from "./AutopilotBar.jsx";
import ActivityFeed from "./ActivityFeed.jsx";
import LearningsModal from "./LearningsModal.jsx";
import ModeMenu from "./ModeMenu.jsx";
import EpicSelect from "./EpicSelect.jsx";
import RepoMultiSelect from "./RepoMultiSelect.jsx";
import SkillSelect from "./SkillSelect.jsx";
import SubtaskDrawer from "./SubtaskDrawer.jsx";
import MarkdownEditor from "./MarkdownEditor.jsx";
import Markdown from "./Markdown.jsx";
import SubtaskBar from "./SubtaskBar.jsx";
import { dialog } from "./Dialog.jsx";

const COLUMNS = [
  ["TODO", "To do"], ["IN_PROGRESS", "In progress"], ["BLOCKED", "Blocked"],
  ["IN_REVIEW", "In review"], ["DONE", "Done"],
];
const PRIORITIES = ["LOW", "MEDIUM", "HIGH", "CRITICAL"];

function Details({ task, project, repos, version, onError }) {
  const initial = { title: task.title, description: task.description, priority: task.priority, branch_name: task.branch_name || "", epic_id: task.epic_id ?? null };
  const [form, setForm] = useState(initial);
  const [extra, setExtra] = useState(task.repo_ids);
  const [saving, setSaving] = useState(false);
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });
  const dirty = Object.keys(initial).some((k) => form[k] !== initial[k]) || JSON.stringify([...extra].sort()) !== JSON.stringify([...task.repo_ids].sort());

  const save = async () => {
    if (!dirty || saving) return;
    setSaving(true);
    try {
      onError("");
      await api.updateTask(task.id, { ...form, repo_ids: extra });
    } catch (e) {
      onError(e.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="page wide details"
      onKeyDown={(e) => {
        if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") {
          e.preventDefault();
          save();
        }
      }}
    >
      <div className="task-tab-head">
        <div>
          <h3>Task details</h3>
          <p className="muted">Title, scope, branch configuration, repositories and task-level skills.</p>
        </div>
        <div className="row" style={{ gap: 10 }}>
          {dirty
            ? <span className="ctx-status dirty">Unsaved changes</span>
            : <span className="ctx-kbd-hint muted"><kbd className="kbd">Ctrl</kbd>+<kbd className="kbd">S</kbd></span>}
          <button type="button" className="btn small primary" onClick={save} disabled={!dirty || saving}>
            {saving ? "Saving…" : "Save changes"}
          </button>
        </div>
      </div>

      <div className="details-grid">
        <section className="details-main">
          <div className="panel details-card">
            <label className="field">
              <span>Title</span>
              <input className="input" value={form.title} onChange={set("title")} />
            </label>
            <div className="field" style={{ marginBottom: 0 }}>
              <span>Description / scope</span>
              <MarkdownEditor value={form.description} onChange={set("description")} minHeight={340} placeholder="What is this task about? Markdown…" />
            </div>
          </div>

          <div className="panel details-card">
            <div className="details-subhead">
              <h4>Task documents</h4>
              <span className="muted" style={{ fontSize: 12 }}>Quick read-only preview</span>
            </div>
            <TaskDocs taskId={task.id} version={version} />
          </div>
        </section>

        <aside className="details-side panel">
          <div className="details-side-sec">
            <span className="tpl-side-label">Classification</span>
            <label className="field">
              <span>Priority</span>
              <select className="input" value={form.priority} onChange={set("priority")}>
                {PRIORITIES.map((p) => <option key={p}>{p}</option>)}
              </select>
            </label>
            <label className="field" style={{ marginBottom: 0 }}>
              <span>Epic</span>
              <EpicSelect value={form.epic_id} onChange={(v) => setForm({ ...form, epic_id: v })} onError={onError} />
            </label>
          </div>

          <div className="details-side-sec">
            <span className="tpl-side-label">Git &amp; repositories</span>
            <label className="field">
              <span>Git branch <span className="field-opt">optional</span></span>
              <input className="input" value={form.branch_name} onChange={set("branch_name")}
                placeholder="empty = task-<id>-<title>" />
              <small className="muted">Created automatically; reused if it exists. Cannot change once created.</small>
            </label>
            <div className="field" style={{ marginBottom: 0 }}>
              <span>Additional repos <span className="field-opt">main: {project.repo.name}</span></span>
              <RepoMultiSelect repos={repos} value={extra} onChange={setExtra} exclude={[project.repo_id]} />
            </div>
          </div>

          <div className="details-side-sec">
            <span className="tpl-side-label">Task skills</span>
            <SkillSelect version={version} onError={onError}
              load={() => api.taskSkills(task.id)} save={(ids) => api.setTaskSkills(task.id, ids)} />
          </div>
        </aside>
      </div>
    </div>
  );
}

function AgentContext({ taskId, version, onError }) {
  const [ctx, setCtx] = useState(null);
  const [raw, setRaw] = useState(false);
  const [copied, setCopied] = useState(false);
  useEffect(() => { api.taskContext(taskId).then(setCtx).catch((e) => onError(e.message)); }, [taskId, version]);
  if (!ctx) return <div className="page wide"><span className="skeleton" style={{ height: 320 }} /></div>;
  const tokens = Math.round(ctx.combined.length / 4);
  const copy = () => navigator.clipboard.writeText(ctx.combined).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500); });
  return (
    <div className="page wide">
      <div className="task-tab-head">
        <div>
          <h3>Context the agent receives</h3>
          <p className="muted">
            Combined global + project + task + repositories prompt ·{" "}
            <span className="mono">{ctx.combined.length.toLocaleString()} chars · ~{tokens.toLocaleString()} tokens</span>
          </p>
        </div>
        <div className="row" style={{ gap: 8 }}>
          <div className="seg" role="tablist" aria-label="Context view">
            <button type="button" role="tab" aria-selected={!raw} className={raw ? "" : "on"} onClick={() => setRaw(false)}>Rendered</button>
            <button type="button" role="tab" aria-selected={raw} className={raw ? "on" : ""} onClick={() => setRaw(true)}>Raw</button>
          </div>
          <button type="button" className="btn small" onClick={copy}>{copied ? "✓ Copied" : "Copy"}</button>
        </div>
      </div>
      {raw ? (
        <pre className="combined ctx-raw task-ctx-raw">{ctx.combined}</pre>
      ) : (
        <div className="panel task-ctx-read">
          <div className="guide-prose sk-prose">
            <Markdown>{ctx.combined}</Markdown>
          </div>
        </div>
      )}
    </div>
  );
}

export default function TaskView({ taskId, initialDoc, initialSubtask, reviewId, showGit, project, repos, version, pipeline, onSetPipeline, onBack, onDeleted, onOpenTask, onOpenTerminal, onReopenTerminal, onAttachSession, onError }) {
  const [task, setTask] = useState(null);
  const [board, setBoard] = useState(null);
  const [tab, setTab] = useState(reviewId != null ? "review" : initialDoc ? "docs" : showGit ? "git" : "subtasks");
  const [reviewTarget, setReviewTarget] = useState(reviewId);
  const [pipeBusy, setPipeBusy] = useState(false);
  const [showLearnings, setShowLearnings] = useState(false);
  const [showAgentConfig, setShowAgentConfig] = useState(false);
  const [autopilotState, setAutopilotState] = useState(null);
  const taskPath = `#/project/${project.id}/task/${taskId}`;

  // Keep active tab in sync when navigating via deep-links on the same mounted task.
  useEffect(() => {
    if (reviewId != null) { setTab("review"); setReviewTarget(reviewId); }
    else if (initialDoc) setTab("docs");
    else if (showGit) setTab("git");
  }, [reviewId, initialDoc, showGit]);
  const openSubtask = (id) => { window.location.hash = `${taskPath}/subtask/${id}`; };
  const [menu, setMenu] = useState(false);
  useEffect(() => {
    if (!menu) return;
    const close = () => setMenu(false);
    window.addEventListener("click", close);
    return () => window.removeEventListener("click", close);
  }, [menu]);

  const loadAutopilot = () => api.autopilot(taskId, localStorage.getItem("cli") || "copilot").then(setAutopilotState).catch(() => {});

  useEffect(() => {
    Promise.all([api.task(taskId), api.taskBoard(taskId)])
      .then(([e, b]) => { setTask(e); setBoard(b); })
      .catch((e) => onError(e.message));
    loadAutopilot();
  }, [taskId, version]);

  // Keep local board-driven pipeline status synced while viewing this task.
  useEffect(() => {
    if (!pipeline || !board || !task || !onSetPipeline) return;
    const flat = Object.values(board.columns).flat();
    const cur = flat.find((s) => s.id === pipeline.subtaskId);
    if (!cur) return;
    if (cur.status === "IN_REVIEW" && !pipeline.reviewed) {
      onSetPipeline((p) => (p ? { ...p, stage: "approval", reviewed: true } : null));
      onOpenTerminal(task, "reviewer", true, "", pipeline.reviewerCli || "");
    } else if (cur.status === "DONE" && pipeline.stage !== "done") {
      onSetPipeline((p) => (p ? { ...p, stage: "done" } : null));
    }
  }, [board, pipeline, task]);

  const startPipeline = async () => {
    if (pipeBusy || !task) return;
    setPipeBusy(true);
    try {
      onError("");
      const res = await api.preparePipeline(task.id);
      onSetPipeline?.({
        taskTitle: task.title,
        subtaskId: res.subtask_id,
        subtaskTitle: res.subtask_title,
        checkpointId: res.checkpoint_id,
        executorCli: res.executor_cli || "",
        reviewerCli: res.reviewer_cli || "",
        stage: "executor",
        reviewed: false,
      });
      onOpenTerminal(task, "executor", true, "", res.executor_cli || "");
    } catch (e) {
      onError(e.message);
    } finally {
      setPipeBusy(false);
    }
  };

  const run = async (fn) => { try { onError(""); await fn(); } catch (e) { onError(e.message); } };

  if (!task || !board) return <div className="topbar task-topbar" style={{ minHeight: 150 }}><span className="skeleton" style={{ height: 24, width: 320 }} /></div>;

  const move = (subtask, target) => run(async () => {
    if (target === "DONE") {
      if (subtask.status !== "IN_REVIEW") throw new Error("Only subtasks in review can be approved (DONE).");
      return api.approve(subtask.id);
    }
    let reason;
    if (target === "BLOCKED") {
      reason = await dialog.prompt("Block reason:", "", { title: "Block subtask", confirmText: "Block" });
      if (!reason) return;
    }
    return api.setStatus(subtask.id, target, reason);
  });

  const allSubtasks = Object.values(board.columns).flat();
  const subtaskCounts = Object.fromEntries(Object.entries(board.columns).map(([k, v]) => [k, v.length]));
  const subtaskTotal = allSubtasks.length;
  const tabBtn = (key, label, n) => (
    <button key={key} type="button" role="tab" aria-selected={tab === key}
      className={`tab ${tab === key ? "active" : ""}`} onClick={() => setTab(key)}>
      {label}{n ? <span className="tab-count">{n}</span> : null}
    </button>
  );

  return (
    <>
      <div className="topbar task-topbar">
        <div className="task-title-row">
          <div className="task-title">
            <div className="crumbs"><a href="#/">Projects</a> <span>›</span> <a href={`#/project/${project.id}`}>{project.name}</a> <span>›</span> <span>Task #{task.id}</span></div>
            <h1>{task.title}</h1>
            <div className="project-meta">
              <span className={`badge status-${task.status}`}>{task.status.replace("_", " ")}</span>
              {task.archived && <span className="badge">archived</span>}
              <span className={`badge prio-${task.priority}`}>{task.priority}</span>
              {task.branch_name && <span className="badge" title="Git branch">⎇ {task.branch_name}</span>}
              {task.repos.some((r) => r.worktree_path) && (
                <button type="button" className="badge src-git wt-pill-btn" onClick={() => setTab("git")}
                  title="Running in an isolated git worktree (click to view or clean up)">
                  ⎇ worktree
                </button>
              )}
              <span className="badge" title={task.repos.map((r) => r.path).join("\n")}>🗂 {task.repos.map((r) => r.name).join(", ")}</span>
              <span className="progress-block">
                <SubtaskBar counts={subtaskCounts} />
                <span className="muted">{subtaskCounts.DONE || 0}/{subtaskTotal} subtasks done</span>
              </span>
            </div>
          </div>
          <div className="row task-actions">
            {board.ready_subtask_ids.length > 0 && task.status !== "DONE" && (
              <button type="button" className="btn small" disabled={pipeBusy} onClick={startPipeline}
                title="Assisted pipeline: create branch/worktree & checkpoint → launch Executor → auto-launch Reviewer on IN_REVIEW → pause for human approval">
                {pipeBusy ? "Preparing…" : `▶ Run next (#${board.ready_subtask_ids[0]})`}
              </button>
            )}
            {task.status !== "DONE" && subtaskTotal > 0 && subtaskCounts.DONE < subtaskTotal && (
              <AutopilotMenu
                task={task}
                state={autopilotState}
                disabled={pipeBusy}
                onRefresh={loadAutopilot}
                onOpenConfig={() => setShowAgentConfig(true)}
                onError={onError}
              />
            )}
            {(task.status === "DONE" || (subtaskTotal > 0 && subtaskCounts.DONE === subtaskTotal)) && (
              <button type="button" className="btn small" onClick={() => setShowLearnings(true)}
                title="Extract retrospective learnings into Knowledge Guides or Project Context">
                ✦ Extract learnings
              </button>
            )}
            <button type="button" className="btn small" onClick={() => setShowAgentConfig(true)}
              title="Configure per-task CLI, account, and model overrides for Executor, Reviewer, and Planner">
              ⚙ Agents{task.agent_overrides && Object.keys(task.agent_overrides).length > 0 ? " •" : ""}
            </button>
            <ModeMenu className="btn small primary" label="▸ Terminal" title="Open an agent terminal with a mode and CLI (it persists when you switch tabs)"
              onPick={(mode, cli) => onOpenTerminal(task, mode, false, "", cli)} />
            <div className="menu-wrap" onClick={(e) => e.stopPropagation()}>
              <button type="button" className="icon-btn" title="More" aria-label="Task actions" onClick={() => setMenu(!menu)}>⋯</button>
              {menu && (
                <div className="menu">
                  <button type="button" className="menu-item" onClick={() => { setMenu(false); setShowLearnings(true); }}>
                    ✦ Extract learnings…
                  </button>
                  <button type="button" className="menu-item" onClick={() => { setMenu(false); run(async () => {
                    await api.archiveTask(task.id, !task.archived);
                    if (!task.archived) onBack();
                    else setTask(await api.task(task.id));
                  }); }}>{task.archived ? "Unarchive task" : "Archive task"}</button>
                  <button type="button" className="menu-item danger" onClick={() => { setMenu(false); run(async () => {
                    if (!(await dialog.confirm(`Delete task "${task.title}" and its subtasks?`, { danger: true, confirmText: "Delete" }))) return;
                    await api.deleteTask(task.id);
                    onDeleted();
                  }); }}>Delete task…</button>
                </div>
              )}
            </div>
          </div>
        </div>
        <div className="tabs task-tabs-bar" role="tablist" aria-label="Task sections">
          {tabBtn("subtasks", "Subtasks", subtaskTotal)}
          {tabBtn("activity", "Activity")}
          {tabBtn("docs", "Documents")}
          {tabBtn("notes", "Notes")}
          {tabBtn("sessions", "Sessions")}
          {tabBtn("git", "Git")}
          {tabBtn("review", "Review", subtaskCounts.IN_REVIEW)}
          {tabBtn("checkpoints", "Checkpoints")}
          {tabBtn("details", "Details")}
          {tabBtn("agent", "Agent context")}
        </div>
      </div>

      <AutopilotStrip
        task={task}
        state={autopilotState}
        onRefresh={() => { loadAutopilot(); api.taskBoard(taskId).then(setBoard).catch(() => {}); }}
        onAttachSession={onAttachSession}
        onOpenReview={(sid) => { if (sid) setReviewTarget(sid); setTab("review"); }}
        onOpenLearnings={() => setShowLearnings(true)}
        onError={onError}
      />

      {pipeline && (
        <div className="pipe-strip">
          <div className="pipe-info">
            <span className="badge badge-active">Pipeline</span>
            <strong>#{pipeline.subtaskId} {pipeline.subtaskTitle}</strong>
            <div className="pipe-steps">
              <span className={`pipe-step ${pipeline.checkpointId ? "done" : "warn"}`}>
                {pipeline.checkpointId ? `1. Checkpoint #${pipeline.checkpointId}` : "1. Checkpoint skipped"}
              </span>
              <span className={`pipe-step ${pipeline.stage === "executor" ? "active" : "done"}`}>2. Executor</span>
              <span className={`pipe-step ${pipeline.stage === "approval" ? "active" : pipeline.stage === "done" ? "done" : ""}`}>3. Verify &amp; Reviewer</span>
              <span className={`pipe-step ${pipeline.stage === "approval" ? "warn" : pipeline.stage === "done" ? "done" : ""}`}>4. Human approval</span>
            </div>
          </div>
          <div className="row" style={{ gap: 6, flexWrap: "wrap" }}>
            {pipeline.stage === "approval" && (
              <>
                <button type="button" className="btn small" onClick={() => { setReviewTarget(pipeline.subtaskId); setTab("review"); }}>Review code</button>
                <button type="button" className="btn small good" onClick={() => run(() => api.approve(pipeline.subtaskId))}>✓ Approve</button>
              </>
            )}
            {pipeline.stage === "done" && board.ready_subtask_ids.length > 0 && (
              <button type="button" className="btn small primary" disabled={pipeBusy} onClick={startPipeline}>
                ▶ Next (#{board.ready_subtask_ids[0]})
              </button>
            )}
            <button type="button" className="btn small" onClick={() => onSetPipeline?.(null)}>Dismiss</button>
          </div>
        </div>
      )}

      {tab === "subtasks" && (
        <KanbanBoard
          columns={COLUMNS}
          data={board.columns}
          readyIds={new Set(board.ready_subtask_ids)}
          addPlaceholder="New subtask… (Enter)"
          emptyText="No subtasks"
          onAdd={(title) => run(() => api.createSubtask(task.id, { title }))}
          onOpen={(t) => openSubtask(t.id)}
          onMove={move}
          renderCard={(t) => (
            <>
              <div className="title">{t.title}</div>
              <div className="meta">
                <span className={`badge prio-${t.priority}`}>{t.priority}</span>
                {t.depends_on.length > 0 && <span>⛓ {t.depends_on.map((d) => `#${d}`).join(" ")}</span>}
                {t.acceptance_criteria.length > 0 && <span>✓ {t.acceptance_criteria.length}</span>}
                {t.status === "DONE" && t.approved_by?.startsWith("agent:") && (
                  <span className="badge good" style={{ fontSize: 10.5 }} title={`Approved by ${t.approved_by}`}>✓ Reviewer</span>
                )}
                <span>#{t.id}</span>
              </div>
              {t.status === "BLOCKED" && t.blocked_reason && <div className="blocked-reason">{t.blocked_reason}</div>}
              {t.status === "IN_REVIEW" && (
                <div className="row" style={{ marginTop: 8 }}>
                  <button type="button" className="btn small" onClick={(e) => { e.stopPropagation(); setReviewTarget(t.id); setTab("review"); }}>Review code</button>
                  <button type="button" className="btn good small" onClick={(e) => { e.stopPropagation(); run(() => api.approve(t.id)); }}>Approve</button>
                </div>
              )}
            </>
          )}
        />
      )}
      {tab === "activity" && <ActivityFeed scope="task" taskId={task.id} projectId={project.id} version={version} onError={onError} />}
      {tab === "docs" && <DocsView task={task} initialDoc={initialDoc} projectId={project.id} version={version} onOpenTask={onOpenTask}
        onPlan={(name) => onOpenTerminal(task, "planner", true, name)} onError={onError} />}
      {tab === "notes" && <NotesView taskId={task.id} version={version} onError={onError} />}
      {tab === "sessions" && <SessionsView taskId={task.id} version={version} onReopen={onReopenTerminal}
        onStartTerminal={() => onOpenTerminal(task, "executor", false, "")} onError={onError} />}
      {tab === "git" && <GitView task={task} version={version} onError={onError} />}
      {tab === "checkpoints" && <Checkpoints key={task.id} taskId={task.id} version={version} onError={onError} />}
      {tab === "review" && <ReviewView task={task} subtasks={allSubtasks} target={reviewTarget} onSelect={setReviewTarget}
        onReview={() => onOpenTerminal(task, "reviewer", true)}
        version={version} onError={onError} onDecision={() => api.taskBoard(taskId).then(setBoard)} />}
      {tab === "details" && <Details key={task.updated_at} task={task} project={project} repos={repos} version={version} onError={onError} />}
      {tab === "agent" && <AgentContext taskId={task.id} version={version} onError={onError} />}

      <AnimatePresence mode="wait">
        {allSubtasks.some((s) => s.id === initialSubtask) && <SubtaskDrawer key={initialSubtask} subtaskId={initialSubtask}
          subtasks={allSubtasks} version={version} onOpen={openSubtask} onClose={() => { window.location.hash = taskPath; }}
          onReview={() => { window.location.hash = `${taskPath}/review/${initialSubtask}`; }} onError={onError} />}
      </AnimatePresence>
      <AnimatePresence>
        {showLearnings && <LearningsModal task={task} onClose={() => setShowLearnings(false)} onError={onError} />}
      </AnimatePresence>
      {showAgentConfig && (
        <TaskAgentConfigModal
          task={task}
          onClose={() => setShowAgentConfig(false)}
          onSaved={() => { api.task(taskId).then(setTask).catch(() => {}); loadAutopilot(); }}
          onError={onError}
        />
      )}
    </>
  );
}
