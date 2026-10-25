# Roadmap

Estado: repos → proyectos → épicas → tareas, kanban, git/verificación, UI con animaciones, dock de terminales persistentes (tmux aislado), skills (incluidas las `aw-*`), documentos de épica (con «crear épica desde documento»), modos de sesión, «Aplicar skill» y una primera pasada de seguridad y la base de conocimiento RAG (Qdrant + fastembed, `aw search`, vista «Conocimiento») **hecho**.

## En curso

Hecho (sin commit): lector markdown de docs, "Plan tasks from this document", pestaña Notes (diario de la épica, visible en `aw context`) filtro de texto en los kanbans y archivado de épicas (ocultas del tablero; botón "📦 Archived" para verlas y "Unarchive" en la épica).

Siguiente candidato: validar con un agente real (ver TODO).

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
