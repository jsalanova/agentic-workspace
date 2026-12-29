import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api } from "../api.js";
import SkillEditor from "./SkillEditor.jsx";
import { dialog } from "./Dialog.jsx";

const isGitSource = (s) => /^https?:\/\//i.test(s || "");
const shortSource = (s) => (s || "manual").replace(/^https?:\/\/(www\.)?github\.com\//, "");

// Natural order of the built-in Agentic Workspace workflow pipeline.
const WORKFLOW_ORDER = [
  "aw-proposal",
  "aw-spec",
  "aw-design",
  "aw-subtasks",
  "aw-apply",
  "aw-tdd",
  "aw-ui-review",
  "aw-code-review-goldfish",
];

function sortWorkflow(a, b) {
  const ia = WORKFLOW_ORDER.indexOf(a.name);
  const ib = WORKFLOW_ORDER.indexOf(b.name);
  if (ia !== -1 && ib !== -1) return ia - ib;
  if (ia !== -1) return -1;
  if (ib !== -1) return 1;
  return a.name.localeCompare(b.name);
}

function SkillRailItem({ skill, active, enabledCount, totalProjects, onClick }) {
  const gitSrc = isGitSource(skill.source);
  const partialOff = totalProjects > 0 && enabledCount < totalProjects;
  return (
    <button type="button" className={`sk-item ${active ? "on" : ""} ${totalProjects > 0 && enabledCount === 0 ? "muted-item" : ""}`} onClick={onClick}>
      <div className="sk-item-head">
        <span className="sk-item-name">{skill.name}</span>
        <span className="sk-item-badges">
          {partialOff && (
            <span className="sk-item-off" title={`Enabled in ${enabledCount} of ${totalProjects} projects`}>
              {enabledCount}/{totalProjects}
            </span>
          )}
          {skill.file_count > 0 && (
            <span className="sk-item-refs" title={`${skill.file_count} reference ${skill.file_count === 1 ? "file" : "files"}`}>
              {skill.file_count} {skill.file_count === 1 ? "ref" : "refs"}
            </span>
          )}
        </span>
      </div>
      <div className="sk-item-desc muted">
        {skill.description || "No description."}
      </div>
      {gitSrc && <div className="sk-item-src">⎇ {shortSource(skill.source)}</div>}
    </button>
  );
}

export default function SkillsView({ skillId, version, onError }) {
  const [skills, setSkills] = useState([]);
  const [projects, setProjects] = useState([]);
  // { [projectId]: { [skillId]: boolean } }
  const [projectSkills, setProjectSkills] = useState({});
  const [toggling, setToggling] = useState({});

  const [selectedName, setSelectedName] = useState(null); // string | "__new__" | null
  const [startEditing, setStartEditing] = useState(false);
  const [q, setQ] = useState("");
  const [tab, setTab] = useState("all"); // "all" | "workflow" | "other" | "git:<url>"
  const [loaded, setLoaded] = useState(false);
  const [importing, setImporting] = useState(false);
  const [url, setUrl] = useState("");
  const [busy, setBusy] = useState(false);

  const dirtyRef = useRef(false);
  const handleDirtyChange = useCallback((d) => { dirtyRef.current = d; }, []);

  const loadAll = useCallback(async () => {
    try {
      const [skList, projList] = await Promise.all([api.skills(), api.projects()]);
      setSkills(skList);
      setProjects(projList);
      const entries = await Promise.all(
        projList.map(async (p) => {
          try {
            const ps = await api.projectSkills(p.id);
            const map = {};
            for (const row of ps) map[row.skill.id] = Boolean(row.enabled);
            return [p.id, map];
          } catch {
            return [p.id, {}];
          }
        })
      );
      setProjectSkills(Object.fromEntries(entries));
    } catch (e) {
      onError(e.message);
    } finally {
      setLoaded(true);
    }
  }, [onError]);

  useEffect(() => { loadAll(); }, [version, loadAll]);

  // Handle deep link (#/skills/:id) or pick a clean default selection once loaded.
  useEffect(() => {
    if (!loaded) return;
    if (skillId) {
      const target = skills.find((s) => s.id === skillId);
      if (target) {
        setSelectedName(target.name);
        setStartEditing(false);
      } else {
        onError("Skill not found.");
      }
      return;
    }
    if (selectedName === "__new__") return;
    if (selectedName && skills.some((s) => s.name === selectedName)) return;
    if (skills.length > 0) {
      const firstWorkflow = [...skills].filter((s) => s.name.startsWith("aw-")).sort(sortWorkflow)[0];
      setSelectedName((firstWorkflow || skills[0]).name);
      setStartEditing(false);
    } else {
      setSelectedName(null);
    }
  }, [loaded, skillId, skills]);

  const gitSources = useMemo(() => [...new Set(skills.map((s) => s.source).filter(isGitSource))].sort(), [skills]);
  const workflowCount = useMemo(() => skills.filter((s) => s.name.startsWith("aw-")).length, [skills]);
  const otherCount = skills.length - workflowCount;

  const filterChips = useMemo(() => {
    const out = [["all", "All", skills.length]];
    if (workflowCount > 0 && otherCount > 0) {
      out.push(["workflow", "Workflow", workflowCount]);
      out.push(["other", "General", otherCount]);
    }
    gitSources.forEach((src) => {
      out.push([`git:${src}`, `⎇ ${shortSource(src)}`, skills.filter((s) => s.source === src).length]);
    });
    return out;
  }, [skills, workflowCount, otherCount, gitSources]);

  const shown = useMemo(() => {
    const t = q.trim().toLowerCase();
    return skills.filter((s) => {
      if (t && !`${s.name} ${s.description || ""} ${s.source || ""}`.toLowerCase().includes(t)) return false;
      if (tab === "workflow") return s.name.startsWith("aw-");
      if (tab === "other") return !s.name.startsWith("aw-");
      if (tab.startsWith("git:")) return s.source === tab.slice(4);
      return true;
    });
  }, [skills, q, tab]);

  const workflowShown = useMemo(
    () => shown.filter((s) => s.name.startsWith("aw-")).sort(sortWorkflow),
    [shown]
  );
  const generalShown = useMemo(
    () => shown.filter((s) => !s.name.startsWith("aw-")).sort((a, b) => a.name.localeCompare(b.name)),
    [shown]
  );

  const selectedSkill = useMemo(
    () => (selectedName && selectedName !== "__new__" ? skills.find((s) => s.name === selectedName) || null : null),
    [skills, selectedName]
  );

  const confirmLeaveDirty = async () => {
    if (!dirtyRef.current) return true;
    return dialog.confirm("Discard unsaved changes?", { danger: true, confirmText: "Discard" });
  };

  const selectSkill = async (name, edit = false) => {
    if (name === selectedName && !edit) return;
    if (!(await confirmLeaveDirty())) return;
    dirtyRef.current = false;
    setStartEditing(edit);
    setSelectedName(name);
  };

  const startNewSkill = async () => {
    if (selectedName === "__new__") return;
    if (!(await confirmLeaveDirty())) return;
    dirtyRef.current = false;
    setStartEditing(true);
    setSelectedName("__new__");
  };

  const toggleProjectSkill = async (projectId, skId, enabled) => {
    const key = `${projectId}:${skId}`;
    setToggling((prev) => ({ ...prev, [projectId]: true }));
    setProjectSkills((prev) => ({
      ...prev,
      [projectId]: { ...(prev[projectId] || {}), [skId]: enabled },
    }));
    try {
      onError("");
      await api.setProjectSkill(projectId, skId, enabled);
    } catch (err) {
      // Revert on failure
      setProjectSkills((prev) => ({
        ...prev,
        [projectId]: { ...(prev[projectId] || {}), [skId]: !enabled },
      }));
      onError(err.message);
    } finally {
      setToggling((prev) => {
        const next = { ...prev };
        delete next[projectId];
        return next;
      });
    }
  };

  const importUrl = async (e) => {
    e.preventDefault();
    if (!url.trim()) return;
    setBusy(true);
    try {
      onError("");
      const res = await api.importSkills(url.trim());
      setUrl("");
      setImporting(false);
      await loadAll();
      if (res?.imported?.[0]?.name) {
        setSelectedName(res.imported[0].name);
        setStartEditing(false);
      }
    } catch (err) {
      onError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const remove = async (s) => {
    if (!(await dialog.confirm(`Delete skill "${s.name}" from the library?`, { danger: true, confirmText: "Delete" }))) return;
    try {
      onError("");
      await api.deleteSkill(s.name);
      dirtyRef.current = false;
      const remaining = skills.filter((x) => x.name !== s.name);
      setSkills(remaining);
      setSelectedName(remaining[0]?.name || null);
      setStartEditing(false);
    } catch (err) {
      onError(err.message);
    }
  };

  const enabledForSelected = useMemo(() => {
    if (!selectedSkill) return {};
    const out = {};
    for (const p of projects) out[p.id] = Boolean(projectSkills[p.id]?.[selectedSkill.id]);
    return out;
  }, [selectedSkill, projects, projectSkills]);

  const countEnabledProjects = (skId) => projects.reduce((acc, p) => acc + (projectSkills[p.id]?.[skId] ? 1 : 0), 0);

  return (
    <div className="skills-page">
      <div className="topbar skills-topbar">
        <div className="skills-top-row">
          <div>
            <h1>Skills</h1>
            <p className="muted" style={{ margin: "2px 0 0" }}>
              Reusable instructions read by agents via <code>aw skill</code> · enable per project or edit directly below.
            </p>
          </div>
          <div className="row skills-top-actions">
            <button type="button" className="btn small" onClick={() => setImporting(!importing)}>
              ⎇ Import from git
            </button>
            <button type="button" className="btn small primary" onClick={startNewSkill}>
              + New skill
            </button>
          </div>
        </div>
      </div>

      <div className="page wide skills-content">
        {importing && (
          <form className="panel skills-import-panel" onSubmit={importUrl}>
            <div className="row" style={{ justifyContent: "space-between", marginBottom: 8 }}>
              <span className="kb-search-label">Import from git repository</span>
              <button type="button" className="btn small" onClick={() => setImporting(false)}>Cancel</button>
            </div>
            <div className="kb-search-bar">
              <input className="input kb-search-input" value={url} onChange={(e) => setUrl(e.target.value)} required autoFocus
                placeholder="https://github.com/org/skills-repo (folders containing SKILL.md)" />
              <button className="btn primary" disabled={busy || !url.trim()}>{busy ? "Importing…" : "Import"}</button>
            </div>
            <div className="muted" style={{ fontSize: 12, marginTop: 6 }}>
              Re-importing a skill with an existing name overwrites your local edits.
            </div>
          </form>
        )}

        <div className="sk-layout">
          {/* Left catalog rail */}
          <aside className="sk-rail" aria-label="Skills catalog">
            <div className="sk-rail-controls">
              <div className="kb-filter-wrap sk-rail-search">
                <input className="input sk-rail-search-input" value={q} onChange={(e) => setQ(e.target.value)}
                  placeholder="Filter skills…" />
                {q && (
                  <button type="button" className="kb-filter-clear" aria-label="Clear filter" onClick={() => setQ("")}>×</button>
                )}
              </div>
              <div className="sk-rail-chips" role="tablist" aria-label="Filter skills by category">
                {filterChips.map(([k, l, count]) => (
                  <button key={k} type="button" role="tab" aria-selected={tab === k}
                    className={`kb-topic-chip ${tab === k ? "active" : ""}`} onClick={() => setTab(k)}>
                    {l} <span className="kb-topic-n">{count}</span>
                  </button>
                ))}
              </div>
            </div>

            <div className="sk-rail-list">
              {selectedName === "__new__" && (
                <button type="button" className="sk-item on draft">
                  <div className="sk-item-head">
                    <span className="sk-item-name">New skill…</span>
                    <span className="sk-item-refs">draft</span>
                  </div>
                  <div className="sk-item-desc muted">Unsaved skill draft</div>
                </button>
              )}

              {!loaded && [0, 1, 2, 3, 4, 5].map((i) => <span key={i} className="skeleton" style={{ height: 54 }} />)}

              {loaded && workflowShown.length > 0 && (
                <div className="sk-group">
                  <div className="sk-group-head">
                    <span className="tpl-side-label" style={{ margin: 0 }}>Workflow pipeline</span>
                    <span className="kb-topic-n muted">{workflowShown.length}</span>
                  </div>
                  <div className="sk-group-items">
                    {workflowShown.map((s) => (
                      <SkillRailItem
                        key={s.id}
                        skill={s}
                        active={selectedName === s.name}
                        enabledCount={countEnabledProjects(s.id)}
                        totalProjects={projects.length}
                        onClick={() => selectSkill(s.name, false)}
                      />
                    ))}
                  </div>
                </div>
              )}

              {loaded && generalShown.length > 0 && (
                <div className="sk-group">
                  <div className="sk-group-head">
                    <span className="tpl-side-label" style={{ margin: 0 }}>General &amp; custom</span>
                    <span className="kb-topic-n muted">{generalShown.length}</span>
                  </div>
                  <div className="sk-group-items">
                    {generalShown.map((s) => (
                      <SkillRailItem
                        key={s.id}
                        skill={s}
                        active={selectedName === s.name}
                        enabledCount={countEnabledProjects(s.id)}
                        totalProjects={projects.length}
                        onClick={() => selectSkill(s.name, false)}
                      />
                    ))}
                  </div>
                </div>
              )}

              {loaded && skills.length > 0 && shown.length === 0 && (
                <div className="muted" style={{ fontSize: 12.5, padding: "12px 6px" }}>
                  No skill matches "{q}".
                </div>
              )}
            </div>
          </aside>

          {/* Right inspector / editor workspace */}
          <main className="sk-main">
            {!loaded ? (
              <div className="sk-loading">
                <span className="skeleton" style={{ height: 76 }} />
                <span className="skeleton" style={{ flex: 1 }} />
              </div>
            ) : selectedName === "__new__" ? (
              <SkillEditor
                key="new"
                skill={null}
                startEditing
                onError={onError}
                onDirtyChange={handleDirtyChange}
                onCancelNew={() => {
                  dirtyRef.current = false;
                  setSelectedName(skills[0]?.name || null);
                  setStartEditing(false);
                }}
                onSaved={async (savedName) => {
                  dirtyRef.current = false;
                  await loadAll();
                  setSelectedName(savedName);
                  setStartEditing(false);
                }}
              />
            ) : selectedSkill ? (
              <SkillEditor
                key={selectedSkill.name}
                skill={selectedSkill}
                startEditing={startEditing}
                projects={projects}
                projectEnabled={enabledForSelected}
                togglingProject={toggling}
                onToggleProject={toggleProjectSkill}
                onError={onError}
                onDirtyChange={handleDirtyChange}
                onDelete={() => remove(selectedSkill)}
                onSaved={async (savedName) => {
                  dirtyRef.current = false;
                  await loadAll();
                  setSelectedName(savedName);
                  setStartEditing(false);
                }}
              />
            ) : (
              <div className="panel repo-empty" style={{ marginTop: 12 }}>
                <div style={{ fontWeight: 600, marginBottom: 4 }}>No skills yet</div>
                <p className="muted" style={{ margin: "0 0 12px" }}>
                  Import a git repository of skills or author a custom one.
                </p>
                <button type="button" className="btn small primary" onClick={startNewSkill}>+ New skill</button>
              </div>
            )}
          </main>
        </div>
      </div>
    </div>
  );
}
