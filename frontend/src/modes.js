// Modos de sesión del agente. El prompt y los permisos de cada uno viven en host/prompts y el bridge.
export const MODES = [
  { id: "executor", icon: "⚙️", label: "Ejecutor", hint: "Implementa las tareas (TDD, commits, revisión)" },
  { id: "planner", icon: "🧭", label: "Planificador", hint: "De una idea a proposal, spec, design y tareas" },
  { id: "reviewer", icon: "🔍", label: "Revisor", hint: "Code review de la rama; crea tareas con los hallazgos" },
  { id: "researcher", icon: "📚", label: "Investigador", hint: "Explora el código y guarda conclusiones en un documento" },
];

export const modeOf = (id) => MODES.find((m) => m.id === id) || MODES[0];
