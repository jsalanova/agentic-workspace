import React, { useCallback, useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { api } from "../api.js";
import Markdown from "./Markdown.jsx";
import MarkdownEditor from "./MarkdownEditor.jsx";
import { dialog } from "./Dialog.jsx";
import useFocusTrap from "../useFocusTrap.js";
import { fmtShortDateTime } from "../time.js";

const EMPTY = { id: null, title: "", content: "", project_id: "", editing: true, saved: "", savedTitle: "", savedProjectId: "" };

const KIND_FILTERS = [
  { id: "", label: "All" },
  { id: "guide", label: "Guides" },
  { id: "repo_doc", label: "Repo docs" },
  { id: "task_doc", label: "Task docs" },
  { id: "note", label: "Notes" },
  { id: "project_context", label: "Context" },
];

const KIND_BADGE = {
  guide: "guide",
  repo_doc: "repo",
  task_doc: "task doc",
  note: "note",
  project_context: "context",
};

export default function KnowledgeView({ guideId, projects, version, onError }) {
  const [guides, setGuides] = useState([]);
  const [status, setStatus] = useState(null);
  const [form, setForm] = useState(null);
  const [saving, setSaving] = useState(false);
  const [q, setQ] = useState("");
  const [scope, setScope] = useState("");
  const [kindFilter, setKindFilter] = useState("");
  const [projectOnly, setProjectOnly] = useState(false);
  const [hits, setHits] = useState(null);
  const [searching, setSearching] = useState(false);
  const [busy, setBusy] = useState(false);
  const [repoIndexing, setRepoIndexing] = useState(false);
  const [repoStatus, setRepoStatus] = useState(null);
  const [repoMsg, setRepoMsg] = useState("");
  const [previewHit, setPreviewHit] = useState(null);
  const [previewDoc, setPreviewDoc] = useState(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [filter, setFilter] = useState("");
  const [topic, setTopic] = useState("all");
  const [loaded, setLoaded] = useState(false);
  const [closed, setClosed] = useState({});

  const guideModalRef = useRef(null);
  const previewModalRef = useRef(null);

  const load = () => {
    api.guides().then(setGuides).catch((e) => onError(e?.message || String(e))).finally(() => setLoaded(true));
    api.knowledgeStatus().then(setStatus).catch((e) => onError(e?.message || String(e)));
  };
  useEffect(() => { load(); }, [version]);

  const loadRepoStatus = useCallback((pid) => {
    if (!pid) { setRepoStatus(null); return; }
    api.projectRepoIndexStatus(Number(pid)).then(setRepoStatus).catch(() => setRepoStatus(null));
  }, []);

  useEffect(() => {
    loadRepoStatus(scope);
    if (!scope) setProjectOnly(false);
  }, [scope, version, loadRepoStatus]);

  // "Design Pattern: Observer" belongs to the group "Design Pattern"
  const groupOf = (g) => (g.title.includes(":") ? g.title.split(":")[0].trim() : "Other");
  const shortTitle = (g) => (g.title.includes(":") ? g.title.split(":").slice(1).join(":").trim() : g.title);

  // Full topic list (for the topic rail, independent of active topic filter)
  const allTopicCounts = Object.entries(guides.reduce((m, g) => { const k = groupOf(g); m[k] = (m[k] || 0) + 1; return m; }, {}))
    .sort((x, y) => (x[0] === "Other") - (y[0] === "Other") || y[1] - x[1] || x[0].localeCompare(y[0]));

  const needle = filter.trim().toLowerCase();
  const filtered = guides.filter((g) => {
    if (topic !== "all" && groupOf(g) !== topic) return false;
    if (needle && !g.title.toLowerCase().includes(needle)) return false;
    return true;
  });

  const groups = Object.entries(filtered.reduce((m, g) => { (m[groupOf(g)] ||= []).push(g); return m; }, {}))
    .sort((x, y) => (x[0] === "Other") - (y[0] === "Other") || y[1].length - x[1].length || x[0].localeCompare(y[0]));

  const projectName = (id) => (id ? (projects.find((p) => p.id === Number(id))?.name || `#${id}`) : "Global");

  const open = async (g) => {
    try {
      const d = await api.guide(g.id);
      const pid = d.project_id == null ? "" : String(d.project_id);
      setForm({ id: d.id, title: d.title, content: d.content, project_id: pid, editing: false, saved: d.content, savedTitle: d.title, savedProjectId: pid });
    } catch (e) { onError(e?.message || String(e)); }
  };

  useEffect(() => { if (guideId) open({ id: guideId }); }, [guideId]);

  const dirty = !!(form && (form.id
    ? (form.content !== form.saved || form.title !== form.savedTitle || String(form.project_id) !== String(form.savedProjectId))
    : (form.title.trim() || form.content.trim())));
  const canSave = !!(form && form.title.trim() && form.content.trim() && (form.id ? dirty : true) && !saving);

  const save = async (e) => {
    e?.preventDefault();
    if (!canSave) return;
    setSaving(true);
    try {
      onError("");
      const pid = form.project_id ? Number(form.project_id) : null;
      if (form.id) {
        await api.updateGuide(form.id, {
          title: form.title.trim(),
          content: form.content,
          project_id: pid,
          update_scope: String(form.project_id) !== String(form.savedProjectId),
        });
      } else {
        await api.createGuide({ title: form.title.trim(), content: form.content, project_id: pid });
      }
      setForm(null);
      load();
    } catch (err) {
      onError(err?.message || String(err));
    } finally {
      setSaving(false);
    }
  };

  const close = useCallback(async () => {
    if (dirty && !(await dialog.confirm("Discard unsaved changes?", { danger: true, confirmText: "Discard" }))) return;
    setForm(null);
  }, [dirty]);

  const closePreview = useCallback(() => {
    setPreviewHit(null);
    setPreviewDoc(null);
  }, []);

  useFocusTrap(guideModalRef, Boolean(form), close);
  useFocusTrap(previewModalRef, Boolean(previewHit), closePreview);

  const openRepoPreview = async (h) => {
    setPreviewHit(h);
    setPreviewDoc(null);
    if (!h.project_id || !h.repo_name || !h.file_path) return;
    setPreviewLoading(true);
    try {
      const full = await api.repoDoc(h.project_id, h.repo_name, h.file_path);
      setPreviewDoc(full);
    } catch {
      setPreviewDoc(null);
    } finally {
      setPreviewLoading(false);
    }
  };

  const remove = async (g) => {
    if (!(await dialog.confirm(`Delete guide "${g.title}"?`, { danger: true, confirmText: "Delete" }))) return;
    try {
      onError("");
      await api.deleteGuide(g.id);
      if (form?.id === g.id) setForm(null);
      load();
    } catch (err) { onError(err?.message || String(err)); }
  };

  const reindex = async () => {
    setBusy(true);
    try {
      onError("");
      await api.knowledgeReindex();
      load();
      if (scope) loadRepoStatus(scope);
    } catch (err) { onError(err?.message || String(err)); }
    setBusy(false);
  };

  const indexRepo = async () => {
    if (!scope || repoIndexing) return;
    setRepoIndexing(true);
    setRepoMsg("");
    try {
      onError("");
      const res = await api.indexProjectRepo(Number(scope));
      setRepoMsg(`Indexed ${res.files} repo docs/maps (${res.chunks} chunks)`);
      load();
      loadRepoStatus(scope);
    } catch (err) {
      onError(err?.message || String(err));
    } finally {
      setRepoIndexing(false);
    }
  };

  const runSearch = async (queryText, nextKind = kindFilter, nextScope = scope, nextProjectOnly = projectOnly) => {
    const trimmed = queryText.trim();
    if (!trimmed) return;
    setSearching(true);
    try {
      onError("");
      const res = await api.knowledgeSearch(trimmed, nextScope, {
        kind: nextKind || null,
        projectOnly: Boolean(nextScope && nextProjectOnly),
      });
      setHits(res.hits);
    } catch (err) {
      onError(err?.message || String(err));
    } finally {
      setSearching(false);
    }
  };

  const search = (e) => {
    e.preventDefault();
    runSearch(q);
  };

  const clearSearch = () => { setQ(""); setHits(null); };

  const kindSummary = status?.by_kind
    ? Object.entries(status.by_kind).map(([k, n]) => `${n} ${KIND_BADGE[k] || k}`).join(" · ")
    : "";

  return (
    <div className="kb-page">
      <div className="topbar kb-topbar">
        <div className="kb-top-row">
          <div>
            <h1>Knowledge</h1>
            <p className="muted" style={{ margin: "2px 0 0" }}>
              Engineering guides, repo docs, task docs, and decisions indexed in Qdrant · query with <code>aw search &quot;question&quot;</code>.
            </p>
          </div>
          <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
            <span className={`kb-health-pill ${status ? (status.ok ? "ok" : "bad") : ""}`}
              title={status?.error || [status?.embedder ? `Embedder: ${status.embedder}` : "", kindSummary].filter(Boolean).join(" — ")}>
              <span className={`status-dot ${status ? (status.ok ? "ok" : "bad") : "off"}`} />
              {status
                ? (status.ok ? `Qdrant OK · ${status.points.toLocaleString()} chunks` : "Qdrant unavailable")
                : "Checking Qdrant…"}
            </span>
            <button type="button" className="btn small" disabled={busy} onClick={reindex}>
              {busy ? "Reindexing…" : "↻ Reindex"}
            </button>
            <button type="button" className="btn small primary" onClick={() => setForm({ ...EMPTY })}>
              + New guide
            </button>
          </div>
        </div>
      </div>

      <div className="page wide kb-content">
        <form className="panel kb-search-panel" onSubmit={search}>
          <div className="kb-search-head">
            <span className="kb-search-label">Semantic search</span>
            <span className="muted" style={{ fontSize: 12 }}>Hybrid vector + keyword search with per-source diversity</span>
            {hits !== null && (
              <button type="button" className="btn small" style={{ marginLeft: "auto" }} onClick={clearSearch}>
                Clear results ({hits.length})
              </button>
            )}
          </div>
          <div className="kb-search-bar">
            <input className="input kb-search-input" aria-label="Semantic search query" value={q} onChange={(e) => setQ(e.target.value)}
              placeholder='Ask a question… e.g. "where are migrations stored" or "React keyboard focus"' />
            <div className="kb-search-controls">
              <select className="input kb-search-scope" value={scope} onChange={(e) => { setScope(e.target.value); setRepoMsg(""); }} aria-label="Search scope">
                <option value="">Global only</option>
                {projects.map((p) => <option key={p.id} value={p.id}>{p.name} + Global</option>)}
              </select>
              {scope && (
                <button type="button" className="btn small" disabled={repoIndexing} onClick={indexRepo}
                  title="Index README, PRODUCT, DESIGN, ADRs, docs/ and multi-language module/API map into Qdrant">
                  {repoIndexing ? "Indexing repo…" : "↻ Index repo"}
                </button>
              )}
              <button type="submit" className="btn primary" disabled={searching || !q.trim()}>
                {searching ? "Searching…" : "Search"}
              </button>
            </div>
          </div>

          <div className="kb-search-filters">
            <div className="kb-kind-pills" role="tablist" aria-label="Filter search by source type">
              {KIND_FILTERS.map((kf) => (
                <button key={kf.id || "all"} type="button" role="tab" aria-selected={kindFilter === kf.id}
                  className={`kb-topic-chip ${kindFilter === kf.id ? "active" : ""}`}
                  onClick={() => {
                    setKindFilter(kf.id);
                    if (q.trim() && hits !== null) runSearch(q, kf.id, scope, projectOnly);
                  }}>
                  {kf.label}
                </button>
              ))}
            </div>
            {scope && (
              <label className="kb-proj-only-toggle">
                <input type="checkbox" checked={projectOnly} onChange={(e) => {
                  const next = e.target.checked;
                  setProjectOnly(next);
                  if (q.trim() && hits !== null) runSearch(q, kindFilter, scope, next);
                }} />
                <span>Project only</span>
              </label>
            )}
          </div>

          {repoStatus && repoStatus.length > 0 && (
            <div className="kb-repo-status-strip">
              {repoStatus.map((r) => (
                <div key={r.repo_id} className="kb-repo-status-item">
                  <span className={`status-dot ${r.chunks === 0 ? "off" : r.stale ? "warn" : "ok"}`} aria-hidden="true" />
                  <strong className="mono" style={{ fontSize: 12 }}>{r.repo_name}</strong>
                  <span className="muted" style={{ fontSize: 12 }}>
                    {r.chunks > 0 ? `${r.files} docs · ${r.chunks} chunks` : "Not indexed"}
                  </span>
                  {r.indexed_at && (
                    <span className="muted" style={{ fontSize: 11.5 }}>
                      · {fmtShortDateTime(r.indexed_at)}
                    </span>
                  )}
                  {r.stale && (
                    <span className="badge warn" title={r.head_sha && r.indexed_sha ? `Indexed ${r.indexed_sha}, HEAD ${r.head_sha}` : "Click Index repo to update"}>
                      {r.chunks === 0 ? "unindexed" : "stale"}
                    </span>
                  )}
                </div>
              ))}
            </div>
          )}

          {repoMsg && <div className="due-ok" role="status" style={{ marginTop: 8, fontSize: 12 }}>✓ {repoMsg}</div>}

          {hits && hits.length === 0 && (
            <div className="muted" style={{ marginTop: 10, fontSize: 13 }}>No matching chunks found for &ldquo;{q}&rdquo;.</div>
          )}
          {hits && hits.length > 0 && (
            <div className="kb-hits">
              {hits.map((h, i) => {
                const isGuide = !!h.guide_id;
                const isTaskDoc = h.kind === "task_doc" && h.project_id && h.task_id && h.doc_name;
                const isRepoDoc = h.kind === "repo_doc";
                const isNote = h.kind === "note" && h.project_id && h.task_id;
                const isContext = h.kind === "project_context" && h.project_id;
                const clickable = isGuide || isTaskDoc || isRepoDoc || isNote || isContext;
                const openHit = () => {
                  if (isGuide) open({ id: h.guide_id });
                  else if (isTaskDoc) window.location.hash = `#/project/${h.project_id}/task/${h.task_id}/docs/${h.doc_name}`;
                  else if (isRepoDoc) openRepoPreview(h);
                  else if (isNote) window.location.hash = `#/project/${h.project_id}/task/${h.task_id}`;
                  else if (isContext) window.location.hash = `#/project/${h.project_id}`;
                };
                const confCls = h.confidence === "high" ? "good" : h.confidence === "medium" ? "warn" : "";
                return (
                  <button key={i} type="button" className={`kb-hit kb-hit-btn ${clickable ? "clickable" : ""}`}
                    disabled={!clickable} onClick={openHit}>
                    <div className="kb-hit-head">
                      <span className="badge kb-hit-kind">{KIND_BADGE[h.kind] || h.kind}</span>
                      <strong className="kb-hit-title">{h.title}</strong>
                      {h.heading && <span className="kb-hit-sec">§ {h.heading}</span>}
                      <span className="grow" />
                      <span className={`badge kb-score ${confCls}`} title={h.confidence ? `Confidence: ${h.confidence}` : "Relevance score"}>
                        {h.score.toFixed(2)}{h.confidence ? ` · ${h.confidence}` : ""}
                      </span>
                      {clickable && <span className="kb-hit-open">{isRepoDoc ? "Read doc →" : "Open →"}</span>}
                    </div>
                    <p className="kb-hit-text">{h.text}</p>
                  </button>
                );
              })}
            </div>
          )}
        </form>

        <div className="kb-library-bar">
          <div className="row" style={{ gap: 10, flexWrap: "wrap" }}>
            <h2 className="section-h2">Guide library</h2>
            <span className="muted" style={{ fontSize: 12 }}>
              {filtered.length === guides.length
                ? `${guides.length} guides · ${allTopicCounts.length} topics`
                : `${filtered.length} of ${guides.length} guides`}
            </span>
          </div>
          <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
            <div className="kb-filter-wrap">
              <input className="input kb-filter-input" aria-label="Filter guides by title" value={filter} placeholder="Filter by title…"
                onChange={(e) => setFilter(e.target.value)} />
              {filter && (
                <button type="button" className="kb-filter-clear" aria-label="Clear filter" onClick={() => setFilter("")}>×</button>
              )}
            </div>
            {topic === "all" && groups.length > 1 && !needle && (
              <>
                <button type="button" className="btn small" onClick={() => setClosed({})}>Expand all</button>
                <button type="button" className="btn small" onClick={() => setClosed(Object.fromEntries(groups.map(([n]) => [n, true])))}>Collapse all</button>
              </>
            )}
          </div>
        </div>

        {allTopicCounts.length > 1 && (
          <div className="kb-topics" role="tablist" aria-label="Filter by topic">
            <button type="button" role="tab" aria-selected={topic === "all"}
              className={`kb-topic-chip ${topic === "all" ? "active" : ""}`} onClick={() => setTopic("all")}>
              All <span className="kb-topic-n">{guides.length}</span>
            </button>
            {allTopicCounts.map(([name, count]) => (
              <button key={name} type="button" role="tab" aria-selected={topic === name}
                className={`kb-topic-chip ${topic === name ? "active" : ""}`} onClick={() => setTopic(topic === name ? "all" : name)}>
                {name} <span className="kb-topic-n">{count}</span>
              </button>
            ))}
          </div>
        )}

        {!loaded && [0, 1, 2].map((i) => <span key={i} className="skeleton" style={{ height: 48, marginBottom: 10 }} />)}
        {loaded && guides.length === 0 && (
          <div className="panel repo-empty">
            <div style={{ fontWeight: 600, marginBottom: 4 }}>No guides yet</div>
            <p className="muted" style={{ margin: "0 0 12px" }}>Create your first engineering guide to index it in Qdrant.</p>
            <button type="button" className="btn small primary" onClick={() => setForm({ ...EMPTY })}>+ New guide</button>
          </div>
        )}
        {loaded && guides.length > 0 && filtered.length === 0 && (
          <div className="panel repo-empty muted">No guides match your filter.</div>
        )}

        {groups.map(([name, items]) => {
          const shut = topic === "all" && closed[name] && !needle;
          return (
            <section key={name} className="guide-group">
              <button type="button" className="group-head" aria-expanded={!shut}
                onClick={() => topic === "all" && setClosed({ ...closed, [name]: !closed[name] })}>
                {topic === "all" && <span className="chev" aria-hidden="true">{shut ? "▸" : "▾"}</span>}
                <b>{name}</b>
                <span className="tab-count">{items.length}</span>
              </button>
              {!shut && (
                <div className="guide-rows">
                  {items.map((g) => (
                    <div key={g.id} className="guide-row">
                      <button type="button" className="guide-row-open" onClick={() => open(g)}>
                        <span className="guide-title">{shortTitle(g)}</span>
                        {g.project_id && <span className="badge">{projectName(g.project_id)}</span>}
                        <span className="muted guide-size">{g.size >= 1000 ? `${(g.size / 1000).toFixed(1)}k` : g.size}</span>
                      </button>
                      <button type="button" className="icon-btn danger-hover guide-del-btn" aria-label={`Delete ${g.title}`} title={`Delete ${g.title}`}
                        onClick={() => remove(g)}>🗑</button>
                    </div>
                  ))}
                </div>
              )}
            </section>
          );
        })}
      </div>

      <AnimatePresence>
        {form && (
          <motion.div className="modal-bg" onClick={close}
            initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
            <motion.form ref={guideModalRef} className="modal guide-modal" role="dialog" aria-modal="true" aria-labelledby="guide-modal-title" tabIndex={-1}
              onClick={(e) => e.stopPropagation()} onSubmit={save}
              onKeyDown={(e) => {
                if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s" && form.editing) { e.preventDefault(); save(); }
              }}
              initial={{ opacity: 0, y: 24, scale: 0.97 }} animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 24, scale: 0.97 }}>
              <div className="row guide-head">
                {form.editing ? (
                  <input className="input grow" required value={form.title} placeholder="Topic: Guide title (e.g. Testing: Mocking Rules)" autoFocus={!form.id}
                    onChange={(e) => setForm({ ...form, title: e.target.value })} />
                ) : (
                  <div className="grow" style={{ minWidth: 0 }}>
                    <h2 id="guide-modal-title" style={{ margin: 0 }}>{form.title}</h2>
                  </div>
                )}
                {form.editing ? (
                  <select className="input" style={{ width: "auto" }} aria-label="Guide scope" value={form.project_id}
                    onChange={(e) => setForm({ ...form, project_id: e.target.value })}>
                    <option value="">Global</option>
                    {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                  </select>
                ) : (
                  <span className="badge">{projectName(form.project_id)}</span>
                )}
                {!form.editing && (
                  <span className="muted" style={{ fontSize: 12 }}>~{Math.round(form.content.length / 4).toLocaleString()} tokens</span>
                )}
                <div className="seg" role="tablist" aria-label="Guide mode">
                  <button type="button" role="tab" aria-selected={!form.editing} className={form.editing ? "" : "on"} onClick={() => setForm({ ...form, editing: false })}>Read</button>
                  <button type="button" role="tab" aria-selected={form.editing} className={form.editing ? "on" : ""} onClick={() => setForm({ ...form, editing: true })}>Edit</button>
                </div>
              </div>

              {form.editing ? (
                <MarkdownEditor
                  value={form.content}
                  fill
                  placeholder="Write guide content in Markdown…"
                  onChange={(e) => setForm({ ...form, content: e.target.value })}
                />
              ) : (
                <div className="guide-body guide-read">
                  <div className="guide-prose">
                    {form.content.trim() ? <Markdown>{form.content}</Markdown> : <span className="muted">Empty guide.</span>}
                  </div>
                </div>
              )}

              <div className="row" style={{ justifyContent: "space-between", alignItems: "center" }}>
                <div>
                  {form.id && (
                    <button type="button" className="btn small danger" onClick={() => remove(form)}>Delete guide</button>
                  )}
                </div>
                <div className="row" style={{ gap: 8 }}>
                  {dirty && <span className="ctx-status dirty">Unsaved changes</span>}
                  <button type="button" className="btn" onClick={close}>{form.id && !dirty ? "Close" : "Cancel"}</button>
                  {(form.editing || dirty || !form.id) && (
                    <button type="submit" className="btn primary" disabled={!canSave}>
                      {saving ? "Saving…" : form.id ? "Save changes" : "Create guide"}
                    </button>
                  )}
                </div>
              </div>
            </motion.form>
          </motion.div>
        )}
        {previewHit && (
          <motion.div className="modal-bg" onClick={closePreview}
            initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
            <motion.div ref={previewModalRef} className="modal learn-modal" role="dialog" aria-modal="true" aria-labelledby="repo-preview-title" tabIndex={-1}
              onClick={(e) => e.stopPropagation()}
              initial={{ opacity: 0, y: 20, scale: 0.97 }} animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 20, scale: 0.97 }}>
              <div className="learn-head">
                <div style={{ minWidth: 0 }}>
                  <div className="row" style={{ gap: 8, marginBottom: 4, flexWrap: "wrap" }}>
                    <span className="badge">repo</span>
                    {previewHit.repo_name && <span className="badge mono">{previewHit.repo_name}</span>}
                    {previewHit.file_path && <span className="muted mono" style={{ fontSize: 12 }}>{previewHit.file_path}</span>}
                  </div>
                  <h2 id="repo-preview-title" style={{ margin: 0 }}>{previewDoc?.title || previewHit.title}</h2>
                  {previewHit.heading && <div className="muted" style={{ fontSize: 12.5, marginTop: 2 }}>Matched section: § {previewHit.heading}</div>}
                </div>
                <button type="button" className="btn small" style={{ flex: "none" }} onClick={closePreview}>Close</button>
              </div>
              <div className="guide-body guide-read" style={{ maxHeight: "65vh", overflowY: "auto" }}>
                <div className="guide-prose">
                  {previewLoading ? (
                    <span className="skeleton" style={{ height: 200 }} />
                  ) : (
                    <Markdown>{previewDoc?.content || previewHit.text}</Markdown>
                  )}
                </div>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
