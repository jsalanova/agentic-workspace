import React, { useEffect, useState } from "react";
import { motion } from "motion/react";
import { api } from "../api.js";
import { dialog } from "./Dialog.jsx";

const SKILL_MD = "SKILL.md";

// Create (skill = null) or edit a skill: SKILL.md body plus its reference files.
export default function SkillEditor({ skill, readOnly = false, onClose, onSaved, onError }) {
  const [name, setName] = useState(skill ? skill.name : "");
  const [description, setDescription] = useState(skill ? skill.description : "");
  const [body, setBody] = useState("");
  const [files, setFiles] = useState({});
  const [current, setCurrent] = useState(SKILL_MD);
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
        <h2>{!skill ? "New skill" : readOnly ? `Skill: ${skill.name}` : `Edit skill: ${skill.name}`}</h2>
        {!ready ? <p className="muted">Loading…</p> : (
          <>
            <div className="row">
              {!skill && (
                <label className="field">Name (slug)
                  <input className="input" autoFocus value={name} onChange={(e) => setName(e.target.value)}
                    placeholder="my-skill" pattern="[a-z0-9][a-z0-9_\-]*" required />
                </label>
              )}
              <label className="field grow">Description (when it should apply)
                <input className="input" value={description} readOnly={readOnly} onChange={(e) => setDescription(e.target.value)} />
              </label>
            </div>
            <div className="chips" style={{ marginBottom: 8 }}>
              {paths.map((p) => (
                <button key={p} type="button" className={`chip ${p === current ? "on" : ""}`} onClick={() => setCurrent(p)}>{p}</button>
              ))}
              {!readOnly && <button type="button" className="chip" onClick={addFile}>+ reference</button>}
            </div>
            <textarea className="input tall" readOnly={readOnly} value={value} onChange={(e) => setValue(e.target.value)}
              required={current === SKILL_MD} placeholder={current === SKILL_MD ? "SKILL.md content (no frontmatter)" : ""} />
            <div className="row" style={{ marginTop: 12 }}>
              {!readOnly && <button className="btn primary">Save</button>}
              <button type="button" className="btn" onClick={onClose}>{readOnly ? "Close" : "Cancel"}</button>
              {!readOnly && current !== SKILL_MD && <button type="button" className="btn small danger" onClick={removeFile}>Remove reference</button>}
            </div>
          </>
        )}
      </motion.form>
    </motion.div>
  );
}
