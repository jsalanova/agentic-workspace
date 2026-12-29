import React, { useState } from "react";
import Markdown from "./Markdown.jsx";

const MODES = [["split", "Split"], ["write", "Write"], ["preview", "Preview"]];

// Markdown textarea with a live preview. The chosen mode is remembered across editors.
export default function MarkdownEditor({ value, onChange, minHeight = 360, fill = false, placeholder = "Markdown…", emptyPreview = null }) {
  const [mode, setMode] = useState(() => localStorage.getItem("md-mode") || "split");
  const pick = (m) => { setMode(m); localStorage.setItem("md-mode", m); };
  const chars = value.length;
  const lines = value ? value.split("\n").length : 0;
  const tokens = Math.round(chars / 4);

  return (
    <div className={`md-editor ${fill ? "fill" : ""}`}>
      <div className="md-bar">
        <span className="md-stats muted">
          <span>{chars.toLocaleString()} chars</span>
          <span>·</span>
          <span>~{tokens.toLocaleString()} tokens</span>
          <span>·</span>
          <span>{lines} {lines === 1 ? "line" : "lines"}</span>
        </span>
        <span className="seg" role="tablist" aria-label="Editor view mode">
          {MODES.map(([k, l]) => (
            <button key={k} type="button" role="tab" aria-selected={mode === k} className={mode === k ? "on" : ""} onClick={() => pick(k)}>{l}</button>
          ))}
        </span>
      </div>
      <div className={`md-panes ${mode}`} style={fill ? undefined : { height: minHeight }}>
        {mode !== "preview" && (
          <textarea className="input md-input" value={value} placeholder={placeholder} onChange={onChange} spellCheck={false} />
        )}
        {mode !== "write" && (
          <div className="panel md-preview">
            {value.trim() ? <Markdown>{value}</Markdown> : (emptyPreview || <span className="muted">Nothing to preview yet.</span>)}
          </div>
        )}
      </div>
    </div>
  );
}
