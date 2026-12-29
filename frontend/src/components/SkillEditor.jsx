import React, { useEffect, useMemo, useRef, useState } from "react";
import { api } from "../api.js";
import { dialog } from "./Dialog.jsx";
import Markdown from "./Markdown.jsx";
import MarkdownEditor from "./MarkdownEditor.jsx";

const SKILL_MD = "SKILL.md";
const isGitSource = (s) => /^https?:\/\//i.test(s || "");
const shortSource = (s) => (s || "manual").replace(/^https?:\/\/(www\.)?github\.com\//, "");
const fmtTok = (n) => (n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n));

// Render inline `backtick` segments inside plain descriptions as <code> elements.
function InlineCodeText({ text }) {
  const parts = String(text || "").split(/(`[^`]+`)/g);
  return parts.map((part, i) =>
    part.startsWith("`") && part.endsWith("`") && part.length > 2
      ? <code key={i}>{part.slice(1, -1)}</code>
      : <React.Fragment key={i}>{part}</React.Fragment>
  );
}

// Group relative file paths by folder so skills with many refs (e.g. 60 in reference/) stay tidy.
function groupFilePaths(filePaths) {
  const groups = new Map();
  for (const p of filePaths) {
    const idx = p.lastIndexOf("/");
    const dir = idx > 0 ? p.slice(0, idx + 1) : "";
    const base = idx > 0 ? p.slice(idx + 1) : p;
    if (!groups.has(dir)) groups.set(dir, []);
    groups.get(dir).push({ path: p, label: base });
  }
  return [...groups.entries()];
}

export default function SkillEditor({
  skill,
  startEditing = false,
  projects = [],
  projectEnabled = {},
  togglingProject = {},
  onToggleProject,
  onSaved,
  onCancelNew,
  onDelete,
  onDirtyChange,
  onError,
}) {
  const isNew = !skill;
  const [name, setName] = useState(skill ? skill.name : "");
  const [description, setDescription] = useState(skill ? skill.description || "" : "");
  const [body, setBody] = useState("");
  const [filePaths, setFilePaths] = useState([]);
  const [loadedFiles, setLoadedFiles] = useState({});
  const [editedFiles, setEditedFiles] = useState({});
  const [removedFiles, setRemovedFiles] = useState([]);
  const [savedBody, setSavedBody] = useState("");
  const [savedDesc, setSavedDesc] = useState(skill ? skill.description || "" : "");

  const [current, setCurrent] = useState(SKILL_MD);
  const [loadingFile, setLoadingFile] = useState(false);
  const [fileQuery, setFileQuery] = useState("");
  const [readOnly, setReadOnly] = useState(isNew ? false : !startEditing);
  const [ready, setReady] = useState(isNew);
  const [saving, setSaving] = useState(false);
  const [copied, setCopied] = useState(false);
  const copyTimer = useRef(null);

  useEffect(() => () => { if (copyTimer.current) clearTimeout(copyTimer.current); }, []);

  // Load SKILL.md + file index (lazy-load reference file contents on click).
  useEffect(() => {
    if (isNew) {
      setReady(true);
      return;
    }
    let alive = true;
    setReady(false);
    api.skill(skill.name).then((d) => {
      if (!alive) return;
      const paths = [...(d.file_paths || [])].sort();
      setBody(d.body || "");
      setSavedBody(d.body || "");
      setDescription(d.description || "");
      setSavedDesc(d.description || "");
      setFilePaths(paths);
      setLoadedFiles({});
      setEditedFiles({});
      setRemovedFiles([]);
      setCurrent(SKILL_MD);
      setFileQuery("");
      setReady(true);
    }).catch((e) => {
      if (!alive) return;
      onError(e.message);
      setReady(true);
    });
    return () => { alive = false; };
  }, [skill?.name, skill?.updated_at]);

  // Lazy-load selected reference file on demand.
  useEffect(() => {
    if (isNew || current === SKILL_MD) return;
    if (current in editedFiles || current in loadedFiles) return;
    let alive = true;
    setLoadingFile(true);
    api.skillFile(skill.name, current).then((res) => {
      if (!alive) return;
      setLoadedFiles((prev) => ({ ...prev, [current]: res.content ?? "" }));
    }).catch((e) => {
      if (!alive) return;
      onError(e.message);
    }).finally(() => {
      if (alive) setLoadingFile(false);
    });
    return () => { alive = false; };
  }, [skill?.name, current]);

  const dirty = useMemo(() => {
    if (!ready) return false;
    if (isNew) return Boolean(name.trim() || description.trim() || body.trim() || Object.keys(editedFiles).length > 0);
    if (description !== savedDesc || body !== savedBody) return true;
    if (removedFiles.length > 0) return true;
    for (const [p, v] of Object.entries(editedFiles)) {
      if (!(p in loadedFiles) || loadedFiles[p] !== v) return true;
    }
    return false;
  }, [ready, isNew, name, description, savedDesc, body, savedBody, editedFiles, loadedFiles, removedFiles]);

  useEffect(() => { onDirtyChange?.(dirty); }, [dirty, onDirtyChange]);

  const canSave = ready && !saving && name.trim() && (isNew ? body.trim() : dirty);

  const currentValue = current === SKILL_MD
    ? body
    : (current in editedFiles ? editedFiles[current] : (loadedFiles[current] ?? ""));

  const setCurrentValue = (v) => {
    if (current === SKILL_MD) setBody(v);
    else setEditedFiles((prev) => ({ ...prev, [current]: v }));
  };

  const addFile = async () => {
    const p = await dialog.prompt("Reference path (e.g. reference/notes.md):", "reference/", {
      title: "New reference file",
      confirmText: "Add",
    });
    if (!p || !p.trim()) return;
    const path = p.trim().replace(/^\/+/, "");
    if (path === SKILL_MD || filePaths.includes(path)) {
      return onError("A file with that path already exists.");
    }
    setFilePaths((prev) => [...prev, path].sort());
    setEditedFiles((prev) => ({ ...prev, [path]: "" }));
    setRemovedFiles((prev) => prev.filter((x) => x !== path));
    setCurrent(path);
    setReadOnly(false);
  };

  const removeFile = async () => {
    if (current === SKILL_MD) return;
    if (!(await dialog.confirm(`Remove "${current}"?`, { danger: true, confirmText: "Remove" }))) return;
    const target = current;
    setFilePaths((prev) => prev.filter((p) => p !== target));
    setEditedFiles((prev) => { const n = { ...prev }; delete n[target]; return n; });
    if (!isNew && !(target in editedFiles && !(target in loadedFiles))) {
      setRemovedFiles((prev) => (prev.includes(target) ? prev : [...prev, target]));
    }
    setCurrent(SKILL_MD);
  };

  const discardChanges = async () => {
    if (isNew) {
      if (dirty && !(await dialog.confirm("Discard new skill draft?", { danger: true, confirmText: "Discard" }))) return;
      onCancelNew?.();
      return;
    }
    if (dirty && !(await dialog.confirm("Discard unsaved changes?", { danger: true, confirmText: "Discard" }))) return;
    setDescription(savedDesc);
    setBody(savedBody);
    setEditedFiles({});
    if (removedFiles.length > 0) {
      setFilePaths((prev) => [...new Set([...prev, ...removedFiles])].sort());
      setRemovedFiles([]);
    }
    setReadOnly(true);
  };

  const save = async (e) => {
    e?.preventDefault();
    if (!canSave) return;
    setSaving(true);
    try {
      onError("");
      // Ensure every retained reference file is populated before PUT (PUT replaces all files).
      const finalFiles = {};
      if (!isNew) {
        const missing = filePaths.filter((p) => !(p in editedFiles) && !(p in loadedFiles));
        if (missing.length > 0) {
          const fetched = await Promise.all(
            missing.map(async (p) => [p, (await api.skillFile(skill.name, p)).content ?? ""])
          );
          for (const [p, c] of fetched) finalFiles[p] = c;
        }
      }
      for (const p of filePaths) {
        if (p in editedFiles) finalFiles[p] = editedFiles[p];
        else if (p in loadedFiles) finalFiles[p] = loadedFiles[p];
      }
      const payload = { name: name.trim(), description, body, files: finalFiles };
      await (isNew ? api.createSkill(payload) : api.updateSkill(skill.name, payload));
      setSavedDesc(description);
      setSavedBody(body);
      setLoadedFiles(finalFiles);
      setEditedFiles({});
      setRemovedFiles([]);
      setReadOnly(true);
      onSaved?.(name.trim());
    } catch (err) {
      onError(err.message);
    } finally {
      setSaving(false);
    }
  };

  const copyCli = async () => {
    if (!skill) return;
    const cmd = `aw skill ${skill.name}`;
    try {
      await navigator.clipboard.writeText(cmd);
      setCopied(true);
      if (copyTimer.current) clearTimeout(copyTimer.current);
      copyTimer.current = setTimeout(() => setCopied(false), 1600);
    } catch {
      onError(`Could not copy. Command: ${cmd}`);
    }
  };

  const filteredPaths = useMemo(() => {
    const q = fileQuery.trim().toLowerCase();
    if (!q) return filePaths;
    return filePaths.filter((p) => p.toLowerCase().includes(q));
  }, [filePaths, fileQuery]);

  const groupedPaths = useMemo(() => groupFilePaths(filteredPaths), [filteredPaths]);
  const hasRefs = filePaths.length > 0;
  const gitSrc = !isNew && isGitSource(skill.source);
  const isWorkflow = !isNew && skill.name.startsWith("aw-");
  const bodyTokens = Math.max(1, Math.round(body.length / 4));
  const currentTokens = Math.round(currentValue.length / 4);

  return (
    <form className="sk-workspace" onSubmit={save}
      onKeyDown={(e) => {
        if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s" && !readOnly) {
          e.preventDefault();
          save();
        }
      }}>
      {/* Detail header */}
      <div className="sk-detail-head">
        <div className="sk-head-top">
          <div className="sk-head-title">
            <h2>{isNew ? "New skill" : skill.name}</h2>
            {isWorkflow && <span className="skill-kind-tag">workflow</span>}
            {!isNew && (
              <span className={`badge ${gitSrc ? "src-git" : ""}`} title={skill.source || "Created in this workspace"}>
                {gitSrc ? `⎇ ${shortSource(skill.source)}` : (skill.source || "manual")}
              </span>
            )}
            {ready && !isNew && (
              <span className="sk-head-stats muted">
                ~{fmtTok(bodyTokens)} tok{hasRefs ? ` · ${filePaths.length} ${filePaths.length === 1 ? "ref" : "refs"}` : ""}
              </span>
            )}
          </div>
          <div className="sk-head-actions">
            {!isNew && (
              <button type="button" className="btn small" onClick={copyCli} title={`Copy "aw skill ${skill.name}"`}>
                {copied ? "✓ Copied" : "Copy CLI"}
              </button>
            )}
            {!isNew && (
              <div className="seg">
                <button type="button" className={readOnly ? "on" : ""} onClick={() => setReadOnly(true)}>Read</button>
                <button type="button" className={!readOnly ? "on" : ""} onClick={() => setReadOnly(false)}>Edit</button>
              </div>
            )}
            {!isNew && onDelete && (
              <button type="button" className="btn small danger" onClick={onDelete} title="Delete skill">
                Delete
              </button>
            )}
          </div>
        </div>

        {/* Project enablement toggles */}
        {!isNew && projects.length > 0 && (
          <div className="sk-projects-bar">
            <span className="sk-projects-label">Enabled in</span>
            <div className="sk-projects-pills">
              {projects.map((p) => {
                const enabled = Boolean(projectEnabled[p.id]);
                const busy = Boolean(togglingProject[p.id]);
                return (
                  <button
                    key={p.id}
                    type="button"
                    disabled={busy}
                    className={`sk-proj-pill ${enabled ? "on" : ""}`}
                    onClick={() => onToggleProject?.(p.id, skill.id, !enabled)}
                    title={enabled ? `Disable "${skill.name}" in ${p.name}` : `Enable "${skill.name}" in ${p.name}`}
                  >
                    <span className="sk-proj-check" aria-hidden="true">{enabled ? "✓" : "+"}</span>
                    <span>{p.name}</span>
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {!ready ? (
        <div className="sk-loading">
          <span className="skeleton" style={{ height: 64 }} />
          <span className="skeleton" style={{ flex: 1 }} />
        </div>
      ) : (
        <>
          {/* Trigger / metadata */}
          {readOnly ? (
            description && (
              <div className="sk-trigger-box">
                <span className="sk-trigger-label">When to activate</span>
                <p className="sk-trigger-text"><InlineCodeText text={description} /></p>
              </div>
            )
          ) : (
            <div className={`sk-meta-grid ${isNew ? "with-name" : ""}`}>
              {isNew && (
                <label className="field" style={{ margin: 0 }}>
                  <span>Name <span className="field-opt">slug</span></span>
                  <input className="input" autoFocus value={name} onChange={(e) => setName(e.target.value)}
                    placeholder="my-skill" pattern="[a-z0-9][a-z0-9_\-]*" required />
                </label>
              )}
              <label className="field" style={{ margin: 0 }}>
                <span>Description <span className="field-opt">when should agents activate this skill?</span></span>
                <textarea className="input sk-desc-input" rows={3} value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Concise trigger description…" />
              </label>
            </div>
          )}

          {/* Slim file bar when skill has no reference files yet and is in Edit mode */}
          {!hasRefs && !readOnly && (
            <div className="sk-single-file-bar">
              <span className="sk-single-file-name">★ SKILL.md</span>
              <button type="button" className="btn small" onClick={addFile}>+ Add reference file</button>
            </div>
          )}

          {/* Content area: split with files sidebar only when reference files exist */}
          <div className={`sk-body ${hasRefs ? "has-refs" : "single-file"}`}>
            {hasRefs && (
              <aside className="sk-files" aria-label="Skill files">
                <div className="sk-files-head">
                  <span className="tpl-side-label" style={{ margin: 0 }}>Files ({filePaths.length + 1})</span>
                  {!readOnly && (
                    <button type="button" className="sk-files-add-btn" onClick={addFile} title="Add reference file">+ Add</button>
                  )}
                </div>

                <button
                  type="button"
                  className={`se-file ${current === SKILL_MD ? "on" : ""}`}
                  onClick={() => setCurrent(SKILL_MD)}
                  title={SKILL_MD}
                >
                  <span className="se-file-ic">★</span>
                  <span className="se-file-name">{SKILL_MD}</span>
                </button>

                {filePaths.length > 6 && (
                  <div className="sk-file-search-wrap">
                    <input
                      className="input sk-file-search"
                      value={fileQuery}
                      onChange={(e) => setFileQuery(e.target.value)}
                      placeholder={`Filter ${filePaths.length} refs…`}
                    />
                    {fileQuery && (
                      <button type="button" className="kb-filter-clear" aria-label="Clear file filter"
                        onClick={() => setFileQuery("")}>×</button>
                    )}
                  </div>
                )}

                <div className="sk-files-list">
                  {groupedPaths.map(([dir, items]) => (
                    <div key={dir || "__root"} className="sk-file-group">
                      {dir && (
                        <div className="sk-file-dir">
                          <span>{dir}</span>
                          <span className="kb-topic-n">{items.length}</span>
                        </div>
                      )}
                      {items.map(({ path, label }) => (
                        <button
                          key={path}
                          type="button"
                          className={`se-file ${path === current ? "on" : ""}`}
                          onClick={() => setCurrent(path)}
                          title={path}
                        >
                          <span className="se-file-ic">·</span>
                          <span className="se-file-name">{label}</span>
                          {path in editedFiles && <span className="sk-file-dot" title="Modified" />}
                        </button>
                      ))}
                    </div>
                  ))}
                  {filteredPaths.length === 0 && (
                    <div className="muted" style={{ fontSize: 12, padding: "8px 6px" }}>No matching files.</div>
                  )}
                </div>
              </aside>
            )}

            <div className="se-content">
              {hasRefs && current !== SKILL_MD && (
                <div className="sk-ref-crumb">
                  <span className="sk-ref-path">{current}</span>
                  <div className="row" style={{ gap: 8 }}>
                    {!loadingFile && <span className="muted" style={{ fontSize: 11.5 }}>~{fmtTok(currentTokens)} tok</span>}
                    {!readOnly && (
                      <button type="button" className="btn small danger" onClick={removeFile}>Remove file</button>
                    )}
                  </div>
                </div>
              )}

              {loadingFile ? (
                <div className="guide-body guide-read se-read">
                  <span className="skeleton" style={{ height: 220 }} />
                </div>
              ) : readOnly ? (
                <div className="guide-body guide-read se-read">
                  <div className="guide-prose sk-prose">
                    {currentValue.trim() ? <Markdown>{currentValue}</Markdown> : <span className="muted">Empty file.</span>}
                  </div>
                </div>
              ) : (
                <MarkdownEditor
                  value={currentValue}
                  fill
                  onChange={(e) => setCurrentValue(e.target.value)}
                  placeholder={current === SKILL_MD ? "SKILL.md content (no frontmatter)" : "Reference content in Markdown…"}
                />
              )}
            </div>
          </div>

          {/* Edit footer bar */}
          {(!readOnly || dirty) && (
            <div className="sk-edit-footer">
              <div className="row" style={{ gap: 10 }}>
                {dirty
                  ? <span className="ctx-status dirty">Unsaved changes</span>
                  : <span className="ctx-kbd-hint muted"><kbd className="kbd">Ctrl</kbd>+<kbd className="kbd">S</kbd> to save</span>}
              </div>
              <div className="row" style={{ gap: 8 }}>
                <button type="button" className="btn small" onClick={discardChanges}>
                  {isNew ? "Cancel" : dirty ? "Discard" : "Done"}
                </button>
                <button type="submit" className="btn small primary" disabled={!canSave}>
                  {saving ? "Saving…" : isNew ? "Create skill" : "Save changes"}
                </button>
              </div>
            </div>
          )}
        </>
      )}
    </form>
  );
}
