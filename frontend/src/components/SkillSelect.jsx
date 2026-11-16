import React, { useEffect, useState } from "react";
import { api } from "../api.js";

// Chips of the library; selection is saved immediately. `inheritHint` is for subtasks:
// an empty selection means "inherit the task's skills".
export default function SkillSelect({ load, save, version, onError, inheritHint = false }) {
  const [all, setAll] = useState([]);
  const [data, setData] = useState(null);

  useEffect(() => {
    Promise.all([api.skills(), load()]).then(([s, d]) => { setAll(s); setData(d); }).catch((e) => onError(e.message));
  }, [version]);

  if (!data) return null;
  if (all.length === 0) return <p className="muted">The library is empty: import them in <a href="#/skills">Skills</a>.</p>;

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
            className={`chip ${ids.includes(s.id) ? "on" : ""} ${ids.includes(s.id) && !effective.has(s.id) ? "off" : ""} ${data.inherited && effective.has(s.id) ? "inherited" : ""}`}>
            <input type="checkbox" checked={ids.includes(s.id)} onChange={() => toggle(s.id)} />
            {s.name}
          </label>
        ))}
      </div>
      {inheritHint && (
        <p className="muted">
          {data.inherited
            ? `Inherits from the task: ${data.effective.map((s) => s.name).join(", ") || "none"}.`
            : "Own selection: replaces the task's."}
        </p>
      )}
      {ids.some((i) => !effective.has(i)) && <p className="muted">Dimmed ones are disabled in this project.</p>}
    </>
  );
}
