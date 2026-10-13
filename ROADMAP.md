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

### 2. Sesiones de terminal persistentes
Hoy recargar la página mata las terminales.

- Usar `tmux` o un buffer de salida en el bridge para poder reconectar sin perder el trabajo del agente.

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
Hacer el 1 y, justo después, el 2: sin persistencia es fácil perder una sesión larga del agente.
