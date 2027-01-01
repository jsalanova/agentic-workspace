# Roadmap — Agentic Workspace

> **Vocabulario:** **Project → Task → Subtask** (e **Initiative → Epic → Task** en planificación multi-proyecto). Soporte dual para **macOS y Linux** (Docker Compose para backend/UI/RAG + bridge nativo en el host con `tmux`).

---

## Estado actual (Completado)

- **Core Kanban & Contexto**: registro de repositorios locales (incl. subcarpetas de monorepo), jerarquía `Project → Task → Subtask` con dependencias acíclicas, criterios de aceptación, archivado automático de tareas `DONE` (7 días), contexto en cascada (`Global → Project → Task → Repos`), diario de tarea (`Notes`) y documentos Markdown (`proposal`, `spec`, `design`, `research-*`, `review-*`).
- **Multi-CLI & Bridge persistente**: adaptadores de CLI (`host/cli_adapters.py`) con soporte para **GitHub Copilot CLI**, **Antigravity CLI (`agy`)**, **Claude Code** y **Shell**, en sesiones `tmux` aisladas con reconexión, reanudación de conversación (`--session-id` / `--conversation` / `--resume`), ajustes por `(cli, mode)`, sincronización de catálogos de modelos y lectura de cuotas (`AccountQuota` + `CliQuota`).
- **Modos de sesión & Guardrails**: `Executor`, `Planner`, `Reviewer`, `Researcher`, `Initiative` con prompts externos (`host/prompts/*.md`), filtros de entorno (sin secretos) y denegaciones de herramientas destructivas por modo.
- **Skills & Knowledge (RAG)**: librería global de skills (incluidas `aw-*`, `solid`, `impeccable`, `aw-code-review-goldfish`, `aw-ui-review`) con workbench Master-Detail, activación por proyecto, carga diferida de referencias y backup/restore `.zip`. RAG híbrido en Qdrant (`Qwen3-Embedding-0.6B-Q` + BM25, 71 guías de ingeniería globales + guías por proyecto).
- **Calidad, Revisión y Seguridad operativa**: **Checkpoints** (snapshots de cambios locales con diff y restore seguro), **Code Review** en la UI (diff línea a línea, comentarios anclados, **AI Review** con findings convertibles en subtareas) y **Quality Gates / Definition of Done** configurables por proyecto (`Required | Warning | Disabled`).
- **Planificación y Productividad**: **Initiatives** (`Epics`, `Features`, `Document`, `Preview`, `Export`), **Templates** (`task` e `initiative`), **Todo / Reminders** con vista calendario + repeticiones proyectadas, **Inbox / Agent Center**, Command Palette (`Ctrl/⌘ K`) y temas **Rosé Pine** / **Rosé Pine Dawn** totalmente rediseñados.

---

## Hoja de ruta activa (por fases)

### Fase 0 — Paridad cross-platform (macOS + Linux) (Completada)
- [x] **Notificaciones nativas cross-platform** en `host/terminal_bridge.py`: `osascript` en macOS y `notify-send` en Linux (para recordatorios de Todo y alertas del bridge).
- [x] **`aw shot` y `aw doctor-ui` cross-platform** (`host/ui/ui_shot.js` y `host/aw`): compatibilidad ESM en Node 20+ y autodetección de Chrome/Chromium/Edge en macOS y Linux.
- [x] **Gestión de servicio unificada** (`host/service.sh`): soporta `launchd` en macOS (envolviendo `launchagent.sh`) y `systemd --user` en Linux (`install | uninstall | restart | status | logs`), y limpieza portátil de puerto en `host/run.sh`.
- [x] **Actualizaciones seguras multi-máquina y migraciones versionadas** (`host/update.sh`, `backend/app/core/migrations.py`, `UPGRADING.md`): registro `schema_migrations`, snapshots automáticos en caliente de SQLite antes de migrar, guarda contra apertura de DB más nueva, `host/update.sh` (`--check`, `status`, `rollback`) con detección de cambios en `.env.example`, rebuild inteligente y panel **Safe updates & database migrations** en `Tools → Backup & Updates`.

### Fase 1 — Nivel 1: Observabilidad, Plantillas y Timeline (Completada)
- [x] **Detección real de estado del agente en terminal (`Working / Needs input / Done`)**:
  - Clasificador de salida ANSI (`frontend/src/terminalState.js`) con tests unitarios (`node --test`), detección de prompts interactivos/confirmaciones/preguntas del agente vs. prompts inactivos o salida del proceso.
  - Los 3 estados diferenciados en `TerminalView`, `TerminalDock` (solo `Needs input` suena campana/Inbox; `Done` muestra check `✓` sin ruido) y `AgentCenter` (`Agents` / `Inbox`).
- [x] **Plantillas de tarea con skills y subtareas pre-cableadas + plantilla por defecto por proyecto**:
  - `TaskTemplate` extendido con `default_skills` y `default_subtasks`; `Project.default_template_id` editable desde `Edit project` y preseleccionado en `New task` (tanto Quick create como Plan with agent).
  - `Templates` incluidos en el backup `.zip` (`export` / `import` con tests roundtrip).
