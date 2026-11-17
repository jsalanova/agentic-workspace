import React, { useEffect, useState } from "react";
import { api } from "../api.js";
import MarkdownEditor from "./MarkdownEditor.jsx";
import Markdown from "./Markdown.jsx";
import { dialog } from "./Dialog.jsx";

// Line diff (LCS) between the approved text and the draft: [{t: "same"|"add"|"del", line}].
function diffLines(a, b) {
  const x = a.split("\n"), y = b.split("\n");
  const m = Array.from({ length: x.length + 1 }, () => new Array(y.length + 1).fill(0));
  for (let i = x.length - 1; i >= 0; i--)
    for (let j = y.length - 1; j >= 0; j--) m[i][j] = x[i] === y[j] ? m[i + 1][j + 1] + 1 : Math.max(m[i + 1][j], m[i][j + 1]);
  const out = [];
  let i = 0, j = 0;
  while (i < x.length && j < y.length) {
    if (x[i] === y[j]) { out.push({ t: "same", line: x[i] }); i++; j++; }
    else if (m[i + 1][j] >= m[i][j + 1]) out.push({ t: "del", line: x[i++] });
    else out.push({ t: "add", line: y[j++] });
  }
  while (i < x.length) out.push({ t: "del", line: x[i++] });
  while (j < y.length) out.push({ t: "add", line: y[j++] });
  return out;
}

function DraftReview({ s, onSaved, onError }) {
  const [text, setText] = useState(s.draft);
  const [view, setView] = useState("diff");
  useEffect(() => { setText(s.draft); }, [s.draft]);
  const edited = text !== s.draft;
  const run = async (fn) => { try { onError(""); onSaved(await fn()); } catch (e) { onError(e.message); } };
  return (
    <div className="draft-box">
      <div className="row" style={{ marginBottom: 8 }}>
        <b>Draft by {s.draft_by}</b>
        <span className="muted">awaiting your approval</span>
        <span className="seg" style={{ marginLeft: "auto" }}>
          {[["diff", "Changes"], ["edit", "Edit"], ["preview", "Preview"]].map(([k, l]) =>
            <button key={k} type="button" className={view === k ? "on" : ""} onClick={() => setView(k)}>{l}</button>)}
        </span>
      </div>
      {view === "diff" && (
        <pre className="diff">{diffLines(s.content, text).map((d, i) =>
          <div key={i} className={`diff-${d.t}`}>{d.t === "add" ? "+ " : d.t === "del" ? "- " : "  "}{d.line}</div>)}</pre>
      )}
      {view === "edit" && <MarkdownEditor value={text} onChange={(e) => setText(e.target.value)} minHeight={300} />}
      {view === "preview" && <div className="draft-preview"><Markdown>{text}</Markdown></div>}
      <div className="row" style={{ marginTop: 10 }}>
        <button className="btn primary small" disabled={!text.trim()} onClick={() => run(() => api.approveDraft(s.id, edited ? text : undefined))}>
          {edited ? "Approve edited" : "Approve"}
        </button>
        {edited && <button className="btn small" onClick={() => run(() => api.setSectionDraft(s.id, text))}>Save draft</button>}
        <button className="btn small danger" style={{ marginLeft: "auto" }} onClick={() => run(() => api.rejectDraft(s.id))}>Discard draft</button>
      </div>
    </div>
  );
}

function History({ s, onSaved, onError }) {
  const [versions, setVersions] = useState(null);
  useEffect(() => { api.sectionVersions(s.id).then(setVersions).catch((e) => onError(e.message)); }, [s.id, s.content]);
  if (!versions?.length) return null;
  const restore = async (v) => {
    if (!(await dialog.confirm("Restore this version? The current text goes to the history.", { confirmText: "Restore" }))) return;
    try { onError(""); onSaved(await api.restoreVersion(s.id, v.id)); } catch (e) { onError(e.message); }
  };
  return (
    <details className="sec-history">
      <summary>History ({versions.length})</summary>
      {versions.map((v) => (
        <div key={v.id} className="sec-version">
          <div className="row">
            <span className="muted">{new Date(v.created_at + "Z").toLocaleString()} · {v.author}</span>
            <button className="btn small" style={{ marginLeft: "auto" }} onClick={() => restore(v)}>Restore</button>
          </div>
          <pre className="sec-version-text">{v.content}</pre>
        </div>
      ))}
    </details>
  );
}

