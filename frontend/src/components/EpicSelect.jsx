import React, { useEffect, useState } from "react";
import { api } from "../api.js";

// Picker of the epic a task belongs to, grouped by initiative.
export default function EpicSelect({ value, onChange, onError }) {
  const [epics, setEpics] = useState(null);
  useEffect(() => { api.epics().then(setEpics).catch((e) => onError && onError(e.message)); }, []);
  const groups = {};
  (epics || []).forEach((e) => { (groups[e.initiative_name] = groups[e.initiative_name] || []).push(e); });
  return (
    <select className="input" value={value ?? ""} onChange={(e) => onChange(e.target.value ? Number(e.target.value) : null)}>
      <option value="">No epic</option>
      {Object.entries(groups).map(([name, list]) => (
        <optgroup key={name} label={name}>
          {list.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}
        </optgroup>
      ))}
    </select>
  );
}
