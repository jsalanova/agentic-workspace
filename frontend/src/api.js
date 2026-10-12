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

export const api = {
  projects: () => request("GET", "/api/projects"),
  project: (id) => request("GET", `/api/projects/${id}`),
  createProject: (b) => request("POST", "/api/projects", b),
  updateProject: (id, b) => request("PATCH", `/api/projects/${id}`, b),
  deleteProject: (id) => request("DELETE", `/api/projects/${id}`),
  board: (id) => request("GET", `/api/projects/${id}/board`),
  createTask: (pid, b) => request("POST", `/api/projects/${pid}/tasks`, b),
  task: (id) => request("GET", `/api/tasks/${id}`),
  updateTask: (id, b) => request("PATCH", `/api/tasks/${id}`, b),
  deleteTask: (id) => request("DELETE", `/api/tasks/${id}`),
  setStatus: (id, status, reason) => request("PATCH", `/api/tasks/${id}/status`, { status, reason }),
  approve: (id) => request("POST", `/api/tasks/${id}/approve`),
  addNote: (id, content) => request("POST", `/api/tasks/${id}/notes`, { content, author: "human" }),
  workspace: (pid) => request("GET", `/api/projects/${pid}/workspace`),
  saveWorkspace: (pid, b) => request("PUT", `/api/projects/${pid}/workspace`, b),
  branch: (id) => request("POST", `/api/tasks/${id}/branch`),
  commit: (id, message) => request("POST", `/api/tasks/${id}/commit`, { message }),
  diff: (id) => request("GET", `/api/tasks/${id}/diff`),
  verify: (id) => request("POST", `/api/tasks/${id}/verify`),
  commands: (pid, taskId) => request("GET", `/api/projects/${pid}/commands${taskId ? `?task_id=${taskId}` : ""}`),
  globalContext: () => request("GET", "/api/context"),
  saveGlobalContext: (content) => request("PUT", "/api/context", { content }),
  projectContext: (id) => request("GET", `/api/projects/${id}/context`),
  saveProjectContext: (id, content) => request("PUT", `/api/projects/${id}/context`, { content }),
};

const EVENT_TYPES = [
  "project.created", "project.updated", "project.deleted",
  "task.created", "task.updated", "task.deleted", "task.status_changed", "task.note_added",
  "context.updated", "workspace.updated",
];

// Subscribes to the SSE stream; EventSource reconnects automatically.
export function subscribeEvents(onEvent) {
  const es = new EventSource("/api/events");
  EVENT_TYPES.forEach((t) => es.addEventListener(t, (e) => onEvent(JSON.parse(e.data))));
  return () => es.close();
}
