import React, { useState } from "react";
import { AnimatePresence, motion } from "motion/react";

// Generic drag & drop board used for both the task board (3 columns) and the subtask board (5 columns).
// Native HTML5 drag lives on an inner div: motion's own onDragStart would shadow it on a motion element.
export default function KanbanBoard({ columns, data, renderCard, onMove, onOpen, onAdd, addPlaceholder, readyIds, actions, emptyText }) {
  const [over, setOver] = useState(null);
  const [title, setTitle] = useState("");
  const [q, setQ] = useState("");
  const all = Object.values(data).flat();
  const needle = q.trim().toLowerCase().replace(/^#/, "");
  const matches = (i) => !needle || [i.id, i.title, i.priority, i.status].some((v) => String(v || "").toLowerCase().includes(needle));
  const shown = (key) => (data[key] || []).filter(matches);
  const total = all.length;
  const visible = all.filter(matches).length;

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
    <>
      <div className="board-filter">
        <div className="kb-filter-wrap board-filter-wrap">
          <input className="input board-filter-input" placeholder="Filter by title, #id or priority…" value={q}
            onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === "Escape" && setQ("")} />
          {q && (
            <button type="button" className="kb-filter-clear" aria-label="Clear filter" onClick={() => setQ("")}>×</button>
          )}
        </div>
        <span className="muted" style={{ fontSize: 12 }}>
          {needle ? `${visible} / ${total}` : `${total} ${total === 1 ? "item" : "items"}`}
        </span>
        {actions && <span style={{ marginLeft: "auto" }}>{actions}</span>}
      </div>

      <div className="board" style={{ gridTemplateColumns: `repeat(${columns.length}, minmax(200px, 1fr))` }}>
        {columns.map(([key, label], idx) => {
          const items = shown(key);
          return (
            <motion.div key={key} className={`column col-${key} ${over === key ? "over" : ""}`}
              initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }}
              transition={{ delay: idx * 0.04, type: "spring", stiffness: 320, damping: 28 }}
              onDragOver={(e) => { e.preventDefault(); setOver(key); }}
              onDragLeave={() => setOver(null)}
              onDrop={(e) => drop(e, key)}>
              <h3>
                <span className="col-title-wrap">
                  <span className={`col-dot col-dot-${key}`} aria-hidden="true" />
                  <span>{label}</span>
                </span>
                <motion.span className="col-count-pill" key={items.length} initial={{ scale: 1.3 }} animate={{ scale: 1 }}>
                  {items.length}
                </motion.span>
              </h3>

              {idx === 0 && onAdd && (
                <form className="add-subtask" onSubmit={submit}>
                  <input className="input" placeholder={addPlaceholder} value={title}
                    onChange={(e) => setTitle(e.target.value)} />
                  {title.trim() && (
                    <button type="submit" className="btn small primary add-subtask-btn" title="Add">+</button>
                  )}
                </form>
              )}

              <AnimatePresence initial={false} mode="popLayout">
                {items.map((item) => (
                  <motion.div key={item.id} layout="position"
                    initial={{ opacity: 0, scale: 0.94 }} animate={{ opacity: 1, scale: 1 }}
                    exit={{ opacity: 0, scale: 0.94 }}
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

              {!items.length && needle && (
                <div className="column-empty muted">No matches</div>
              )}
              {!items.length && !needle && emptyText && idx > 0 && (
                <div className="column-empty muted">{emptyText}</div>
              )}
            </motion.div>
          );
        })}
      </div>
    </>
  );
}
