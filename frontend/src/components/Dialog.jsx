import React, { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";

// Promise-based replacement for window.confirm / prompt / alert, rendered by <DialogHost /> (mounted once in App).
//   await dialog.confirm("Delete it?", { danger: true, confirmText: "Delete" })  -> boolean
//   await dialog.prompt("Name:", "default")                                        -> string | null
//   await dialog.alert("Something happened")                                       -> void
let open = null;
const ask = (spec, fallback) => (open ? new Promise((resolve) => open({ ...spec, resolve })) : Promise.resolve(fallback()));

export const dialog = {
  confirm: (message, opts = {}) => ask({ kind: "confirm", message, ...opts }, () => window.confirm(message)),
  prompt: (message, value = "", opts = {}) => ask({ kind: "prompt", message, value, ...opts }, () => window.prompt(message, value)),
  alert: (message, opts = {}) => ask({ kind: "alert", message, ...opts }, () => window.alert(message)),
};

export function DialogHost() {
  const [queue, setQueue] = useState([]);
  const [text, setText] = useState("");
  const current = queue[0];
  const input = useRef(null);

  useEffect(() => {
    open = (spec) => setQueue((q) => [...q, spec]);
    return () => { open = null; };
  }, []);

  useEffect(() => {
    if (!current) return;
    setText(current.value ?? "");
    requestAnimationFrame(() => input.current?.select());
  }, [current]);

  const close = (result) => {
    current.resolve(result);
    setQueue((q) => q.slice(1));
  };
  const cancelValue = current?.kind === "confirm" ? false : current?.kind === "prompt" ? null : undefined;
  const accept = () => close(current.kind === "confirm" ? true : current.kind === "prompt" ? text : undefined);

  useEffect(() => {
    if (!current) return;
    const onKey = (e) => {
      if (e.key === "Escape") { e.preventDefault(); close(cancelValue); }
      else if (e.key === "Enter" && current.kind !== "prompt") { e.preventDefault(); accept(); }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  });

  return (
    <AnimatePresence>
      {current && (
        <motion.div key="dialog-bg" className="modal-bg dialog-bg" onClick={() => close(cancelValue)}
          initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
          <motion.form className="modal dialog" role="alertdialog" aria-modal="true" onClick={(e) => e.stopPropagation()}
            onSubmit={(e) => { e.preventDefault(); accept(); }}
            initial={{ opacity: 0, scale: 0.96, y: 8 }} animate={{ opacity: 1, scale: 1, y: 0 }} exit={{ opacity: 0, scale: 0.96 }}
            transition={{ duration: 0.15 }}>
          {current.title && <h2>{current.title}</h2>}
          <p className="dialog-message">{current.message}</p>
          {current.kind === "prompt" && (
            <input ref={input} className="input" value={text} onChange={(e) => setText(e.target.value)} autoFocus />
          )}
          <div className="row dialog-actions">
            {current.kind !== "alert" && <button type="button" className="btn" onClick={() => close(cancelValue)}>{current.cancelText || "Cancel"}</button>}
            <button className={`btn ${current.danger ? "danger-solid" : "primary"}`} autoFocus={current.kind !== "prompt"}>
              {current.confirmText || (current.kind === "alert" ? "OK" : current.kind === "confirm" ? "Confirm" : "OK")}
            </button>
          </div>
          </motion.form>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
