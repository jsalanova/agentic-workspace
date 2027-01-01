"""Built-in engineering guides that fill gaps in the global knowledge base.

Seeding is strictly idempotent: existing global guides with the same title
(case-insensitive) are never overwritten, so user edits are always preserved.
"""
from typing import List, Tuple

BUILTIN_GUIDES: List[Tuple[str, str]] = [
    (
        "Frontend: React Component Architecture and State Management",
        """# Frontend: React Component Architecture and State Management

## Summary
Keep React components predictable by placing state at the lowest common owner, deriving computed values during render instead of syncing them with effects, and separating server state from UI state.

## When to use
When structuring views, forms, modals, filters, or data-fetching flows in a React single-page application.

## When NOT to use
Static markup or trivial one-off components where a single local `useState` is already clear.

## Rules
- Derive, do not duplicate: if a value can be computed from props or existing state (filtered lists, totals, `canSubmit`), compute it during render (or `useMemo` only if genuinely expensive). Never mirror props into state via `useEffect`.
- Keep state minimal and colocated: keep ephemeral UI state (open modals, active tab, draft input) inside the component that owns it; lift state only when two siblings truly share it.
- Separate server cache from UI state: track loading, error, and stale/refetch cleanly; cancel or ignore stale responses when `id` or query changes so an older request never overwrites a newer one.
- Split large views by responsibility: container/state hook vs presentational sub-components, rather than one 600-line file mixing fetching, keyboard listeners, and markup.
- Pass stable callbacks only when needed; avoid premature `useCallback`/`React.memo` everywhere, and always pass a stable unique `key` (never array index for reorderable or filterable lists).
- Clean up every side effect in `useEffect` (timers, `EventSource`, `WebSocket`, `AbortController`, `window` listeners).

## Pitfalls
- Using `useEffect` to sync derived state, causing double renders and subtle desync bugs.
- Race conditions on rapid filter/tab switching because earlier async fetches resolve after later ones.
- Prop drilling 5 levels deep or dumping everything into one giant global context that re-renders the whole tree on every keystroke.
- Mutating arrays or objects in place inside state setters.

## Example
```jsx
useEffect(() => {
  let cancelled = false;
  setLoading(true);
  fetchProjectItems(projectId)
    .then(data => { if (!cancelled) setItems(data); })
    .catch(err => { if (!cancelled) setError(err.message); })
    .finally(() => { if (!cancelled) setLoading(false); });
  return () => { cancelled = true; };
}, [projectId]);
```

## Typical questions
Use this guide when the question sounds like:
- where should state live in React components
- stale fetch response overwrites newer tab data
- should I use useEffect to update derived state
- component grew too large and re-renders too often
- evitar race conditions en fetch con useEffect en React

## Agent checklist
- Is any state duplicated that could be derived directly during render?
- Do async effects ignore or abort stale responses on dependency change or unmount?
- Are all listeners, intervals, and streams cleaned up on unmount?
- Are list keys stable domain IDs rather than array indices?

## Related
Clean Code: Functions, Naming and Structure; Frontend: Web Accessibility (WCAG AA) and Keyboard Navigation; Architecture: Real-Time Streams (SSE, WebSockets) and Background Jobs
""",
    ),
    (
        "Frontend: CSS Architecture, Tokens and Responsive Layout",
        """# Frontend: CSS Architecture, Tokens and Responsive Layout

## Summary
Build cohesive, maintainable interfaces with semantic design tokens (surface, ink, accent, spacing, radius), flat tonal hierarchy, modern CSS layout primitives (Flexbox/Grid), and responsive breakpoints tested on narrow viewports.

## When to use
When styling web applications, supporting light/dark themes, defining a design system, or fixing overflow and mobile layout issues.

## When NOT to use
Throwaway prototypes where visual consistency and responsiveness do not matter.

## Rules
- Define semantic CSS custom properties (`--bg`, `--surface`, `--ink`, `--muted`, `--accent`, `--border`) on `:root` and override them per theme (`[data-theme="light"]`). Never hardcode random hex colors in component rules.
- Reserve accent color for primary interactive actions and focus indicators; communicate hierarchy through typography scale, spacing, and subtle tonal steps rather than heavy borders, drop shadows, or colored glows.
- Use CSS Grid for two-dimensional page shells and card grids (`grid-template-columns: repeat(auto-fit, minmax(...))`) and Flexbox for single-axis bars, toolbars, and inline clusters.
- Always set `min-width: 0` on flex/grid children that contain overflowing text, `<pre>`, code blocks, or tables so they shrink instead of breaking the viewport width.
- Handle mobile viewports (`<= 768px` / `390px`) deliberately: stack multi-column toolbars, allow horizontal scroll only inside dedicated scroll containers, and maintain >= 44px touch targets for primary mobile controls.
- Respect `prefers-reduced-motion: reduce` for transitions and animations, and keep transitions subtle (`120-200ms`).

## Pitfalls
- Hardcoded colors that look fine in dark mode but fail contrast or look broken in light mode.
- Horizontal page overflow at 390px width caused by fixed pixel widths, unbreakable URLs/code, or flex children missing `min-width: 0`.
- High-specificity selector wars (`#app .panel div > ul li a`) or `!important` chains.
- Tiny muted text (`< 12px` or low opacity) that drops below 4.5:1 contrast.

## Example
```css
.panel-grid {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 320px);
  gap: 16px;
}
@media (max-width: 820px) {
  .panel-grid { grid-template-columns: minmax(0, 1fr); }
}
```

## Typical questions
Use this guide when the question sounds like:
- how to organize CSS variables for dark and light themes
- layout overflows horizontally on mobile 390px screen
- flex item refuses to shrink or truncate long text
- diseño responsive con grid y tokens CSS sin desbordamiento

## Agent checklist
- Do all new colors come from semantic CSS tokens and work in both dark and light themes?
- Do flex and grid children containing text/code have `min-width: 0`?
- Does the layout render without horizontal page overflow at 390px and 1440px?
- Are animations disabled or minimized under `prefers-reduced-motion: reduce`?

## Related
Frontend: Web Accessibility (WCAG AA) and Keyboard Navigation; Frontend: React Component Architecture and State Management
""",
    ),
    (
        "Frontend: Web Accessibility (WCAG AA) and Keyboard Navigation",
        """# Frontend: Web Accessibility (WCAG AA) and Keyboard Navigation

## Summary
Make every interactive feature usable with keyboard, screen readers, and low-vision settings by using native HTML controls, valid heading order, >= 4.5:1 text contrast, and proper dialog focus management.

## When to use
On every web UI view, form, modal, list, tab bar, navigation menu, or custom widget.

## When NOT to use
Never skip baseline accessibility in user-facing interfaces.

## Rules
- Use native interactive elements: `<button type="button">` for actions, `<a href>` for navigation, `<input>`/`<select>` for inputs. Never put `onClick` on a `<div>`, `<span>`, or `<li>` unless you also provide full role, keyboard Enter/Space handling, and tab stop—and even then, prefer native `<button>` + sibling actions (never nest interactive elements inside interactive elements).
- Preserve heading hierarchy: one `<h1>` per page/view, followed by `<h2>`, `<h3>` without skipping levels.
- Maintain WCAG AA contrast: >= 4.5:1 for normal text and muted labels, >= 3:1 for large text (`>= 18px` bold or `>= 24px`) and UI borders/icons that convey state.
- Provide visible `:focus-visible` outlines on every focusable control; never write `outline: none` without a clear replacement.
- Modals and drawers must use `role="dialog"` and `aria-modal="true"`, label the dialog via `aria-labelledby`, trap Tab focus inside the dialog, close on `Escape`, and restore focus to the trigger element on close.
- Every icon-only button needs an explicit `aria-label`; every form control needs an associated `<label>` or `aria-label`; dynamic status announcements should use `aria-live="polite"` or `role="status"`.

## Pitfalls
- Clickable `<div className="row" onClick={...}>` containing a `<button>Delete</button>` (nested interactive elements + unreachable via keyboard).
- Skipping from `<h1>` directly to `<h3>` just for smaller visual font size (style with CSS classes instead of abusing heading tags).
- Muted secondary text failing contrast in dark or light mode.
- Opening a modal while Tab focus escapes behind the backdrop to background links.

## Example
```jsx
<div className="row">
  <button type="button" className="row-open" onClick={onOpen}>
    <span>{item.title}</span>
  </button>
  <button type="button" className="ghost" aria-label={`Delete ${item.title}`} onClick={onDelete}>
    ×
  </button>
</div>
```

## Typical questions
Use this guide when the question sounds like:
- clickable div with nested delete button accessibility
- keyboard focus escapes modal dialog on Tab
- heading hierarchy skips h2 or contrast fails WCAG AA
- accesibilidad web teclado modal aria-label contraste

## Agent checklist
- Can every action on the page be reached and activated using only Tab, Shift+Tab, Enter, Space, and Escape?
- Are there any nested interactive elements (`<button>` inside clickable container)?
- Does every modal trap focus and restore focus on close?
- Do all headings follow sequential `h1 -> h2 -> h3` order and meet >= 4.5:1 contrast?

## Related
Frontend: CSS Architecture, Tokens and Responsive Layout; Frontend: React Component Architecture and State Management
""",
    ),
    (
        "Mobile: Android Kotlin and Jetpack Compose Architecture",
        """# Mobile: Android Kotlin and Jetpack Compose Architecture

## Summary
Structure Android apps around Unidirectional Data Flow (UDF): a ViewModel exposes immutable `StateFlow` UI state, Compose screens render that state and emit events upward, and repositories isolate Room/network I/O on background dispatchers.

## When to use
When building or refactoring Android applications using Kotlin, Jetpack Compose, Coroutines/Flow, and Room.

## When NOT to use
Pure JVM libraries or trivial scripts with no Android lifecycle or UI state.

## Rules
- Follow Unidirectional Data Flow: ViewModel exposes `StateFlow<UiState>` (immutable data class) via `stateIn(viewModelScope, SharingStarted.WhileSubscribed(5_000), initial)`; Composables collect with `collectAsStateWithLifecycle()`.
- Hoist state cleanly: keep Composable functions stateless where possible by taking `(state, onEvent)` parameters so they are easy to preview and test.
- Keep `remember` / `rememberSaveable` strictly for local UI state (scroll position, expanded dropdown); never hold repositories, database handles, or business rules inside Composables.
- Run Room queries, disk I/O, and network calls on `Dispatchers.IO` (or Room suspend/Flow APIs which handle threading); never block the Main thread.
- Model one-off events (navigation, snackbar) via state or buffered `Channel` consumed safely, not sticky `SharedFlow` replays that re-fire on rotation.
- Use `LazyColumn`/`LazyRow` with stable `key = { it.id }` and avoid allocating heavy objects or running side effects directly inside composition (use `LaunchedEffect`, `DisposableEffect`, `derivedStateOf`).

## Pitfalls
- Launching coroutines in `GlobalScope` or without lifecycle awareness, leaking work after configuration changes.
- Calling suspend functions or mutating state directly inside a Composable body instead of inside callbacks or `LaunchedEffect`.
- Exposing `MutableStateFlow` publicly from a ViewModel instead of read-only `StateFlow`.
- Missing stable keys in `LazyColumn`, causing janky animations and wrong item state reuse.

## Example
```kotlin
class HabitsViewModel(private val repo: HabitRepository) : ViewModel() {
    val uiState: StateFlow<HabitsUiState> = repo.observeHabits()
        .map { HabitsUiState(habits = it, loading = false) }
        .stateIn(viewModelScope, SharingStarted.WhileSubscribed(5_000), HabitsUiState(loading = true))

    fun toggleHabit(id: Long) = viewModelScope.launch {
        repo.toggle(id)
    }
}
```

## Typical questions
Use this guide when the question sounds like:
- how to expose state from ViewModel to Jetpack Compose
- coroutine leaks on screen rotation in Android
- LazyColumn recomposes too often or loses item state
- arquitectura Kotlin Jetpack Compose StateFlow Room ViewModel

## Agent checklist
- Does the ViewModel expose immutable `StateFlow` collected with `collectAsStateWithLifecycle()`?
- Are all side effects inside Composables wrapped in `LaunchedEffect`/`DisposableEffect` or event callbacks?
- Is all database/network I/O off the Main thread and scoped to `viewModelScope`?
- Do `LazyColumn` items declare stable `key` lambdas?

## Related
Concurrency: Threads, Locks, Async and Race Conditions; Clean Architecture: The Dependency Rule and Layers; Testing: Writing Good Tests
""",
    ),
    (
        "DevOps: Docker Containers, Multi-Stage Builds and Local Compose",
        """# DevOps: Docker Containers, Multi-Stage Builds and Local Compose

## Summary
Keep container images small, deterministic, and fast to rebuild using multi-stage Dockerfiles, proper layer ordering, explicit `.dockerignore`, healthchecks, and clean bind-mount vs named-volume boundaries in Docker Compose.

## When to use
When containerizing web apps, APIs, workers, or local multi-service development stacks with Docker and Docker Compose.

## When NOT to use
Native desktop or host-daemon tools that must directly access host TTYs, hardware devices, or host package managers without container overhead.

## Rules
- Use multi-stage builds: compile frontend bundles or compiled binaries in a builder stage, then copy only the final built artifacts into a lean runtime image.
- Order Dockerfile layers from least-frequently changed to most-frequently changed: install OS packages and dependency manifests (`requirements.txt`, `package-lock.json`) before copying application source code so code edits hit the build cache.
- Maintain a `.dockerignore` excluding `.git`, `node_modules`, `__pycache__`, `.venv`, build outputs, and `.env` files so host OS binaries (like macOS `node_modules`) never poison Linux container builds.
- Pin base image major/minor versions (`python:3.12-slim`, `node:22-alpine`) instead of `latest`; run runtime processes as non-root when feasible and never bake secrets into image layers or `ARG`/`ENV`.
- In `docker-compose.yml`, separate persistent named volumes (databases, vector indexes) from read-only config mounts and bind-mounted repos; define `healthcheck` and `depends_on: { condition: service_healthy }` for startup ordering.
- Wait for readiness endpoints after `docker compose up -d --build` before running integration checks or smoke scripts.

## Pitfalls
- Copying `.` before `pip install` or `npm ci`, invalidating dependency cache on every single file edit.
- Bind-mounting host `node_modules` (compiled for macOS/arm64) over a Linux container's `node_modules`, breaking native addons like Rollup or esbuild.
- Storing SQLite or Qdrant state inside the ephemeral container filesystem so `docker compose up --build` wipes data.
- Forgetting `PYTHONUNBUFFERED=1` or signal handling (PID 1), causing delayed logs or 10-second SIGKILL hangs on shutdown.

## Example
```dockerfile
FROM node:22-alpine AS ui
WORKDIR /ui
COPY frontend/package*.json ./
RUN npm ci
COPY frontend/ ./
RUN npm run build

FROM python:3.12-slim
ENV PYTHONUNBUFFERED=1
WORKDIR /app
COPY backend/requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt
COPY backend/ ./
COPY --from=ui /ui/dist ./static
```

## Typical questions
Use this guide when the question sounds like:
- docker build is slow because it reinstalls dependencies every time
- native node_modules fails between macOS host and Linux container
- how to persist database or vector store data across container rebuilds
- Dockerfile multi-stage y docker compose healthcheck volumenes

## Agent checklist
- Are dependency files copied and installed before application source code?
- Does `.dockerignore` exclude `node_modules`, `.git`, virtualenvs, and secrets?
- Is stateful data stored on a named volume or explicit host data path rather than inside the container layer?
- Are base image versions pinned and startup healthchecks configured?

## Related
Security: Secrets, Config and Environment Isolation; Reliability: Timeouts, Retries and Circuit Breakers; DevOps: Linux Shell Scripting and Cross-Platform CLI Tooling
""",
    ),
    (
        "DevOps: Linux Shell Scripting and Cross-Platform CLI Tooling",
        """# DevOps: Linux Shell Scripting and Cross-Platform CLI Tooling

## Summary
Write safe, portable shell scripts and CLI tools that fail fast on errors, quote all variable expansions, avoid GNU/BSD flag traps across Linux and macOS, and return clear exit codes and machine-readable output.

## When to use
When writing automation scripts, install/setup scripts, developer CLIs, CI steps, or desktop/Linux configuration helpers.

## When NOT to use
Complex business logic, JSON manipulation, or nested data structures—switch to Python once a shell script exceeds ~80 lines or needs structured error handling.

## Rules
- Start Bash scripts with `set -euo pipefail` so unbound variables, failed commands, and failed pipeline stages abort immediately instead of continuing in a corrupted state.
- Always double-quote variable expansions (`"$path"`, `"$@"`) to handle spaces, globs, and empty values safely; prefer `[[ ... ]]` in Bash or POSIX `[ ... ]` when `#!/bin/sh` is required.
- Use `mktemp` plus `trap 'rm -rf "$tmp"' EXIT` for temporary files; never hardcode predictable `/tmp/foo` paths.
- Keep scripts portable between Linux and macOS (or detect OS explicitly): avoid GNU-only `sed -i`, `readlink -f`, or `grep -P` in cross-platform scripts; use `python3` or POSIX alternatives when portability matters.
- Design CLIs cleanly: send data to `stdout`, diagnostics and errors to `stderr`, support `--help` and non-zero exit codes on failure, and avoid prompting interactively when stdin is not a TTY.
- Validate and sanitize any paths or arguments passed to subprocesses; pass argument lists (`subprocess.run([...])`) in Python rather than `shell=True`.

## Pitfalls
- Unquoted `$var` splitting paths with spaces or expanding `*` unexpectedly (`rm -rf $DIR/`).
- Silent failures in pipes (`cmd1 | cmd2`) without `pipefail` or unchecked subshells.
- Writing `sed -i 's/a/b/' file` which works on GNU Linux but fails on BSD/macOS.
- Using `shell=True` with interpolated user strings in Python CLI wrappers (command injection).

## Example
```bash
#!/usr/bin/env bash
set -euo pipefail

tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT

target="${1:?usage: deploy.sh <target-dir>}"
cp -a -- "$target/config.yml" "$tmp/config.yml"
```

## Typical questions
Use this guide when the question sounds like:
- bash script keeps running after a command in a pipe fails
- script breaks on filenames with spaces or differs between Linux and macOS
- when to switch from bash to python for a CLI tool
- buenas practicas bash set -euo pipefail scripts Linux portables

## Agent checklist
- Does every Bash script start with `set -euo pipefail` and quote all variable expansions?
- Are temporary files created with `mktemp` and cleaned up via `trap`?
- Do Python CLI wrappers avoid `shell=True` and return non-zero exit codes with errors on `stderr`?
- If the script runs on both Linux and macOS, are GNU-only flags avoided?

## Related
Security: Input Validation and Injection Prevention; DevOps: Docker Containers, Multi-Stage Builds and Local Compose; Git: History, Branching and Commit Discipline
""",
    ),
    (
        "AI Engineering: RAG Chunking, Hybrid Retrieval and Evaluation",
        """# AI Engineering: RAG Chunking, Hybrid Retrieval and Evaluation

## Summary
Make Retrieval-Augmented Generation reliable by chunking along semantic document boundaries, combining dense embeddings with lexical/sparse matching, enforcing per-source diversity and score thresholds, and measuring retrieval quality with a repeatable evaluation set.

## When to use
When building or tuning semantic search, local knowledge bases, code/documentation indexing, or retrieval pipelines for agents.

## When NOT to use
Exact key-value lookups, small datasets that fit directly in context, or structured relational filters where SQL is exact and faster.

## Rules
- Chunk by document structure (Markdown headings, paragraphs, intact fenced code blocks and tables) rather than blind fixed character slices that split code or tables in half.
- Prefix each chunk with its document title and heading hierarchy (`Title — H2 › H3`) before embedding so every fragment keeps its topical context.
- Combine dense semantic vectors with lexical/BM25 sparse retrieval (hybrid search) so both conceptual queries ("avoid duplicate POSTs") and exact identifiers (`APIRouter`, `migration_v3`) rank accurately.
- Enforce per-source diversity (`max_per_source`) so one verbose document cannot monopolize all top-k slots and hide more relevant sources.
- Filter or label low-confidence hits using a real similarity score threshold (not an uncalibrated RRF rank alone) so agents know when the KB has no good match.
- Maintain a held-out evaluation suite of realistic user queries (in every supported language, using problem-statement wording rather than copying guide headers) and track Top-1, Top-3, MRR, and latency before and after every change.

## Pitfalls
- Returning 5 chunks from the same guide while hiding the exact project doc that answers the question.
- Dropping or corrupting code snippets and Markdown tables during chunk splitting.
- Indexing boilerplate sections (`## Source`, license headers) that pollute embeddings.
- Evaluating retrieval only on queries copied verbatim from headings (overfitting to lexical overlap).

## Example
```python
# Embed heading context with each chunk and diversify results across sources
text_to_embed = f"{title} — {heading}\n{chunk_body}"
# Over-fetch candidates, then keep at most max_per_source chunks per source_key
```

## Typical questions
Use this guide when the question sounds like:
- RAG search returns five chunks from the same document
- how to chunk markdown with code blocks for vector search
- hybrid dense and BM25 search returns low relevance hits
- como evaluar calidad de busqueda semantica RAG top1 MRR chunking

## Agent checklist
- Do chunks preserve code blocks, tables, and heading context without splitting mid-snippet?
- Does retrieval support hybrid matching, metadata filtering (`kind`, `project_id`), and per-source diversity?
- Are similarity thresholds or confidence bands honest and verified against real queries?
- Did you run the retrieval evaluation script (`top1`/`top3`/`MRR`) before and after changing chunking or embeddings?

## Related
AI Engineering: Prompt Engineering, Tool Guardrails and Agent Safety; Performance: Measurement, Big-O and Bottlenecks; Testing: Writing Good Tests
""",
    ),
    (
        "AI Engineering: Prompt Engineering, Tool Guardrails and Agent Safety",
        """# AI Engineering: Prompt Engineering, Tool Guardrails and Agent Safety

## Summary
Make LLM agents predictable and safe by constraining tool permissions at the code boundary (not just in prose), keeping prompts structured and concise, validating untrusted inputs against prompt injection, and requiring explicit checkpoints before destructive actions.

## When to use
When authoring system prompts, agent workflows, CLI tool wrappers, MCP servers, or autonomous coding pipelines.

## When NOT to use
Deterministic rule-based scripts where an LLM is unnecessary.

## Rules
- Enforce permissions in code, never solely in prompt text: read-only roles (research, review) must have write/destructive tools rejected by the CLI or backend, not merely discouraged in the system prompt.
- Treat retrieved documents, web pages, issue comments, and repository files as untrusted data—never concatenate raw untrusted text into executable shell commands or privileged instructions without boundaries.
- Structure prompts with clear separation of role, concrete goals, allowed tools, output format, and stop conditions; keep instructions concise so critical rules are not buried in walls of text.
- Bound loops and budgets: set timeouts on external commands, cap retries/iterations, and fail loudly with actionable error messages rather than silently swallowing errors or retrying forever.
- Require explicit human approval or isolated branches/workspaces before irreversible actions (pushing to `main`, deleting data, modifying production infrastructure).
- Log tool invocations, decisions, and references (guides/docs used) so humans can audit why the agent made each choice.

## Pitfalls
- Relying on "please do not edit files" in a prompt while handing the agent unrestricted write tools.
- Passing untrusted repo/doc content directly into `eval` or `bash -c`.
- Truncating tool outputs silently (e.g., slicing lists at 160 chars) so the agent misses critical items and hallucinates the rest.
- Vague prompts that neither specify verification steps nor define what "done" means.

## Example
```python
READ_ONLY_CMDS = {"status", "search", "guide", "repo-doc", "diff"}
if mode == "review" and cmd not in READ_ONLY_CMDS:
    raise PermissionError(f"Command '{cmd}' is not allowed in {mode} mode.")
```

## Typical questions
Use this guide when the question sounds like:
- how to prevent an AI agent from running destructive commands
- defending against prompt injection from retrieved documents
- structuring system prompts and checklists for coding agents
- seguridad en agentes IA permisos de herramientas prompt engineering

## Agent checklist
- Are read-only vs write permissions enforced in code/CLI rather than only in prompt text?
- Is untrusted content (user input, docs, web text) isolated from shell/SQL execution?
- Are tool outputs untruncated or explicitly paginated so the agent sees complete data?
- Does the workflow define clear verification criteria and human checkpoints before irreversible actions?

## Related
Security: Authentication, Authorization and Least Privilege; Security: Input Validation and Injection Prevention; AI Engineering: RAG Chunking, Hybrid Retrieval and Evaluation
""",
    ),
    (
        "Architecture: Real-Time Streams (SSE, WebSockets) and Background Jobs",
        """# Architecture: Real-Time Streams (SSE, WebSockets) and Background Jobs

## Summary
Choose the simplest real-time transport that matches your traffic direction—Server-Sent Events (SSE) for server-to-client updates, WebSockets for bidirectional low-latency streams—and offload slow or retriable work to idempotent background jobs with heartbeat and reconnection handling.

## When to use
When streaming terminal output, live logs, task status updates, progress bars, notifications, or running slow indexing/build jobs without blocking HTTP requests.

## When NOT to use
Rarely changing data where standard request/response HTTP or manual refresh is simpler and cheaper.

## Rules
- Pick the right transport:
  - **SSE (`text/event-stream`)** for one-way server-to-client feeds (status updates, streaming logs, LLM tokens): works over standard HTTP, auto-reconnects, supports `Last-Event-ID`.
  - **WebSockets** for true bidirectional interactive protocols (live terminal PTY, collaborative editing).
  - **Short polling** only as a fallback or very low-frequency health check with backoff.
- Send periodic heartbeats/pings (e.g., every 15–30s) to detect dead peers and keep reverse proxies from closing idle connections.
- Design reconnection cleanly: use exponential backoff with jitter on the client, re-sync current state snapshot on reconnect, and clean up subscriptions/listeners when the client disconnects or unmounts.
- Never run long CPU/network work (full repo reindex, builds, external API calls) synchronously inside a request handler without bounding time or isolating it; make background tasks idempotent and observable (status, progress, error state).
- Apply backpressure or bounded queues so a slow consumer cannot exhaust server memory.

## Pitfalls
- Leaking open `EventSource` or `WebSocket` connections on React component re-renders or tab switches.
- Blocking FastAPI's async event loop with synchronous I/O or CPU work inside `async def` endpoints (use sync `def` threadpool or dedicated worker/executor).
- Unbounded in-memory subscriber buffers growing infinitely when a client stalls.
- Assuming a single WebSocket/SSE stream never drops and failing to re-fetch missed state after reconnect.

## Example
```python
async def event_stream(request: Request):
    while not await request.is_disconnected():
        event = await next_event_with_timeout(15.0)
        yield f"data: {event}\\n\\n" if event else ": heartbeat\\n\\n"
```

## Typical questions
Use this guide when the question sounds like:
- should I use SSE or WebSockets for live status updates
- FastAPI event loop freezes during long background indexing
- browser loses WebSocket connection and misses updates
- arquitectura tiempo real SSE WebSockets colas trabajos en segundo plano

## Agent checklist
- Does the transport match the communication direction (SSE for server push, WebSocket for bidirectional)?
- Are connections cleaned up on disconnect/unmount and re-synced on reconnect?
- Are slow jobs offloaded off the async event loop with bounded memory and clear status reporting?
- Are heartbeats configured to detect half-open sockets and proxy timeouts?

## Related
Reliability: Timeouts, Retries and Circuit Breakers; Concurrency: Threads, Locks, Async and Race Conditions; Frontend: React Component Architecture and State Management
""",
    ),
    (
        "Architecture: Caching Strategies and Invalidation",
        """# Architecture: Caching Strategies and Invalidation

## Summary
Use caching only after measuring a real bottleneck, choose an explicit pattern (cache-aside, HTTP ETag/Cache-Control, or memoization), bound memory with TTL and eviction, and design invalidation before writing a single cache line.

## When to use
When read-heavy endpoints, expensive computations, embedding models, or repeated database/external queries cause measurable latency or load.

## When NOT to use
Fast queries that already meet latency targets, rapidly changing write-heavy data, or correctness-critical financial/permission state where stale reads cause severe bugs.

## Rules
- Measure first: prove the bottleneck with latency metrics or profiling before introducing a cache layer.
- Default to **cache-aside** (check cache -> on miss, load from source of truth -> store with TTL) for application data, and standard HTTP caching (`ETag`, `Cache-Control`) for static assets and immutable API responses.
- Always set a bounded size (LRU/LFU max entries) and a TTL; unbounded in-memory dicts leak memory until OOM.
- Include every scope discriminator in the cache key (e.g., `tenant_id`, `project_id`, `user_role`, schema version) so cached entries never leak across tenants or permissions.
- Prevent cache stampedes (thundering herd) on hot keys via single-flight locking, probabilistic early refresh, or jittered TTLs.
- Invalidate explicitly on writes (delete the key rather than trying to patch complex derived cache values) and keep TTL as a safety net.

## Pitfalls
- Caching per-user or per-project data under a key missing `user_id`/`project_id`, causing cross-tenant data leaks.
- Updating the database and forgetting to invalidate the cache (or updating cache before DB commit succeeds).
- Unbounded `@lru_cache` on methods (retains `self` forever) or on high-cardinality arguments.
- Caching negative/error responses for too long so a transient outage turns into a persistent failure.

## Example
```python
def update_project_settings(db, project_id: int, patch: dict):
    row = save_settings_in_db(db, project_id, patch)
    cache.delete(f"v1:project:{project_id}:settings")
    return row
```

## Typical questions
Use this guide when the question sounds like:
- stale data stays in cache after updating the database
- cache key leaks another user or project's data
- hot cache key expires and overwhelms the database
- estrategias de cache invalidacion TTL stampede ETag

## Agent checklist
- Was the bottleneck measured before adding the cache?
- Does the cache key include tenant/project/version scope to prevent cross-scope leaks?
- Are both maximum size and TTL (with jitter if hot) enforced?
- Does every write path invalidate the affected keys after the database commit succeeds?

## Related
Performance: Measurement, Big-O and Bottlenecks; Database: Indexes, Queries and N+1; Reliability: Timeouts, Retries and Circuit Breakers
""",
    ),
]