- [x] **Live Activity Feed / Timeline unificado por tarea y proyecto**:
  - Endpoints unificados (`GET /api/tasks/{id}/activity` y `GET /api/projects/{id}/activity`) combinando en orden cronológico tareas, subtareas, notas, documentos, commits, `aw verify`, checkpoints, sesiones y AI reviews.
  - Pestaña **Activity** en `TaskView` y `ProjectView` con actualización en tiempo real vía SSE, agrupación por día, deep-links y filtros por categoría y búsqueda.

### Fase 2 — Nivel 2: Diferenciadores Core (Paralelismo e Inteligencia) (Completada)
- [x] **Git Worktrees por tarea** *(base para ejecución paralela aislada)*:
  - Toggle por proyecto (*Isolated git worktrees*, off por defecto para preservar compatibilidad).
  - Un worktree por `(task, git_root)` dentro de `WORKSPACE_REPOS_HOST/.aw-worktrees/` con puntero `.git` relativo para compatibilidad nativa entre Docker (`/repos`) y host (macOS y Linux).
  - `Executor`, `Reviewer`, `Checkpoints`, `Diff`, `Code Review`, `Verify` y `terminal_bridge` operan sobre el worktree aislado; detección de solapamiento de archivos entre tareas activas (`GET /api/tasks/{id}/overlaps`); limpieza explícita segura (`DELETE /api/tasks/{id}/worktrees`) que rechaza cambios pendientes sin `force`.
- [x] **Orquestación semi-automática con aprobación humana (Pipeline Runner)** y **Multi-Agent Autopilot (opt-in)**:
  - Modo asistido `▶ Run next` intacto + nuevo modo opcional **`⚡ Autopilot`** (`autopilot_runs`, `agent_handoffs`, `aw verdict`, `aw handoffs`, orquestador persistente en `host/terminal_bridge.py` con sesiones `tmux` visibles): bucle `Executor → Verify → Reviewer` entre subtareas con toggle *Auto-approve slices* ON/OFF, límite de rondas, escalamiento interactivo al humano en `TaskView` + `Inbox` + notificación nativa del SO, y perfiles configurables **CLI + Cuenta (incl. multi-cuenta Copilot) + Modelo + Effort** tanto globales como por tarea (`⚙ Agents`).
- [x] **Multi-CLI inteligente / Routing por rol y Budget Guards**:
  - Endpoints `GET/PUT /api/routing` + tarjeta **Role routing & budget guard** en `Tools → Agent modes` (incluye preset *Cross-review* para asignar un segundo proveedor al `Reviewer`/`Planner`).
  - Alertas suaves configurables (80 % por defecto) con recomendación y cambio rápido de CLI tanto en `Tools → Usage & Quotas` como en el desplegable `▸ Terminal` (`ModeMenu`).
- [x] **Indexación real de código y ADRs propios del repo en el RAG**:
  - Nuevo indexador `repo_indexer.py` + `POST /api/knowledge/projects/{id}/index-repo` (y reindexado incremental en segundo plano tras cada `commit`): indexa `README.md`, `AGENTS.md`, `CLAUDE.md`, `ROADMAP.md`, `docs/`/`adr/` y un **Architecture & Module Map** autogenerado con rutas HTTP y símbolos exportados, visible en `Knowledge` y `aw search`.
- [x] **Learning Loop / Retrospectiva automática al cerrar una tarea**:
  - Endpoints `GET /api/tasks/{id}/learnings` y `POST /api/tasks/{id}/learnings/apply` + modal **✦ Extract learnings** en `TaskView`: analiza fallos de `verify`, comentarios de code review, findings aceptados, bloqueos y decisiones/`discarded` del diario para proponer nuevas guías en `Knowledge` o reglas en `Project context` (siempre bajo aprobación explícita humana).

### Fase 3 — Nivel 3: Operaciones, Seguridad y Benchmarks
- [ ] **Execution Runner en Host para `verify_command`** (macOS + Linux):
  - Permitir ejecutar el comando de verificación en el host vía `terminal_bridge` (con confirmación explícita/allowlist) para proyectos Node, Rust, Go, Android o Docker-in-Docker sin instalar toolchains dentro del contenedor.
- [ ] **PR & Merge Flow integrado (`gh`)**:
  - Crear PR desde la tarea generando título y descripción a partir de `proposal` + `spec` + `Notes` + subtareas `DONE`, y mostrar estado de CI checks.
- [ ] **Audit Log, Hardening y Guardrails visuales**:
  - Contenedor Docker sin `root`, registro de auditoría de comandos ejecutados y bloqueados por modo, y botón global **"Stop all agents"** en dock y `Agents`.
- [ ] **Comparativa A/B entre CLIs o modelos (Benchmark Mode)**:
  - Lanzar una misma tarea/subtarea en dos worktrees paralelos con distintos CLIs/modelos (ej. `agy` vs. `copilot`) y comparar diffs, tiempos y resultados de verificación lado a lado.
- [ ] **Validación E2E y regresión visual**:
  - Pruebas E2E completas con Playwright/Puppeteer y comprobaciones automatizadas de regresión visual y CLS.
