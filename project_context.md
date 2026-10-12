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
  - Volúmenes persistentes para la base de datos SQLite, la base de conocimiento y los repositorios/workspaces de los proyectos.
  - Configuración vía variables de entorno (`.env.example`), sin dependencias instaladas en el host.
  - La terminal y la ejecución de comandos del agente corren dentro del contenedor, aisladas del host.

## 3. Especificaciones Funcionales (Core Features)

### A. Motor Kanban y Contexto (El "Open-Spec")

- **Multi-proyecto (Epics):** El workspace soporta múltiples proyectos simultáneos. Un proyecto funciona como una epic de Jira: agrupa varias tareas y tiene su propio tablero Kanban. Cada proyecto tiene nombre, descripción, estado (`ACTIVE`, `ARCHIVED`) y su propio contexto en Markdown. Todas las tareas pertenecen a exactamente un proyecto.
- **CRUD de Proyectos:** Crear, listar, editar, archivar y eliminar proyectos. El humano (o el agente) puede cambiar entre proyectos sin perder el estado de los demás.
- **Gestión de Estado:** Además de un contexto global del workspace (Markdown), cada proyecto mantiene su propio contexto, que se combina con el global al servir contexto al agente.
- **CRUD de Tareas:** Las tareas pertenecen a un proyecto y tienen estado (`TODO`, `IN_PROGRESS`, `BLOCKED`, `IN_REVIEW`, `DONE`), prioridad y notas de ejecución.
- **Criterios de aceptación / Definition of Done:** Cada tarea define criterios de aceptación verificables, para que el agente sepa cuándo ha terminado.
- **Dependencias entre tareas:** Una tarea puede depender de otras y no puede iniciarse hasta que sus prerrequisitos estén en `DONE`.
- **Verificación y revisión:** Una tarea solo pasa a `DONE` si la verificación automática (tests, linter, build) pasa y el humano aprueba desde `IN_REVIEW`. El agente no puede auto-aprobarse.
- **Integración con git:** Cada proyecto/tarea puede tener su propia rama; los commits se enlazan a la tarea y los diffs se muestran en la UI.
- **Historial y auditoría:** Se registran cambios de estado, comandos ejecutados y archivos modificados por el agente. Las decisiones técnicas se anotan como ADRs.
- **Real-time:** Cualquier cambio que haga el agente en la API backend debe reflejarse en la UI web mediante Server-Sent Events (SSE) o WebSockets al instante.

### B. Sistema de Skills (Gestor de Prompts)

- **CRUD de Skills:** Interfaz para crear, editar y guardar "System Prompts" o instrucciones específicas (ej. "Experto en Refactorización", "Desarrollador Frontend").
- **Inyección Dinámica:** Al asignar una Skill a una tarea, el backend concatena el Contexto Global + Requisitos de la Tarea + Skill Prompt antes de que el agente lo procese.

### C. Base de Conocimiento (Engineering Info / RAG)

- **Almacenamiento Local:** Repositorio para guardar directrices de equipo (Principios SOLID, convenciones de PRs, guías de arquitectura).
- **Búsqueda Semántica:** Un endpoint `/api/knowledge/search` que el agente puede llamar para buscar contexto técnico relevante usando embeddings ligeros, evitando saturar la ventana de contexto.

### D. Terminal Integrada

- **Ejecución Segura:** Una pseudo-terminal en el navegador (xterm.js).
- **Control del Agente:** Un endpoint que permite al agente ejecutar comandos de bash (ej. correr tests, levantar contenedores) y recibir el stdout/stderr.

## 4. Flujo de Trabajo del Agente (Workflow Esperado)

1. **Planificación:** El humano define un objetivo de alto nivel y selecciona (o crea con `POST /api/projects`) el proyecto. El agente llama a `POST /api/projects/{project_id}/tasks` para crear un desglose estructurado en el Kanban de ese proyecto.
2. **Aprobación:** El humano revisa la UI. Si es correcto, da la orden de actuar.
3. **Ejecución:** El agente toma la primera tarea (`GET /api/projects/{project_id}/board`), cambia su estado (`PATCH /api/tasks/{id}/status`), ejecuta acciones (código o terminal) y registra sus pasos (`POST /api/tasks/{id}/notes`).
4. **Consulta:** Si el agente duda sobre una regla de refactorización, llama a `GET /api/knowledge/search`.

## 5. Directrices de Desarrollo (Instrucciones para el LLM)

- **API-First:** Diseña siempre primero los modelos de Pydantic/FastAPI y asegúrate de que los docstrings sean perfectos, ya que serán el manual de instrucciones del agente.
- **Modularidad:** Mantén la lógica de la terminal, el RAG y el Kanban en módulos de Python independientes.
- **Sin sobreingeniería:** Es una herramienta local. Evita sistemas de autenticación complejos (JWT, OAuth) o microservicios innecesarios.

## Misión Actual

Eres un Arquitecto de Software. Basándote en este documento, tu primera tarea es diseñar la especificación OpenAPI (los endpoints, métodos y payloads) para el bloque "A. Motor Kanban y Contexto" (incluyendo la jerarquía Proyecto → Tareas) y proponer la estructura de carpetas del backend en FastAPI.
