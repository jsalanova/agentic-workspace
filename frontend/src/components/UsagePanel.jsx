import React, { useEffect, useState } from "react";
import { api } from "../api.js";
import { modeOf } from "../modes.js";
import { BRIDGE_HTTP } from "./TerminalView.jsx";

const fmt = (n) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${(n / 1e3).toFixed(1)}k` : String(n));
const aic = (n) => (Math.round(n * 100) / 100).toLocaleString();

function Stat({ label, value }) {
  return <div className="stat"><div className="stat-value">{value}</div><div className="muted">{label}</div></div>;
}

// A short ranked list with a bar proportional to the biggest value.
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
  return (
    <div className="quota">
      <div className="quota-head">
        <span>Plan · {q.used.toLocaleString()} / {q.limit.toLocaleString()} AIC</span>
        <span>{Math.round(pct * 100)}% · {(q.limit - q.used).toLocaleString()} left</span>
      </div>
      <div className="bar-track big">
        <span className="bar-fill" style={{ width: `${Math.min(100, pct * 100)}%`, background: pct > 0.9 ? "var(--love)" : pct > 0.7 ? "var(--gold)" : "var(--pine)" }} />
      </div>
      <div className="muted">read {new Date(q.synced_at + "Z").toLocaleString()}</div>
    </div>
  );
}

function ReadState({ st }) {
  if (!st) return null;
  if (st.state === "waiting") return <span className="muted">queued…</span>;
  if (st.state === "reading") return <span className="muted">reading the plan…</span>;
  if (st.state === "error") return <span className="due-over" title={st.error}>could not read: {st.error}</span>;
  return <span className="due-ok">✓ updated</span>;
}

function AccountCard({ a, active, st, onActivate, canActivate }) {
  const top = (obj, n = 6) => Object.entries(obj).sort((x, y) => y[1] - x[1]).slice(0, n);
  return (
    <div className={`account-card ${a.sessions ? "" : "dim"}`}>
      <div className="account-head">
        <span className="avatar">{a.account.slice(0, 1).toUpperCase()}</span>
        <strong>{a.account}</strong>
        {active && <span className="badge-active">active</span>}
        {!active && canActivate && <button className="btn small" onClick={onActivate} title="New terminals will use this GitHub account (same as /user switch)">Make active</button>}
        <ReadState st={st} />
        <span className="grow" />
        <span className="muted">{a.sessions} sessions · {a.requests} requests · {fmt(a.tokens)} tokens</span>
      </div>
      {a.quota ? <Quota q={a.quota} /> : a.account !== "unknown" && <div className="muted">Plan not read yet</div>}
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

// Agent usage per GitHub account (the one active in the Copilot CLI, see /user), read from the CLI's session logs.
export default function UsagePanel({ onError }) {
  const [data, setData] = useState(null);
  const [busy, setBusy] = useState("");
  const [signedIn, setSignedIn] = useState(null); // accounts of the CLI (/user list); null until the bridge answers

  const [job, setJob] = useState(null); // progress of the plan-credit reading per account (bridge, runs in the background)
  const load = () => api.usage().then(setData).catch((e) => onError(e.message));
  const loadAccounts = () => fetch(`${BRIDGE_HTTP}/accounts`).then((r) => r.json()).then(setSignedIn).catch(() => setSignedIn({ accounts: [], active: null }));
  const bridgeError = (e) => onError(e.message === "Failed to fetch" ? "The terminal bridge is not reachable" : e.message);
  useEffect(() => { load(); loadAccounts(); }, []);

  // While the bridge reads the accounts, poll its status and reload the figures as each one finishes.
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
      await load(); // the session figures (read from the logs) are already stored: show them right away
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

  if (!data || !signedIn) { // placeholders with the loaded layout's dimensions, so nothing shifts when data arrives
    return (
      <div>
        <div className="row" style={{ gap: 10, marginBottom: 12 }}>
          <div className="stats">{[0, 1, 2, 3].map((i) => <div key={i} className="stat skeleton" style={{ height: 58, width: 130 }} />)}</div>
        </div>
        <p className="muted" style={{ marginTop: 0 }}>&nbsp;<br />&nbsp;</p>
        <div className="account-card"><div className="skeleton" style={{ height: 230 }} /></div>
      </div>
    );
  }

  // Every account signed in to the CLI is listed, even before it has sessions or a quota reading.
  const rows = [...data.accounts];
  signedIn.accounts.forEach((acc) => {
    if (!rows.some((a) => a.account === acc)) rows.push({ account: acc, aic: 0, requests: 0, tokens: 0, sessions: 0, by_mode: {}, by_model: {}, by_task: [], by_project: [], quota: null });
  });
  const total = rows.reduce((t, a) => ({ aic: t.aic + a.aic, requests: t.requests + a.requests, tokens: t.tokens + a.tokens, sessions: t.sessions + a.sessions }),
    { aic: 0, requests: 0, tokens: 0, sessions: 0 });

  return (
    <div>
      <div className="row" style={{ gap: 10, marginBottom: 12 }}>
        <div className="stats">
          <Stat label="AIC used by sessions" value={aic(total.aic)} />
          <Stat label="requests" value={total.requests.toLocaleString()} />
          <Stat label="tokens (incl. cached)" value={fmt(total.tokens)} />
          <Stat label="sessions" value={total.sessions} />
        </div>
        <span className="grow" />
        <button className="btn small" onClick={() => refresh(false)} disabled={!!busy}>{busy === "active" ? "Reading the plan…" : "↻ Refresh usage"}</button>
        {signedIn.accounts.length > 1 && (
          <button className="btn small" onClick={() => refresh(true)} disabled={!!busy}
            title="Briefly switches the Copilot CLI to each account (like /user) to read its plan, then switches back. New terminals opened meanwhile would use the other account.">
            {busy === "all" ? "Reading all accounts…" : `↻ Read all ${signedIn.accounts.length} accounts`}
          </button>
        )}
      </div>
      <p className="muted" style={{ marginTop: 0 }}>
        Accounts are detected from the Copilot CLI (/user list). The plan quota comes from /usage; "Refresh" reads the active account,
        "Read all" the others too (about 10 s per account, in the background; each one updates as soon as it is read). "Make active" sets the
        account new terminals use. Per-session figures come from the CLI's logs (Claude sessions are not measured).
      </p>
      {data && !rows.length && <p className="muted">No agent sessions yet.</p>}
      {rows.map((a) => <AccountCard key={a.account} a={a} active={a.account === signedIn.active} st={job?.accounts?.[a.account]}
        canActivate={signedIn.accounts.includes(a.account) && !running} onActivate={() => activate(a.account)} />)}
    </div>
  );
}
