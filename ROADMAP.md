# Roadmap

> **Nota de nombres:** el código y la UI usan ahora **Tarea** (antes «épica») y **Subtarea** (antes «tarea»). Este documento conserva el vocabulario antiguo como histórico. «Épica» se reservará para la futura planificación de iniciativas. Alias temporales: `/api/epics/*`, `WORKSPACE_EPIC_ID` y `#/project/:id/epic/:id`.

Estado: repos → proyectos → épicas → tareas, kanban, git/verificación, UI con animaciones, dock de terminales persistentes (tmux aislado), skills (incluidas las `aw-*`), documentos de épica (con «crear épica desde documento»), modos de sesión, «Aplicar skill» y una primera pasada de seguridad y la base de conocimiento RAG (Qdrant + fastembed, `aw search`, vista «Conocimiento») **hecho**.

## Próxima mejora: Git Worktrees (pendiente)

**Objetivo:** ejecutar varios Executors en tareas distintas del mismo repositorio sin mezclar cambios locales ni cambiar la rama del directorio habitual del usuario. La unidad de aislamiento es la **tarea**: sus subtareas comparten rama y directorio.

### Flujo propuesto

1. Activar el aislamiento por proyecto. Estará desactivado por defecto y los proyectos existentes conservarán el flujo actual.
2. Antes de iniciar el Executor, crear o reutilizar un worktree por tarea y raíz Git. Si dos carpetas pertenecen al mismo monorepo, compartirán worktree. Crear el checkpoint automático **en ese directorio**, antes de que el agente edite archivos.
3. Abrir el Executor y el Reviewer en los directorios de la tarea. Usar esas mismas rutas para `aw branch`, verificaciones, Checkpoints, Code Review, AI Review y Quality Gates. Si el worktree no está disponible, avisar y detener el arranque en vez de usar el directorio principal.
4. Mostrar en Agents y Git la rama, el directorio y los cambios pendientes. Avisar si varias tareas modifican los mismos archivos: el solapamiento no implica necesariamente un conflicto de integración.
5. Al finalizar, ofrecer una limpieza explícita. No retirar un worktree con sesiones activas, cambios locales, archivos nuevos o trabajo sin integrar. No borrar ramas ni fusionar cambios automáticamente.

### Primer paso técnico y validación

Resolver primero cómo compartir las rutas y los metadatos Git entre el backend en Docker (`/repos`) y el puente en macOS (`WORKSPACE_REPOS_HOST`). Comprobar que Git reconoce el mismo worktree desde ambos entornos, también al reabrir sesiones. Decidir cómo tratar una rama que ya está abierta en otro directorio sin forzar su reutilización.

**Criterio de aceptación:** abrir dos tareas en paralelo, editar el mismo archivo en ambas y comprobar que cada diff, verificación y checkpoint refleja únicamente su tarea. Restaurar una sin alterar la otra ni el directorio original. Confirmar que la limpieza rechaza trabajo pendiente y que el modo sin aislamiento sigue funcionando.

**Después:** Agent Orchestration (Planner → Executor → Reviewer), manteniendo la aprobación humana. La orquestación y la creación automática de PR quedan fuera de esta primera fase.

## En curso

Hecho (sin commit): lector markdown de docs, "Plan tasks from this document", pestaña Notes (diario de la épica, visible en `aw context`) filtro de texto en los kanbans y archivado de épicas (ocultas del tablero; botón "📦 Archived" para verlas y "Unarchive" en la épica).

Hecho (con commit): rediseño de UI (home con progreso y «Continue», sidebar con secciones, páginas de proyecto y épica con cabecera/progreso/editor markdown, Skills y Knowledge con rejilla y guías agrupadas, modal de skill con lector/editor), CLS controlado con skeletons y cuota del plan en vivo desde los logs de Copilot.

Ahora: validación end-to-end con un agente real (ver TODO). Probado: creación de tareas y ejecución OK; falta probar el Reviewer.

Hecho (sin commit): plantillas de épica (Library → Templates, tabla `epic_templates`, ejemplo «Jira ticket» sembrado) y «Plan with agent» en New epic: crea la épica con la idea, guarda la plantilla como documento `template` y abre un Planner (focus `template`) que la rellena con el usuario, escribe `spec`, actualiza la descripción (`aw describe`) y sigue con proposal → design → tareas. Pendiente: validarlo con un agente real, plantilla por defecto por proyecto, export a Jira y backup de plantillas.

Ideas de futuro: ver «Backlog de ideas» al final.

## TODO (pendiente, sin orden estricto)

### Validación
- Probar de punta a punta con una tarea real: Planificador → tareas → Ejecutor → Revisor, los denies de Copilot por modo, el entorno filtrado, las skills `aw-*` y las sesiones tmux.

