# Project Context: Local Agentic Workspace & Kanban

## 1. Contexto y Visión del Proyecto

Vamos a construir un "Agentic Workspace" local. Es una aplicación web local (API-first) diseñada para ser co-habitada por un desarrollador humano y agentes LLM (como GitHub Copilot, Claude o agentes custom).

El objetivo principal es resolver la "amnesia de contexto" y dar observabilidad a los agentes. El agente debe externalizar su plan de ejecución en un tablero Kanban, leer el contexto del proyecto, usar herramientas mediante una API (OpenAPI spec) e informar de su estado en tiempo real.

## 2. Stack Tecnológico Sugerido

- **Backend:** Python con FastAPI (crítico por la autogeneración de OpenAPI/Swagger, fundamental para que el agente entienda los endpoints).
- **Frontend:** React o Vue.js (SPA estática).
- **Base de Datos:** SQLite (para estado relacional, tareas y skills).
- **Base de Conocimiento (RAG):** SQLite con extensión vectorial (sqlite-vec) o ChromaDB local.
- **Terminal:** xterm.js en frontend conectado vía WebSockets a ptyprocess/Rich en el backend.
- **Despliegue:** Totalmente dockerizado (Docker/Docker Compose) para ejecutarse en cualquier sitio con un único `docker compose up`. Requisitos:
  - Un `Dockerfile` multi-stage (build del frontend + backend FastAPI que sirve la SPA estática).
  - Volúmenes persistentes para la base de datos SQLite y la base de conocimiento.
  - **Acceso a repos explícito:** una única carpeta del host (`WORKSPACE_REPOS_HOST` en `.env`, p. ej. `~/Dev`) se monta en `/repos` (`WORKSPACE_REPOS_ROOT`) y los repos se registran desde la página Repositories (Discover, ruta o clone); no hay que tocar `docker-compose.yml`. Solo lo que está dentro de esa carpeta es accesible.
  - Configuración vía variables de entorno (`.env.example`), sin dependencias instaladas en el host.
  - La terminal y la ejecución de comandos del agente corren dentro del contenedor (que solo trae python y git; los comandos de verificación que necesiten otras herramientas fallarán).

## 3. Especificaciones Funcionales (Core Features)

### A. Motor Kanban y Contexto (El "Open-Spec")

- **Registro global de repos:** Los repos con los que se trabaja se registran una vez (nombre, path bajo `/repos`, comando de verificación opcional) y se seleccionan desde la UI. Un "repo" puede ser un repo suelto o una carpeta de un monorepo (`monorepo/service-search`); git, commits, diffs y verificación se limitan a esa carpeta, y las carpetas del mismo monorepo comparten rama de épica.
- **Jerarquía Repo → Proyecto → Épica → Tarea:**
  - **Proyecto:** asociado a un repo principal; tiene nombre, descripción, estado (`ACTIVE`, `ARCHIVED`) y su propio contexto en Markdown. Su tablero muestra las épicas.
  - **Épica** (equivale a una feature / epic de Jira): columnas `TODO`, `IN_PROGRESS`, `DONE`. Puede asociar repos adicionales (multiselector) cuando la feature toca varios repos. Al hacer clic se abre su propio tablero de tareas, con navegación hacia atrás. Una épica solo pasa a `DONE` si todas sus tareas están `DONE`, y pasa sola a `IN_PROGRESS` cuando una tarea arranca.
  - **Tarea:** desglose que crea el agente (definir alcance, implementar X, testear X…). Pertenece a exactamente una épica.
