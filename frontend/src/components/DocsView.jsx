import React, { useEffect, useState } from "react";
import { api } from "../api.js";

// Epic documents (research, proposal, spec, design...) written by agents or humans.
export default function DocsView({ epicId, version, onError }) {
  const [docs, setDocs] = useState([]);
  const [current, setCurrent] = useState(null); // { name, content, saved, isNew }

  const loadList = () => api.docs(epicId).then(setDocs).catch((e) => onError(e.message));
  useEffect(() => { loadList(); }, [epicId, version]);

  // Pick up an agent's update unless there are unsaved edits.
  useEffect(() => {
    if (!current || current.isNew || current.content !== current.saved) return;
    api.doc(epicId, current.name).then((d) => setCurrent((c) =>
      c && c.name === d.name && c.content === c.saved ? { ...c, content: d.content, saved: d.content } : c)).catch(() => {});
  }, [version]);

  const open = async (name) => {
    try { onError(""); const d = await api.doc(epicId, name); setCurrent({ name, content: d.content, saved: d.content }); }
    catch (e) { onError(e.message); }
  };

  const create = () => {
    const name = window.prompt("Nombre del documento (minúsculas, dígitos, - o _):", "research-");
    if (!name || !name.trim()) return;
    setCurrent({ name: name.trim(), content: "", saved: "", isNew: true });
  };

  const save = async () => {
    try {
      onError("");
      await api.writeDoc(epicId, current.name, current.content);
      setCurrent({ ...current, saved: current.content, isNew: false });
      loadList();
    } catch (e) { onError(e.message); }
  };

  const remove = async () => {
    if (!window.confirm(`¿Eliminar "${current.name}"?`)) return;
    try { if (!current.isNew) await api.deleteDoc(epicId, current.name); setCurrent(null); loadList(); }
    catch (e) { onError(e.message); }
  };

  const dirty = current && current.content !== current.saved;

  return (
    <div className="page">
      <div className="row" style={{ justifyContent: "space-between" }}>
        <p className="muted" style={{ margin: 0 }}>
          Documentos de la épica (investigación, proposal, spec, design…). Los agentes los leen y escriben con <code>aw doc</code>.
        </p>
        <button className="btn small primary" onClick={create}>+ Nuevo documento</button>
      </div>
      <div className="chips" style={{ margin: "12px 0" }}>
        {docs.map((d) => (
          <button key={d.name} className={`chip ${current && current.name === d.name ? "on" : ""}`}
            title={`${d.size} B · ${d.updated_by}`} onClick={() => open(d.name)}>{d.name}</button>
        ))}
        {docs.length === 0 && !current && <span className="muted">Aún no hay documentos.</span>}
      </div>
      {current && (
        <>
          <h4>{current.name}{dirty ? " •" : ""}</h4>
          <textarea className="input tall" style={{ minHeight: 420 }} value={current.content}
            onChange={(e) => setCurrent({ ...current, content: e.target.value })} />
          <div className="row" style={{ marginTop: 10 }}>
            <button className="btn primary" onClick={save} disabled={!dirty || !current.content.trim()}>Guardar</button>
            <button className="btn danger" onClick={remove}>Eliminar</button>
          </div>
        </>
      )}
    </div>
  );
}