### RAG en el flujo del agente
- Hecho: `aw skill <nombre>` añade siempre un recordatorio de `aw search` al final (cubre `solid` y cualquier skill importada sin editarla); `aw-apply` y `aw-tdd` (ejecución) lo piden antes de decidir estructura; `aw-design` y `aw-spec` piden consultar `aw search` (y justificar los patrones elegidos) y los 4 prompts de modo lo recomiendan, con cita en Reviewer y Researcher y `aw note` en Executor.
- Hecho: «Design check» obligatorio por tarea (¿SOLID? ¿encaja algún patrón?, con `aw search`) en `aw-tdd` (REFACTOR) y `aw-apply` (self-review y reviewer de calidad); el Executor lo anota con `aw note` y el Reviewer lo exige. Posible endurecimiento: que `aw review` avise o bloquee si falta la nota.
- Hecho: `aw kb` (cómo buscar + tabla situación→consulta + guías por categoría) y `aw guide <id>` (guía completa); `aw search` muestra el id de guía. Todos los prompts de modo añaden `host/prompts/_knowledge.md`. El Design check pasa a «diseño y calidad» con `guides consulted: …`; el Reviewer revisa el diff contra los checklists de las guías relevantes (seguridad, API, BD, fiabilidad, tests); `aw review` avisa (sin bloquear) si falta la nota. Skills `aw-proposal`, `aw-spec`, `aw-design`, `aw-tasks`, `aw-apply`, `aw-tdd` con sección «Knowledge base» (en la BD).
- Pendiente: comprobar con un agente real que lo usa y que las guías le sirven; decidir qué más indexar (ADRs, convenciones del equipo, código, referencias de `solid`).
- Opcional: sugerir resultados en `aw context`/`aw next`. Evitar duplicar contenido: la skill dice cuándo y por qué usar un patrón (`solid/references/design-patterns.md`), el RAG da el detalle.

### Biblioteca de guías de ingeniería (knowledge, en inglés)
- Objetivo: completar los patrones de diseño (ya importados) con guías cortas y accionables que el agente consulta con `aw search`. Cada guía: cuándo aplicarla, reglas, errores típicos y preguntas de checklist. Pocas y concisas: lo largo y genérico ensucia la búsqueda.
- Plantilla común (hecha en las guías de ingeniería; los 23 patrones conservan la de su fuente): título `Categoría: Tema`, y secciones `## Summary`, `## When to use`, `## When NOT to use`, cuerpo (reglas o pasos), `## Example` (mal/bien, si el código ayuda), `## Pitfalls`, `## Agent checklist`, `## Related` y `## Source`. Cada sección nombra el tema en su primera frase. El RAG parte por encabezados y ahora incrusta `título — encabezado` con cada fragmento, así que los fragmentos sueltos conservan su contexto.
- Hecho: guías de principios traducidas y reescritas desde el repo MIT DevCaress/guia-entrevistas-de-programacion (DRY, KISS, YAGNI, Ley de Demeter, GRASP). El resto de ese repo son listas de enlaces de entrevistas y no se importa.
- Primera tanda (texto propio, resúmenes de ideas, sin copiar libros): Testing (pirámide, test doubles, buenos tests, flaky/test smells, TDD y legacy), Refactoring (principios y catálogo), Code smells, Clean Code (nombres, funciones, errores, comentarios) y Clean Architecture (regla de dependencia, hexagonal, principios de componentes).
- Hecho: las 71 guías globales siguen la plantilla (Summary, When to use, When NOT to use, cuerpo, Pitfalls, Agent checklist, Related, Source); los 23 patrones se reestructuraron conservando contenido y atribución CC BY 4.0. Añadidas: Seguridad (6), API design (2), Reliability, Concurrency, Database, Observability, Git, Code Review, SOLID y Algorithmic Complexity; más 7 de estructuras de datos y 4 de algoritmos (búsqueda/orden, grafos, recursión/DP, ventanas).
- Hecho: RAG con `Qwen3-Embedding-0.6B-Q` (multilingüe) + BM25 ponderado 0,9/0,1; benchmark en `backend/tests/rag_eval.py` (EN top-1 84%, ES 92%, antes 66% y 12%). Descartados tras medirlos: Qwen3-Embedding-8B y Qwen3-VL-2B (sin mejora y mucho más lentos) y el reranker bge-reranker-v2-m3 (empeora el top-1). Reindexar tarda ~8 min en CPU.
- Siguientes: guías específicas del equipo (convenciones, ADRs), más temas según se necesiten (accesibilidad, i18n, frontend/React, Docker).
- Lo más valioso: guías propias del equipo (convenciones de los repos, ADRs, errores pasados), que ningún libro aporta. Indexar los ADRs/convenciones existentes.
- Validar con el agente real que las guías cambian sus decisiones; podar las que no aparezcan en búsquedas útiles.

