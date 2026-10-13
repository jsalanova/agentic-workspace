import React, { useEffect, useState } from "react";
import { api } from "../api.js";

// Chips of the library; selection is saved immediately. `inheritHint` is for tasks:
// an empty selection means "inherit the epic's skills".
export default function SkillSelect({ load, save, version, onError, inheritHint = false }) {
  const [all, setAll] = useState([]);
  const [data, setData] = useState(null);

  useEffect(() => {
    Promise.all([api.skills(), load()]).then(([s, d]) => { setAll(s); setData(d); }).catch((e) => onError(e.message));
  }, [version]);

  if (!data) return null;
  if (all.length === 0) return <p className="muted">La biblioteca está vacía: impórtalas en <a href="#/skills">Skills</a>.</p>;

  const ids = data.assigned.map((s) => s.id);
  const effective = new Set(data.effective.map((s) => s.id));
  const toggle = async (id) => {
    const next = ids.includes(id) ? ids.filter((i) => i !== id) : [...ids, id];
    try { onError(""); setData(await save(next)); } catch (e) { onError(e.message); }
  };

  return (
    <>
      <div className="chips">
        {all.map((s) => (
          <label key={s.id} title={s.description}
            className={`chip ${ids.includes(s.id) ? "on" : ""} ${ids.includes(s.id) && !effective.has(s.id) ? "off" : ""}`}>
            <input type="checkbox" checked={ids.includes(s.id)} onChange={() => toggle(s.id)} />
            {s.name}
          </label>
        ))}
      </div>
      {inheritHint && (
        <p className="muted">
          {data.inherited
            ? `Hereda de la épica: ${data.effective.map((s) => s.name).join(", ") || "ninguna"}.`
            : "Selección propia: sustituye a las de la épica."}
        </p>
      )}
      {ids.some((i) => !effective.has(i)) && <p className="muted">Las atenuadas están desactivadas en este proyecto.</p>}
    </>
  );
}
