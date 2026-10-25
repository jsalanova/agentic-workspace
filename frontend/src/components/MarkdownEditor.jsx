import React, { useState } from "react";
import Markdown from "./Markdown.jsx";

const MODES = [["split", "Split"], ["write", "Write"], ["preview", "Preview"]];

// Markdown textarea with a live preview. The chosen mode is remembered across editors.
export default function MarkdownEditor({ value, onChange, minHeight = 360, placeholder = "Markdown…" }) {
  const [mode, setMode] = useState(() => localStorage.getItem("md-mode") || "split");
  const pick = (m) => { setMode(m); localStorage.setItem("md-mode", m); };
  return (
    <div className="md-editor">
      <div className="md-bar">
        <span className="muted">{value.length.toLocaleString()} chars</span>
        <span className="seg">
          {MODES.map(([k, l]) => <button key={k} type="button" className={mode === k ? "on" : ""} onClick={() => pick(k)}>{l}</button>)}
        </span>
      </div>
      <div className={`md-panes ${mode}`} style={{ height: minHeight }}>
        {mode !== "preview" && (
          <textarea className="input md-input" value={value} placeholder={placeholder} onChange={onChange} spellCheck={false} />
        )}
        {mode !== "write" && (
          <div className="panel md-preview">
            {value.trim() ? <Markdown>{value}</Markdown> : <span className="muted">Nothing to preview yet.</span>}
          </div>
        )}
      </div>
    </div>
  );
}
