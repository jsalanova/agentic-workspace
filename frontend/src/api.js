async function request(method, url, body, signal) {
  const res = await fetch(url, {
    method,
    signal,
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
  search: (q, signal) => request("GET", `/api/search${qs({ q })}`, undefined, signal),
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
  projectActivity: (id, limit = 120) => request("GET", `/api/projects/${id}/activity${qs({ limit })}`),
  // initiatives and epics
  initiatives: () => request("GET", "/api/initiatives"),
  initiative: (id) => request("GET", `/api/initiatives/${id}`),
  createInitiative: (b) => request("POST", "/api/initiatives", b),
  updateInitiative: (id, b) => request("PATCH", `/api/initiatives/${id}`, b),
  deleteInitiative: (id) => request("DELETE", `/api/initiatives/${id}`),
  sections: (iid) => request("GET", `/api/initiatives/${iid}/sections`),
  addSection: (iid, b) => request("POST", `/api/initiatives/${iid}/sections`, b),
  updateSection: (id, b) => request("PATCH", `/api/sections/${id}`, b),
  setSectionDraft: (id, content) => request("PUT", `/api/sections/${id}/draft`, { content, author: "human" }),
  rejectDraft: (id) => request("DELETE", `/api/sections/${id}/draft`),
  approveDraft: (id, content) => request("POST", `/api/sections/${id}/approve`, content === undefined ? {} : { content }),
  sectionVersions: (id) => request("GET", `/api/sections/${id}/versions`),
  restoreVersion: (id, vid) => request("POST", `/api/sections/${id}/versions/${vid}/restore`),
  initiativeRoadmap: (iid) => request("GET", `/api/initiatives/${iid}/roadmap`),
  initiativeGaps: (iid) => request("GET", `/api/initiatives/${iid}/gaps`),
  initiativeExport: (iid, format, drafts = false) => request("GET", `/api/initiatives/${iid}/export?format=${format}${drafts ? "&drafts=true" : ""}`),
  initiativeSources: (iid) => request("GET", `/api/initiatives/${iid}/sources`),
  addSource: (iid, b) => request("POST", `/api/initiatives/${iid}/sources`, b),
  deleteSource: (id) => request("DELETE", `/api/sources/${id}`),
  features: (iid) => request("GET", `/api/initiatives/${iid}/features`),
  addFeature: (iid, b) => request("POST", `/api/initiatives/${iid}/features`, b),
  updateFeature: (id, b) => request("PATCH", `/api/features/${id}`, b),
  acceptFeature: (id) => request("POST", `/api/features/${id}/accept`),
  deleteFeature: (id) => request("DELETE", `/api/features/${id}`),
  coverage: (iid) => request("GET", `/api/initiatives/${iid}/coverage`),
  deleteSection: (id) => request("DELETE", `/api/sections/${id}`),
  reorderSections: (iid, ids) => request("PUT", `/api/initiatives/${iid}/sections/order`, { ids }),
  sectionsFromTemplate: (iid, template_id) => request("POST", `/api/initiatives/${iid}/sections/from-template`, { template_id }),
  epics: () => request("GET", "/api/epics"),
  epic: (id) => request("GET", `/api/epics/${id}`),
  createEpic: (iid, b) => request("POST", `/api/initiatives/${iid}/epics`, b),
  updateEpic: (id, b) => request("PATCH", `/api/epics/${id}`, b),
  deleteEpic: (id) => request("DELETE", `/api/epics/${id}`),
  // tasks
  createTask: (pid, b) => request("POST", `/api/projects/${pid}/tasks`, b),
  task: (id) => request("GET", `/api/tasks/${id}`),
  updateTask: (id, b) => request("PATCH", `/api/tasks/${id}`, b),
  archiveTask: (id, archived) => request("PATCH", `/api/tasks/${id}/archive`, { archived }),
  deleteTask: (id) => request("DELETE", `/api/tasks/${id}`),
  setTaskStatus: (id, status) => request("PATCH", `/api/tasks/${id}/status`, { status }),
  taskBoard: (id) => request("GET", `/api/tasks/${id}/board`),
  taskActivity: (id, limit = 120) => request("GET", `/api/tasks/${id}/activity${qs({ limit })}`),
  terminalSessions: (eid) => request("GET", `/api/tasks/${eid}/terminal-sessions`),
  deleteTerminalSession: (id) => request("DELETE", `/api/terminal-sessions/${id}`),
  overview: (keys = []) => request("GET", `/api/overview${keys.length ? `?${new URLSearchParams(keys.map((key) => ["live", key]))}` : ""}`),
  usage: () => request("GET", "/api/usage"),
  modelCatalog: () => request("GET", "/api/model-catalog"),
  modeSettings: (cli) => request("GET", `/api/mode-settings${qs({ cli })}`),
  setModeSetting: (mode, b, cli) => request("PUT", `/api/mode-settings/${mode}${qs({ cli })}`, b),
  routing: () => request("GET", "/api/routing"),
  setRouting: (b) => request("PUT", "/api/routing", b),
  preparePipeline: (taskId) => request("POST", `/api/tasks/${taskId}/pipeline/prepare`),
  indexProjectRepo: (projectId) => request("POST", `/api/knowledge/projects/${projectId}/index-repo`),
  taskLearnings: (taskId) => request("GET", `/api/tasks/${taskId}/learnings`),
  applyLearning: (taskId, b) => request("POST", `/api/tasks/${taskId}/learnings/apply`, b),
  taskContext: (id) => request("GET", `/api/tasks/${id}/context`),
  // subtasks
  createSubtask: (eid, b) => request("POST", `/api/tasks/${eid}/subtasks`, b),
  subtask: (id) => request("GET", `/api/subtasks/${id}`),
  updateSubtask: (id, b) => request("PATCH", `/api/subtasks/${id}`, b),
  deleteSubtask: (id) => request("DELETE", `/api/subtasks/${id}`),
  setStatus: (id, status, reason) => request("PATCH", `/api/subtasks/${id}/status`, { status, reason }),
  approve: (id) => request("POST", `/api/subtasks/${id}/approve`),
  requestChanges: (id, content) => request("POST", `/api/subtasks/${id}/request-changes`, { content }),
  reviewComment: (id, anchor, content) => request("POST", `/api/subtasks/${id}/review-comments`, { anchor, content }),
  addNote: (id, content) => request("POST", `/api/subtasks/${id}/notes`, { content, author: "human" }),
  // task documents
  journal: (eid) => request("GET", `/api/tasks/${eid}/journal`),
  addJournal: (eid, kind, content) => request("POST", `/api/tasks/${eid}/journal`, { kind, content, author: "human" }),
  editJournal: (eid, id, patch) => request("PATCH", `/api/tasks/${eid}/journal/${id}`, patch),
  deleteJournal: (eid, id) => request("DELETE", `/api/tasks/${eid}/journal/${id}`),
  docs: (eid) => request("GET", `/api/tasks/${eid}/docs`),
  doc: (eid, name) => request("GET", `/api/tasks/${eid}/docs/${name}`),
  writeDoc: (eid, name, content) => request("PUT", `/api/tasks/${eid}/docs/${name}`, { content, author: "human" }),
  deleteDoc: (eid, name) => request("DELETE", `/api/tasks/${eid}/docs/${name}`),
  // git / verification (per task, per repo)
  workspace: (eid) => request("GET", `/api/tasks/${eid}/workspace`),
  startBranches: (eid) => request("POST", `/api/tasks/${eid}/branch`),
  taskOverlaps: (eid) => request("GET", `/api/tasks/${eid}/overlaps`),
  cleanupWorktrees: (eid, force = false) => request("DELETE", `/api/tasks/${eid}/worktrees${force ? "?force=true" : ""}`),
  projectWorktrees: (pid) => request("GET", `/api/projects/${pid}/worktrees`),
  pruneProjectWorktrees: (pid, allClean = false) => request("POST", `/api/projects/${pid}/worktrees/prune${allClean ? "?all_clean=true" : ""}`),
  commit: (eid, repoId, message) => request("POST", `/api/tasks/${eid}/repos/${repoId}/commit`, { message }),
  diff: (eid) => request("GET", `/api/tasks/${eid}/diff`),
  quality: (id) => request("GET", `/api/tasks/${id}/quality?include_review=true`),
  checkpoints: (id) => request("GET", `/api/tasks/${id}/checkpoints`),
  checkpoint: (id, body) => request("POST", `/api/tasks/${id}/checkpoints`, body),
  compareCheckpoint: (id, key, other) => request("GET", `/api/tasks/${id}/checkpoints/${key}/compare${qs({ other })}`),
  restoreCheckpoint: (id, key, preview) => request("POST", `/api/tasks/${id}/checkpoints/${key}/restore`, { preview, confirm: true }),
  aiReview: (id) => request("GET", `/api/tasks/${id}/ai-review`),
  decideFinding: (id, index, report_id, action) => request("POST", `/api/tasks/${id}/ai-review/findings/${index}`, { report_id, action }),
  verify: (eid) => request("POST", `/api/tasks/${eid}/verify`),
  commands: (pid, taskId) => request("GET", `/api/projects/${pid}/commands${qs({ task_id: taskId })}`),
  // context
  // knowledge
  knowledgeStatus: () => request("GET", "/api/knowledge/status"),
  knowledgeReindex: () => request("POST", "/api/knowledge/reindex"),
  systemStatus: () => request("GET", "/api/backup/system-status"),
  importBackup: async (file, mode) => {
    const res = await fetch(`/api/backup/import?mode=${mode}`, { method: "POST", headers: { "Content-Type": "application/zip" }, body: file });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(typeof data.detail === "string" ? data.detail : res.statusText);
    return data;
  },
  knowledgeSearch: (q, projectId, opts = {}) =>
    request("GET", `/api/knowledge/search${qs({
      q,
      limit: opts.limit || 8,
      project_id: projectId || null,
      kind: opts.kind || null,
      project_only: opts.projectOnly ? "true" : null,
    })}`),
  projectRepoIndexStatus: (projectId) => request("GET", `/api/knowledge/projects/${projectId}/repo-status`),
  repoDoc: (projectId, repoName, filePath) =>
    request("GET", `/api/knowledge/repo-doc${qs({ project_id: projectId, repo_name: repoName, file_path: filePath })}`),
  guides: (projectId) => request("GET", `/api/knowledge/guides${projectId ? `?project_id=${projectId}` : ""}`),
  guide: (id) => request("GET", `/api/knowledge/guides/${id}`),
  createGuide: (b) => request("POST", "/api/knowledge/guides", b),
  updateGuide: (id, b) => request("PUT", `/api/knowledge/guides/${id}`, b),
  deleteGuide: (id) => request("DELETE", `/api/knowledge/guides/${id}`),
  // reminders (todo)
  reminders: () => request("GET", "/api/reminders"),
  createReminder: (b) => request("POST", "/api/reminders", b),
  updateReminder: (id, b) => request("PUT", `/api/reminders/${id}`, b),
  doneReminder: (id, value = true) => request("POST", `/api/reminders/${id}/done?value=${value}`),
  snoozeReminder: (id, minutes) => request("POST", `/api/reminders/${id}/snooze?minutes=${minutes}`),
  deleteReminder: (id) => request("DELETE", `/api/reminders/${id}`),
  // templates
  templates: (kind) => request("GET", `/api/templates${qs({ kind })}`),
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
  taskSkills: (id) => request("GET", `/api/tasks/${id}/skills`),
  setTaskSkills: (id, skill_ids) => request("PUT", `/api/tasks/${id}/skills`, { skill_ids }),
  subtaskSkills: (id) => request("GET", `/api/subtasks/${id}/skills`),
  setSubtaskSkills: (id, skill_ids) => request("PUT", `/api/subtasks/${id}/skills`, { skill_ids }),
  globalContext: () => request("GET", "/api/context"),
  saveGlobalContext: (content) => request("PUT", "/api/context", { content }),
  projectContext: (id) => request("GET", `/api/projects/${id}/context`),
  saveProjectContext: (id, content) => request("PUT", `/api/projects/${id}/context`, { content }),
  taskAgentConfigs: (cli) => request("GET", `/api/task-agent-configs${cli ? `?cli=${encodeURIComponent(cli)}` : ""}`),
  taskAgentConfig: (id, cli) => request("GET", `/api/tasks/${id}/agent-config${cli ? `?cli=${encodeURIComponent(cli)}` : ""}`),
  setTaskAgentConfig: (id, b) => request("PUT", `/api/tasks/${id}/agent-config`, b),
  autopilotActive: () => request("GET", "/api/autopilot/active"),
  autopilot: (id, cli) => request("GET", `/api/tasks/${id}/autopilot${cli ? `?cli=${encodeURIComponent(cli)}` : ""}`),
  startAutopilot: (id, b) => request("POST", `/api/tasks/${id}/autopilot/start`, b),
  pauseAutopilot: (id) => request("POST", `/api/tasks/${id}/autopilot/pause`),
  resumeAutopilot: (id) => request("POST", `/api/tasks/${id}/autopilot/resume`),
  stopAutopilot: (id) => request("POST", `/api/tasks/${id}/autopilot/stop`),
  answerAutopilot: (id, b) => request("POST", `/api/tasks/${id}/autopilot/answer`, b),
};

const EVENT_TYPES = [
  "repo.changed",
  "project.created", "project.updated", "project.deleted",
  "task.created", "task.updated", "task.deleted", "task.journal_changed",
  "subtask.created", "subtask.updated", "subtask.deleted", "subtask.status_changed", "subtask.note_added",
  "context.updated", "skill.changed", "doc.changed", "workspace.updated", "board.updated",
];

// Subscribes to the SSE stream; EventSource reconnects automatically.
export function subscribeEvents(onEvent) {
  const es = new EventSource("/api/events");
  EVENT_TYPES.forEach((t) => es.addEventListener(t, (e) => onEvent(JSON.parse(e.data))));
  return () => es.close();
}