function Section({ s, first, last, onSaved, onMove, onDelete, onError }) {
  const [open, setOpen] = useState(!!s.draft);
  const [draft, setDraft] = useState(s.content);
  const [title, setTitle] = useState(s.title);
  useEffect(() => { setDraft(s.content); setTitle(s.title); }, [s.content, s.title]);
  const dirty = draft !== s.content || title !== s.title;
  const empty = !s.content.trim();

  const save = async () => {
    try { onError(""); onSaved(await api.updateSection(s.id, { title, content: draft })); } catch (e) { onError(e.message); }
  };
  return (
    <div className={`sec ${empty ? "empty" : ""}`}>
      <div className="sec-head" onClick={() => setOpen(!open)}>
        <span className="epic-caret">{open ? "▾" : "▸"}</span>
        <b className="grow">{s.title}</b>
        {s.draft && <span className="badge warn">draft pending</span>}
        <span className={`badge ${empty ? "" : "ok"}`}>{empty ? "empty" : s.updated_by === "agent" ? "written by agent" : "written"}</span>
        <span className="sec-actions" onClick={(e) => e.stopPropagation()}>
          <button className="icon-btn" disabled={first} title="Move up" onClick={() => onMove(-1)}>↑</button>
          <button className="icon-btn" disabled={last} title="Move down" onClick={() => onMove(1)}>↓</button>
        </span>
      </div>
      {open && (
        <div className="sec-body">
          <label className="field">Title<input className="input" value={title} onChange={(e) => setTitle(e.target.value)} /></label>
          {s.hint && <p className="muted sec-hint">{s.hint}</p>}
          {s.draft && <DraftReview s={s} onSaved={onSaved} onError={onError} />}
          <MarkdownEditor value={draft} onChange={(e) => setDraft(e.target.value)} minHeight={300} />
          <div className="row" style={{ marginTop: 10 }}>
            <button className="btn primary small" disabled={!dirty || !title.trim()} onClick={save}>Save</button>
            {dirty && <span style={{ color: "var(--gold)" }}>Unsaved changes</span>}
            <button className="btn small danger" style={{ marginLeft: "auto" }} onClick={onDelete}>Delete section</button>
          </div>
          <History s={s} onSaved={onSaved} onError={onError} />
        </div>
      )}
    </div>
  );
}

const toBase64 = (buf) => {
  let bin = "";
  const bytes = new Uint8Array(buf);
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
};

// Bring an existing document (file or pasted text); the agent turns it into section drafts.
function ImportPanel({ initiative, onClose, onImport, onError }) {
  const [name, setName] = useState("");
  const [text, setText] = useState("");
  const [pdf, setPdf] = useState(null);
  const [busy, setBusy] = useState(false);
  const pick = async (e) => {
    const f = e.target.files[0];
    if (!f) return;
    setName((n) => n || f.name);
    if (/\.pdf$/i.test(f.name)) { setPdf(toBase64(await f.arrayBuffer())); setText(""); }
    else { setPdf(null); setText(await f.text()); }
  };
  const go = async () => {
    setBusy(true);
    try {
      onError("");
      const src = await api.addSource(initiative.id, { name: name.trim() || "pasted document", ...(pdf ? { pdf_base64: pdf } : { content: text }) });
      onImport(src);
    } catch (e) { onError(e.message); setBusy(false); }
  };
  return (
    <div className="draft-box">
      <div className="row"><b>Import a document</b><button className="btn small" style={{ marginLeft: "auto" }} onClick={onClose}>Close</button></div>
      <p className="muted" style={{ fontSize: 12 }}>Upload a PDF, Markdown or text file, or paste the text (e.g. the current Jira description). The agent maps it to the sections as drafts you approve.</p>
      <label className="field">Name<input className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="Current Jira description" /></label>
      <input type="file" accept=".pdf,.md,.txt,.markdown,text/*" onChange={pick} />
      {pdf ? <p className="muted">PDF loaded.</p>
        : <textarea className="input" style={{ width: "100%", minHeight: 160, marginTop: 8 }} placeholder="…or paste the text here" value={text} onChange={(e) => setText(e.target.value)} />}
      <div className="row" style={{ marginTop: 10 }}>
        <button className="btn primary small" disabled={busy || !(pdf || text.trim())} onClick={go}>Import and draft with agent</button>
      </div>
    </div>
  );
}

