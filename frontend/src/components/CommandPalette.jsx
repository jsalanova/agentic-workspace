import React, { useEffect, useRef, useState } from "react";
import { api } from "../api.js";
import Icon from "./Icon.jsx";

const pages = [
  ["Home", "/"], ["Inbox", "/inbox"], ["Agents", "/agents"], ["Initiatives", "/initiatives"],
  ["Todo", "/todo"], ["Skills", "/skills"], ["Templates", "/templates"], ["Knowledge", "/knowledge"],
  ["Global context", "/context"], ["Repositories", "/repos"], ["Tools", "/tools"],
].map(([title, path]) => ({ title, path, kind: "Page" }));

function pathFor(hit) {
  const task = `/project/${hit.project_id}/task/${hit.task_id || hit.id}`;
  switch (hit.kind) {
    case "Project": return `/project/${hit.id}`;
    case "Initiative": return `/initiatives/${hit.id}`;
    case "Task": return task;
    case "Subtask": return `${task}/subtask/${hit.id}`;
    case "Document": return `${task}/docs/${encodeURIComponent(hit.title)}`;
    case "Skill": return `/skills/${hit.id}`;
    case "Guide": return `/knowledge/${hit.id}`;
    default: throw new Error(`Unknown search result: ${hit.kind}`);
  }
}

export default function CommandPalette({ collapsed, extraCommands = [], onOpen, onCreate, onTheme }) {
  const dialog = useRef(null);
  const input = useRef(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [index, setIndex] = useState(0);
  const [hits, setHits] = useState([]);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const text = query.trim();
  const commands = [
    ...extraCommands,
    { title: "New project", kind: "Action", run: onCreate },
    { title: "Toggle theme", kind: "Action", run: onTheme },
    ...pages,
  ].filter((item) => item.title.toLowerCase().includes(text.toLowerCase()));
  const items = [...commands, ...hits];

  const show = () => {
    setQuery(""); setIndex(0); setHits([]); setError(""); setLoading(false);
    dialog.current.showModal();
    input.current.focus();
    setOpen(true);
  };
  useEffect(() => {
    const shortcut = (e) => {
      if (!(e.metaKey || e.ctrlKey) || e.altKey || e.shiftKey || e.key.toLowerCase() !== "k" || e.isComposing) return;
      if (document.querySelector(".modal-bg, .overlay") || e.target.closest?.(".xterm")) return;
      e.preventDefault();
      if (e.repeat) return;
      if (dialog.current.open) dialog.current.close();
      else show();
    };
    window.addEventListener("keydown", shortcut);
    return () => window.removeEventListener("keydown", shortcut);
  }, []);

  useEffect(() => {
    if (!open || !text) return;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const results = await api.search(text, controller.signal);
        if (!controller.signal.aborted) setHits(results);
      } catch (e) {
        if (!controller.signal.aborted) setError(e.message);
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }, 180);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [open, text]);

  useEffect(() => {
    if (open) dialog.current.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest" });
  }, [open, index, hits]);

  const choose = (item) => {
    dialog.current.close();
    if (item.run) item.run();
    else onOpen(item.path || pathFor(item));
  };
  const navigate = (e) => {
    if (e.nativeEvent.isComposing || !items.length) return;
    if (e.key === "Enter") {
      // Closing restores focus to the previous button; don't activate it with this Enter.
      e.preventDefault();
      choose(items[index]);
    } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      setIndex((index + (e.key === "ArrowDown" ? 1 : -1) + items.length) % items.length);
    }
  };

  return (
    <>
      <button className={`btn nav-item search-trigger ${collapsed ? "icon-only" : ""}`} onClick={show}
        aria-label="Search workspace" aria-keyshortcuts="Meta+k Control+k" data-tip="Search workspace">
        <Icon name="search" />
        {!collapsed && <><span className="nav-text">Search</span><kbd>{/Mac/.test(navigator.platform) ? "⌘K" : "Ctrl K"}</kbd></>}
      </button>
      <dialog ref={dialog} className="palette" aria-label="Search workspace" onClose={(e) => setOpen(e.currentTarget.open)}
        onClick={(e) => { if (e.target === dialog.current) dialog.current.close(); }}>
        <div className="palette-head">
          <Icon name="search" />
          <input ref={input} value={query} maxLength={120} role="combobox" aria-label="Search workspace"
            aria-expanded={open} aria-controls="palette-list" aria-autocomplete="list"
            aria-activedescendant={items.length ? `result-${index}` : undefined}
            placeholder="Search workspace or run a command…" onKeyDown={navigate}
            onChange={(e) => {
              const value = e.target.value;
              setQuery(value); setIndex(0);
              if (value.trim() !== text) { setHits([]); setError(""); setLoading(!!value.trim()); }
            }} />
          <button className="btn small" aria-label="Close search" onClick={() => dialog.current.close()}>Esc</button>
        </div>
        <div id="palette-list" role="listbox" aria-label="Results">
          {items.map((item, i) => (
            <div key={`${item.kind}-${item.id || item.title}`} id={`result-${i}`} role="option" aria-selected={index === i}
              onClick={() => choose(item)}>
              <span><b>{item.title}</b>{item.context && <small>{item.context}</small>}</span>
              <span className="badge">{item.kind}</span>
            </div>
          ))}
        </div>
        <div className="palette-footer" role="status">
          {error || (loading ? "Searching…" : !items.length ? "No matches" : "↑ ↓ Navigate · Enter Open · Esc Close")}
        </div>
      </dialog>
    </>
  );
}
