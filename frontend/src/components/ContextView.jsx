import React, { useEffect, useState } from "react";
import { api } from "../api.js";

// kind: "global" | "project"; the epic's combined view lives in EpicView.
export default function ContextView({ kind, projectId, version, onError }) {
  const [text, setText] = useState("");
  const [dirty, setDirty] = useState(false);

  useEffect(() => { setDirty(false); }, [kind, projectId]);
  useEffect(() => {
    if (dirty) return;
    const p = kind === "global" ? api.globalContext() : api.projectContext(projectId);
    p.then((c) => setText(c.content)).catch((e) => onError(e.message));
  }, [kind, projectId, version, dirty]);

  const save = async () => {
    try {
      onError("");
      if (kind === "global") await api.saveGlobalContext(text); else await api.saveProjectContext(projectId, text);
      setDirty(false);
    } catch (e) { onError(e.message); }
  };

  return (
    <div className="page">
      <h4>{kind === "global" ? "Contexto global (todos los proyectos)" : "Contexto del proyecto"}</h4>
      <textarea className="input tall" value={text} placeholder="Markdown…"
        onChange={(e) => { setText(e.target.value); setDirty(true); }} />
      <div className="row" style={{ marginTop: 8 }}>
        <button className="btn primary" onClick={save} disabled={!dirty}>Guardar</button>
        {dirty && <span style={{ color: "var(--gold)" }}>Cambios sin guardar</span>}
      </div>
    </div>
  );
}
