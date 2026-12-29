import React, { useEffect, useRef, useState } from "react";
import { api } from "../api.js";
import MarkdownEditor from "./MarkdownEditor.jsx";

const GLOBAL_TEMPLATE = `## Working style
- Keep changes focused, incremental, and easy to review.
- Ask before making destructive changes or widening scope.
- Prefer clear, concise communication in Spanish (code and commit messages in English).

## Code & testing
- Follow existing repository conventions before introducing new dependencies or patterns.
- Write or update tests for every behavior change and run verification before moving to review.

## Git hygiene
- Keep commits small and scoped to the current subtask.
- Never commit secrets, \`.env\` files, or local machine paths.
`;

const PROJECT_TEMPLATE = `## Overview
Short summary of what this project does and its main components.

## Stack & key commands
- Backend: ...
- Frontend: ...
- Tests / lint: ...

## Project conventions
- Architectural boundaries, naming rules, or gotchas every agent should know.
`;

// kind: "global" | "project"; the task's combined view lives in TaskView.
export default function ContextView({ kind, projectId, version, onError }) {
  const [text, setText] = useState("");
  const [savedText, setSavedText] = useState("");
  const [loaded, setLoaded] = useState(false);
  const [saving, setSaving] = useState(false);
  const [justSaved, setJustSaved] = useState(false);
  const dirty = text !== savedText;
  const dirtyRef = useRef(dirty);
  dirtyRef.current = dirty;

  useEffect(() => { setLoaded(false); setJustSaved(false); }, [kind, projectId]);
  useEffect(() => {
    if (dirtyRef.current) return;
    const p = kind === "global" ? api.globalContext() : api.projectContext(projectId);
    p.then((c) => {
      setText(c.content || "");
      setSavedText(c.content || "");
      setLoaded(true);
    }).catch((e) => { onError(e.message); setLoaded(true); });
  }, [kind, projectId, version]);

  const save = async () => {
    if (!dirty || saving) return;
    setSaving(true);
    try {
      onError("");
      if (kind === "global") await api.saveGlobalContext(text);
      else await api.saveProjectContext(projectId, text);
      setSavedText(text);
      setJustSaved(true);
      setTimeout(() => setJustSaved(false), 2000);
    } catch (e) {
      onError(e.message);
    } finally {
      setSaving(false);
    }
  };

  useEffect(() => {
    const onKey = (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        save();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [text, savedText, saving, kind, projectId]);

  const revert = () => { setText(savedText); setJustSaved(false); };
  const insertTemplate = () => setText(kind === "global" ? GLOBAL_TEMPLATE : PROJECT_TEMPLATE);
  const isGlobal = kind === "global";

  const statusPill = dirty ? (
    <span className="ctx-status dirty">Unsaved changes</span>
  ) : justSaved ? (
    <span className="ctx-status saved">✓ Saved</span>
  ) : loaded ? (
    <span className="ctx-status clean">Saved</span>
  ) : null;

  const actions = (
    <div className="row" style={{ gap: 8 }}>
      {statusPill}
      {dirty && (
        <button type="button" className="btn small" onClick={revert} disabled={saving}>Revert</button>
      )}
      <button type="button" className="btn small primary" onClick={save} disabled={!dirty || saving} title="Save (Ctrl/⌘ + S)">
        {saving ? "Saving…" : "Save"}
      </button>
    </div>
  );

  const emptyPreview = (
    <div className="ctx-empty-guide">
      <div className="ctx-empty-title">
        {isGlobal ? "No global context written yet" : "No project context written yet"}
      </div>
      <p className="muted" style={{ margin: "4px 0 12px", fontSize: 13 }}>
        {isGlobal
          ? <>Anything saved here is prepended to every agent's <code>aw context</code> across all projects. Keep it concise so it stays high-signal in every prompt.</>
          : <>Describe this project's architecture, stack, commands, and conventions. Agents receive it automatically in <code>aw context</code>.</>}
      </p>
      {isGlobal && (
        <ul className="ctx-guide-list">
          <li><b>Global context</b> — personal working style, language, testing &amp; git habits.</li>
          <li><b>Project context</b> — architecture, stack, and repo-specific rules.</li>
          <li><b>Knowledge</b> — longer engineering guides retrieved on demand via <code>aw search</code>.</li>
        </ul>
      )}
      <button type="button" className="btn small" onClick={insertTemplate}>
        + Insert starter template
      </button>
    </div>
  );

  if (!isGlobal) {
    return (
      <div className="page wide ctx-inline-page">
        <div className="section-toolbar">
          <div>
            <h4 style={{ margin: 0 }}>Project context</h4>
            <span className="muted" style={{ fontSize: 12 }}>
              Combined with global context and task documents when agents run <code>aw context</code>. Press <code>Ctrl/⌘+S</code> to save.
            </span>
          </div>
          {actions}
        </div>
        <MarkdownEditor
          value={text}
          fill
          placeholder="Describe project architecture, stack, conventions, and gotchas…"
          emptyPreview={emptyPreview}
          onChange={(e) => { setText(e.target.value); setJustSaved(false); }}
        />
      </div>
    );
  }

  return (
    <div className="ctx-page">
      <div className="topbar ctx-topbar">
        <div className="ctx-top-row">
          <div>
            <h1>Global context</h1>
            <p className="muted" style={{ margin: "2px 0 0" }}>
              Shared baseline injected into every agent session (<code>aw context</code>) across all projects.
            </p>
          </div>
          {actions}
        </div>
        <div className="ctx-cascade" aria-label="Context injection order">
          <span className="ctx-step active">1. Global context</span>
          <span className="ctx-arrow">→</span>
          <span className="ctx-step">2. Project context</span>
          <span className="ctx-arrow">→</span>
          <span className="ctx-step">3. Task &amp; docs</span>
          <span className="ctx-arrow">→</span>
          <span className="ctx-step">4. Repos</span>
          <span className="grow" />
          <span className="ctx-kbd-hint muted"><kbd className="kbd">Ctrl</kbd>+<kbd className="kbd">S</kbd> to save</span>
        </div>
      </div>

      <div className="page wide ctx-content">
        <MarkdownEditor
          value={text}
          fill
          placeholder="Write your cross-project agent guidelines in Markdown…"
          emptyPreview={emptyPreview}
          onChange={(e) => { setText(e.target.value); setJustSaved(false); }}
        />
      </div>
    </div>
  );
}