### Import/export de skills y knowledge — hecho
- Solo skills y guías globales; repos, proyectos, épicas y guías de proyecto quedan fuera (dependen de rutas e ids locales). Las guías y skills viven solo en la BD, no en git: la copia de seguridad es este export.
- Formato `.zip`: `skills/<nombre>/SKILL.md` (+ referencias) y `guides/<id>-<slug>.md` con `title:` en el frontmatter.
- API `GET /api/backup/export` y `POST /api/backup/import?mode=overwrite|skip` (zip como cuerpo). Las skills casan por nombre y las guías por título; el modo `skip` conserva lo existente y `overwrite` actualiza (las guías idénticas se saltan). Las guías cambiadas se reindexan en segundo plano.
- UI: sección «Tools» del menú lateral (`#/tools`) con «Export .zip» / «Import .zip», modo (sobrescribir o conservar) e informe del resultado. CLI: `host/backup.sh export [dir] [--keep N]` (dir por defecto `$AW_BACKUP_DIR` o `~/aw-backups`; apúntalo a Google Drive) y `host/backup.sh import <zip> [--skip]`.

### Seguridad
- Revisar el contenedor: si corre como root y si el monorepo puede montarse de solo lectura salvo para git.
- Decidir quién puede fijar `verify_command` (se ejecuta con shell).
- Confirmación en operaciones destructivas desde la UI.
- Hecho en la primera pasada: API solo en `127.0.0.1` con guardas de `Host`/`Origin`; bridge con `Host` local y `Origin` obligatorio; denies del ejecutor (`git push/reset --hard/clean/checkout/switch`, `git branch -D`, `rm -rf`, `sudo`); `curl`/`wget`/`nc` denegados en todos los modos; entorno del agente sin variables que parezcan secretos (salvo credenciales de Copilot/Claude).

### Pulido
- Mostrar proyectos archivados en la UI (la API ya lo soporta).
- Mejor descubrimiento de carpetas de monorepo.
- Hecho: `host/launchagent.sh install|uninstall|restart|status|logs` arranca el bridge al iniciar sesión y lo reinicia si muere (mientras esté instalado, usar `restart` en vez de `run.sh`).
- Hecho: avisos en terminales minimizadas (🔔 en la pestaña, punto pulsante si trabaja, badge en el botón y prefijo en el título); heurística por silencio de 4 s, no distingue "terminó" de "pide input".
- Hecho: diálogos propios (`Dialog.jsx`) en lugar de `alert/confirm/prompt`.
- Hecho: tamaño de letra de las terminales (A−/A+, persistido en `termFont`).
- Hecho: historial de sesiones por epic (pestaña Sessions, tabla `terminal_sessions`) y reabrir sesiones terminadas con el id de conversación del CLI (`--session-id` en Copilot, `--resume` en Claude); botón Continue en la terminal. Pendiente: vincular sesiones a una tarea concreta.
- Hecho: rama git configurable por epic (`branch_name`).
- Hecho: modelo/esfuerzo/créditos máximos por sesión y valores por defecto por modo (Tools → Agent modes). La lista de modelos se sincroniza bajo demanda leyendo `/model` de Copilot (botón Sync; frágil si cambia la TUI). Claude usa alias (opus, sonnet, haiku): no está instalado aquí. Hecho: uso por cuenta de GitHub (la activa en `/user`) en Tools → Usage by account: créditos (AIC), requests y tokens por sesión, leídos del `events.jsonl` de Copilot. Cuota del plan (usados/límite AIC) leída de `/usage` para la cuenta activa. Las cuentas se autodetectan (`/user list`); el botón "Read all accounts" cambia brevemente de cuenta en el CLI para leer la cuota de cada una y vuelve a la original. Pendiente: el uso de Claude.
- Pendiente: mostrar los documentos de la épica (proposal/spec/design) en el drawer de tareas y que `aw-tasks` cite REQ/escenarios.

## Backlog de ideas (análisis de producto, por valor)

### 1. Cerrar el bucle del agente
- Validación end-to-end: Planner → Executor → Reviewer (en curso; falta el Reviewer). Medir qué falla antes de añadir más.
- Vincular sesión de terminal ↔ tarea, con coste (AIC) por tarea y por épica.
- Quality gate visible en el drawer de tarea: resultado de `aw verify`, notas de «Design check», guías consultadas; opcionalmente bloquear `aw review` si falta la nota.
- Documentos de épica (proposal/spec/design) en el drawer y `aw-tasks` citando REQ/escenarios.
- Trazabilidad requisito → tarea → commit → test.
- Review en la UI: diff por tarea, comentarios, Approve / Request changes que devuelvan feedback al agente.

