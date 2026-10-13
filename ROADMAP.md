# Roadmap

Estado: repos → proyectos → épicas → tareas, kanban, git/verificación, UI con animaciones y dock de terminales (xterm.js + bridge en el host), biblioteca de skills, documentos de épica y modos de sesión **hecho**.

## Próximos pasos (por prioridad)

### 1. El agente trabaja el kanban de verdad — *primera versión hecha*
Hecho: CLI `host/aw` (context, board, next, show, start, review, block, todo, add, note, status, branch, verify, commit, diff), limitado a la épica de la sesión y sin `done`. El bridge lo pone en el PATH y el prompt inicial obliga a usarlo. Copilot arranca con `aw` pre-aprobado y `git push` denegado.
Pendiente: probarlo de punta a punta con una tarea real.

- Hecho: skills (biblioteca, asignación por proyecto/épica/tarea, `aw skill`), skills `aw-*` (proposal, spec, design, tasks, apply, tdd), documentos de épica (`aw doc`), `aw edit`.
- Hecho: modos de sesión (Ejecutor, Planificador, Revisor, Investigador) con prompts en `host/prompts/` y permisos por modo.
- Pendiente (paso 4): botón «Aplicar skill» que escribe el prompt en la terminal activa.
- Pendiente: sesiones a nivel de proyecto (sin épica) y `aw epic create`, para crear una épica a partir de una investigación.
- Pendiente: probar los modos y las skills `aw-*` con un agente real; borrar las skills originales `openspec-plus-*`.

### 2. Sesiones de terminal persistentes — *hecho*
Cada terminal corre en un servidor tmux propio (`tmux -L aw-workspace`, sin config de usuario), aislado de tu tmux de diario. Recargar la página reconecta; cerrar la pestaña, «Detener» o «Matar todas» matan la sesión. Pendiente: probarlo con un agente real.

### 3. Seguridad
- Lista de comandos permitidos.
- Confirmación en operaciones destructivas.
- Token de autenticación para el bridge.

### 4. Base de conocimiento (RAG)
- Por proyecto o repo.

### 5. Pulido
- Mostrar proyectos archivados en la UI (la API ya lo soporta).
- Mejor descubrimiento de carpetas de monorepo.

## Recomendación
Siguiente: sesiones a nivel de proyecto (`aw epic create`), luego seguridad.
