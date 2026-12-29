# Project Context: Local Agentic Workspace & Kanban

## 1. Visión y Propósito

**Agentic Workspace** es una aplicación web local (*API-first*) diseñada para ser co-habitada por un desarrollador humano y múltiples agentes CLI de ingeniería (**GitHub Copilot CLI**, **Antigravity CLI (`agy`)**, **Claude Code** o **Shell**), con soporte dual para **macOS y Linux**.

Su objetivo principal es eliminar la «amnesia de contexto» y aportar observabilidad y control humano real sobre el trabajo de los agentes:
- Los agentes externalizan su plan en un tablero Kanban (`Project → Task → Subtask`), leen contexto estructurado en cascada y consultan la base de conocimiento semántica (RAG).
- Cada sesión corre en una terminal persistente (`tmux`) con permisos por modo (`Executor`, `Planner`, `Reviewer`, `Researcher`), checkpoints automáticos y aprobación humana obligatoria antes de cerrar subtareas.

## 2. Arquitectura y Stack Actual

- **Backend (`backend/`)**: Python 3.12 + **FastAPI** + SQLAlchemy + **SQLite** (`/data/workspace.db` con migraciones idempotentes en `app/core/database.py`). Emite eventos en tiempo real vía **SSE** (`/api/events`).
  - Módulos independientes en `backend/app/modules/`: `kanban`, `repos`, `docs`, `skills`, `templates`, `knowledge`, `initiatives`, `reminders`, `workspace`, `backup`.
- **Base de Conocimiento / RAG (`knowledge/`)**: **Qdrant** local (contenedor sin puertos publicados) + embeddings locales **`Qwen3-Embedding-0.6B-Q`** (fastembed) + búsqueda híbrida **BM25** (0,9/0,1). Indexa guías globales (71 guías de ingeniería), guías por proyecto y documentos de tarea.
- **Frontend (`frontend/`)**: React + Vite + Motion + xterm.js, servido como SPA estática desde FastAPI (build multi-stage en `Dockerfile`). Temas **Rosé Pine** (oscuro) y **Rosé Pine Dawn** (claro).
- **Host Terminal Bridge (`host/`)**: FastAPI local en `127.0.0.1:8765` (`host/terminal_bridge.py` + `host/cli_adapters.py`) que gestiona:
  - Sesiones `tmux` aisladas (`-L aw-workspace`) con xterm.js vía WebSocket.
  - Adaptadores multi-CLI (`copilot`, `agy`, `claude`, `shell`), sincronización de catálogos de modelos y lectura de cuotas de uso.
  - CLI `host/aw` que usan los agentes dentro de las terminales para interactuar con el backend (`aw context`, `aw board`, `aw start`, `aw doc`, `aw verify`, `aw commit`, `aw review`, `aw skill`, `aw search`, `aw shot`).
  - Auto-arranque unificado en el host con `host/service.sh` (`launchd` vía `host/launchagent.sh` en **macOS** y `systemd --user` en **Linux**).
- **Despliegue (`docker-compose.yml`)**: `docker compose up -d --build`. Monta una única carpeta del host (`WORKSPACE_REPOS_HOST` en `.env`) en `/repos` (`WORKSPACE_REPOS_ROOT`). Los repositorios se registran dinámicamente desde `#/repos` (Discover, ruta o clone).

## 3. Modelo de Datos y Flujos Principales

- **Jerarquía**:
  - `Initiative → Epic → Task` (planificación estratégica multi-proyecto con documentos vivos, matriz de features, preview y export).
  - `Project → Task → Subtask` (ejecución diaria con dependencias acíclicas entre subtareas, criterios de aceptación y auto-archivado de `Task` en `DONE` tras 7 días).
- **Contexto en cascada**: `Global context → Project context → Task scope + Notes + Docs → Repositories`.
- **Ciclo de tarea**:
  1. **Planificación (`Planner`)**: redacta `proposal`, `spec`, `design` (`aw doc write`) y desglosa subtareas (`aw add --depends`).
  2. **Ejecución (`Executor`)**: crea checkpoint automático, trabaja en rama de tarea (`aw branch`), implementa con TDD (`aw-tdd`), consulta el RAG (`aw search`) y verifica (`aw verify`), commitea (`aw commit`) y envía a revisión (`aw review`).
  3. **Revisión (`Reviewer` + humano)**: revisión AI (`aw-code-review-goldfish`) con findings anclados convertibles en subtareas, diff línea a línea en la UI, **Quality Gates (Definition of Done)** y aprobación humana obligatoria (`POST /api/subtasks/{id}/approve`).

## 4. Directrices de Desarrollo

- **Soporte dual macOS + Linux**: cualquier utilidad del host (notificaciones, captura de UI, gestión de servicios, rutas de CLI) debe funcionar tanto en macOS como en Linux sin romper ninguna de las dos plataformas.
- **API-First y Modularidad**: mantener cada dominio en su módulo de `backend/app/modules/` con esquemas Pydantic claros y docstrings útiles para OpenAPI.
- **Seguridad local pragmática**: sin autenticación pesada (uso 100% local en `127.0.0.1`), pero con guardas estrictas de `Host`/`Origin`, filtrado de variables secretas hacia los agentes y denegaciones de comandos destructivos por modo.
- **Tests**: ejecutar la suite completa dentro del contenedor con `docker compose exec -T workspace sh -c 'cd /repos/Engineer/backend && pytest -q'`.

## 5. Próximos Hitos

Consultar [ROADMAP.md](ROADMAP.md) para el detalle completo por fases:
- **Fase 0**: Paridad cross-platform macOS + Linux (`notify-send`/`osascript`, `aw shot`, `host/service.sh`).
- **Fase 1 (Nivel 1)**: Detección real de estado de terminal (`Working / Needs input / Done`), plantillas de tarea con skills/subtareas pre-cableadas + default por proyecto, y Live Activity Timeline unificado.
- **Fase 2 (Nivel 2)**: Git Worktrees por tarea, Pipeline Runner con aprobación humana, routing multi-CLI + Budget Guards, indexación de código/ADRs en RAG y Learning Loop.
- **Fase 3 (Nivel 3)**: Execution Runner en host para `verify_command`, integración PR/CI (`gh`), Audit Log + *Stop all agents* y Benchmark Mode A/B entre CLIs/modelos.
