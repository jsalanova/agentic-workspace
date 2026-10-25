import React, { useEffect, useState } from "react";
import { motion } from "motion/react";
import { api } from "../api.js";
import { dialog } from "./Dialog.jsx";
import Markdown from "./Markdown.jsx";
import MarkdownEditor from "./MarkdownEditor.jsx";

const SKILL_MD = "SKILL.md";

// Create (skill = null) or edit a skill: SKILL.md body plus its reference files.
export default function SkillEditor({ skill, readOnly: startRO = false, onClose, onSaved, onError }) {
  const [name, setName] = useState(skill ? skill.name : "");
  const [description, setDescription] = useState(skill ? skill.description : "");
  const [body, setBody] = useState("");
  const [files, setFiles] = useState({});
  const [current, setCurrent] = useState(SKILL_MD);
  const [readOnly, setReadOnly] = useState(startRO);
  const [ready, setReady] = useState(!skill);

  useEffect(() => {
    if (!skill) return;
    api.skill(skill.name).then(async (d) => {
      const entries = await Promise.all(d.file_paths.map(async (p) => [p, (await api.skillFile(skill.name, p)).content]));
      setBody(d.body);
      setFiles(Object.fromEntries(entries));
      setReady(true);
    }).catch((e) => { onError(e.message); onClose(); });
  }, []);

  const value = current === SKILL_MD ? body : files[current] || "";
  const setValue = (v) => (current === SKILL_MD ? setBody(v) : setFiles({ ...files, [current]: v }));

  const addFile = async () => {
    const p = await dialog.prompt("Reference path (e.g. references/notes.md):", "references/", { title: "New reference file", confirmText: "Add" });
    if (!p || !p.trim()) return;
    const path = p.trim();
    if (path === SKILL_MD || path in files) return onError("A file with that path already exists.");
    setFiles({ ...files, [path]: "" });
    setCurrent(path);
  };

  const removeFile = async () => {
    if (current === SKILL_MD || !(await dialog.confirm(`Remove "${current}"?`, { danger: true, confirmText: "Remove" }))) return;
    const { [current]: _drop, ...rest } = files;
    setFiles(rest);
    setCurrent(SKILL_MD);
  };

  const save = async (e) => {
    e.preventDefault();
    try {
      onError("");
      const payload = { name: name.trim(), description, body, files };
      await (skill ? api.updateSkill(skill.name, payload) : api.createSkill(payload));
      onSaved();
    } catch (err) { onError(err.message); }
  };

  const paths = [SKILL_MD, ...Object.keys(files).sort()];

  return (
    <motion.div className="modal-bg" onClick={onClose} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
      <motion.form className="modal skill-editor" onClick={(e) => e.stopPropagation()} onSubmit={save}
        initial={{ opacity: 0, y: 24, scale: 0.97 }} animate={{ opacity: 1, y: 0, scale: 1 }}
        exit={{ opacity: 0, y: 24, scale: 0.97 }} transition={{ type: "spring", stiffness: 380, damping: 30 }}>
        <div className="se-head">
          <div>
            <h2>{!skill ? "New skill" : skill.name}</h2>
            {skill && <span className="badge">{readOnly ? "Read-only" : "Editing"}</span>}
          </div>
          <span className="row">
            {skill && readOnly && <button type="button" className="btn" onClick={() => setReadOnly(false)}>✎ Edit</button>}
            {!readOnly && <button className="btn primary" disabled={!ready}>Save</button>}
            <button type="button" className="btn" onClick={onClose}>{readOnly ? "Close" : "Cancel"}</button>
          </span>
        </div>
        {!ready ? <span className="skeleton" style={{ height: 380 }} /> : (
          <>
            <div className="row" style={{ alignItems: "flex-start" }}>
              {!skill && (
                <label className="field">Name (slug)
                  <input className="input" autoFocus value={name} onChange={(e) => setName(e.target.value)}
                    placeholder="my-skill" pattern="[a-z0-9][a-z0-9_\-]*" required />
                </label>
              )}
              <label className="field grow">Description (when it should apply)
                {readOnly
                  ? <p className="muted" style={{ margin: 0, lineHeight: 1.5 }}>{description || "No description."}</p>
                  : <textarea className="input" rows={2} value={description} onChange={(e) => setDescription(e.target.value)} />}
              </label>
            </div>
            <div className="se-body">
              <nav className="se-files">
                {paths.map((p) => (
                  <button key={p} type="button" className={`se-file ${p === current ? "on" : ""}`} onClick={() => setCurrent(p)} title={p}>
                    {p === SKILL_MD ? "★" : "📄"} {p}
                  </button>
                ))}
                {!readOnly && <button type="button" className="se-file add" onClick={addFile}>+ reference</button>}
                {!readOnly && current !== SKILL_MD && <button type="button" className="se-file rm" onClick={removeFile}>Remove this file</button>}
              </nav>
              <div className="se-content">
                {readOnly
                  ? <div className="panel md-preview se-read">{value.trim() ? <Markdown>{value}</Markdown> : <span className="muted">Empty file.</span>}</div>
                  : <MarkdownEditor value={value} onChange={(e) => setValue(e.target.value)} minHeight={440}
                      placeholder={current === SKILL_MD ? "SKILL.md content (no frontmatter)" : ""} />}
              </div>
            </div>
          </>
        )}
      </motion.form>
    </motion.div>
  );
}
