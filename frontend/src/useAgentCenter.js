import { useEffect, useState } from "react";
import { api } from "./api.js";
import { BRIDGE_HTTP } from "./components/TerminalView.jsx";

export default function useAgentCenter(version, terms, status, activity) {
  const [overview, setOverview] = useState(null);
  const [live, setLive] = useState(null);
  const [bridgeError, setBridgeError] = useState("");
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);
  const refresh = () => setRevision((n) => n + 1);

  useEffect(() => {
    let disposed = false, timer;
    const load = async () => {
      let sessions, bridgeMessage = "";
      try {
        const res = await fetch(`${BRIDGE_HTTP}/sessions`, { signal: AbortSignal.timeout(4000) });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        sessions = new Map((await res.json()).map((s) => [s.key, s]));
      } catch (e) {
        sessions = null;
        bridgeMessage = `Terminal bridge unavailable (${e.message}). Live status may be incomplete.`;
      }
      if (disposed) return;
      setLive(sessions);
      setBridgeError(bridgeMessage);
      try {
        const keys = new Set(terms.map((t) => t.id));
        sessions?.forEach((s) => keys.add(s.key));
        const data = await api.overview([...keys]);
        if (!disposed) { setOverview(data); setError(""); }
      } catch (e) {
        if (!disposed) setError(e.message);
      }
      if (!disposed) timer = setTimeout(load, 15000);
    };
    load();
    return () => { disposed = true; clearTimeout(timer); };
  }, [version, revision, terms]);

  const records = new Map(overview?.sessions.map((s) => [s.key, s]));
  const tabs = new Map(terms.map((t) => [t.id, t]));
  const keys = new Set([...tabs.keys(), ...records.keys(), ...(live?.keys() || [])]);
  const running = {};
  const agents = [...keys].map((key) => {
    const tab = tabs.get(key), rec = records.get(key), session = live?.get(key);
    const connected = status[key] === "running" || !!session;
    if (connected && rec) running[rec.project_id] = (running[rec.project_id] || 0) + 1;
    const act = activity[key];
    const state = (act === "needs_input" || act === "waiting") ? "Needs input"
      : act === "working" ? "Working"
      : act === "done" ? "Done"
      : connected ? "Running" : status[key] === "connecting" ? "Connecting" : live ? "Ended" : "Unknown";
    return { key, tab, rec, connected, state, created: session?.created };
  });
  const waiting = agents.filter((a) => a.state === "Needs input");
  return { agents, waiting, running, live, overview, error, bridgeError, refresh,
    activeCount: agents.filter((a) => a.connected).length,
    pendingCount: waiting.length + (overview?.inbox.length || 0) };
}
