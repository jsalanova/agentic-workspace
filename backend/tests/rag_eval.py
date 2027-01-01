"""Retrieval quality check against a running workspace (not part of pytest): `python backend/tests/rag_eval.py`.
Each query names a substring of the guide title that should be found; reports top-1/top-3/MRR per language.
Baseline (Qwen3-Embedding-0.6B-Q, dense weight 0.9): EN top1 84% top3 97%, ES top1 92% top3 96%."""
import json
import sys
import time
import urllib.parse
import urllib.request

URL = sys.argv[1] if len(sys.argv) > 1 else "http://localhost:8000"
# (query, expected title substring, language); situation-style wording on purpose, not copied from the guides.
Q = [
# English, situation-style (held out from Typical questions)
("my service stores credentials inside the repository", "Security: Secrets", "en"),
("string concatenation to build a database query", "Security: Input Validation", "en"),
("any logged in user can open admin endpoints", "Security: Authentication", "en"),
("endpoint returns 200 even when it fails", "API Design: REST", "en"),
("call to third party sometimes times out and we retry", "Reliability", "en"),
("two workers process the same row at once", "Concurrency", "en"),
("report page loads one query per row", "Database", "en"),
("this class handles parsing, saving and emailing", "Principles: SOLID", "en"),
("I copied the same validation in three places", "Principles: DRY", "en"),
("let us add a plugin system in case we need it later", "Principles: YAGNI", "en"),
("controller reaches into order.customer.address.city", "Law of Demeter", "en"),
("which class should be responsible for calculating totals", "GRASP", "en"),
("I need to find if an id was already seen among a million", "Hash Tables", "en"),
("process jobs in arrival order", "Stacks, Queues", "en"),
("find the 10 most expensive products", "Heaps", "en"),
("which build step must run before another", "Graphs", "en"),
("minimum number of moves in a maze", "Graph Traversal", "en"),
("function recomputes the same values exponentially", "Recursion and Dynamic", "en"),
("tests break whenever I rename a private method", "Testing: Writing Good", "en"),
("how do I start covering untested legacy module", "Testing: TDD", "en"),
("same if-else on type code appears in many methods", "Code Smells: Couplers", "en"),
("module A imports B and B imports A", "Clean Architecture: Component", "en"),
("choose between a plain function and a class hierarchy for variations", "Strategy", "en"),
("object construction is scattered and complicated", "Builder", "en"),
("user passwords end up in the application logs", "Security: Logging", "en"),
("the frontend renders html typed by users", "Security: Web Security", "en"),
("we upgraded a package and now audit shows vulnerabilities", "Security: Dependencies", "en"),
("the same POST creates duplicate orders when the user double clicks", "API Design: Idempotency", "en"),
("how to find who broke the performance of this loop over two lists", "Performance", "en"),
("after a crash I cannot tell what the service was doing", "Observability", "en"),
("my pull request has 40 files and nobody reviews it", "Git", "en"),
("I do not know what to look for when approving someone else's change", "Code Review", "en"),
("a stale async fetch in React overwrites the newer tab state", "Frontend: React", "en"),
("the page overflows horizontally on a 390px phone screen because of flex children", "Frontend: CSS", "en"),
("keyboard Tab focus escapes behind an open modal dialog", "Frontend: Web Accessibility", "en"),
("my Android composable loses state and leaks coroutines on screen rotation", "Mobile: Android", "en"),
("docker build reinstalls pip and npm packages on every tiny code edit", "DevOps: Docker", "en"),
("bash script keeps executing after a failed command inside a pipe", "DevOps: Linux Shell", "en"),
("semantic search returns five chunks from the same guide and hides the right doc", "AI Engineering: RAG", "en"),
("how to stop a read-only coding agent from editing files via prompt injection", "AI Engineering: Prompt", "en"),
("should I stream live job logs with SSE or WebSockets", "Architecture: Real-Time", "en"),
("after saving to the database users still see old cached values", "Architecture: Caching", "en"),
# Spanish
("guardamos las credenciales dentro del repositorio", "Security: Secrets", "es"),
("construimos la consulta SQL concatenando texto", "Security: Input Validation", "es"),
("cualquier usuario autenticado puede ver pedidos de otros", "Security: Authentication", "es"),
("una llamada a un servicio externo se queda colgada", "Reliability", "es"),
("dos peticiones actualizan el mismo contador a la vez", "Concurrency", "es"),
("la pantalla hace una consulta por cada fila", "Database", "es"),
("esta clase hace demasiadas cosas", "Principles: SOLID", "es"),
("he copiado la misma lógica en varios sitios", "Principles: DRY", "es"),
("no construyas funcionalidades que nadie ha pedido", "Principles: YAGNI", "es"),
("necesito saber si un id ya apareció entre un millón", "Hash Tables", "es"),
("procesar trabajos en orden de llegada", "Stacks, Queues", "es"),
("quiero los 10 elementos más grandes", "Heaps", "es"),
("detectar dependencias circulares entre tareas", "Graphs", "es"),
("camino más corto en un laberinto", "Graph Traversal", "es"),
("la función recalcula los mismos valores muchas veces", "Recursion and Dynamic", "es"),
("los tests fallan aleatoriamente en CI", "Testing: Flaky", "es"),
("cómo empiezo a poner tests a código legacy", "Testing: TDD", "es"),
("un switch repetido por todo el código", "Code Smells: Couplers", "es"),
("quiero deshacer y rehacer acciones", "Command", "es"),
("notificar a varios objetos cuando cambia el estado", "Observer", "es"),
("cómo escribir un buen mensaje de commit", "Git", "es"),
("qué debo revisar en un pull request", "Code Review", "es"),
("las contraseñas aparecen en los logs", "Security: Logging", "es"),
("cómo pagino un endpoint que devuelve miles de filas", "API Design: Idempotency", "es"),
("el foco del teclado se escapa fuera del modal al pulsar Tab", "Frontend: Web Accessibility", "es"),
("el contenedor docker tarda mucho porque reinstala dependencias en cada cambio", "DevOps: Docker", "es"),
("como combinar busqueda vectorial densa con BM25 y evitar duplicados", "AI Engineering: RAG", "es"),
("elegir entre SSE y WebSockets para actualizar el estado en tiempo real", "Architecture: Real-Time", "es"),
("evitar datos obsoletos en cache tras actualizar la base de datos", "Architecture: Caching", "es"),
]


stats = {"en": [0, 0, 0.0, 0], "es": [0, 0, 0.0, 0]}
latency, misses = [], []
for query, expected, lang in Q:
    start = time.time()
    hits = json.load(urllib.request.urlopen(URL + "/api/knowledge/search?limit=10&q=" + urllib.parse.quote(query)))["hits"]
    latency.append(time.time() - start)
    titles = list(dict.fromkeys(h["title"] for h in hits))
    rank = next((i + 1 for i, t in enumerate(titles) if expected.lower() in t.lower()), None)
    s = stats[lang]
    s[3] += 1
    s[0] += rank == 1
    s[1] += bool(rank and rank <= 3)
    s[2] += 1 / rank if rank else 0
    if not rank or rank > 3:
        misses.append((query, expected, rank, titles[0] if titles else None))
for lang, s in stats.items():
    print("%s top1 %.0f%% top3 %.0f%% mrr %.2f" % (lang.upper(), 100 * s[0] / s[3], 100 * s[1] / s[3], s[2] / s[3]))
print("median latency %.2fs" % sorted(latency)[len(latency) // 2])
for m in misses:
    print("miss:", m)
