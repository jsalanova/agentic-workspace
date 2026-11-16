// Agent session modes. Each mode's prompt and permissions live in host/prompts and the bridge.
export const MODES = [
  { id: "executor", icon: "⚙️", label: "Executor", hint: "Implements the subtasks (TDD, commits, review)" },
  { id: "planner", icon: "🧭", label: "Planner", hint: "From an idea to proposal, spec, design and subtasks" },
  { id: "reviewer", icon: "🔍", label: "Reviewer", hint: "Code review of the branch; creates subtasks from the findings" },
  { id: "researcher", icon: "📚", label: "Researcher", hint: "Explores the code and saves conclusions in a document" },
  { id: "initiative", icon: "🗺️", label: "Initiative writer", hint: "Drafts the initiative overview for you to approve", hidden: true },
];

export const modeOf = (id) => MODES.find((m) => m.id === id) || MODES[0];
