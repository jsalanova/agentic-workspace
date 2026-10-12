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
  projectBoard: (id) => request("GET", `/api/projects/${id}/board`),
  // epics
  createEpic: (pid, b) => request("POST", `/api/projects/${pid}/epics`, b),
  epic: (id) => request("GET", `/api/epics/${id}`),
  updateEpic: (id, b) => request("PATCH", `/api/epics/${id}`, b),
  deleteEpic: (id) => request("DELETE", `/api/epics/${id}`),
  setEpicStatus: (id, status) => request("PATCH", `/api/epics/${id}/status`, { status }),
  epicBoard: (id) => request("GET", `/api/epics/${id}/board`),
  epicContext: (id) => request("GET", `/api/epics/${id}/context`),
  // tasks
  createTask: (eid, b) => request("POST", `/api/epics/${eid}/tasks`, b),
  task: (id) => request("GET", `/api/tasks/${id}`),
  updateTask: (id, b) => request("PATCH", `/api/tasks/${id}`, b),
  deleteTask: (id) => request("DELETE", `/api/tasks/${id}`),
  setStatus: (id, status, reason) => request("PATCH", `/api/tasks/${id}/status`, { status, reason }),
  approve: (id) => request("POST", `/api/tasks/${id}/approve`),
  addNote: (id, content) => request("POST", `/api/tasks/${id}/notes`, { content, author: "human" }),
  // git / verification (per epic, per repo)
  workspace: (eid) => request("GET", `/api/epics/${eid}/workspace`),
  startBranches: (eid) => request("POST", `/api/epics/${eid}/branch`),
  commit: (eid, repoId, message) => request("POST", `/api/epics/${eid}/repos/${repoId}/commit`, { message }),
  diff: (eid) => request("GET", `/api/epics/${eid}/diff`),
  verify: (eid) => request("POST", `/api/epics/${eid}/verify`),
  commands: (pid, epicId) => request("GET", `/api/projects/${pid}/commands${qs({ epic_id: epicId })}`),
  // context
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
  "context.updated", "workspace.updated",
];

// Subscribes to the SSE stream; EventSource reconnects automatically.
export function subscribeEvents(onEvent) {
  const es = new EventSource("/api/events");
  EVENT_TYPES.forEach((t) => es.addEventListener(t, (e) => onEvent(JSON.parse(e.data))));
  return () => es.close();
}
