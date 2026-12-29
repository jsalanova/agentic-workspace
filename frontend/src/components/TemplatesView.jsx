import React, { useEffect, useState } from "react";
import { api } from "../api.js";
import MarkdownEditor from "./MarkdownEditor.jsx";
import { dialog } from "./Dialog.jsx";

const EMPTY = { id: null, name: "", description: "", body: "", kind: "task" };
const KINDS = [
  { id: "task", label: "Task templates", short: "Task" },
  { id: "initiative", label: "Initiative templates", short: "Initiative" },
];

// Parses level-2 headings (`## ...`) that agents/initiatives treat as structured sections.
function parseSections(body) {
  const out = [];
  for (const line of (body || "").split("\n")) {
    const m = /^##\s+(.+?)\s*$/.exec(line);
    if (!m) continue;
    const raw = m[1].trim();
    const mandatory = /\(mandatory\b/i.test(raw);
    const title = raw.replace(/\s*\(mandatory[^)]*\)\s*/i, "").trim();
    out.push({ raw, title, mandatory });
  }
  return out;
}

// Library of task & initiative templates used by agents and overview generators.
export default function TemplatesView({ version, onError }) {
  const [all, setAll] = useState([]);
  const [loaded, setLoaded] = useState(false);
  const [kind, setKind] = useState("task");
  const [cur, setCur] = useState(null); // { id, name, description, body, kind, saved, savedObj }
  const [saving, setSaving] = useState(false);
  const [justSaved, setJustSaved] = useState(false);

  const snap = (t) => JSON.stringify([t.name || "", t.description || "", t.body || ""]);
  const list = all.filter((t) => (t.kind || "task") === kind);
  const countOf = (k) => all.filter((t) => (t.kind || "task") === k).length;

  const load = () => api.templates().then(setAll).catch((e) => onError(e.message)).finally(() => setLoaded(true));
  useEffect(() => { load(); }, [version]);
  useEffect(() => {
    if (!cur && list.length) pick(list[0], true);
  }, [all, kind, cur]);

  const dirty = !!(cur && snap(cur) !== cur.saved);
  const canSave = !!(cur && dirty && cur.name.trim() && cur.body.trim() && !saving);

  const confirmDiscard = async () => {
    if (!dirty) return true;
    return dialog.confirm("Discard unsaved changes?", { danger: true, confirmText: "Discard" });
  };

  const switchKind = async (k) => {
    if (k === kind) return;
    if (!(await confirmDiscard())) return;
    const nextList = all.filter((t) => (t.kind || "task") === k);
    setJustSaved(false);
    setKind(k);
    setCur(nextList.length
      ? { ...nextList[0], saved: snap(nextList[0]), savedObj: { name: nextList[0].name, description: nextList[0].description, body: nextList[0].body } }
      : null);
  };

  const pick = async (t, force = false) => {
    if (!force && cur && cur.id === t.id) return;
    if (!force && !(await confirmDiscard())) return;
    setJustSaved(false);
    setCur({ ...t, saved: snap(t), savedObj: { name: t.name, description: t.description, body: t.body } });
  };

  const set = (k) => (e) => { setJustSaved(false); setCur({ ...cur, [k]: e.target.value }); };

  const create = async () => {
    if (!(await confirmDiscard())) return;
    setJustSaved(false);
    const body = kind === "initiative"
      ? "# Initiative overview\n\n## Summary\nWhat should this section contain?\n"
      : "# New template\n\n## Goal & Context (Mandatory)\n- Problem:\n\n## Scope (Mandatory)\n- In scope:\n- Out of scope:\n\n## Acceptance Criteria (Mandatory)\n- Given / When / Then\n";
    setCur({ ...EMPTY, kind, body, saved: "", savedObj: { name: "", description: "", body: "" } });
  };

  const duplicate = async () => {
    if (!cur) return;
    if (!(await confirmDiscard())) return;
    setJustSaved(false);
    setCur({
      ...EMPTY,
      kind,
      name: `${cur.name} (copy)`,
      description: cur.description,
      body: cur.body,
      saved: "",
      savedObj: { name: "", description: "", body: "" },
    });
  };

  const revert = () => {
    if (!cur) return;
    if (!cur.id) {
      setCur(list.length ? { ...list[0], saved: snap(list[0]), savedObj: { name: list[0].name, description: list[0].description, body: list[0].body } } : null);
      return;
    }
    setCur({ ...cur, ...cur.savedObj });
    setJustSaved(false);
  };

  const save = async (e) => {
    e?.preventDefault();
    if (!canSave) return;
    setSaving(true);
    try {
      onError("");
      const payload = { name: cur.name.trim(), description: cur.description.trim(), body: cur.body, kind };
      const t = await (cur.id ? api.updateTemplate(cur.id, payload) : api.createTemplate(payload));
      await load();
      setCur({ ...t, saved: snap(t), savedObj: { name: t.name, description: t.description, body: t.body } });
      setJustSaved(true);
      setTimeout(() => setJustSaved(false), 1800);
    } catch (err) {
      onError(err.message);
    } finally {
      setSaving(false);
    }
  };

  useEffect(() => {
    const onKey = (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        save();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [cur, dirty, saving, kind]);

  const remove = async () => {
    if (!cur?.id) return;
    if (!(await dialog.confirm(`Delete template "${cur.name}"?`, { danger: true, confirmText: "Delete" }))) return;
    try {
      onError("");
      await api.deleteTemplate(cur.id);
      setCur(null);
      await load();
    } catch (err) { onError(err.message); }
  };

  const sections = cur ? parseSections(cur.body) : [];
  const mandatoryCount = sections.filter((s) => s.mandatory).length;

  return (
    <div className="tpl-page">
      <div className="topbar tpl-topbar">
        <div className="tpl-top-row">
          <div>
            <h1>Templates</h1>
            <p className="muted" style={{ margin: "2px 0 0" }}>
              {kind === "task"
                ? <>Planner interview templates — mark headings with <code>(Mandatory)</code> so agents never skip them.</>
                : <>Initiative overview layouts — each <code>## Heading</code> becomes a section with writing guidance underneath.</>}
            </p>
          </div>
          <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
            <button type="button" className="btn small primary" onClick={create}>+ New template</button>
          </div>
        </div>
        <div className="row" style={{ justifyContent: "space-between", flexWrap: "wrap", gap: 8 }}>
          <div className="tabs" role="tablist" aria-label="Template kind">
            {KINDS.map((k) => (
              <button key={k.id} type="button" role="tab" aria-selected={kind === k.id}
                className={`tab ${kind === k.id ? "active" : ""}`} onClick={() => switchKind(k.id)}>
                {k.label}
                {loaded && <span className="tab-count">{countOf(k.id)}</span>}
              </button>
            ))}
          </div>
          <span className="ctx-kbd-hint muted"><kbd className="kbd">Ctrl</kbd>+<kbd className="kbd">S</kbd> to save</span>
        </div>
      </div>

      <div className="page wide tpl-content">
        <div className="tpl-layout">
          <aside className="tpl-sidebar">
            <div className="tpl-list">
              <div className="tpl-side-label">Saved templates</div>
              {!loaded && [0, 1].map((i) => <span key={i} className="skeleton" style={{ height: 56 }} />)}
              {list.map((t) => {
                const secs = parseSections(t.body);
                const mand = secs.filter((s) => s.mandatory).length;
                const active = cur && cur.id === t.id;
                return (
                  <button key={t.id} type="button" className={`tpl-item ${active ? "on" : ""}`} onClick={() => pick(t)}>
                    <div className="tpl-item-head">
                      <b>{t.name}</b>
                      <span className="tpl-item-count">{secs.length}§</span>
                    </div>
                    <span className="muted tpl-item-desc">{t.description || "No description"}</span>
                    {kind === "task" && mand > 0 && (
                      <span className="tpl-item-meta">{mand} mandatory</span>
                    )}
                  </button>
                );
              })}
              {cur && !cur.id && (
                <div className="tpl-item on draft">
                  <div className="tpl-item-head">
                    <b>{cur.name.trim() || "Untitled template"}</b>
                    <span className="tpl-item-count">draft</span>
                  </div>
                  <span className="muted tpl-item-desc">Not saved yet</span>
                </div>
              )}
              {loaded && list.length === 0 && !cur && (
                <div className="panel muted" style={{ fontSize: 13 }}>No {kind} templates yet.</div>
              )}
            </div>

            {cur && (
              <div className="panel tpl-outline">
                <div className="row" style={{ justifyContent: "space-between", alignItems: "center", marginBottom: 8 }}>
                  <span className="tpl-side-label" style={{ margin: 0 }}>Section outline</span>
                  <span className="muted" style={{ fontSize: 11 }}>
                    {sections.length} {sections.length === 1 ? "section" : "sections"}
                    {kind === "task" && mandatoryCount > 0 ? ` · ${mandatoryCount} req` : ""}
                  </span>
                </div>
                {sections.length === 0 ? (
                  <div className="muted" style={{ fontSize: 12 }}>Add <code>## Headings</code> in Markdown to define sections.</div>
                ) : (
                  <ol className="tpl-outline-list">
                    {sections.map((s, i) => (
                      <li key={`${s.raw}-${i}`} className="tpl-outline-row">
                        <span className="tpl-outline-idx">{i + 1}</span>
                        <span className="tpl-outline-title">{s.title}</span>
                        {s.mandatory && <span className="tpl-req-badge">req</span>}
                      </li>
                    ))}
                  </ol>
                )}
              </div>
            )}
          </aside>

          {cur ? (
            <form className="tpl-editor-col" onSubmit={save}>
              <div className="tpl-meta-bar">
                <div className="tpl-meta-inputs">
                  <label className="field" style={{ margin: 0 }}>Name
                    <input className="input" value={cur.name} onChange={set("name")} placeholder="e.g. Bug report" required autoFocus={!cur.id} />
                  </label>
                  <label className="field" style={{ margin: 0 }}>Description
                    <input className="input" value={cur.description} onChange={set("description")} placeholder="When should agents or humans use this template?" />
                  </label>
                </div>
                <div className="tpl-meta-actions">
                  {dirty ? (
                    <span className="ctx-status dirty">Unsaved</span>
                  ) : justSaved ? (
                    <span className="ctx-status saved">✓ Saved</span>
                  ) : cur.id ? (
                    <span className="ctx-status clean">Saved</span>
                  ) : null}
                  {dirty && (
                    <button type="button" className="btn small" onClick={revert} disabled={saving}>Revert</button>
                  )}
                  <button type="submit" className="btn small primary" disabled={!canSave}>
                    {saving ? "Saving…" : cur.id ? "Save" : "Create"}
                  </button>
                  {cur.id && (
                    <button type="button" className="btn small" title="Create a copy of this template" onClick={duplicate} disabled={saving}>
                      Duplicate
                    </button>
                  )}
                  {cur.id && (
                    <button type="button" className="btn small repo-remove" title="Delete this template" onClick={remove} disabled={saving}>
                      Delete
                    </button>
                  )}
                </div>
              </div>

              <MarkdownEditor
                value={cur.body}
                fill
                onChange={set("body")}
                placeholder={"## Goal & Context (Mandatory)\n- Problem:\n\n## Scope (Mandatory)\n…"}
              />
            </form>
          ) : loaded && (
            <div className="panel repo-empty">
              <div style={{ fontWeight: 600, marginBottom: 4 }}>No template selected</div>
              <p className="muted" style={{ margin: "0 0 12px" }}>Pick a template on the left or create a new one.</p>
              <button type="button" className="btn small primary" onClick={create}>+ New template</button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
