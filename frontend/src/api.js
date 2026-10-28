async function request(method, url, body) {
  const res = await fetch(url, {
    method,
    headers: body ? { "Content-Type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  if (res.status === 204) return null;
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const d = data.detail;
    throw new Error(typeof d === "string" ? d : JSON.stringify(d) || res.statusText);
  }
  return data;
}

const qs = (params) => {
  const s = new URLSearchParams(Object.entries(params).filter(([, v]) => v != null)).toString();
  return s ? `?${s}` : "";
};

export const api = {
  // repos registry
  repos: () => request("GET", "/api/repos"),
  discoverRepos: () => request("GET", "/api/repos/discover"),
  createRepo: (b) => request("POST", "/api/repos", b),
  updateRepo: (id, b) => request("PATCH", `/api/repos/${id}`, b),
  deleteRepo: (id) => request("DELETE", `/api/repos/${id}`),
  repoStatus: (id) => request("GET", `/api/repos/${id}/status`),
  // projects
  projects: () => request("GET", "/api/projects"),
  project: (id) => request("GET", `/api/projects/${id}`),
  createProject: (b) => request("POST", "/api/projects", b),
  updateProject: (id, b) => request("PATCH", `/api/projects/${id}`, b),
  deleteProject: (id) => request("DELETE", `/api/projects/${id}`),
  projectBoard: (id, archived = false) => request("GET", `/api/projects/${id}/board${archived ? "?archived=true" : ""}`),
  // epics
  createEpic: (pid, b) => request("POST", `/api/projects/${pid}/epics`, b),
  epic: (id) => request("GET", `/api/epics/${id}`),
  updateEpic: (id, b) => request("PATCH", `/api/epics/${id}`, b),
  archiveEpic: (id, archived) => request("PATCH", `/api/epics/${id}/archive`, { archived }),
  deleteEpic: (id) => request("DELETE", `/api/epics/${id}`),
  setEpicStatus: (id, status) => request("PATCH", `/api/epics/${id}/status`, { status }),
  epicBoard: (id) => request("GET", `/api/epics/${id}/board`),
  terminalSessions: (eid) => request("GET", `/api/epics/${eid}/terminal-sessions`),
  deleteTerminalSession: (id) => request("DELETE", `/api/terminal-sessions/${id}`),
  overview: () => request("GET", "/api/overview"),
  usage: () => request("GET", "/api/usage"),
  modelCatalog: () => request("GET", "/api/model-catalog"),
  modeSettings: () => request("GET", "/api/mode-settings"),
  setModeSetting: (mode, b) => request("PUT", `/api/mode-settings/${mode}`, b),
  epicContext: (id) => request("GET", `/api/epics/${id}/context`),
  // tasks
  createTask: (eid, b) => request("POST", `/api/epics/${eid}/tasks`, b),
  task: (id) => request("GET", `/api/tasks/${id}`),
  updateTask: (id, b) => request("PATCH", `/api/tasks/${id}`, b),
  deleteTask: (id) => request("DELETE", `/api/tasks/${id}`),
  setStatus: (id, status, reason) => request("PATCH", `/api/tasks/${id}/status`, { status, reason }),
  approve: (id) => request("POST", `/api/tasks/${id}/approve`),
  addNote: (id, content) => request("POST", `/api/tasks/${id}/notes`, { content, author: "human" }),
  // epic documents
  journal: (eid) => request("GET", `/api/epics/${eid}/journal`),
  addJournal: (eid, kind, content) => request("POST", `/api/epics/${eid}/journal`, { kind, content, author: "human" }),
  editJournal: (eid, id, patch) => request("PATCH", `/api/epics/${eid}/journal/${id}`, patch),
  deleteJournal: (eid, id) => request("DELETE", `/api/epics/${eid}/journal/${id}`),
  docs: (eid) => request("GET", `/api/epics/${eid}/docs`),
  doc: (eid, name) => request("GET", `/api/epics/${eid}/docs/${name}`),
  writeDoc: (eid, name, content) => request("PUT", `/api/epics/${eid}/docs/${name}`, { content, author: "human" }),
  deleteDoc: (eid, name) => request("DELETE", `/api/epics/${eid}/docs/${name}`),
  // git / verification (per epic, per repo)
  workspace: (eid) => request("GET", `/api/epics/${eid}/workspace`),
  startBranches: (eid) => request("POST", `/api/epics/${eid}/branch`),
  commit: (eid, repoId, message) => request("POST", `/api/epics/${eid}/repos/${repoId}/commit`, { message }),
  diff: (eid) => request("GET", `/api/epics/${eid}/diff`),
  verify: (eid) => request("POST", `/api/epics/${eid}/verify`),
  commands: (pid, epicId) => request("GET", `/api/projects/${pid}/commands${qs({ epic_id: epicId })}`),
  // context
  // knowledge
  knowledgeStatus: () => request("GET", "/api/knowledge/status"),
  knowledgeReindex: () => request("POST", "/api/knowledge/reindex"),
  importBackup: async (file, mode) => {
    const res = await fetch(`/api/backup/import?mode=${mode}`, { method: "POST", headers: { "Content-Type": "application/zip" }, body: file });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(typeof data.detail === "string" ? data.detail : res.statusText);
    return data;
  },
  knowledgeSearch: (q, projectId) =>
    request("GET", `/api/knowledge/search?q=${encodeURIComponent(q)}&limit=8${projectId ? `&project_id=${projectId}` : ""}`),
  guides: (projectId) => request("GET", `/api/knowledge/guides${projectId ? `?project_id=${projectId}` : ""}`),
  guide: (id) => request("GET", `/api/knowledge/guides/${id}`),
  createGuide: (b) => request("POST", "/api/knowledge/guides", b),
  updateGuide: (id, b) => request("PUT", `/api/knowledge/guides/${id}`, b),
  deleteGuide: (id) => request("DELETE", `/api/knowledge/guides/${id}`),
  // templates
  templates: () => request("GET", "/api/templates"),
  createTemplate: (b) => request("POST", "/api/templates", b),
  updateTemplate: (id, b) => request("PUT", `/api/templates/${id}`, b),
  deleteTemplate: (id) => request("DELETE", `/api/templates/${id}`),
  // skills
  skills: () => request("GET", "/api/skills"),
  skill: (name) => request("GET", `/api/skills/${name}`),
  skillFile: (name, path) => request("GET", `/api/skills/${name}/files/${path}`),
  createSkill: (b) => request("POST", "/api/skills", b),
  updateSkill: (name, b) => request("PUT", `/api/skills/${name}`, b),
  importSkills: (url) => request("POST", "/api/skills/import", { url }),
  deleteSkill: (name) => request("DELETE", `/api/skills/${name}`),
  projectSkills: (pid) => request("GET", `/api/projects/${pid}/skills`),
  setProjectSkill: (pid, sid, enabled) => request("PUT", `/api/projects/${pid}/skills/${sid}`, { enabled }),
  epicSkills: (id) => request("GET", `/api/epics/${id}/skills`),
  setEpicSkills: (id, skill_ids) => request("PUT", `/api/epics/${id}/skills`, { skill_ids }),
  taskSkills: (id) => request("GET", `/api/tasks/${id}/skills`),
  setTaskSkills: (id, skill_ids) => request("PUT", `/api/tasks/${id}/skills`, { skill_ids }),
  globalContext: () => request("GET", "/api/context"),
  saveGlobalContext: (content) => request("PUT", "/api/context", { content }),
  projectContext: (id) => request("GET", `/api/projects/${id}/context`),
  saveProjectContext: (id, content) => request("PUT", `/api/projects/${id}/context`, { content }),
};

const EVENT_TYPES = [
  "repo.changed",
  "project.created", "project.updated", "project.deleted",
  "epic.created", "epic.updated", "epic.deleted",
  "task.created", "task.updated", "task.deleted", "task.status_changed", "task.note_added",
  "context.updated", "skill.changed", "doc.changed", "workspace.updated",
];

// Subscribes to the SSE stream; EventSource reconnects automatically.
export function subscribeEvents(onEvent) {
  const es = new EventSource("/api/events");
  EVENT_TYPES.forEach((t) => es.addEventListener(t, (e) => onEvent(JSON.parse(e.data))));
  return () => es.close();
}
