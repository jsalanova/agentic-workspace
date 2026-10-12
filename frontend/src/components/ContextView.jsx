import React, { useEffect, useState } from "react";
import { api } from "../api.js";

export default function ContextView({ projectId, global: isGlobal, version, onError }) {
  const [text, setText] = useState("");
  const [combined, setCombined] = useState("");
  const [dirty, setDirty] = useState(false);

  useEffect(() => { setDirty(false); }, [projectId, isGlobal]);

  useEffect(() => {
    if (dirty) return;
    const p = isGlobal
      ? api.globalContext().then((c) => { setText(c.content); setCombined(""); })
      : api.projectContext(projectId).then((c) => { setText(c.project_context); setCombined(c.combined); });
    p.catch((e) => onError(e.message));
  }, [projectId, isGlobal, version, dirty]);

  const save = async () => {
    try {
      onError("");
      if (isGlobal) await api.saveGlobalContext(text); else await api.saveProjectContext(projectId, text);
      setDirty(false);
    } catch (e) { onError(e.message); }
  };

  return (
    <div className="context">
      <div>
        <h4>{isGlobal ? "Contexto global (todos los proyectos)" : "Contexto del proyecto"}</h4>
        <textarea className="input" value={text} placeholder="Markdown…"
          onChange={(e) => { setText(e.target.value); setDirty(true); }} />
        <div className="row" style={{ marginTop: 8 }}>
          <button className="btn primary" onClick={save} disabled={!dirty}>Guardar</button>
          {dirty && <span style={{ color: "var(--gold)" }}>Cambios sin guardar</span>}
        </div>
      </div>
      {!isGlobal && (
        <div>
          <h4>Vista que recibe el agente (global + proyecto)</h4>
          <div className="combined">{combined}</div>
        </div>
      )}
    </div>
  );
}
