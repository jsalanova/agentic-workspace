import React, { useEffect, useState } from "react";
import { api } from "../api.js";
import { modeOf } from "../modes.js";
import { BRIDGE_HTTP } from "./TerminalView.jsx";

const fmt = (n) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${(n / 1e3).toFixed(1)}k` : String(n));

// Agent usage per GitHub account (the one active in the Copilot CLI, see /user), read from the CLI's session logs.
export default function UsagePanel({ onError }) {
  const [data, setData] = useState(null);
  const [busy, setBusy] = useState("");
  const [signedIn, setSignedIn] = useState({ accounts: [], active: null }); // accounts of the CLI (/user list)

  const load = () => api.usage().then(setData).catch((e) => onError(e.message));
  useEffect(() => {
    load();
    fetch(`${BRIDGE_HTTP}/accounts`).then((r) => r.json()).then(setSignedIn).catch(() => {});
  }, []);

  const refresh = async (others) => {
    setBusy(others ? "all" : "active"); onError("");
    try {
      const r = await fetch(`${BRIDGE_HTTP}/usage/sync${others ? "?others=true" : ""}`, { method: "POST" });
      if (!r.ok) throw new Error((await r.json().catch(() => ({}))).detail || `Sync failed (${r.status})`);
      await load();
    } catch (e) { onError(e.message === "Failed to fetch" ? "The terminal bridge is not reachable" : e.message); }
    setBusy("");
  };

  // Every account signed in to the CLI is listed, even before it has sessions or a quota reading.
  const rows = data ? [...data.accounts] : [];
  signedIn.accounts.forEach((acc) => {
    if (!rows.some((a) => a.account === acc)) rows.push({ account: acc, aic: 0, requests: 0, tokens: 0, sessions: 0, by_mode: {}, by_model: {}, by_epic: [], quota: null });
  });

  return (
    <div className="panel">
      <h4>Usage by account</h4>
      <p className="muted">
        AI credits (AIC) used by the agent sessions opened from here, per GitHub account of the Copilot CLI.
        Accounts are detected from the Copilot CLI (/user list). The plan quota comes from /usage; "Refresh" reads the active account, "Read all" the others too. Per-session figures come from the CLI's logs; tokens include cached input. Claude sessions are not measured.
      </p>
      <div className="row" style={{ gap: 10, alignItems: "center" }}>
        <button className="btn small" onClick={() => refresh(false)} disabled={!!busy}>{busy === "active" ? "Reading…" : "↻ Refresh usage"}</button>
        {signedIn.accounts.length > 1 && (
          <button className="btn small" onClick={() => refresh(true)} disabled={!!busy}
            title="Briefly switches the Copilot CLI to each account (like /user) to read its plan, then switches back. New terminals opened meanwhile would use the other account.">
            {busy === "all" ? "Reading all accounts…" : `↻ Read all ${signedIn.accounts.length} accounts`}
          </button>
        )}
      </div>
      {data && !rows.length && <p className="muted">No agent sessions yet.</p>}
      {rows.map((a) => (
        <div key={a.account} style={{ marginTop: 12 }}>
          <strong>{a.account}</strong>{a.account === signedIn.active && <span className="muted"> (active)</span>}
          {!a.quota && a.account !== "unknown" && <div className="muted" style={{ margin: "4px 0" }}>Plan not read yet</div>}
          {a.quota && (
            <div style={{ margin: "6px 0", maxWidth: 420 }}>
              <div style={{ height: 8, borderRadius: 4, background: "var(--hl-low)", overflow: "hidden" }}>
                <div style={{ width: `${Math.min(100, (a.quota.used / a.quota.limit) * 100)}%`, height: "100%",
                  background: a.quota.used / a.quota.limit > 0.9 ? "var(--love)" : a.quota.used / a.quota.limit > 0.7 ? "var(--gold)" : "var(--pine)" }} />
              </div>
              <span className="muted">
                Plan: {a.quota.used.toLocaleString()} / {a.quota.limit.toLocaleString()} AIC ({Math.round((a.quota.used / a.quota.limit) * 100)}%),
                {" "}{(a.quota.limit - a.quota.used).toLocaleString()} left · read {new Date(a.quota.synced_at + "Z").toLocaleString()}
              </span>
            </div>
          )}
          <span className="muted"> · {a.aic} AIC · {a.requests} requests · {fmt(a.tokens)} tokens · {a.sessions} sessions</span>
          <div className="muted" style={{ marginTop: 4 }}>
            By mode: {Object.entries(a.by_mode).map(([m, v]) => `${modeOf(m).icon} ${modeOf(m).label} ${v}`).join(" · ") || "-"}
          </div>
          <div className="muted">
            By model: {Object.entries(a.by_model).map(([m, v]) => `${m} (${v.requests} req, ${fmt(v.tokens)})`).join(" · ") || "-"}
          </div>
          <div className="muted">
            By epic: {a.by_epic.filter((e) => e.aic > 0).slice(0, 6).map((e) => `#${e.epic_id} ${e.title.slice(0, 30)} ${e.aic}`).join(" · ") || "-"}
          </div>
        </div>
      ))}
    </div>
  );
}
