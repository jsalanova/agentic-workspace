import React, { useState } from "react";
import { AnimatePresence, motion } from "motion/react";

// Generic drag & drop board used for both the epic board (3 columns) and the task board (5 columns).
// Native HTML5 drag lives on an inner div: motion's own onDragStart would shadow it on a motion element.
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
        <motion.div key={key} className={`column col-${key} ${over === key ? "over" : ""}`}
          initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }}
          transition={{ delay: idx * 0.05, type: "spring", stiffness: 300, damping: 28 }}
          onDragOver={(e) => { e.preventDefault(); setOver(key); }}
          onDragLeave={() => setOver(null)}
          onDrop={(e) => drop(e, key)}>
          <h3>
            <span>{label}</span>
            <motion.span key={(data[key] || []).length} initial={{ scale: 1.5 }} animate={{ scale: 1 }}>
              {(data[key] || []).length}
            </motion.span>
          </h3>
          <AnimatePresence initial={false} mode="popLayout">
            {(data[key] || []).map((item) => (
              <motion.div key={item.id} layout="position"
                initial={{ opacity: 0, scale: 0.92 }} animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.92 }}
                whileHover={{ y: -2 }}
                transition={{ type: "spring", stiffness: 380, damping: 30 }}>
                <div
                  className={`card ${readyIds && readyIds.has(item.id) ? "ready" : ""}`}
                  draggable
                  onDragStart={(e) => e.dataTransfer.setData("text/plain", String(item.id))}
                  onClick={() => onOpen(item)}>
                  {renderCard(item)}
                </div>
              </motion.div>
            ))}
          </AnimatePresence>
          {idx === 0 && onAdd && (
            <form className="add-task" onSubmit={submit}>
              <input className="input" placeholder={addPlaceholder} value={title}
                onChange={(e) => setTitle(e.target.value)} />
            </form>
          )}
        </motion.div>
      ))}
    </div>
  );
}
