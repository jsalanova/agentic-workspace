# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

- **Primary user:** A local solo software engineer (on macOS or Linux) supervising multiple AI coding CLI agents (`GitHub Copilot CLI`, `Antigravity CLI (agy)`, `Claude Code`, and `Shell`) across several local repositories simultaneously.
- **Core job:** Plan features, break them into verifiable subtasks, dispatch autonomous or semi-autonomous CLI agents in visible persistent terminals, inspect diffs and quality gates, and explicitly approve work before closing subtasks or tasks—without losing context between sessions.

## Product Purpose

Agentic Workspace eliminates context amnesia and brings real human observability and control to multi-agent software engineering. Instead of hidden background loops or ephemeral chat threads, agents externalize their plans onto a structured board (`Initiative → Epic → Task → Subtask`), read cascading context and local engineering knowledge via hybrid RAG, execute in persistent `tmux` sessions, and stop at explicit human quality gates.

Success means a developer can supervise multiple concurrent coding agents across repositories, know at a glance which session is working, waiting for input, done, or disconnected, and ship verified, reviewed code with confidence.

## Positioning

Unlike cloud-hosted autonomous coding sandboxes or single-provider IDE chats, Agentic Workspace is a 100% local, API-first, multi-CLI workbench running on `127.0.0.1`. It pairs a provider-agnostic terminal bridge (`tmux` + `aw` CLI) with cascading structured context, local Qdrant hybrid RAG (`Qwen3-Embedding-0.6B-Q` + BM25), isolated git worktrees, opt-in multi-agent Autopilot with per-role/per-task CLI and account routing, and mandatory human approval before closing subtasks.

## Operating Context

- **Runtime topology:** Docker Compose runs the FastAPI + SQLite backend, SPA frontend, and local Qdrant vector store (`127.0.0.1:8000`); a lightweight host bridge (`host/terminal_bridge.py` on `127.0.0.1:8765`) manages native `tmux` sessions, multi-CLI adapters, quota polling, and OS notifications on macOS (`launchd`/`osascript`) and Linux (`systemd --user`/`notify-send`).
- **Agent contract:** Agents running inside terminals interact with the workspace through the `host/aw` CLI (`aw context`, `aw board`, `aw start`, `aw doc`, `aw verify`, `aw commit`, `aw review`, `aw verdict`, `aw search`, `aw skill`, `aw shot`).
- **Primary surfaces:** Home overview, Project Kanban board, Task Workspace (`Subtasks`, `Code & Review`, `Docs & Notes`, `Activity`, `Settings` + persistent `TerminalDock`), Agent Center & Inbox, Initiatives, Todo/Reminders, Skills, Templates, Knowledge (RAG), Repositories, and Tools.

## Capabilities and Constraints

- **Confirmed capabilities:**
  - Hierarchy: `Initiative → Epic → Task` for multi-project planning and `Project → Task → Subtask` with acyclic dependencies, acceptance criteria, and 7-day auto-archiving of `DONE` tasks.
  - Cascading context: `Global context → Project context → Task scope + Notes + Docs → Repositories`.
  - Modes with distinct prompts and command guardrails: `Executor`, `Planner`, `Reviewer`, `Researcher`, and `Initiative`.
  - Safety & review primitives: automatic pre-execution `Checkpoints`, line-by-line `Code Review` with AI findings convertible into subtasks, configurable `Definition of Done` quality gates, isolated git worktrees with file-overlap detection, opt-in `Autopilot` loop (defaulting to manual subtask approval), and retrospective `Extract learnings`.
  - Local-only pragmatism: bound strictly to `127.0.0.1`, Host/Origin checks, no heavy auth layer, environment secret filtering before launching agents, versioned SQLite migrations and `.zip`/`.db` backups.
- **Technical constraints:**
  - Dual **macOS + Linux** parity is mandatory for all host scripts, notifications, screenshots, and service management.
  - All data stays local; embeddings and RAG run completely offline inside the local stack.
- **Terminology:** Always use `Project`, `Task`, `Subtask`, `Initiative`, `Epic`, `Checkpoint`, `Quality Gates / Definition of Done`, `Host Bridge`, and `Autopilot` (prefer `subtasks` over internal `slices` in user-facing copy).

## Brand Commitments

- **Name:** Agentic Workspace.
- **Voice:** Direct, technical, calm, and honest—never hyped or vague. System status and error messages must report ground truth (including host bridge reachability and exact recovery commands like `./host/run.sh`).

## Evidence on Hand

- `project_context.md`: Architecture, data model, workflows, and dual-OS development guidelines.
- `ROADMAP.md`: Completed Phases 0–2 and active Phase 3 roadmap (Host Execution Runner, PR/CI integration, Audit Log, A/B Benchmark Mode, E2E visual tests).
- `UPGRADING.md`: Multi-machine update and database migration workflow.
- Local live workspace database with real multi-repo projects (`AgenticWorkspace`, `DayTracker`, `NordOs`). No external marketing testimonials, pricing tiers, or public user metrics exist—never fabricate them.

## Product Principles

1. **Human control is the contract:** Mandatory human approval, reversible checkpoints, and explicit confirmations for destructive or autonomous actions come before convenience.
2. **Honest system state over optimistic UI:** Never fake a running, stopped, ready, or done status when the host bridge, WebSocket, git diff, or quality gate says otherwise.
3. **Zero context amnesia:** Decisions, specs, journal notes, skills, and retrospective learnings persist in structured files and RAG so every new agent session starts informed.
4. **Provider-agnostic pragmatism:** First-class routing across Copilot CLI, Antigravity (`agy`), Claude Code, and Shell—switching CLIs, models, or accounts per role or per task without lock-in.
5. **Dual-OS local reliability:** Every feature must run locally on both macOS and Linux with zero cloud dependency.

## Accessibility & Inclusion

- Target **WCAG 2.1 AA** across both dark (Rosé Pine) and light (Rosé Pine Dawn) themes: minimum 4.5:1 text contrast (including badges, metadata, and input placeholders), visible keyboard `:focus-visible` outlines, full keyboard operation for cards, tabs, modals, and terminal dock controls, and respect for `prefers-reduced-motion`.