### 2. Workflow y Kanban
- Dependencias entre tareas (grafo, bloqueos, cola «ready»).
- Filtros por prioridad/asignado, DONE colapsado por defecto, vista lista/tabla, WIP limits.
- Plantillas de épica (feature, bugfix, refactor, spike) con tareas y skills predefinidas.
- Métricas: tiempo por columna, lead time, tasa de rechazo en review, burndown.
- Ejecución en paralelo por tarea: ver [Git Worktrees](#próxima-mejora-git-worktrees-pendiente).

### 3. Git y entrega
- PR automática con `gh` desde la épica (descripción a partir de proposal y notas).
- Pestaña Git mejorada (diff, log, estado); estado de CI y reacción a fallos; changelog por épica.

### 4. Conocimiento (RAG)
- Indexar ADRs, convenciones de los repos y código (símbolos, README).
- Retro por épica que proponga guías nuevas (con aprobación humana).
- Analítica de uso de guías para podar; vista previa lateral y `MarkdownEditor` en el modal de guías.
- Versionado de skills y guías (diff e historial); más temas (accesibilidad, i18n, React, Docker).

### 5. Plataforma y UX
- `⌘K` búsqueda y comandos globales; breadcrumb y deep links en Epic › Task.
- Notificaciones del sistema (terminó vs pide input); feed de actividad por proyecto.
- Atajos de teclado y accesibilidad; tema claro (Rosé Pine Dawn); componentes de React Bits.

### 6. Multi-agente y uso
- Uso y modelos de Claude; alertas de AIC al 80 % y topes por proyecto/épica/sesión.
- Reasignar sesiones `unknown` al usuario actual; comparar agentes/modelos sobre la misma tarea.

### 7. Seguridad y operaciones
- Contenedor sin root, monorepo de solo lectura salvo git, restringir `verify_command`, confirmaciones destructivas.
- Audit log de comandos y denies del agente; backups programados.
- Tests E2E (Playwright) y job de CLS/regresión visual.

Orden recomendado para la ejecución en paralelo: primero Git Worktrees; después, Agent Orchestration. La PR automática es una mejora independiente.

### Visión de UI para agentes — hecho
- `aw shot <url>` (puppeteer-core + Chrome del Mac, solo URLs locales; viewport, `--full`, `--dark`, `--selector`) guarda un PNG en `host/.ui-shots/<tarea>/` (gitignored) y el agente lo abre por ruta; el bridge añade ese directorio con `--add-dir` en Executor y Reviewer.
- `aw ui-check <carpeta|url>` envuelve `impeccable detect` (62 reglas deterministas, sin LLM, telemetría desactivada); en URLs con polling puede dar timeout: escanear la carpeta fuente. `aw doctor-ui` comprueba node, Chrome y dependencias. Dependencias en `host/ui` (`npm install`).
- Skills en la BD: `aw-ui-review` (bucle antes/después, máx. 3 iteraciones, nota con `aw note`) e `impeccable` (importada de `plugin/skills/impeccable`, Apache-2.0). No usar su modo `live` ni `impeccable install/update`.

### Code review con revisores «goldfish» — hecho
- Patrón tomado de google/elephant-goldfish-model (Apache-2.0; ese repo revisa documentos de diseño, no diffs): skill `aw-code-review-goldfish` (en la BD) con revisores de contexto limpio por lente (correctness, security, tests, spec, design; máx. 5, una instancia cada uno), síntesis con severidad (Blocker/Major/Nit), evidencia `file:line` obligatoria, verificación del Elephant antes de reportar, tope de 10 hallazgos e informe vía `aw doc write review-<tema>`.
- Cada subagente gasta créditos. Pendiente: probarla con una tarea real y ajustar lentes según el output.

### Repos sin tocar docker-compose — hecho
- `docker-compose.yml` monta `${WORKSPACE_REPOS_HOST}` (en `.env`, ver `.env.example`) en `/repos`; el bridge traduce rutas con esa variable. Los repos se añaden desde `#/repos` (Discover/ruta/clone). Las rutas registradas antes se migraron (`/repos/<alias>` → `/repos/<carpeta>/...`); tras cambiar `.env`, `docker compose up -d` y `host/launchagent.sh restart`.
- Siguiente fase posible: que git y `aw verify` corran en el host (vía bridge) y desaparezca el montaje.

### Auto-archivado de tareas Done — hecho
- `Task.done_at` se marca al pasar a DONE; al cargar el tablero de un proyecto, las tareas DONE de más de `WORKSPACE_AUTO_ARCHIVE_DONE_DAYS` (7; 0 lo desactiva) pasan a archivadas. Restaurar una tarea le da otra semana. El progreso de iniciativas sigue contando las archivadas que están DONE.
