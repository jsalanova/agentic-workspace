# Roadmap

Estado: repos → proyectos → épicas → tareas, kanban, git/verificación, UI con animaciones y dock de terminales (xterm.js + bridge en el host) **hecho**.

## Próximos pasos (por prioridad)

### 1. El agente trabaja el kanban de verdad — *primera versión hecha*
Hecho: CLI `host/aw` (context, board, next, show, start, review, block, todo, add, note, status, branch, verify, commit, diff), limitado a la épica de la sesión y sin `done`. El bridge lo pone en el PATH y el prompt inicial obliga a usarlo. Copilot arranca con `aw` pre-aprobado y `git push` denegado.
Pendiente: probarlo de punta a punta con una tarea real, y skills/plantillas por fase.

- Skills / plantillas de prompt por fase: planificar, implementar, verificar, revisar.
- Forma segura y simple de mover tareas, comentar y reportar bloqueos, con permisos acotados en lugar de `curl` suelto.
- Resultado esperado: abrir una épica, lanzar Copilot y que trabaje las tareas listas siguiendo el flujo de ingeniero (plan → ejecutar → verificar → revisar).
- **Decisión pendiente:** `curl` contra la API (simple) o un pequeño script/CLI (`aw task start 3`) más fácil de permitir y más seguro.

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
