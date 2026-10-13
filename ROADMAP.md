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

### 3. Seguridad — *primera pasada hecha*
Hecho: la API solo escucha en `127.0.0.1` y rechaza `Host`/`Origin` ajenos (anti DNS-rebinding y peticiones de otras webs); el bridge exige `Host` local y `Origin` del workspace; el modo ejecutor deniega `git push/reset --hard/clean/checkout/switch`, `git branch -D`, `rm -rf` y `sudo`; todos los modos deniegan `curl`/`wget`/`nc`; el agente recibe el entorno sin variables que parezcan secretos (salvo las credenciales de Copilot/Claude).
Pendiente: confirmación en operaciones destructivas desde la UI, y revisar quién puede fijar `verify_command` (se ejecuta con shell).

### 4. Base de conocimiento (RAG)
- Por proyecto o repo.

### 5. Pulido
- Mostrar proyectos archivados en la UI (la API ya lo soporta).
- Mejor descubrimiento de carpetas de monorepo.

## Recomendación
Siguiente: sesiones a nivel de proyecto (`aw epic create`), luego seguridad.
