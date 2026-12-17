import React, { useEffect, useState } from "react";
import { api } from "../api.js";
import Markdown from "./Markdown.jsx";

// Read-only view of the task's documents, so a subtask can be read next to the spec/design it came from.
export default function TaskDocs({ taskId, version }) {
  const [docs, setDocs] = useState([]);
  const [open, setOpen] = useState(null);
  const [content, setContent] = useState("");

  useEffect(() => { api.docs(taskId).then(setDocs).catch(() => {}); }, [taskId, version]);
  useEffect(() => {
    if (!open) return;
    api.doc(taskId, open).then((d) => setContent(d.content)).catch(() => setContent(""));
  }, [taskId, open, version]);

  const order = ["proposal", "spec", "design"];
  const names = [...docs.map((d) => d.name)].sort((a, b) =>
    (order.indexOf(a) + 1 || 99) - (order.indexOf(b) + 1 || 99));
  if (names.length === 0) return <p className="muted">The task has no documents yet.</p>;
  return (
    <>
      <div className="row task-doc-links">
        {names.map((n) => (
          <button key={n} className={`btn small ${open === n ? "primary" : ""}`}
            onClick={() => setOpen(open === n ? null : n)}>{n}</button>
        ))}
      </div>
      {open && <div className="subtask-doc"><Markdown>{content || "_Empty document._"}</Markdown></div>}
    </>
  );
}
