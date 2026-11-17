import React, { useEffect, useState } from "react";
import { api } from "../api.js";
import Markdown from "./Markdown.jsx";

const ICON = { warn: "⚠️", info: "ℹ️" };

// Review before publishing: roadmap preview, what is missing and the export (the approved text only) to paste into Jira.
export default function InitiativeExport({ initiativeId, version, onOpenSection, onError }) {
  const [roadmap, setRoadmap] = useState(null);
  const [flow, setFlow] = useState("");
  const [gaps, setGaps] = useState(null);
  const [format, setFormat] = useState("jira");
  const [out, setOut] = useState("");
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    api.initiativeRoadmap(initiativeId).then((r) => { setRoadmap(r.mermaid); setFlow(r.flow); }).catch((e) => onError(e.message));
    api.initiativeGaps(initiativeId).then(setGaps).catch((e) => onError(e.message));
  }, [initiativeId, version]);
  useEffect(() => {
    api.initiativeExport(initiativeId, format).then((r) => setOut(r.content)).catch((e) => onError(e.message));
  }, [initiativeId, format, version]);
  const copy = async () => { await navigator.clipboard.writeText(out); setCopied(true); setTimeout(() => setCopied(false), 1500); };

  return (
    <div className="init-cols" style={{ marginTop: 12 }}>
      <section>
        <h4>Gaps {gaps && <span className="muted">({gaps.length})</span>}</h4>
        {gaps && !gaps.length && <p className="muted">Nothing missing. 🎉</p>}
        {gaps?.map((g, i) => (
          <div key={i} className="gap-row">
            <span>{ICON[g.severity] || "•"}</span>
            <span className="grow">{g.message}</span>
            {g.section_id && <button className="btn small" onClick={() => onOpenSection?.()}>Open document</button>}
          </div>
        ))}
        <h4 style={{ marginTop: 18 }}>Roadmap</h4>
        {roadmap ? <Markdown>{"```mermaid\n" + roadmap + "\n```"}</Markdown>
          : <p className="muted">Give epics a start and target date to get the roadmap.</p>}
        {flow && <><h4 style={{ marginTop: 18 }}>Stage flow</h4><Markdown>{"```mermaid\n" + flow + "\n```"}</Markdown></>}
        <p className="muted" style={{ fontSize: 12 }}>Both are added automatically to the page: the roadmap inside Plan and the stage flow inside Status.</p>
      </section>
      <section>
        <div className="row" style={{ justifyContent: "space-between" }}>
          <h4>Export</h4>
          <span className="row">
            <span className="seg">
              {[["jira", "Jira wiki"], ["markdown", "Markdown"]].map(([k, l]) =>
                <button key={k} type="button" className={format === k ? "on" : ""} onClick={() => setFormat(k)}>{l}</button>)}
            </span>
            <button className="btn primary small" onClick={copy}>{copied ? "Copied ✓" : "Copy"}</button>
          </span>
        </div>
        <p className="muted" style={{ fontSize: 12 }}>Only approved text is exported; pending drafts are left out.</p>
        <textarea className="input export-box" readOnly value={out} onFocus={(e) => e.target.select()} />
      </section>
    </div>
  );
}
