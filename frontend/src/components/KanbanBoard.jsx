import React, { useState } from "react";

// Generic drag & drop board used for both the epic board (3 columns) and the task board (5 columns).
export default function KanbanBoard({ columns, data, renderCard, onMove, onOpen, onAdd, addPlaceholder, readyIds }) {
  const [over, setOver] = useState(null);
  const [title, setTitle] = useState("");
  const all = Object.values(data).flat();

  const drop = (e, target) => {
    e.preventDefault();
    setOver(null);
    const id = Number(e.dataTransfer.getData("text/plain"));
    const item = all.find((i) => i.id === id);
    if (item && item.status !== target) onMove(item, target);
  };

  const submit = (e) => {
    e.preventDefault();
    if (!title.trim()) return;
    onAdd(title.trim());
    setTitle("");
  };

  return (
    <div className="board" style={{ gridTemplateColumns: `repeat(${columns.length}, minmax(200px, 1fr))` }}>
      {columns.map(([key, label], idx) => (
        <div key={key} className={`column col-${key} ${over === key ? "over" : ""}`}
          onDragOver={(e) => { e.preventDefault(); setOver(key); }}
          onDragLeave={() => setOver(null)}
          onDrop={(e) => drop(e, key)}>
          <h3><span>{label}</span><span>{(data[key] || []).length}</span></h3>
          {(data[key] || []).map((item) => (
            <div key={item.id}
              className={`card ${readyIds && readyIds.has(item.id) ? "ready" : ""}`}
              draggable
              onDragStart={(e) => e.dataTransfer.setData("text/plain", String(item.id))}
              onClick={() => onOpen(item)}>
              {renderCard(item)}
            </div>
          ))}
          {idx === 0 && onAdd && (
            <form className="add-task" onSubmit={submit}>
              <input className="input" placeholder={addPlaceholder} value={title}
                onChange={(e) => setTitle(e.target.value)} />
            </form>
          )}
        </div>
      ))}
    </div>
  );
}
