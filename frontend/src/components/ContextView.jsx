import React, { useEffect, useState } from "react";
import { api } from "../api.js";
import MarkdownEditor from "./MarkdownEditor.jsx";

// kind: "global" | "project"; the task's combined view lives in TaskView.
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
    <div className="page wide">
      <h4>{kind === "global" ? "Global context (all projects)" : "Project context"}</h4>
      <MarkdownEditor value={text} minHeight={Math.max(360, window.innerHeight - 340)}
        onChange={(e) => { setText(e.target.value); setDirty(true); }} />
      <div className="row" style={{ marginTop: 8 }}>
        <button className="btn primary" onClick={save} disabled={!dirty}>Save</button>
        {dirty && <span style={{ color: "var(--gold)" }}>Unsaved changes</span>}
      </div>
    </div>
  );
}