// The initiative's overview document: ordered sections created from an initiative template.
export default function InitiativeDoc({ initiativeId, initiative, version, onOpenTerminal, onError }) {
  const [sections, setSections] = useState(null);
  const [templates, setTemplates] = useState([]);
  const [adding, setAdding] = useState("");
  const [importing, setImporting] = useState(false);
  const load = () => api.sections(initiativeId).then(setSections).catch((e) => onError(e.message));
  useEffect(() => { load(); }, [initiativeId, version]);
  useEffect(() => { // the agent saves drafts from the host terminal: refresh when coming back and every few seconds
    const t = setInterval(() => { if (!document.hidden) api.sections(initiativeId).then(setSections).catch(() => {}); }, 5000);
    return () => clearInterval(t);
  }, [initiativeId]);
  useEffect(() => { api.templates("initiative").then(setTemplates).catch(() => {}); }, []);

  const run = async (fn) => { try { onError(""); setSections(await fn()); } catch (e) { onError(e.message); } };
  const move = (i, d) => {
    const ids = sections.map((x) => x.id);
    [ids[i], ids[i + d]] = [ids[i + d], ids[i]];
    run(() => api.reorderSections(initiativeId, ids));
  };
  const remove = async (s) => {
    if (!(await dialog.confirm(`Delete the section "${s.title}" and its content?`, { danger: true, confirmText: "Delete" }))) return;
    try { await api.deleteSection(s.id); load(); } catch (e) { onError(e.message); }
  };
  const addOwn = async (e) => {
    e.preventDefault();
    if (!adding.trim()) return;
    try { await api.addSection(initiativeId, { title: adding.trim() }); setAdding(""); load(); } catch (err) { onError(err.message); }
  };

  if (!sections) return <span className="skeleton" style={{ height: 120 }} />;
  const pending = sections.filter((s) => s.draft).length;
  const filled = sections.filter((s) => s.content.trim()).length;
  return (
    <div>
      <div className="row" style={{ justifyContent: "space-between", margin: "12px 0" }}>
        <span className="row">
          <button className="btn primary small" disabled={!initiative} onClick={() => onOpenTerminal?.(initiative)}
            title="Opens an agent terminal that drafts sections for you to approve">🗺️ Update with agent</button>
          <button className="btn small" disabled={!initiative} onClick={() => setImporting(true)}>📥 Import document</button>
          <span className="muted">{sections.length ? `${filled}/${sections.length} sections written` : "No sections yet."}
            {pending > 0 && ` · ${pending} draft${pending > 1 ? "s" : ""} pending`}</span>
        </span>
        {templates.length > 0 && (
          <span className="row">
            <span className="muted">Add missing sections from</span>
            {templates.map((t) => (
              <button key={t.id} className="btn small" onClick={() => run(() => api.sectionsFromTemplate(initiativeId, t.id))}>{t.name}</button>
            ))}
          </span>
        )}
      </div>
      {importing && <ImportPanel initiative={initiative} onClose={() => setImporting(false)} onError={onError}
        onImport={(src) => { setImporting(false); onOpenTerminal?.(initiative, true, `source-${src.id}`); }} />}
      {sections.map((s, i) => (
        <Section key={s.id} s={s} first={i === 0} last={i === sections.length - 1} onError={onError}
          onSaved={(u) => setSections((l) => l.map((x) => (x.id === u.id ? u : x)))}
          onMove={(d) => move(i, d)} onDelete={() => remove(s)} />
      ))}
      <form className="row" style={{ marginTop: 12 }} onSubmit={addOwn}>
        <input className="input grow" placeholder="New section title" value={adding} onChange={(e) => setAdding(e.target.value)} />
        <button className="btn" disabled={!adding.trim()}>Add section</button>
      </form>
    </div>
  );
}
