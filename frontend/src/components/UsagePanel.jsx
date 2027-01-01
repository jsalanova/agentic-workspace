import React, { useEffect, useState } from "react";
import { api } from "../api.js";
import { modeOf } from "../modes.js";
import { BRIDGE_HTTP } from "./TerminalView.jsx";
import { CLI_LABELS, budgetAlert, providerUsagePct } from "../budget.js";
import { parseUtc } from "../time.js";

const fmt = (n) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${(n / 1e3).toFixed(1)}k` : String(n));
const aic = (n) => (Math.round(n * 100) / 100).toLocaleString();

function fmtTime(iso) {
  if (!iso) return "";
  const d = parseUtc(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
}

function fmtReset(iso) {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const diffMs = d.getTime() - Date.now();
  if (diffMs <= 0) return "resets soon";
  const mins = Math.round(diffMs / 60000);
  if (mins < 60) return `resets in ${mins}m`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `resets in ${hrs}h ${mins % 60}m`;
  const days = Math.floor(hrs / 24);
  return `resets in ${days}d ${hrs % 24}h · ${d.toLocaleDateString(undefined, { month: "short", day: "numeric" })}`;
}

function windowLabel(b) {
  if (b.window === "weekly") return "Weekly quota";
  if (b.window === "5h") return "5-hour window";
  return (b.name || b.window || "Quota").replace(/\s*Remaining$/i, "");
}

function Stat({ label, value }) {
  return <div className="stat"><div className="stat-value">{value}</div><div className="muted">{label}</div></div>;
}

function Breakdown({ title, items }) {
  const max = Math.max(1e-9, ...items.map((i) => i.value));
  return (
    <div className="breakdown">
      <div className="breakdown-title">{title}</div>
      {!items.length && <div className="muted">-</div>}
      {items.map((i) => (
        <div key={i.label} className="bar-row" title={i.hint || ""}>
          <span className="bar-label">{i.label}</span>
          <span className="bar-track"><span className="bar-fill" style={{ width: `${(i.value / max) * 100}%` }} /></span>
          <span className="bar-value">{i.text}</span>
        </div>
      ))}
    </div>
  );
}

function Quota({ q }) {
  const pct = q.used / q.limit;
  const pctRound = Math.round(pct * 100);
  const color = pct >= 0.9 ? "var(--love)" : pct >= 0.7 ? "var(--gold)" : "var(--pine)";
  return (
    <div className="quota">
      <div className="quota-head">
        <span><b>{q.used.toLocaleString()}</b> / {q.limit.toLocaleString()} AIC</span>
        <span style={{ color: pct >= 0.9 ? "var(--love)" : undefined }}>
          <b>{pctRound}% used</b> <span className="muted">({(q.limit - q.used).toLocaleString()} left)</span>
        </span>
      </div>
      <div className="bar-track big">
        <span className="bar-fill" style={{ width: `${Math.min(100, pct * 100)}%`, background: color }} />
      </div>
    </div>
  );
}

function AgyQuotaCard({ quota, isActiveCli, onSelectCli }) {
  const groups = quota?.payload?.groups || [];
  return (
    <div className={`account-card provider-card ${isActiveCli ? "is-active-provider" : ""}`}>
      <div className="account-head">
        <span className="avatar avatar-agy">A</span>
        <div className="provider-title">
          <div className="row" style={{ gap: 8 }}>
            <strong>Antigravity CLI (agy)</strong>
            {isActiveCli
              ? <span className="badge-active">active CLI</span>
              : onSelectCli && <button type="button" className="btn small" onClick={() => onSelectCli("agy")}>Use as active</button>}
          </div>
          <span className="muted" style={{ fontSize: 12 }}>Shared 5-hour and weekly quota windows via <code>agy usage</code></span>
        </div>
        <span className="grow" />
        {quota?.synced_at && <span className="muted" style={{ fontSize: 12 }}>Updated {fmtTime(quota.synced_at)}</span>}
      </div>
      {!groups.length && (
        <div className="muted" style={{ padding: "8px 0" }}>
          Quota not synced yet. Click <b>Refresh usage</b> above to read your live Antigravity quota.
        </div>
      )}
      {groups.length > 0 && (
        <div className="quota-groups-grid">
          {groups.map((g) => (
            <div key={g.name} className="quota-group-box">
              <div className="quota-group-title" title={g.description || ""}>{g.name}</div>
              {(g.buckets || []).map((b) => {
                const remPct = Math.round((b.remaining_fraction ?? 0) * 100);
                const usedPct = Math.max(0, Math.min(100, 100 - remPct));
                const color = usedPct >= 90 ? "var(--love)" : usedPct >= 70 ? "var(--gold)" : "var(--pine)";
                const reset = fmtReset(b.reset_time);
                return (
                  <div key={b.id || b.name} className="quota" title={b.description || ""}>
                  <div className="quota-head">
                    <span>{windowLabel(b)}</span>
                    <span>
                      <b>{usedPct}% used</b> <span className="muted">({remPct}% left)</span>
                    </span>
                  </div>
                  <div className="bar-track big">
                    <span className="bar-fill" style={{ width: `${usedPct}%`, background: color }} />
                  </div>
                  <div className="muted" style={{ fontSize: 12 }}>
                    {reset || (usedPct === 0 ? "Full window available" : "\u00a0")}
                  </div>
                </div>
                );
              })}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function ReadState({ st }) {
  if (!st) return null;
  if (st.state === "waiting") return <span className="muted">queued…</span>;
  if (st.state === "reading") return <span className="muted">reading plan…</span>;
  if (st.state === "error") return <span className="due-over" title={st.error}>could not read: {st.error}</span>;
  return <span className="due-ok">✓ updated</span>;
}

function AccountCard({ a, active, isActiveCli, st, onActivate, onSelectCli, canActivate }) {
  const top = (obj, n = 6) => Object.entries(obj).sort((x, y) => y[1] - x[1]).slice(0, n);
  return (
    <div className={`account-card provider-card ${isActiveCli && active ? "is-active-provider" : ""}`}>
      <div className="account-head">
        <span className="avatar">{a.account.slice(0, 1).toUpperCase()}</span>
        <div className="provider-title">
          <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
            <strong>{a.account}</strong>
            <span className="badge">GitHub Copilot</span>
            {active && isActiveCli && <span className="badge-active">active CLI</span>}
            {active && !isActiveCli && onSelectCli && (
              <button type="button" className="btn small" onClick={() => onSelectCli("copilot")}>Use as active</button>
            )}
            {!active && canActivate && (
              <button className="btn small" onClick={onActivate} title="New Copilot terminals will use this GitHub account">
                Switch account
              </button>
            )}
            <ReadState st={st} />
          </div>
          <span className="muted" style={{ fontSize: 12 }}>
            {a.sessions} sessions · {a.requests.toLocaleString()} requests · {fmt(a.tokens)} tokens
          </span>
        </div>
        <span className="grow" />
        {a.quota?.synced_at && <span className="muted" style={{ fontSize: 12 }}>Updated {fmtTime(a.quota.synced_at)}</span>}
      </div>
      {a.quota ? <Quota q={a.quota} /> : a.account !== "unknown" && <div className="muted">Plan quota not read yet.</div>}
      {a.sessions > 0 && (
        <div className="breakdowns">
          <Breakdown title="By project" items={a.by_project.filter((p) => p.aic > 0).slice(0, 6).map((p) => ({ label: p.project || "-", value: p.aic, text: aic(p.aic) }))} />
          <Breakdown title="By task" items={a.by_task.filter((e) => e.aic > 0).slice(0, 6).map((e) => ({ label: `#${e.task_id} ${e.title}`, value: e.aic, text: aic(e.aic), hint: e.title }))} />
          <Breakdown title="By mode" items={top(a.by_mode).filter(([, v]) => v > 0).map(([m, v]) => ({ label: `${modeOf(m).icon} ${modeOf(m).label}`, value: v, text: aic(v) }))} />
          <Breakdown title="By model (requests)" items={Object.entries(a.by_model).sort((x, y) => y[1].requests - x[1].requests).slice(0, 6)
            .map(([m, v]) => ({ label: m, value: v.requests, text: `${v.requests} · ${fmt(v.tokens)}` }))} />
        </div>
      )}
    </div>
  );
}

