import React, { useEffect, useState } from "react";
import { AnimatePresence, motion } from "motion/react";

const narrowBoard = () => typeof window !== "undefined" && window.matchMedia("(max-width: 768px)").matches;

// Generic drag & drop board used for both the task board (3 columns) and the subtask board (5 columns).
// Supports keyboard-accessible card triggers, Move-to status menus, compact empty columns, List view, and mobile status pills.
export default function KanbanBoard({
  columns,
  data,
  renderCard,
  renderActions,
  isMoveDisabled,
  onMove,
  onOpen,
  onAdd,
  addPlaceholder,
  readyIds,
  actions,
  emptyText,
}) {
  const [over, setOver] = useState(null);
  const [draggingItem, setDraggingItem] = useState(null);
  const [title, setTitle] = useState("");
  const [adding, setAdding] = useState(false);
  const [q, setQ] = useState("");
  const [view, setView] = useState("board"); // "board" | "list"
  const [isNarrow, setIsNarrow] = useState(narrowBoard);
  const [mobileStatus, setMobileStatus] = useState("ALL");

  useEffect(() => {
    const mq = window.matchMedia("(max-width: 768px)");
    const sync = () => setIsNarrow(mq.matches);
    mq.addEventListener("change", sync);
    return () => mq.removeEventListener("change", sync);
  }, []);

  const all = Object.values(data).flat();
  const needle = q.trim().toLowerCase().replace(/^#/, "");
  const matches = (i) => !needle || [i.id, i.title, i.priority, i.status].some((v) => String(v || "").toLowerCase().includes(needle));
  const shown = (key) => (data[key] || []).filter(matches);
  const total = all.length;
  const visible = all.filter(matches).length;

  const drop = (e, target) => {
    e.preventDefault();
    setOver(null);
    setDraggingItem(null);
    const id = Number(e.dataTransfer.getData("text/plain"));
    const item = all.find((i) => i.id === id);
    if (!item || item.status === target) return;
    if (isMoveDisabled?.(item, target)) return;
    onMove(item, target);
  };

  const submit = async (e) => {
    e.preventDefault();
    const trimmed = title.trim();
    if (!trimmed || adding) return;
    setAdding(true);
    try {
      await onAdd(trimmed);
      setTitle("");
    } catch {
      // Preserve draft text when creation fails.
    } finally {
      setAdding(false);
    }
  };

  const renderCardBox = (item) => {
    const extraActions = renderActions ? renderActions(item) : null;
    return (
      <div
        className={`card ${readyIds && readyIds.has(item.id) ? "ready" : ""}`}
        draggable={Boolean(onMove) && !isNarrow && view === "board"}
        onDragStart={(e) => {
          e.dataTransfer.setData("text/plain", String(item.id));
          setDraggingItem(item);
        }}
        onDragEnd={() => { setDraggingItem(null); setOver(null); }}
      >
        <button type="button" className="card-open" onClick={() => onOpen(item)}>
          {renderCard(item)}
        </button>
        {(extraActions || onMove) && (
          <div className="card-foot">
            {extraActions && <div className="row card-foot-actions">{extraActions}</div>}
            {onMove && (
              <select
                className="input card-move"
                aria-label={`Change status for #${item.id}`}
                value={item.status}
                onChange={(e) => {
                  const next = e.target.value;
                  if (next !== item.status) onMove(item, next);
                }}
              >
                {columns.map(([colKey, colLabel]) => (
                  <option key={colKey} value={colKey} disabled={Boolean(isMoveDisabled?.(item, colKey))}>
                    {colLabel}
                  </option>
                ))}
              </select>
            )}
          </div>
        )}
      </div>
    );
  };

  // Auto-compact empty columns on desktop when at least one other column has items,
  // keeping 5-column boards free of horizontal overflow at 1280px.
  const anyPopulated = columns.some(([k]) => shown(k).length > 0);
  const gridTemplateColumns = columns
    .map(([k], idx) => {
      const hasItems = shown(k).length > 0;
      if (!anyPopulated) {
        return idx === 0 && onAdd ? "minmax(200px, 1.4fr)" : "minmax(120px, 0.85fr)";
      }
      if (hasItems) return "minmax(172px, 1.75fr)";
      return idx === 0 && onAdd ? "minmax(164px, 0.92fr)" : "minmax(126px, 0.58fr)";
    })
    .join(" ");

  const activeMobileColumns = mobileStatus === "ALL"
    ? columns.filter(([k]) => shown(k).length > 0)
    : columns.filter(([k]) => k === mobileStatus);

  const listColumns = columns.filter(([k]) => shown(k).length > 0);

  return (
    <>
      <div className="board-filter">
        <div className="kb-filter-wrap board-filter-wrap">
          <input
            className="input board-filter-input"
            data-board-filter="true"
            aria-label="Filter items by title, ID, or priority"
            placeholder="Filter by title, #id or priority…"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => e.key === "Escape" && setQ("")}
          />
          {q && (
            <button type="button" className="kb-filter-clear" aria-label="Clear filter" onClick={() => setQ("")}>×</button>
          )}
        </div>
        <span className="muted" style={{ fontSize: 12 }}>
          {needle ? `${visible} / ${total}` : `${total} ${total === 1 ? "item" : "items"}`}
        </span>
        {!isNarrow && (
          <div className="seg" role="tablist" aria-label="Board layout">
            <button type="button" role="tab" aria-selected={view === "board"} className={view === "board" ? "on" : ""} onClick={() => setView("board")}>
              Board
            </button>
            <button type="button" role="tab" aria-selected={view === "list"} className={view === "list" ? "on" : ""} onClick={() => setView("list")}>
              List
            </button>
          </div>
        )}
        {actions && <span style={{ marginLeft: "auto" }}>{actions}</span>}
      </div>

      {isNarrow ? (
        <div className="board-mobile">
          {onAdd && (
            <form className="add-subtask" onSubmit={submit}>
              <input className="input" data-board-add="true" placeholder={addPlaceholder} value={title} disabled={adding}
                onChange={(e) => setTitle(e.target.value)} />
              {title.trim() && (
                <button type="submit" className="btn small primary add-subtask-btn" disabled={adding} title="Add">+</button>
              )}
            </form>
          )}

          <div className="board-mobile-pills" role="tablist" aria-label="Filter by status">
            <button
              type="button"
              role="tab"
              aria-selected={mobileStatus === "ALL"}
              className={`kb-topic-chip ${mobileStatus === "ALL" ? "active" : ""}`}
              onClick={() => setMobileStatus("ALL")}
            >
              All <span className="kb-topic-n">{visible}</span>
            </button>
            {columns.map(([key, label]) => {
              const count = shown(key).length;
              return (
                <button
                  key={key}
                  type="button"
                  role="tab"
                  aria-selected={mobileStatus === key}
                  className={`kb-topic-chip ${mobileStatus === key ? "active" : ""}`}
                  onClick={() => setMobileStatus(key)}
                >
                  <span className={`col-dot col-dot-${key}`} aria-hidden="true" />
                  {label} <span className="kb-topic-n">{count}</span>
                </button>
              );
            })}
          </div>

          {activeMobileColumns.length === 0 ? (
            <div className="panel git-history-empty muted">
              {needle ? "No items match your filter." : (emptyText || "No items yet")}
            </div>
          ) : (
            activeMobileColumns.map(([key, label]) => {
              const items = shown(key);
              return (
                <section key={key} className={`board-list-group col-${key}`}>
                  <div className="board-list-group-head">
                    <span className="col-title-wrap">
                      <span className={`col-dot col-dot-${key}`} aria-hidden="true" />
                      <h2>{label}</h2>
                    </span>
                    <span className="col-count-pill">{items.length}</span>
                  </div>
                  <div className="board-list-items">
                    {items.length ? items.map((item) => <div key={item.id}>{renderCardBox(item)}</div>) : (
                      <div className="column-empty muted">{needle ? "No matches" : (emptyText || "No items")}</div>
                    )}
                  </div>
                </section>
              );
            })
          )}
        </div>
      ) : view === "list" ? (
        <div className="board-list">
          {onAdd && (
            <form className="add-subtask board-list-add" onSubmit={submit}>
              <input className="input" data-board-add="true" placeholder={addPlaceholder} value={title} disabled={adding}
                onChange={(e) => setTitle(e.target.value)} />
              {title.trim() && (
                <button type="submit" className="btn small primary add-subtask-btn" disabled={adding} title="Add">Add</button>
              )}
            </form>
          )}
          {listColumns.length === 0 ? (
            <div className="panel git-history-empty muted">
              {needle ? "No items match your filter." : (emptyText || "No items yet")}
            </div>
          ) : (
            listColumns.map(([key, label]) => {
              const items = shown(key);
              return (
                <section key={key} className={`board-list-group col-${key}`}>
                  <div className="board-list-group-head">
                    <span className="col-title-wrap">
                      <span className={`col-dot col-dot-${key}`} aria-hidden="true" />
                      <h2>{label}</h2>
                    </span>
                    <span className="col-count-pill">{items.length}</span>
                  </div>
                  <div className="board-list-items">
                    {items.map((item) => <div key={item.id}>{renderCardBox(item)}</div>)}
                  </div>
                </section>
              );
            })
          )}
        </div>
      ) : (
        <div className="board" style={{ gridTemplateColumns }}>
          {columns.map(([key, label], idx) => {
            const items = shown(key);
            const isEmpty = items.length === 0;
            const dropBlocked = Boolean(draggingItem && draggingItem.status !== key && isMoveDisabled?.(draggingItem, key));
            return (
              <motion.div
                key={key}
                className={`column col-${key} ${isEmpty ? "is-empty" : ""} ${over === key ? (dropBlocked ? "over-blocked" : "over") : ""} ${dropBlocked ? "drop-disabled" : ""}`}
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: idx * 0.04, type: "spring", stiffness: 320, damping: 28 }}
                onDragOver={(e) => {
                  e.preventDefault();
                  if (e.dataTransfer) e.dataTransfer.dropEffect = dropBlocked ? "none" : "move";
                  setOver(key);
                }}
                onDragLeave={() => setOver(null)}
                onDrop={(e) => drop(e, key)}
              >
                <h2>
                  <span className="col-title-wrap">
                    <span className={`col-dot col-dot-${key}`} aria-hidden="true" />
                    <span>{label}</span>
                  </span>
                  <motion.span className="col-count-pill" key={items.length} initial={{ scale: 1.3 }} animate={{ scale: 1 }}>
                    {items.length}
                  </motion.span>
                </h2>

                {dropBlocked && over === key && (
                  <div className="drop-blocked-hint" role="status">Submit for review first</div>
                )}

                {idx === 0 && onAdd && (
                  <form className="add-subtask" onSubmit={submit}>
                    <input className="input" data-board-add="true" placeholder={addPlaceholder} value={title} disabled={adding}
                      onChange={(e) => setTitle(e.target.value)} />
                    {title.trim() && (
                      <button type="submit" className="btn small primary add-subtask-btn" disabled={adding} title="Add">+</button>
                    )}
                  </form>
                )}

                <AnimatePresence initial={false} mode="popLayout">
                  {items.map((item) => (
                    <motion.div
                      key={item.id}
                      layout="position"
                      initial={{ opacity: 0, scale: 0.94 }}
                      animate={{ opacity: 1, scale: 1 }}
                      exit={{ opacity: 0, scale: 0.94 }}
                      whileHover={{ y: -2 }}
                      transition={{ type: "spring", stiffness: 380, damping: 30 }}
                    >
                      {renderCardBox(item)}
                    </motion.div>
                  ))}
                </AnimatePresence>

                {isEmpty && needle && (
                  <div className="column-empty muted">No matches</div>
                )}
                {isEmpty && !needle && emptyText && idx > 0 && (
                  <div className="column-empty muted">{emptyText}</div>
                )}
              </motion.div>
            );
          })}
        </div>
      )}
    </>
  );
}