- **CRUD:** Crear, listar, editar y eliminar repos, proyectos, épicas y tareas (los proyectos también se archivan). Un repo en uso no puede eliminarse.
- **Gestión de Estado:** Además de un contexto global del workspace (Markdown), cada proyecto y cada épica aportan contexto; al servirlo al agente se combina global + proyecto + épica + repos (`GET /api/epics/{id}/context`).
- **Tareas:** Estado (`TODO`, `IN_PROGRESS`, `BLOCKED`, `IN_REVIEW`, `DONE`), prioridad y notas de ejecución. `BLOCKED` exige un motivo.- **Criterios de aceptación / Definition of Done:** Cada tarea define criterios de aceptación verificables, para que el agente sepa cuándo ha terminado.
- **Dependencias entre tareas:** Una tarea puede depender de otras de su misma épica (sin ciclos) y no puede iniciarse hasta que sus prerrequisitos estén en `DONE`.
- **Verificación y revisión:** Al pasar a `IN_REVIEW` se ejecuta el comando de verificación de cada repo de la épica; si alguno falla, el cambio se rechaza. Una tarea solo pasa a `DONE` con la aprobación del humano (`POST /api/tasks/{id}/approve`); el agente no puede auto-aprobarse.
- **Integración con git:** Una rama por repo afectado y por épica (`epic-<id>-<slug>`). Los commits se hacen por repo con el prefijo `[epic #id]` (y opcionalmente `[task #id]`, que deja una nota en la tarea) y los diffs por repo se muestran en la UI. Solo puede haber una rama de épica activa por working tree.
- **Archivado de épicas:** `PATCH /api/epics/{id}/archive`; las archivadas salen del tablero (`GET /projects/{id}/board?archived=true` las lista) y se pueden restaurar.
- **Diario de la épica (pestaña Notes):** Notas en Markdown del equipo (`note`, `decision`, `achieved`, `discarded`) con CRUD en `/api/epics/{id}/journal`; las últimas 30 se incluyen en `aw context` para que el agente respete lo descartado. Los documentos se leen en Markdown (Read/Edit) y desde ellos se puede lanzar el Planner ("Plan tasks from this document"). Los tableros (épicas y tareas) tienen filtro de texto por título, #id y prioridad.
- **Historial y auditoría:** Se registran cambios de estado, comandos ejecutados (git y verificación, con salida y duración) y notas. Las decisiones técnicas se anotan como ADRs.
- **Real-time:** Cualquier cambio que haga el agente en la API backend debe reflejarse en la UI web mediante Server-Sent Events (SSE) o WebSockets al instante.

### B. Sistema de Skills (Gestor de Prompts)

- **CRUD de Skills:** Interfaz para crear, editar y guardar "System Prompts" o instrucciones específicas (ej. "Experto en Refactorización", "Desarrollador Frontend").
- **Inyección Dinámica:** Al asignar una Skill a una tarea, el backend concatena el Contexto Global + Requisitos de la Tarea + Skill Prompt antes de que el agente lo procese.

### C. Base de Conocimiento (Engineering Info / RAG)

- **Almacenamiento Local:** Repositorio para guardar directrices de equipo (Principios SOLID, convenciones de PRs, guías de arquitectura).
- **Búsqueda Semántica:** Un endpoint `/api/knowledge/search` que el agente puede llamar para buscar contexto técnico relevante usando embeddings ligeros, evitando saturar la ventana de contexto.

### D. Terminal Integrada

- **Ejecución Segura:** Una pseudo-terminal en el navegador (xterm.js).
- **Agente en la terminal:** La terminal se abre con la CLI que tenga el usuario (GitHub Copilot CLI o Claude CLI), precargada con el contexto de la épica. Desde ahí el agente trabaja el kanban de la épica y mueve las tareas según su estado a través de la API.
- **Control del Agente:** Un endpoint que permite al agente ejecutar comandos de bash (ej. correr tests, levantar contenedores) y recibir el stdout/stderr.

## 4. Flujo de Trabajo del Agente (Workflow Esperado)

1. **Planificación:** El humano selecciona un proyecto (repo) y crea una épica (`POST /api/projects/{project_id}/epics`), indicando repos adicionales si hace falta. El agente lee el contexto (`GET /api/epics/{epic_id}/context`) y crea el desglose en tareas con `POST /api/epics/{epic_id}/tasks`.
2. **Aprobación:** El humano revisa la UI. Si es correcto, da la orden de actuar.
3. **Ejecución:** El agente crea las ramas (`POST /api/epics/{epic_id}/branch`), toma la primera tarea lista (`GET /api/epics/{epic_id}/board`, campo `ready_task_ids`), cambia su estado (`PATCH /api/tasks/{id}/status`), ejecuta acciones, hace commits (`POST /api/epics/{epic_id}/repos/{repo_id}/commit`) y registra sus pasos (`POST /api/tasks/{id}/notes`). Al pasar a `IN_REVIEW` se verifica y el humano aprueba.
4. **Consulta:** Si el agente duda sobre una regla de refactorización, llama a `GET /api/knowledge/search`.

