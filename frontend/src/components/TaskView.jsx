import React, { useCallback, useEffect, useRef, useState } from "react";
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
import useFocusTrap from "../useFocusTrap.js";

const COLUMNS = [
  ["TODO", "To do"], ["IN_PROGRESS", "In progress"], ["BLOCKED", "Blocked"],
  ["IN_REVIEW", "In review"], ["DONE", "Done"],
];
const TASK_STATUSES = [
  ["TODO", "To do"], ["IN_PROGRESS", "In progress"], ["DONE", "Done"],
];
const PRIORITIES = ["LOW", "MEDIUM", "HIGH", "CRITICAL"];

const taskSnapshot = (task) => ({
  title: task.title,
  description: task.description,
  priority: task.priority,
  branch_name: task.branch_name || "",
  epic_id: task.epic_id ?? null,
});

function Details({ task, project, repos, version, onDirtyChange, onError }) {
  const [baseline, setBaseline] = useState(() => ({ form: taskSnapshot(task), extra: [...task.repo_ids] }));
  const [form, setForm] = useState(() => taskSnapshot(task));
  const [extra, setExtra] = useState(() => [...task.repo_ids]);
  const [saving, setSaving] = useState(false);

  const dirty = Object.keys(baseline.form).some((k) => form[k] !== baseline.form[k])
    || JSON.stringify([...extra].sort()) !== JSON.stringify([...baseline.extra].sort());

  // Sync incoming SSE updates only when there are no unsaved edits, so background events never wipe user input.
  useEffect(() => {
    if (dirty) return;
    const nextForm = taskSnapshot(task);
    const nextExtra = [...task.repo_ids];
    setBaseline({ form: nextForm, extra: nextExtra });
    setForm(nextForm);
    setExtra(nextExtra);
  }, [task.id, task.title, task.description, task.priority, task.branch_name, task.epic_id, JSON.stringify(task.repo_ids)]);

  useEffect(() => {
    onDirtyChange?.(dirty);
    return () => onDirtyChange?.(false);
  }, [dirty, onDirtyChange]);

  const set = (k) => (e) => setForm((prev) => ({ ...prev, [k]: e.target.value }));

  const save = async () => {
    if (!dirty || saving) return;
    setSaving(true);
    try {
      onError("");
      await api.updateTask(task.id, { ...form, repo_ids: extra });
      setBaseline({ form: { ...form }, extra: [...extra] });
    } catch (e) {
      onError(e?.message || String(e));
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
          <h2>Task details</h2>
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
              <h3>Task documents</h3>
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
              <EpicSelect value={form.epic_id} onChange={(v) => setForm((prev) => ({ ...prev, epic_id: v }))} onError={onError} />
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
            <span className="tpl-side-label">Task skills <span className="field-opt">saves immediately</span></span>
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
  useEffect(() => { api.taskContext(taskId).then(setCtx).catch((e) => onError(e?.message || String(e))); }, [taskId, version]);
  if (!ctx) return <div className="page wide"><span className="skeleton" style={{ height: 320 }} /></div>;
  const tokens = Math.round(ctx.combined.length / 4);
  const copy = () => navigator.clipboard.writeText(ctx.combined)
    .then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500); })
    .catch(() => onError("Could not copy to clipboard. Check browser clipboard permissions."));
  return (
    <div className="page wide">
      <div className="task-tab-head">
        <div>
          <h2>Context the agent receives</h2>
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

function ShortcutsModal({ onClose }) {
  const ref = useRef(null);
  useFocusTrap(ref, true, onClose);
  const rows = [
    [["Ctrl/⌘", "K"], "Open Command Palette (search + active task actions)"],
    [["Ctrl", "`"], "Toggle the Terminal Dock open or minimized"],
    [["/"], "Focus the subtask board filter"],
    [["n"], "Focus the “New subtask” input on the Subtasks tab"],
    [["1", "–", "5"], "Switch tabs (Subtasks, Code & Review, Docs, Activity, Settings)"],
    [["?"], "Open this shortcuts & workflow guide"],
  ];
  return (
    <div className="modal-bg" onClick={onClose}>
      <div ref={ref} className="modal shortcuts-modal" role="dialog" aria-modal="true" aria-labelledby="shortcuts-title" tabIndex={-1} onClick={(e) => e.stopPropagation()}>
        <div className="row" style={{ justifyContent: "space-between", marginBottom: 8 }}>
          <h2 id="shortcuts-title" style={{ margin: 0 }}>Task Workspace shortcuts &amp; guide</h2>
          <button type="button" className="icon-btn" aria-label="Close" onClick={onClose}>×</button>
        </div>
        <div className="shortcuts-grid">
          {rows.map(([keys, desc]) => (
            <div key={desc} className="shortcuts-row">
              <span className="shortcuts-keys">
                {keys.map((k, i) => k === "–" ? <span key={i} className="muted">–</span> : <kbd key={i} className="kbd">{k}</kbd>)}
              </span>
              <span>{desc}</span>
            </div>
          ))}
        </div>
        <div className="panel shortcuts-guide">
          <strong>Launch modes at a glance</strong>
          <p className="muted">
            <b>▸ Terminal</b> opens a manual persistent tmux session (Executor, Planner, Reviewer, or Researcher).{" "}
            <b>▶ Run → Run next</b> runs one subtask step-by-step and pauses for your review.{" "}
            <b>▶ Run → Autopilot</b> loops Executor → Verify → Reviewer across subtasks, pausing for your approval after each subtask by default.
          </p>
        </div>
        <div className="row" style={{ justifyContent: "flex-end", marginTop: 10 }}>
          <button type="button" className="btn small primary" onClick={onClose}>Done</button>
        </div>
      </div>
    </div>
  );
}

export default function TaskView({ taskId, initialDoc, initialSubtask, reviewId, showGit, project, repos, version, pipeline, activeAgentCount = 0, onPageTitle, onRegisterTaskCommands, onSetPipeline, onBack, onDeleted, onOpenTask, onOpenTerminal, onReopenTerminal, onAttachSession, onError }) {
  const [task, setTask] = useState(null);
  const [board, setBoard] = useState(null);
  const [tab, setTab] = useState(reviewId != null || showGit ? "code" : initialDoc ? "docs" : "subtasks");
  const [codeSub, setCodeSub] = useState(showGit ? "git" : "review");
  const [docsSub, setDocsSub] = useState("docs");
  const [activitySub, setActivitySub] = useState("timeline");
  const [settingsSub, setSettingsSub] = useState("details");
  const [reviewTarget, setReviewTarget] = useState(reviewId);
  const [pipeBusy, setPipeBusy] = useState(false);
  const [statusBusy, setStatusBusy] = useState(false);
  const [showLearnings, setShowLearnings] = useState(false);
  const [showAgentConfig, setShowAgentConfig] = useState(false);
  const [showShortcuts, setShowShortcuts] = useState(false);
  const [autopilotState, setAutopilotState] = useState(null);
  const [bridgeNotice, setBridgeNotice] = useState("");
  const dirtyRef = useRef(false);
  const setDirty = useCallback((d) => { dirtyRef.current = Boolean(d); }, []);
  const taskPath = `#/project/${project.id}/task/${taskId}`;

  // Keep active tab and sub-tab synced when navigating via hash deep-links on the same mounted task.
  useEffect(() => {
    if (reviewId != null) { setTab("code"); setCodeSub("review"); setReviewTarget(reviewId); }
    else if (initialDoc) { setTab("docs"); setDocsSub("docs"); }
    else if (showGit) { setTab("code"); setCodeSub("git"); }
  }, [reviewId, initialDoc, showGit]);

  const confirmLeaveDirty = async () => {
    if (!dirtyRef.current) return true;
    const ok = await dialog.confirm("Discard unsaved changes before switching views?", { danger: true, confirmText: "Discard" });
    if (ok) dirtyRef.current = false;
    return ok;
  };

  const switchTab = async (nextTab, subSetter, subVal) => {
    if (nextTab === tab && (!subSetter || subVal === undefined)) return;
    if (!(await confirmLeaveDirty())) return;
    setTab(nextTab);
    if (subSetter && subVal !== undefined) subSetter(subVal);
  };

  const switchSub = async (current, next, setter) => {
    if (current === next) return;
    if (!(await confirmLeaveDirty())) return;
    setter(next);
  };

  const openSubtask = (id) => { window.location.hash = `${taskPath}/subtask/${id}`; };
  const [menu, setMenu] = useState(false);
  useEffect(() => {
    if (!menu) return;
    const close = () => setMenu(false);
    const onKey = (e) => { if (e.key === "Escape") setMenu(false); };
    window.addEventListener("click", close);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("click", close);
      window.removeEventListener("keydown", onKey);
    };
  }, [menu]);

  const loadAutopilot = () => api.autopilot(taskId, localStorage.getItem("cli") || "copilot").then(setAutopilotState).catch(() => {});

  useEffect(() => {
    Promise.all([api.task(taskId), api.taskBoard(taskId)])
      .then(([e, b]) => { setTask(e); setBoard(b); })
      .catch((e) => onError(e?.message || String(e)));
    loadAutopilot();
  }, [taskId, version]);

  useEffect(() => {
    if (!task) return;
    onPageTitle?.(`${task.title} · Agentic Workspace`);
    return () => onPageTitle?.("Agentic Workspace");
  }, [task?.title, onPageTitle]);

  useEffect(() => {
    if (!task || !onRegisterTaskCommands) return;
    const cmds = [
      { title: `Task: Open Executor terminal`, context: `#${task.id} ${task.title}`, kind: "Task", run: () => onOpenTerminal(task, "executor", false, "") },
      { title: `Task: Open Reviewer terminal`, context: `#${task.id} ${task.title}`, kind: "Task", run: () => onOpenTerminal(task, "reviewer", false, "") },
      { title: `Task: Open Planner terminal`, context: `#${task.id} ${task.title}`, kind: "Task", run: () => onOpenTerminal(task, "planner", false, "") },
      { title: `Task: Code & Review`, context: `#${task.id} ${task.title}`, kind: "Task", run: () => switchTab("code", setCodeSub, "review") },
      { title: `Task: Git & Verification`, context: `#${task.id} ${task.title}`, kind: "Task", run: () => switchTab("code", setCodeSub, "git") },
      { title: `Task: Checkpoints`, context: `#${task.id} ${task.title}`, kind: "Task", run: () => switchTab("code", setCodeSub, "checkpoints") },
      { title: `Task: Configure agent profiles`, context: `#${task.id} ${task.title}`, kind: "Task", run: () => setShowAgentConfig(true) },
      { title: `Task: Extract learnings`, context: `#${task.id} ${task.title}`, kind: "Task", run: () => setShowLearnings(true) },
      ...(task.status !== "DONE" ? [{ title: `Task: Mark task Done`, context: `#${task.id} ${task.title}`, kind: "Task", run: () => setTaskStatus("DONE") }] : []),
    ];
    onRegisterTaskCommands(cmds);
    return () => onRegisterTaskCommands([]);
  }, [task?.id, task?.title, task?.status, onRegisterTaskCommands]);

  // Operate-mode keyboard shortcuts (strictly ignored inside inputs, xterm, or open modals/dialogs).
  useEffect(() => {
    const onKey = (e) => {
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || e.isComposing) return;
      const t = e.target;
      if (t && (t.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(t.tagName) || t.closest?.(".xterm"))) return;
      if (document.querySelector(".modal-bg, .overlay, dialog[open]")) return;
      if (e.key === "?") {
        e.preventDefault();
        setShowShortcuts(true);
      } else if (e.key === "/") {
        const el = document.querySelector("[data-board-filter]");
        if (el) { e.preventDefault(); el.focus(); }
      } else if (e.key === "n" || e.key === "N") {
        const el = document.querySelector("[data-board-add]");
        if (el) { e.preventDefault(); el.focus(); }
      } else if (["1", "2", "3", "4", "5"].includes(e.key)) {
        const order = ["subtasks", "code", "docs", "activity", "settings"];
        e.preventDefault();
        switchTab(order[Number(e.key) - 1]);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [tab]);

  const activeAutopilotRun = autopilotState?.run && ["running", "paused", "waiting_human"].includes(autopilotState.run.status);

  const startPipeline = async () => {
    if (pipeBusy || !task || activeAutopilotRun) return;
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
      onError(e?.message || String(e));
    } finally {
      setPipeBusy(false);
    }
  };

  const run = async (fn) => {
    try {
      onError("");
      return await fn();
    } catch (e) {
      onError(e?.message || String(e));
      throw e;
    }
  };

  const setTaskStatus = async (nextStatus) => {
    if (!task || statusBusy || nextStatus === task.status) return;
    setStatusBusy(true);
    try {
      onError("");
      const updated = await api.setTaskStatus(task.id, nextStatus);
      setTask((prev) => (prev ? { ...prev, ...updated, status: nextStatus } : updated));
    } catch (e) {
      onError(e?.message || String(e));
    } finally {
      setStatusBusy(false);
    }
  };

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
  const allSubtasksDone = subtaskTotal > 0 && subtaskCounts.DONE === subtaskTotal;
  const readySubtask = board.ready_subtask_ids.length > 0
    ? allSubtasks.find((s) => s.id === board.ready_subtask_ids[0]) || { id: board.ready_subtask_ids[0], title: "" }
    : null;
  const canRunWork = task.status !== "DONE" && subtaskTotal > 0 && subtaskCounts.DONE < subtaskTotal;

  const tabBtn = (key, label, n) => (
    <button key={key} type="button" role="tab" aria-selected={tab === key}
      className={`tab ${tab === key ? "active" : ""}`} onClick={() => switchTab(key)}>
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
              <select
                className={`input task-status-select status-${task.status}`}
                aria-label="Task status"
                value={task.status}
                disabled={statusBusy}
                onChange={(e) => setTaskStatus(e.target.value)}
              >
                {TASK_STATUSES.map(([val, label]) => <option key={val} value={val}>{label}</option>)}
              </select>
              {task.archived && <span className="badge">archived</span>}
              <span className={`badge prio-${task.priority}`}>{task.priority}</span>
              {task.branch_name && <span className="badge" title="Git branch">⎇ {task.branch_name}</span>}
              {task.repos.some((r) => r.worktree_path) && (
                <button type="button" className="badge src-git wt-pill-btn" onClick={() => switchTab("code", setCodeSub, "git")}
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
            {allSubtasksDone && task.status !== "DONE" && (
              <button type="button" className="btn small good" disabled={statusBusy} onClick={() => setTaskStatus("DONE")}>
                ✓ Mark task Done
              </button>
            )}
            {canRunWork && (
              <AutopilotMenu
                task={task}
                state={autopilotState}
                disabled={pipeBusy}
                readySubtask={readySubtask}
                pipeBusy={pipeBusy}
                onStartPipeline={startPipeline}
                onBridgeWarn={setBridgeNotice}
                onRefresh={loadAutopilot}
                onOpenConfig={() => setShowAgentConfig(true)}
                onError={onError}
              />
            )}
            <ModeMenu className="btn small primary" label="▸ Terminal" title="Open an agent terminal with a mode and CLI (it persists when you switch tabs)"
              onPick={(mode, cli) => onOpenTerminal(task, mode, false, "", cli)} />
            <button type="button" className="btn small hide-sm" onClick={() => setShowAgentConfig(true)}
              title="Configure per-task CLI, account, and model overrides for Executor, Reviewer, and Planner">
              ⚙ Agents{task.agent_overrides && Object.keys(task.agent_overrides).length > 0 ? " •" : ""}
            </button>
            <button type="button" className="icon-btn hide-sm" title="Keyboard shortcuts & workflow guide (?)" aria-label="Shortcuts and help" onClick={() => setShowShortcuts(true)}>?</button>
            <div className="menu-wrap" onClick={(e) => e.stopPropagation()}>
              <button type="button" className="icon-btn" title="More task actions" aria-label="Task actions" aria-expanded={menu} onClick={() => setMenu(!menu)}>⋯</button>
              {menu && (
                <div className="menu" role="menu">
                  <button type="button" role="menuitem" className="menu-item" onClick={() => { setMenu(false); setShowAgentConfig(true); }}>
                    ⚙ Task agent profiles…
                  </button>
                  <button type="button" role="menuitem" className="menu-item" onClick={() => { setMenu(false); setShowLearnings(true); }}>
                    ✦ Extract learnings…
                  </button>
                  {task.status !== "DONE" ? (
                    <button type="button" role="menuitem" className="menu-item" onClick={() => { setMenu(false); setTaskStatus("DONE"); }}>
                      ✓ Mark task Done
                    </button>
                  ) : (
                    <button type="button" role="menuitem" className="menu-item" onClick={() => { setMenu(false); setTaskStatus("IN_PROGRESS"); }}>
                      ↺ Reopen task
                    </button>
                  )}
                  <button type="button" role="menuitem" className="menu-item" onClick={() => { setMenu(false); run(async () => {
                    await api.archiveTask(task.id, !task.archived);
                    if (!task.archived) onBack();
                    else setTask(await api.task(task.id));
                  }); }}>{task.archived ? "Unarchive task" : "Archive task"}</button>
                  <button type="button" role="menuitem" className="menu-item danger" onClick={() => { setMenu(false); run(async () => {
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
          {tabBtn("code", "Code & Review", subtaskCounts.IN_REVIEW)}
          {tabBtn("docs", "Docs & Notes")}
          {tabBtn("activity", "Activity")}
          {tabBtn("settings", "Settings")}
        </div>
      </div>

      <AutopilotStrip
        task={task}
        state={autopilotState}
        bridgeNotice={bridgeNotice}
        onClearBridgeNotice={() => setBridgeNotice("")}
        onRefresh={() => { loadAutopilot(); api.taskBoard(taskId).then(setBoard).catch(() => {}); }}
        onAttachSession={onAttachSession}
        onOpenReview={(sid) => { if (sid) setReviewTarget(sid); switchTab("code", setCodeSub, "review"); }}
        onOpenLearnings={() => setShowLearnings(true)}
        onError={onError}
      />

      {pipeline && !activeAutopilotRun && (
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
                <button type="button" className="btn small" onClick={() => { setReviewTarget(pipeline.subtaskId); switchTab("code", setCodeSub, "review"); }}>Review code</button>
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
          isMoveDisabled={(t, target) => target === "DONE" && t.status !== "IN_REVIEW"}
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
            </>
          )}
          renderActions={(t) => t.status === "IN_REVIEW" ? (
            <>
              <button type="button" className="btn small" onClick={() => { setReviewTarget(t.id); switchTab("code", setCodeSub, "review"); }}>Review code</button>
              <button type="button" className="btn good small" onClick={() => run(() => api.approve(t.id))}>Approve</button>
            </>
          ) : null}
        />
      )}

      {tab === "code" && (
        <>
          <div className="task-subbar">
            <div className="seg" role="tablist" aria-label="Code and review views">
              <button type="button" role="tab" aria-selected={codeSub === "review"} className={codeSub === "review" ? "on" : ""}
                onClick={() => switchSub(codeSub, "review", setCodeSub)}>
                Review{subtaskCounts.IN_REVIEW ? ` (${subtaskCounts.IN_REVIEW})` : ""}
              </button>
              <button type="button" role="tab" aria-selected={codeSub === "git"} className={codeSub === "git" ? "on" : ""}
                onClick={() => switchSub(codeSub, "git", setCodeSub)}>
                Git
              </button>
              <button type="button" role="tab" aria-selected={codeSub === "checkpoints"} className={codeSub === "checkpoints" ? "on" : ""}
                onClick={() => switchSub(codeSub, "checkpoints", setCodeSub)}>
                Checkpoints
              </button>
            </div>
          </div>
          {codeSub === "review" && (
            <ReviewView
              task={task}
              subtasks={allSubtasks}
              target={reviewTarget}
              onSelect={setReviewTarget}
              onReview={() => onOpenTerminal(task, "reviewer", true)}
              onOpenGit={() => setCodeSub("git")}
              version={version}
              onError={onError}
              onDecision={() => api.taskBoard(taskId).then(setBoard)}
            />
          )}
          {codeSub === "git" && <GitView task={task} version={version} onError={onError} />}
          {codeSub === "checkpoints" && <Checkpoints key={task.id} taskId={task.id} activeAgentCount={activeAgentCount} version={version} onError={onError} />}
        </>
      )}

      {tab === "docs" && (
        <>
          <div className="task-subbar">
            <div className="seg" role="tablist" aria-label="Documents and notes">
              <button type="button" role="tab" aria-selected={docsSub === "docs"} className={docsSub === "docs" ? "on" : ""}
                onClick={() => switchSub(docsSub, "docs", setDocsSub)}>
                Documents
              </button>
              <button type="button" role="tab" aria-selected={docsSub === "notes"} className={docsSub === "notes" ? "on" : ""}
                onClick={() => switchSub(docsSub, "notes", setDocsSub)}>
                Notes
              </button>
            </div>
          </div>
          {docsSub === "docs" && (
            <DocsView task={task} initialDoc={initialDoc} projectId={project.id} version={version} onOpenTask={onOpenTask}
              onPlan={(name) => onOpenTerminal(task, "planner", true, name)} onDirtyChange={setDirty} onError={onError} />
          )}
          {docsSub === "notes" && <NotesView taskId={task.id} version={version} onError={onError} />}
        </>
      )}

      {tab === "activity" && (
        <>
          <div className="task-subbar">
            <div className="seg" role="tablist" aria-label="Activity and sessions">
              <button type="button" role="tab" aria-selected={activitySub === "timeline"} className={activitySub === "timeline" ? "on" : ""}
                onClick={() => switchSub(activitySub, "timeline", setActivitySub)}>
                Timeline
              </button>
              <button type="button" role="tab" aria-selected={activitySub === "sessions"} className={activitySub === "sessions" ? "on" : ""}
                onClick={() => switchSub(activitySub, "sessions", setActivitySub)}>
                Sessions
              </button>
            </div>
          </div>
          {activitySub === "timeline" && <ActivityFeed scope="task" taskId={task.id} projectId={project.id} version={version} onError={onError} />}
          {activitySub === "sessions" && (
            <SessionsView taskId={task.id} version={version} onReopen={onReopenTerminal}
              onStartTerminal={() => onOpenTerminal(task, "executor", false, "")} onError={onError} />
          )}
        </>
      )}

      {tab === "settings" && (
        <>
          <div className="task-subbar">
            <div className="seg" role="tablist" aria-label="Task settings">
              <button type="button" role="tab" aria-selected={settingsSub === "details"} className={settingsSub === "details" ? "on" : ""}
                onClick={() => switchSub(settingsSub, "details", setSettingsSub)}>
                Details
              </button>
              <button type="button" role="tab" aria-selected={settingsSub === "agent"} className={settingsSub === "agent" ? "on" : ""}
                onClick={() => switchSub(settingsSub, "agent", setSettingsSub)}>
                Agent context
              </button>
            </div>
          </div>
          {settingsSub === "details" && (
            <Details task={task} project={project} repos={repos} version={version} onDirtyChange={setDirty} onError={onError} />
          )}
          {settingsSub === "agent" && <AgentContext taskId={task.id} version={version} onError={onError} />}
        </>
      )}

      <AnimatePresence mode="wait">
        {allSubtasks.some((s) => s.id === initialSubtask) && <SubtaskDrawer key={initialSubtask} subtaskId={initialSubtask}
          subtasks={allSubtasks} version={version} onOpen={openSubtask} onClose={() => { window.location.hash = taskPath; }}
          onReview={() => { window.location.hash = `${taskPath}/review/${initialSubtask}`; }} onError={onError} />}
      </AnimatePresence>
      <AnimatePresence>
        {showLearnings && <LearningsModal task={task} onClose={() => setShowLearnings(false)} onError={onError} />}
      </AnimatePresence>
      {showShortcuts && <ShortcutsModal onClose={() => setShowShortcuts(false)} />}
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
