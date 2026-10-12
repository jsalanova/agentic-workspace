import React from "react";

// Checkbox chips of registered repos; `exclude` hides ids (e.g. the project's primary repo).
export default function RepoMultiSelect({ repos, value, onChange, exclude = [] }) {
  const options = repos.filter((r) => !exclude.includes(r.id));
  if (options.length === 0) return <p className="muted">No hay más repos registrados.</p>;
  const toggle = (id) => onChange(value.includes(id) ? value.filter((v) => v !== id) : [...value, id]);
  return (
    <div className="chips">
      {options.map((r) => (
        <label key={r.id} className={`chip ${value.includes(r.id) ? "on" : ""}`} title={r.path}>
          <input type="checkbox" checked={value.includes(r.id)} onChange={() => toggle(r.id)} />
          {r.name}
        </label>
      ))}
    </div>
  );
}
