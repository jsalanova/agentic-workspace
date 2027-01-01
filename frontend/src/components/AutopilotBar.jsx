import React, { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../api.js";
import { BRIDGE_HTTP } from "./TerminalView.jsx";
import { dialog } from "./Dialog.jsx";
import useFocusTrap from "../useFocusTrap.js";

const CLIS = [
  { id: "copilot", label: "Copilot CLI" },
  { id: "agy", label: "Antigravity (agy)" },
  { id: "claude", label: "Claude CLI" },
];

const EFFORTS = {
  copilot: ["minimal", "low", "medium", "high", "xhigh", "max"],
  agy: ["none", "low", "medium", "high", "xhigh", "max"],
};

const fmtProfile = (p, fallbackCli = "") => {
  if (!p) return fallbackCli ? `${fallbackCli} (default)` : "Active CLI default";
  const parts = [p.cli || fallbackCli || "active CLI"];
  if (p.account && (!p.cli || p.cli === "copilot")) parts.push(`@${p.account}`);
  if (p.model) parts.push(p.model);
  if (p.effort) parts.push(p.effort);
  return parts.join(" · ");
};

async function bridgePost(path, body = {}) {
  try {
    const res = await fetch(`${BRIDGE_HTTP}${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      const detail = typeof data?.detail === "string" ? data.detail : `HTTP ${res.status}`;
      return { ok: false, error: detail };
    }
    const data = await res.json().catch(() => null);
    return { ok: true, data };
  } catch (e) {
    return { ok: false, error: e?.message || "Cannot reach host terminal bridge" };
  }
}

export function TaskAgentConfigModal({ task, activeCli = "", onClose, onSaved, onError }) {
  const [cfg, setCfg] = useState(null);
  const [catalog, setCatalog] = useState({});
  const [accounts, setAccounts] = useState([]);
  const [draft, setDraft] = useState({ executor: {}, reviewer: {}, planner: {} });
  const [saving, setSaving] = useState(false);
  const [localError, setLocalError] = useState("");
  const [loadFailed, setLoadFailed] = useState(false);
  const modalRef = useRef(null);
  const fallbackCli = activeCli || localStorage.getItem("cli") || "copilot";

  useFocusTrap(modalRef, true, onClose);

  const loadConfig = () => {
    setLoadFailed(false);
    setLocalError("");
    setCfg(null);
    Promise.all([
      api.taskAgentConfig(task.id, fallbackCli),
      api.modelCatalog().catch(() => ({})),
      fetch(`${BRIDGE_HTTP}/accounts`).then((r) => r.json()).catch(() => ({ accounts: [] })),
    ]).then(([c, cat, acc]) => {
      setCfg(c);
      setCatalog(cat || {});
      setAccounts(acc?.accounts || []);
      setDraft({
        executor: { ...(c.overrides?.executor || {}) },
        reviewer: { ...(c.overrides?.reviewer || {}) },
        planner: { ...(c.overrides?.planner || {}) },
      });
    }).catch((e) => {
      setLoadFailed(true);
      setLocalError(e?.message || String(e));
    });
  };

  useEffect(() => {
    loadConfig();
  }, [task.id, fallbackCli]);

  const setField = (role, key, val) => {
    setDraft((prev) => ({
      ...prev,
      [role]: { ...(prev[role] || {}), [key]: val || null },
    }));
  };

  const save = async (e) => {
    e.preventDefault();
    setSaving(true);
    setLocalError("");
    try {
      onError?.("");
      const cleaned = {};
      for (const role of ["executor", "reviewer", "planner"]) {
        const cur = draft[role] || {};
        const item = Object.fromEntries(Object.entries(cur).filter(([, v]) => v));
        if (Object.keys(item).length) cleaned[role] = item;
      }
      const updated = await api.setTaskAgentConfig(task.id, { overrides: cleaned });
      onSaved?.(updated);
      onClose();
    } catch (err) {
      setLocalError(err?.message || String(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="modal-bg" onClick={onClose}>
      <form ref={modalRef} className="modal agent-cfg-modal" role="dialog" aria-modal="true" aria-labelledby="agent-cfg-title" tabIndex={-1} onClick={(e) => e.stopPropagation()} onSubmit={save}>
        <div className="row" style={{ justifyContent: "space-between", alignItems: "flex-start" }}>
          <div>
            <h2 id="agent-cfg-title" style={{ margin: 0 }}>Task agent profiles</h2>
            <p className="muted" style={{ margin: "4px 0 0", fontSize: 12.5 }}>
              Override CLI, account, or model for <b>#{task.id} · {task.title}</b>. Leave empty to inherit global defaults from Tools.
            </p>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close">×</button>
        </div>

        {localError && (
          <div className="error modal-error" role="alert">
            <span>{localError}</span>
            {loadFailed && <button type="button" className="btn small" onClick={loadConfig}>Retry</button>}
          </div>
        )}

        {!cfg && !loadFailed ? (
          <div className="skeleton" style={{ height: 140, margin: "14px 0" }} />
        ) : cfg ? (
          <div className="agent-cfg-roles">
            {[
              { id: "executor", label: "Executor", hint: "Writes code, tests, and runs verify" },
              { id: "reviewer", label: "Reviewer", hint: "Reviews diff & emits Autopilot verdict" },
              { id: "planner", label: "Planner", hint: "Proposal, spec, design & subtasks" },
            ].map(({ id, label, hint }) => {
              const cur = draft[id] || {};
              const eff = cfg.effective?.[id] || {};
              const resolvedCli = cur.cli || eff.cli || fallbackCli;
              const models = catalog?.[resolvedCli] || [];
              const efforts = EFFORTS[resolvedCli] || null;
              return (
                <div key={id} className="agent-cfg-role-card">
                  <div className="agent-cfg-role-head">
                    <div>
                      <strong>{label}</strong> <span className="muted" style={{ fontSize: 12 }}>— {hint}</span>
                    </div>
                    <span className="badge mono" style={{ fontSize: 11 }}>
                      Effective: {fmtProfile(eff, fallbackCli)}
                    </span>
                  </div>
                  <div className={`agent-cfg-fields ${resolvedCli === "copilot" ? "cols-5" : ""}`}>
                    <label className="field" style={{ margin: 0 }}>
                      <span>CLI</span>
                      <select className="input" value={cur.cli || ""} onChange={(e) => setField(id, "cli", e.target.value)}>
                        <option value="">Inherit global</option>
                        {CLIS.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
                      </select>
                    </label>
                    {resolvedCli === "copilot" && (
                      <label className="field" style={{ margin: 0 }}>
                        <span>Copilot account</span>
                        <select className="input" value={cur.account || ""} onChange={(e) => setField(id, "account", e.target.value)}>
                          <option value="">Inherit / active</option>
                          {accounts.map((a) => <option key={a} value={a}>@{a}</option>)}
                        </select>
                      </label>
                    )}
                    <label className="field" style={{ margin: 0 }}>
                      <span>Model</span>
                      <input className="input" list={`task-cfg-models-${id}-${resolvedCli}`} placeholder="Inherit default"
                        value={cur.model || ""} onChange={(e) => setField(id, "model", e.target.value)} />
                      <datalist id={`task-cfg-models-${id}-${resolvedCli}`}>
                        {models.map((m) => <option key={m.model_id} value={m.model_id}>{m.label}</option>)}
                      </datalist>
                    </label>
                    {efforts && (
                      <label className="field" style={{ margin: 0 }}>
                        <span>Effort</span>
                        <select className="input" value={cur.effort || ""} onChange={(e) => setField(id, "effort", e.target.value)}>
                          <option value="">Inherit</option>
                          {efforts.map((ef) => <option key={ef} value={ef}>{ef}</option>)}
                        </select>
                      </label>
                    )}
                    {resolvedCli === "copilot" && (
                      <label className="field" style={{ margin: 0 }}>
                        <span title="Maximum AI credits (AIC) allowed per session">Max AI credits</span>
                        <input className="input" type="number" min="0" placeholder="Inherit"
                          value={cur.max_credits || ""} onChange={(e) => setField(id, "max_credits", e.target.value)} />
                      </label>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        ) : null}

        <div className="row" style={{ justifyContent: "space-between", marginTop: 12 }}>
          <button type="button" className="btn small" disabled={!cfg || saving} onClick={() => setDraft({ executor: {}, reviewer: {}, planner: {} })}>
            Reset all to global
          </button>
          <div className="row" style={{ gap: 8 }}>
            <button type="button" className="btn" onClick={onClose}>Cancel</button>
            <button className="btn primary" disabled={!cfg || saving}>{saving ? "Saving…" : "Save overrides"}</button>
          </div>
        </div>
      </form>
    </div>
  );
}

export function AutopilotMenu({ task, state, disabled, readySubtask, pipeBusy, onStartPipeline, onBridgeWarn, onRefresh, onOpenConfig, onError }) {
  const [open, setOpen] = useState(false);
  const [autoApprove, setAutoApprove] = useState(false);
  const [maxRounds, setMaxRounds] = useState(2);
  const [busy, setBusy] = useState(false);
  const wrap = useRef(null);
  const popRef = useRef(null);
  const closePop = useCallback(() => setOpen(false), []);
  useFocusTrap(popRef, open, closePop);

  useEffect(() => {
    if (!open) return;
    const onDoc = (e) => { if (wrap.current && !wrap.current.contains(e.target)) setOpen(false); };
    document.addEventListener("mousedown", onDoc);
    return () => document.removeEventListener("mousedown", onDoc);
  }, [open]);

  const activeRun = state?.run && ["running", "paused", "waiting_human"].includes(state.run.status);
  const eff = state?.effective_profiles || {};

  const start = async () => {
    setBusy(true);
    try {
      onError("");
      onBridgeWarn?.("");
      await api.startAutopilot(task.id, { auto_approve_slices: autoApprove, max_rounds: Number(maxRounds) || 2 });
      const br = await bridgePost(`/autopilot/drive/${task.id}`, { default_cli: localStorage.getItem("cli") || "copilot" });
      if (!br.ok) {
        onBridgeWarn?.(`Autopilot state was saved, but the host terminal bridge did not respond (${br.error}). Start it with ./host/run.sh and click Retry bridge.`);
      }
      setOpen(false);
      onRefresh?.();
    } catch (e) {
      onError(e?.message || String(e));
    } finally {
      setBusy(false);
    }
  };

  const runNext = async () => {
    if (!onStartPipeline || !readySubtask || pipeBusy || activeRun) return;
    setOpen(false);
    await onStartPipeline();
  };

  return (
    <div className="menu-wrap" ref={wrap}>
      <button
        type="button"
        className={`btn small ${activeRun ? "good" : ""}`}
        aria-expanded={open}
        aria-haspopup="dialog"
        disabled={disabled || activeRun}
        onClick={() => setOpen((o) => !o)}
        title="Run the next ready subtask step-by-step or start a multi-subtask Autopilot loop"
      >
        {activeRun ? `⚡ Autopilot (${state.run.status.replace("_", " ")})` : pipeBusy ? "Preparing…" : "▶ Run ▾"}
      </button>
      {open && !activeRun && (
        <div ref={popRef} className="menu autopilot-popover" role="dialog" aria-label="Run task agents" tabIndex={-1} onClick={(e) => e.stopPropagation()}>
          {readySubtask && onStartPipeline && (
            <div className="ap-pop-single">
              <div className="ap-pop-head">
                <strong>Single subtask</strong>
                <span className="muted" style={{ fontSize: 11.5 }}>Checkpoint → Executor → Reviewer</span>
              </div>
              <button type="button" className="btn small" style={{ width: "100%", justifyContent: "space-between" }} disabled={pipeBusy} onClick={runNext}>
                <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                  ▶ Run next: #{readySubtask.id} {readySubtask.title}
                </span>
              </button>
            </div>
          )}

          <div className="ap-pop-head" style={readySubtask && onStartPipeline ? { marginTop: 8, paddingTop: 8, borderTop: "1px solid var(--hl-low)" } : undefined}>
            <strong>⚡ Autopilot loop</strong>
            <span className="muted" style={{ fontSize: 11.5 }}>Multi-subtask · visible tmux</span>
          </div>
          {readySubtask && (
            <div className="muted" style={{ fontSize: 12, lineHeight: 1.4 }}>
              Next up: <b>#{readySubtask.id}</b> {readySubtask.title}
            </div>
          )}
          <label className="wt-toggle" style={{ padding: "8px 10px" }}>
            <input type="checkbox" checked={autoApprove} onChange={(e) => setAutoApprove(e.target.checked)} />
            <span>
              <b>Auto-approve subtasks</b>
              <small className="muted">
                {autoApprove
                  ? "Reviewer marks approved subtasks DONE automatically until final review."
                  : "Recommended: pause after each subtask for your manual approval."}
              </small>
            </span>
          </label>
          <label className="field" style={{ margin: "6px 0" }}>
            <span>Max rounds per subtask (Executor → Reviewer)</span>
            <select className="input" value={maxRounds} onChange={(e) => setMaxRounds(Number(e.target.value))}>
              <option value={1}>1 round (escalate immediately if changes needed)</option>
              <option value={2}>2 rounds (recommended)</option>
              <option value={3}>3 rounds</option>
              <option value={4}>4 rounds</option>
            </select>
          </label>
          <div className="ap-pop-profiles">
            <div><span className="muted">Executor:</span> <code>{fmtProfile(eff.executor, localStorage.getItem("cli") || "copilot")}</code></div>
            <div><span className="muted">Reviewer:</span> <code>{fmtProfile(eff.reviewer, localStorage.getItem("cli") || "copilot")}</code></div>
            <button type="button" className="btn ghost small" style={{ padding: "2px 6px", marginTop: 4 }}
              onClick={() => { setOpen(false); onOpenConfig?.(); }}>
              ⚙ Customize task accounts &amp; models…
            </button>
          </div>
          <div className="row" style={{ justifyContent: "flex-end", gap: 6, marginTop: 8 }}>
            <button type="button" className="btn small" onClick={() => setOpen(false)}>Cancel</button>
            <button type="button" className="btn small primary" disabled={busy} onClick={start}>
              {busy ? "Starting…" : "▶ Start Autopilot"}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

export function AutopilotStrip({ task, state, bridgeNotice = "", onClearBridgeNotice, onRefresh, onAttachSession, onOpenReview, onOpenLearnings, onError }) {
  const [answer, setAnswer] = useState("");
  const [busy, setBusy] = useState(false);
  const [dismissedId, setDismissedId] = useState(null);
  const [bridgeWarn, setBridgeWarn] = useState("");

  useEffect(() => {
    if (bridgeNotice) setBridgeWarn(bridgeNotice);
  }, [bridgeNotice]);

  const run = state?.run;
  if (!run) return null;
  if (["stopped", "failed", "completed"].includes(run.status) && dismissedId === run.id) return null;

  const isRunning = run.status === "running";
  const isWaiting = run.status === "waiting_human";
  const isSpawnFailed = isWaiting && run.escalation_reason === "spawn_failed";
  const isPaused = run.status === "paused";
  const isCompleted = run.status === "completed";
  const eff = state?.effective_profiles || {};
  const handoffs = state?.handoffs || [];

  const act = async (fn) => {
    setBusy(true);
    try {
      onError("");
      await fn();
      onRefresh?.();
    } catch (e) {
      onError(e?.message || String(e));
    } finally {
      setBusy(false);
    }
  };

  const pause = () => act(async () => {
    await api.pauseAutopilot(task.id);
    const br = await bridgePost(`/autopilot/stop/${task.id}`);
    if (!br.ok) {
      setBridgeWarn(`Autopilot marked paused, but the host bridge could not be reached to halt the live agent (${br.error}). Verify or stop the tmux session on the host.`);
    } else {
      setBridgeWarn("");
      onClearBridgeNotice?.();
    }
  });

  const resume = () => act(async () => {
    await api.resumeAutopilot(task.id);
    const br = await bridgePost(`/autopilot/drive/${task.id}`, { default_cli: localStorage.getItem("cli") || "copilot" });
    if (!br.ok) {
      setBridgeWarn(`Autopilot state resumed, but the host terminal bridge did not respond (${br.error}). Start it with ./host/run.sh and click Retry bridge.`);
    } else {
      setBridgeWarn("");
      onClearBridgeNotice?.();
    }
  });

  const retryBridge = () => act(async () => {
    const br = await bridgePost(`/autopilot/drive/${task.id}`, { default_cli: localStorage.getItem("cli") || "copilot" });
    if (!br.ok) {
      setBridgeWarn(`Host terminal bridge is still unreachable (${br.error}). Start it with ./host/run.sh.`);
    } else {
      setBridgeWarn("");
      onClearBridgeNotice?.();
    }
  });

  const stop = async () => {
    if (!(await dialog.confirm("Stop Autopilot? Stopped runs cannot be resumed.", { danger: true, confirmText: "Stop Autopilot" }))) return;
    await act(async () => {
      await api.stopAutopilot(task.id);
      const br = await bridgePost(`/autopilot/stop/${task.id}`);
      if (!br.ok) {
        setBridgeWarn(`Autopilot marked stopped, but the host bridge could not halt the live tmux process (${br.error}). Check running terminals or stop tmux on the host.`);
      } else {
        setBridgeWarn("");
        onClearBridgeNotice?.();
      }
    });
  };

  const sendAnswer = (action) => act(async () => {
    const updated = await api.answerAutopilot(task.id, { action, answer });
    setAnswer("");
    if (updated?.run?.status === "running") {
      const br = await bridgePost(`/autopilot/drive/${task.id}`, { default_cli: localStorage.getItem("cli") || "copilot" });
      if (!br.ok) {
        setBridgeWarn(`Decision saved, but the host terminal bridge did not respond (${br.error}). Start it with ./host/run.sh and click Retry bridge.`);
      } else {
        setBridgeWarn("");
        onClearBridgeNotice?.();
      }
    } else if (action === "stop") {
      const br = await bridgePost(`/autopilot/stop/${task.id}`);
      if (!br.ok) {
        setBridgeWarn(`Autopilot marked stopped, but the host bridge could not halt the live tmux process (${br.error}).`);
      }
    }
  });

  const openLiveTerm = () => {
    if (!run.active_session_key) return;
    const mode = run.current_phase === "reviewer" ? "reviewer" : "executor";
    const cli = eff?.[mode]?.cli || localStorage.getItem("cli") || "copilot";
    onAttachSession?.(task, run.active_session_key, mode, cli, `⚡ Autopilot · #${run.current_subtask_id} r${run.round} (${mode})`);
  };

  return (
    <div className={`autopilot-strip status-${run.status}`}>
      <div className="ap-top">
        <div className="ap-title-group">
          <span className={`badge ${isRunning ? "badge-active" : isWaiting ? "warn" : isCompleted ? "good" : ""}`}>
            {isRunning && <span className="live-dot on" />}
            ⚡ Autopilot · {run.status.replace("_", " ")}
          </span>
          <span className="badge">{run.done_slices}/{run.total_slices} subtasks</span>
          {run.current_subtask_id && (
            <strong>#{run.current_subtask_id} {run.current_subtask_title}</strong>
          )}
          <div className="pipe-steps">
            <span className={`pipe-step ${run.current_phase === "executor" && isRunning ? "active" : ["reviewer", "human", "done"].includes(run.current_phase) ? "done" : ""}`}>
              Executor ({eff.executor?.cli || "active"}{eff.executor?.model ? `·${eff.executor.model}` : ""})
            </span>
            <span className={`pipe-step ${run.current_phase === "reviewer" && isRunning ? "active" : ["human", "done"].includes(run.current_phase) ? "done" : ""}`}>
              Reviewer ({eff.reviewer?.cli || "active"}{eff.reviewer?.model ? `·${eff.reviewer.model}` : ""})
            </span>
            <span className="pipe-step">Round {run.round}/{run.max_rounds}</span>
            <span className="pipe-step">{run.auto_approve_slices ? "Auto-approve ON" : "Manual subtask approval"}</span>
          </div>
        </div>

        <div className="row" style={{ gap: 6, flexWrap: "wrap" }}>
          {run.active_session_key && (
            <button type="button" className="btn small primary" onClick={openLiveTerm}>
              ▸ Watch live terminal
            </button>
          )}
          {isRunning && (
            <button type="button" className="btn small" disabled={busy} onClick={pause}>⏸ Pause</button>
          )}
          {isPaused && (
            <button type="button" className="btn small primary" disabled={busy} onClick={resume}>▶ Resume</button>
          )}
          {(isRunning || isPaused || isWaiting) && (
            <button type="button" className="btn small danger" disabled={busy} onClick={stop}>⏹ Stop</button>
          )}
          {isCompleted && (
            <>
              <button type="button" className="btn small primary" onClick={() => onOpenReview?.()}>Review final diff</button>
              <button type="button" className="btn small" onClick={() => onOpenLearnings?.()}>✦ Extract learnings</button>
              <button type="button" className="btn small" onClick={() => setDismissedId(run.id)}>Dismiss</button>
            </>
          )}
          {["stopped", "failed"].includes(run.status) && (
            <button type="button" className="btn small" onClick={() => setDismissedId(run.id)}>Dismiss</button>
          )}
        </div>
      </div>

      {bridgeWarn && (
        <div className="ap-bridge-alert" role="alert">
          <span>⚠ {bridgeWarn}</span>
          <div className="row" style={{ gap: 6, flex: "none" }}>
            {isRunning && (
              <button type="button" className="btn small" disabled={busy} onClick={retryBridge}>Retry bridge</button>
            )}
            <button type="button" className="icon-btn" aria-label="Dismiss bridge warning" onClick={() => { setBridgeWarn(""); onClearBridgeNotice?.(); }}>×</button>
          </div>
        </div>
      )}

      {isWaiting && (
        <div className="ap-escalation">
          <div className="ap-esc-head">
            <strong>{isSpawnFailed ? "⚠ Could not launch agent session" : "⚠ Needs human decision"}</strong>
            {run.escalation_reason && <span className="badge warn">{run.escalation_reason.replace("_", " ")}</span>}
          </div>
          <p className="ap-esc-question">{run.escalation_question || "Autopilot paused for your decision."}</p>
          {!isSpawnFailed && run.escalation_context && run.escalation_context !== run.escalation_question && (
            <p className="muted" style={{ margin: "2px 0 8px", fontSize: 12.5 }}>{run.escalation_context}</p>
          )}
          {isSpawnFailed ? (
            <div className="ap-esc-controls">
              <button type="button" className="btn small primary" disabled={busy} onClick={() => sendAnswer("retry_launch")}>
                ↻ Retry launch
              </button>
              <span className="muted" style={{ fontSize: 12 }}>
                Fix the error above, then retry — or stop Autopilot.
              </span>
            </div>
          ) : (
            <div className="ap-esc-controls">
              <input
                className="input"
                placeholder="Write your decision or instructions for the Executor (optional if approving)…"
                value={answer}
                onChange={(e) => setAnswer(e.target.value)}
              />
              <button type="button" className="btn small primary" disabled={busy || !answer.trim()}
                title={!answer.trim() ? "Write instructions above before resuming the Executor" : undefined}
                onClick={() => sendAnswer("resume_executor")}>
                Send &amp; resume Executor
              </button>
              {run.current_subtask_id && (
                <button type="button" className="btn small good" disabled={busy} onClick={() => sendAnswer("approve_slice")}>
                  ✓ Approve #{run.current_subtask_id} &amp; continue
                </button>
              )}
              <button type="button" className="btn small" onClick={() => onOpenReview?.(run.current_subtask_id)}>
                Inspect Review
              </button>
            </div>
          )}
        </div>
      )}

      {isCompleted && (
        <div className="ap-completed-note">
          ✓ All {run.total_slices} subtasks are <b>DONE</b>. Review the unified diff in the <b>Review</b> tab before merging or closing the task.
        </div>
      )}

      {handoffs.length > 0 && (
        <details className="ap-handoffs">
          <summary>Handoff log ({handoffs.length})</summary>
          <ul className="ap-handoff-list">
            {handoffs.slice(-15).reverse().map((h) => (
              <li key={h.id}>
                <span className="badge mono">r{h.round}</span>
                {h.subtask_id && <span className="badge">#{h.subtask_id}</span>}
                <strong>{h.from_role} → {h.to_role}</strong>
                <span className={`badge ${h.verdict === "approve" || h.verdict === "completed" ? "good" : h.verdict === "request_changes" || h.verdict === "escalate_human" ? "warn" : ""}`}>
                  {h.verdict.replace("_", " ")}
                </span>
                {h.cli && <span className="muted mono" style={{ fontSize: 11 }}>{h.cli}{h.model ? `/${h.model}` : ""}{h.account ? ` @${h.account}` : ""}</span>}
                <span className="ap-handoff-summary">{h.summary}</span>
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}