## 5. Directrices de Desarrollo (Instrucciones para el LLM)

- **API-First:** Diseña siempre primero los modelos de Pydantic/FastAPI y asegúrate de que los docstrings sean perfectos, ya que serán el manual de instrucciones del agente.
- **Modularidad:** Mantén la lógica de la terminal, el RAG y el Kanban en módulos de Python independientes.
- **Sin sobreingeniería:** Es una herramienta local. Evita sistemas de autenticación complejos (JWT, OAuth) o microservicios innecesarios.

## Estado y próximos pasos

- **Hecho:** backend FastAPI (repos, proyectos, épicas, tareas, git, verificación, SSE), UI React con tema Rosé Pine y Docker.
- **Terminal (hecho):** dock inferior colapsable y redimensionable con xterm.js y varias sesiones en pestañas; sobrevive al cambio de pestaña/ruta y permite ver el kanban a la vez. Como la CLI vive en tu Mac, un puente en el host (`./host/run.sh`, `host/terminal_bridge.py`, solo 127.0.0.1:8765) abre un pty con Copilot CLI / Claude CLI / shell en la carpeta del repo principal (`--add-dir` para el resto). Las rutas del contenedor se traducen a rutas del host a partir de `WORKSPACE_REPOS_HOST` (`.env`); solo se abren repos registrados. Cerrar una pestaña mata su grupo de procesos; «Matar todas» y `DELETE /sessions` limpian huérfanos.
- **Agente (hecho, v1):** `host/aw` es el CLI que usa el agente para leer contexto, mover tareas, añadir notas, crear rama, verificar y commitear. Solo opera sobre la épica de su sesión y no puede marcar DONE (lo aprueba el humano). Copilot arranca con `aw` pre-aprobado y `git push` denegado.
- **Skills (hecho):** biblioteca global (`#/skills`) con editor de `SKILL.md` y referencias, e importación desde git (p. ej. `solid`). Se activan por proyecto y se asignan a épica o tarea (la tarea hereda de la épica). El agente las lee de forma progresiva con `aw skills` y `aw skill <nombre> [ref]`. Skills `aw-proposal`, `aw-spec`, `aw-design`, `aw-tasks`, `aw-apply` y `aw-tdd`: flujo estilo OpenSpec reescrito para `aw` (generan documentos y tareas del kanban).
- **Documentos de épica (hecho):** `proposal`, `spec`, `design`, `research-*`, `review-*`, guardados en BD (`/api/epics/{id}/docs`), con pestaña «Documentos» en la UI y `aw doc list|show|write [--append] [--file]`. `aw edit` modifica tareas TODO/BLOCKED.
- **Modos de sesión (hecho):** al abrir una terminal se elige intención: ⚙️ Ejecutor, 🧭 Planificador, 🔍 Revisor, 📚 Investigador. Prompts en `host/prompts/*.md` (se leen en cada sesión, sin reiniciar el bridge). Los modos de solo lectura tienen `--deny-tool` en Copilot y `aw` limita los comandos por modo (`WORKSPACE_MODE`).
- **Sesiones persistentes (hecho):** las terminales corren en un servidor tmux aislado (`-L aw-workspace`, `-f /dev/null`, sin barra ni prefix); recargar la página reconecta y el dock recuerda las pestañas en localStorage. Requiere `tmux` en el host y reiniciar el bridge al actualizar.
- **Aplicar skill (hecho):** botón del dock que pide al agente de la terminal activa aplicar una skill de la épica.
- **Base de conocimiento / RAG (hecho):** Qdrant (servicio `qdrant` en compose, sin puertos publicados) con embeddings locales fastembed (`BAAI/bge-small-en-v1.5` (solo inglés), horneado en la imagen). Indexa documentos de épica y guías markdown (globales o por proyecto) en una colección con filtro por `project_id`. API `/api/knowledge/*`, vista «Conocimiento» en la UI y `aw search "duda"` en los 4 modos (reiniciar no hace falta: `aw` y prompts se leen del disco).
- **Siguiente mejora (pendiente):** [Git Worktrees por tarea](ROADMAP.md#próxima-mejora-git-worktrees-pendiente) para ejecutar agentes en paralelo sin mezclar cambios. Después, orquestación con aprobación humana.