export default function UsagePanel({ activeCli = "copilot", onSelectCli, onError }) {
  const [data, setData] = useState(null);
  const [busy, setBusy] = useState("");
  const [signedIn, setSignedIn] = useState(null);
  const [bridgeClis, setBridgeClis] = useState({});
  const [routing, setRouting] = useState(null);
  const [job, setJob] = useState(null);

  const load = () => api.usage().then(setData).catch((e) => onError(e.message));
  const loadAccounts = () => fetch(`${BRIDGE_HTTP}/accounts`).then((r) => r.json()).then(setSignedIn).catch(() => setSignedIn({ accounts: [], active: null }));
  const bridgeError = (e) => onError(e.message === "Failed to fetch" ? "The terminal bridge is not reachable" : e.message);
  useEffect(() => {
    load();
    loadAccounts();
    api.routing().then(setRouting).catch(() => {});
    fetch(`${BRIDGE_HTTP}/health`).then((r) => r.json()).then((h) => setBridgeClis(h?.clis || {})).catch(() => {});
  }, []);

  const running = !!(job && job.running);
  useEffect(() => {
    if (!running) return;
    const t = setInterval(async () => {
      try {
        const j = await (await fetch(`${BRIDGE_HTTP}/usage/sync/status`)).json();
        setJob((old) => {
          const doneNow = (o) => Object.values(o?.accounts || {}).filter((a) => a.state === "ok" || a.state === "error").length;
          if (doneNow(j) !== doneNow(old) || !j.running) load();
          return j;
        });
        if (!j.running) { setBusy(""); loadAccounts(); }
      } catch (e) { setBusy(""); setJob(null); bridgeError(e); }
    }, 1500);
    return () => clearInterval(t);
  }, [running]);

  const refresh = async (others) => {
    setBusy(others ? "all" : "active"); onError("");
    try {
      const r = await fetch(`${BRIDGE_HTTP}/usage/sync${others ? "?others=true" : ""}`, { method: "POST" });
      if (!r.ok) throw new Error((await r.json().catch(() => ({}))).detail || `Sync failed (${r.status})`);
      const j = await r.json();
      if (j.agy?.error) onError(`Antigravity usage: ${j.agy.error}`);
      await load();
      if (j.job && j.job.running) setJob(j.job); else setBusy("");
    } catch (e) { bridgeError(e); setBusy(""); }
  };

  const activate = async (login) => {
    onError("");
    try {
      const r = await fetch(`${BRIDGE_HTTP}/accounts/active`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ login }) });
      if (!r.ok) throw new Error((await r.json().catch(() => ({}))).detail || `Could not switch (${r.status})`);
      setSignedIn(await r.json());
    } catch (e) { bridgeError(e); }
  };

  if (!data || !signedIn) {
    return (
      <div>
        <div className="account-card"><div className="skeleton" style={{ height: 190 }} /></div>
        <div className="account-card"><div className="skeleton" style={{ height: 120 }} /></div>
      </div>
    );
  }

  const rows = [...data.accounts];
  signedIn.accounts.forEach((acc) => {
    if (!rows.some((a) => a.account === acc)) rows.push({ account: acc, aic: 0, requests: 0, tokens: 0, sessions: 0, by_mode: {}, by_model: {}, by_task: [], by_project: [], quota: null });
  });
  const total = rows.reduce((t, a) => ({ aic: t.aic + a.aic, requests: t.requests + a.requests, tokens: t.tokens + a.tokens, sessions: t.sessions + a.sessions }),
    { aic: 0, requests: 0, tokens: 0, sessions: 0 });
  const agyQuota = data.cli_quotas?.agy || null;
  const showAgy = !!(agyQuota || bridgeClis.agy);

  const agySection = showAgy ? (
    <AgyQuotaCard key="agy" quota={agyQuota} isActiveCli={activeCli === "agy"} onSelectCli={onSelectCli} />
  ) : null;

  const copilotSection = rows.length > 0 ? (
    <React.Fragment key="copilot">
      {total.sessions > 0 && (
        <div className="stats" style={{ marginBottom: 12 }}>
          <Stat label="Copilot AIC" value={aic(total.aic)} />
          <Stat label="requests" value={total.requests.toLocaleString()} />
          <Stat label="tokens (incl. cached)" value={fmt(total.tokens)} />
          <Stat label="sessions" value={total.sessions} />
        </div>
      )}
      {rows.map((a) => (
        <AccountCard key={a.account} a={a} active={a.account === signedIn.active} isActiveCli={activeCli === "copilot"}
          st={job?.accounts?.[a.account]} canActivate={signedIn.accounts.includes(a.account) && !running}
          onSelectCli={onSelectCli} onActivate={() => activate(a.account)} />
      ))}
    </React.Fragment>
  ) : null;

  // Put the active CLI provider first so the most relevant quota is always at the top.
  const ordered = activeCli === "copilot" ? [copilotSection, agySection] : [agySection, copilotSection];
  const pctByCli = providerUsagePct(data, signedIn.active);
  const alert = budgetAlert(activeCli, pctByCli, routing?.budget_warn_pct ?? 80, Object.keys(bridgeClis).length ? bridgeClis : null);

  return (
    <div>
      {alert && (
        <div className="panel budget-banner" role="alert">
          <div className="budget-banner-text">
            <span className={`badge ${alert.pct >= 95 ? "fail" : "warn"}`}>⚠ Budget guard · {alert.pct}% used</span>
            <span>
              <b>{CLI_LABELS[alert.cli] || alert.cli}</b> has reached {alert.pct}% of its quota (warn threshold: {alert.threshold}%).
              {alert.recommended ? ` ${CLI_LABELS[alert.recommended]} has available headroom.` : ""}
            </span>
          </div>
          {alert.recommended && onSelectCli && (
            <button type="button" className="btn small primary" onClick={() => onSelectCli(alert.recommended)}>
              Switch to {CLI_LABELS[alert.recommended]}
            </button>
          )}
        </div>
      )}
      <div className="section-toolbar">
        <div>
          <h2 className="section-h2">Provider quotas</h2>
          <span className="muted" style={{ fontSize: 12 }}>
            Live quota snapshots across installed CLIs (active provider shown first).
          </span>
        </div>
        <div className="row" style={{ gap: 8 }}>
          <button className="btn small primary" onClick={() => refresh(false)} disabled={!!busy}>
            {busy === "active" ? "Refreshing…" : "↻ Refresh quotas"}
          </button>
          {signedIn.accounts.length > 1 && (
            <button className="btn small" onClick={() => refresh(true)} disabled={!!busy}
              title="Briefly switches the Copilot CLI to each GitHub account to read its plan, then switches back.">
              {busy === "all" ? "Reading all…" : `↻ Read all ${signedIn.accounts.length} Copilot accounts`}
            </button>
          )}
        </div>
      </div>
      {!showAgy && !rows.length && <div className="panel muted">No agent sessions or CLI quotas recorded yet.</div>}
      {ordered}
    </div>
  );
}
