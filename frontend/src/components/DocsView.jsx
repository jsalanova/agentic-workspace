import React, { useEffect, useState } from "react";
import { api } from "../api.js";

// Epic documents (research, proposal, spec, design...) written by agents or humans.
export default function DocsView({ epic, projectId, version, onOpenEpic, onError }) {
  const epicId = epic.id;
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

  const [newEpic, setNewEpic] = useState(null); // { title, busy }
  const startEpic = () => {
    const heading = (current.content.match(/^#\s+(.+)$/m) || [])[1];
    setNewEpic({ title: (heading || current.name).trim().slice(0, 300), busy: false });
  };
  // Crea una épica en el mismo proyecto y repos, y le copia el documento para que el planificador parta de él.
  const createEpic = async (e) => {
    e.preventDefault();
    setNewEpic((n) => ({ ...n, busy: true }));
    try {
      onError("");
      const created = await api.createEpic(projectId, {
        title: newEpic.title.trim(),
        description: `Creada a partir del documento «${current.name}» de la épica #${epicId} «${epic.title}». Léelo con \`aw doc show ${current.name}\`.`,
        repo_ids: epic.repo_ids,
      });
      await api.writeDoc(created.id, current.name, current.content);
      setNewEpic(null);
      onOpenEpic(created.id);
    } catch (err) { onError(err.message); setNewEpic((n) => n && { ...n, busy: false }); }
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
            <button className="btn" onClick={startEpic} disabled={dirty || current.isNew || !current.content.trim()}
              title="Crea una épica con este documento como punto de partida (guarda antes los cambios)">↗ Crear épica desde este documento</button>
            <button className="btn danger" style={{ marginLeft: "auto" }} onClick={remove}>Eliminar</button>
          </div>
        </>
      )}
    {newEpic && (
        <div className="modal-bg" onClick={() => !newEpic.busy && setNewEpic(null)}>
          <form className="modal" onClick={(e) => e.stopPropagation()} onSubmit={createEpic}>
            <h2>Crear épica desde «{current.name}»</h2>
            <p className="muted">Se crea en este proyecto, con los mismos repos, y el documento se copia a la nueva épica. Luego abre un Planificador para desglosarla.</p>
            <label className="field">Título de la épica
              <input className="input" autoFocus required value={newEpic.title}
                onChange={(e) => setNewEpic({ ...newEpic, title: e.target.value })} />
            </label>
            <div className="row">
              <button className="btn primary" disabled={newEpic.busy || !newEpic.title.trim()}>{newEpic.busy ? "Creando…" : "Crear épica"}</button>
              <button type="button" className="btn" disabled={newEpic.busy} onClick={() => setNewEpic(null)}>Cancelar</button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
