---
name: Agentic Workspace
description: Local multi-agent engineering workbench grounded in Rosé Pine tonal layering and high-signal operator clarity.
colors:
  canvas-dark: "#191724"
  surface-dark: "#1f1d2e"
  overlay-dark: "#26233a"
  hairline-dark: "#21202e"
  border-dark: "#403d52"
  border-strong-dark: "#524f67"
  ink-dark: "#e0def4"
  ink-secondary-dark: "#9a96b4"
  ink-muted-dark: "#8d89a8"
  iris-accent: "#c4a7e7"
  foam-signal: "#9ccfd8"
  pine-action: "#31748f"
  gold-warn: "#f6c177"
  love-danger: "#eb6f92"
  rose-heading: "#ebbcba"
  canvas-dawn: "#faf4ed"
  surface-dawn: "#fffaf3"
  overlay-dawn: "#f2e9e1"
  border-dawn: "#dfdad9"
  ink-dawn: "#575279"
  ink-secondary-dawn: "#5f5a7a"
  ink-muted-dawn: "#676282"
  iris-dawn: "#907aa9"
  pine-dawn: "#286983"
  gold-dawn: "#8c5a09"
  love-dawn: "#9b3d59"
typography:
  page-title:
    fontFamily: "system-ui, -apple-system, 'Segoe UI', sans-serif"
    fontSize: "21px"
    fontWeight: 650
    lineHeight: 1.2
    letterSpacing: "-0.025em"
  section-heading:
    fontFamily: "system-ui, -apple-system, 'Segoe UI', sans-serif"
    fontSize: "14.5px"
    fontWeight: 600
    lineHeight: 1.3
    letterSpacing: "0em"
  body:
    fontFamily: "system-ui, -apple-system, 'Segoe UI', sans-serif"
    fontSize: "14px"
    fontWeight: 400
    lineHeight: 1.5
    letterSpacing: "0em"
  label:
    fontFamily: "system-ui, -apple-system, 'Segoe UI', sans-serif"
    fontSize: "11.5px"
    fontWeight: 700
    lineHeight: 1.3
    letterSpacing: "0.07em"
  mono:
    fontFamily: "ui-monospace, 'SF Mono', Menlo, monospace"
    fontSize: "13px"
    fontWeight: 400
    lineHeight: 1.5
    letterSpacing: "0em"
rounded:
  xs: "6px"
  sm: "8px"
  md: "10px"
  lg: "12px"
  xl: "14px"
  pill: "999px"
spacing:
  xs: "4px"
  sm: "8px"
  md: "12px"
  lg: "16px"
  xl: "20px"
  page-x: "28px"
components:
  button-primary:
    backgroundColor: "{colors.iris-accent}"
    textColor: "{colors.canvas-dark}"
    rounded: "{rounded.sm}"
    padding: "6px 12px"
  button-secondary:
    backgroundColor: "{colors.overlay-dark}"
    textColor: "{colors.ink-dark}"
    rounded: "{rounded.sm}"
    padding: "6px 12px"
  button-approve:
    backgroundColor: "{colors.pine-action}"
    textColor: "#ffffff"
    rounded: "{rounded.sm}"
    padding: "6px 12px"
  badge-pill:
    backgroundColor: "{colors.overlay-dark}"
    textColor: "{colors.ink-dark}"
    rounded: "{rounded.pill}"
    padding: "1px 8px"
  surface-panel:
    backgroundColor: "{colors.surface-dark}"
    textColor: "{colors.ink-dark}"
    rounded: "{rounded.lg}"
    padding: "14px"
  input-field:
    backgroundColor: "{colors.canvas-dark}"
    textColor: "{colors.ink-dark}"
    rounded: "{rounded.sm}"
    padding: "8px 10px"
---

# Design System: Agentic Workspace

## Overview

**Creative North Star: "The Quiet Flight Deck"**

Agentic Workspace is a calm, high-signal engineering cockpit built on Rosé Pine (dark) and Rosé Pine Dawn (light). Like a modern flight deck, it stays visually quiet at rest so that real operational state—an agent working, a terminal waiting for human input, a bridge disconnect, a quality gate warning, or a task ready to close—cuts through immediately without visual fatigue during long coding sessions.

Hierarchy comes from flat tonal layering, crisp 1px structural borders, deliberate whitespace, and restrained semantic color rather than decorative gradients, colored glows, or heavy drop shadows. Every surface optimizes for Operate and Read clarity: predictable layout rhythm, keyboard-first ergonomics, scannable metadata, and honest failure states.

**Key Characteristics:**
- **Rosé Pine duality:** Composed dark (`main`) and warm paper light (`dawn`) themes with independent WCAG AA contrast calibration.
- **Flat tonal elevation:** Three stacked surface steps (`base → surface → overlay`) separated by 1px borders; drop shadows belong strictly to floating layers (modals, popovers, drawers, toasts).
- **Signal-driven color:** Iris owns primary focus and interactive selection; Foam/Pine signal verified/done states; Gold signals warnings and pending human decisions; Love signals errors, blockers, and destructive actions.
- **Keyboard-first operator craft:** Universal `:focus-visible` outlines, guarded workspace shortcuts, semantic tablists, and accessible dialogs.

## Colors

A muted, atmospheric neutral ramp anchors long reading and terminal sessions while semantic accents carry operational meaning with WCAG AA (≥4.5:1) legibility in both themes.

### Primary & Action
- **Iris Accent** (`#c4a7e7` dark / `#907aa9` dawn): Primary interactive CTA fills (`btn.primary`), active tab indicators, focus rings (`:focus-visible`), and selected filter/nav tinting.
- **Pine Action** (`#31748f` dark / `#286983` dawn): Positive approval actions (`Approve`, `Mark task Done`) paired with pure white text; also Dawn's primary success/done ink.

### Semantic Signals
- **Foam Signal** (`#9ccfd8` dark / `#286983` dawn): Live online dots, `DONE` status badges, passed checks, and positive confirmation text on dark surfaces.
- **Gold Warn** (`#f6c177` dark / `#8c5a09` dawn): `IN_PROGRESS` status, quality-gate warnings, budget alerts, unsaved draft badges, and terminals awaiting human input.
- **Love Danger** (`#eb6f92` dark / `#9b3d59` dawn): `CRITICAL` priority, `BLOCKED` tasks, verification failures, disconnected terminals, offline host bridge, and destructive actions.
- **Rose Heading** (`#ebbcba` dark / `#d7827e` dawn): Secondary structural subheadings inside drawers and modals.

### Neutrals & Surfaces
- **Canvas** (`#191724` dark / `#faf4ed` dawn): Root viewport ground, recessed inputs, code blocks, and terminal viewport background.
- **Surface** (`#1f1d2e` dark / `#fffaf3` dawn): Primary cards, Kanban columns, sidebar, drawers, and modals.
- **Overlay** (`#26233a` dark / `#f2e9e1` dawn): Interactive controls (secondary buttons, subtask cards, pills/badges, active tabs) sitting one step above `surface`.
- **Borders** (`#21202e` hairline, `#403d52` default, `#524f67` strong dark; `#dfdad9` default dawn): Crisp 1px structural boundaries.
- **Ink Ramp** (`#e0def4` primary, `#9a96b4` secondary, `#8d89a8` muted dark; `#575279` primary, `#5f5a7a` secondary, `#676282` muted dawn): Calibrated so even muted metadata and input placeholders clear 4.5:1 on their host surfaces.

### Named Rules
**The Quiet Surface Rule.** Badges and status pills always sit on `overlay` (`#26233a` dark / `#f2e9e1` dawn) with a 1px `border` (`--hl-med`) rather than mid-tone fills, guaranteeing ≥4.7:1 contrast across every semantic ink color without neon saturation.

**The Honest Signal Rule.** Green/Foam never represents an abnormal exit, an offline bridge, or a gate with warnings; warnings use Gold and broken connections use Love with an explicit recovery action.

## Typography

**UI Sans:** `system-ui, -apple-system, "Segoe UI", sans-serif` for zero-latency native legibility across macOS and Linux.
**Technical Mono:** `ui-monospace, "SF Mono", Menlo, monospace` strictly for real code, diffs, git refs, CLI commands, token counts, IDs, and `xterm.js` terminals—never as decorative styling.

### Hierarchy
- **Page Title (`<h1>`)** (650 weight, 21px, line-height 1.2, tracking `-0.025em`): Active surface title (`Improve NordOS`, `Home`, `Agents`, `Tools`).
- **Section Heading (`<h2>`)** (600 weight, 14.5px–18px, line-height 1.3): First heading level below `<h1>` on every view; never skip from `<h1>` to `<h3>` or `<h4>`.
- **Body** (400 weight, 14px, line-height 1.5, prose max-measure `78ch`–`86ch`): Descriptions, Markdown documents, journal notes, and review feedback.
- **Compact UI / Controls** (500–600 weight, 12px–13.5px): Buttons, tabs, card metadata, and form fields (16px floor on mobile drawer inputs to prevent iOS Safari focus zoom).
- **Uppercase Labels** (700 weight, 11.5px minimum, tracking `0.07em`, uppercase): Sidebar group labels (`Projects`, `Library`, `System`) and Kanban column headers. Never drop functional text below 11px.

## Layout

- **Application Shell:** CSS Grid two-column layout (`260px` expanded sidebar / `64px` collapsed icon rail + `1fr` flexible main column with `min-width: 0`). Below `768px`, the sidebar collapses to a `64px` rail and expands as an overlay drawer (`z-index: 60`).
- **Workspace Page Rhythm:** Topbar (`18px 28px` desktop, `12px 16px` mobile) with breadcrumb, title, status metadata, wrapped action cluster, and a maximum of 5–6 top-level tabs; optional inner segmented sub-bar (`10px 28px 0`) for grouped views; scrollable content body (`14px 28px 20px`) above the persistent resizable `TerminalDock`.
- **Adaptive Kanban & List:** Desktop Kanban auto-compacts empty lanes (`minmax(126px, 0.58fr)`) so populated columns expand generously (`minmax(172px, 1.75fr)`) with zero horizontal overflow at `1280px`; a `Board | List` segmented toggle exposes full-width rows; below `768px`, Kanban switches to a horizontal status pill filter defaulting to `All` over vertically stacked cards.
- **Breakpoints:** `1100px` (two-column detail/editor stacks to single column), `900px` (code review diff layout stacks), `768px` (mobile shell, wrapped header actions, mobile status pills, hidden secondary controls folded into `⋯`).

## Elevation & Depth

**The Flat-Deck Rule.** Resting workspace content—panels, Kanban columns, subtask cards, sidebar navigation, and quota groups—uses **flat tonal layering** (`canvas → surface → overlay`) plus crisp `1px` borders (`--hl-low` / `--hl-med`). No colored glows, no decorative drop shadows, and no card-inside-card nesting for grouped content.

**Shadow Vocabulary (Floating Layers Only):**
- **Popovers & Menus** (`0 8px 24px rgba(0, 0, 0, 0.35)`): Dropdown menus (`ModeMenu`, `AutopilotMenu`, `⋯` overflow menu).
- **Floating Error Toast** (`0 12px 32px rgba(0, 0, 0, 0.42)`): Global dismissible error banner (`z-index: 70`, always above modals).
- **Command Palette & Modals** (`0 18px 60px rgba(0, 0, 0, 0.27)`): Centered dialogs over a `rgba(0, 0, 0, 0.5)` backdrop (`z-index: 20`).
- **Side Drawer** (`-20px 0 60px rgba(0, 0, 0, 0.13)`): `SubtaskDrawer` sliding from the right edge (`z-index: 10`).

## Shapes

- **Corner Radius Scale:** Tight controls and menu items (`6px`), buttons/inputs/tabs (`8px`), nav pills and subtask cards (`9px–10px`), panels/columns/modals (`12px–14px`), and status badges/toggles (`999px` full pill).
- **No Side-Tab Stripes:** Active navigation items and error banners use a full 1px border plus subtle surface tint—never an overlapping 3px left-edge stripe on a rounded box.

## Components

- **Buttons (`.btn`):** Compact operator triggers (`8px` radius, `6px 12px` default, `2px 8px` `.small`). Variants: Primary (`--iris` fill, `--base` text, 600 weight), Secondary (`--overlay` fill, `--hl-med` border), Approve/Good (`--pine` fill, `#fff` text), Danger (`--love` text on `--overlay`). Hover shifts border to `--iris`; disabled lowers opacity to `0.45`; `:focus-visible` shows a `2px solid var(--iris)` outline with `2px` offset.
- **Badges & Status Pills (`.badge`, `.term-state-pill`):** Full-pill metadata tags (`1px 8px`, `11px`, 600 weight) on `--overlay` with `1px solid var(--hl-med)` border, pairing semantic color with explicit text or status dot.
- **Inputs & Editors (`.input`, `.md-editor`):** Recessed `--base` fill, `1px solid var(--hl-med)` border, `8px` radius, `--subtle` placeholders (`opacity: 1`). Focus highlights border and ring in `--iris` (`.md-editor:focus-within` rings the composite editor frame).
- **Subtask Cards (`.card` + `.card-open` + `.card-foot`):** Elevated `--overlay` card containing a semantic full-width `<button className="card-open">` for keyboard opening, plus sibling `.card-foot` holding contextual action buttons and a keyboard-accessible status `<select>`.
- **Navigation & Tabs (`.nav-item`, `.task-tabs-bar`, `.seg`):** Sidebar items use tinted pill fills (`15% --iris` + `32%` border); primary workspace tabs use a bottom `2px --iris` active bar; secondary in-tab switches use segmented `.seg` controls.
- **Host Bridge Status Pill (`.bridge-pill`):** Compact sidebar-footer health indicator showing a colored dot (`online` Foam/Pine, `offline` Love, `checking` Gold) and click-to-recheck / `./host/run.sh` recovery dialog.
- **Terminal Dock (`.dock`):** Persistent bottom drawer with a keyboard- and pointer-resizable `role="separator"` handle (`touch-action: none`), semantic `role="tablist"` session tabs with live state indicators (`working`, `needs input`, `done`, `disconnected`), and sibling close buttons.

## Do's and Don'ts

### Do:
- **Do** use the semantic Rosé Pine token pairs (`--base`, `--surface`, `--overlay`, `--hl-med`, `--text`, `--subtle`, `--muted`) and verify ≥4.5:1 contrast in both `main` and `dawn`.
- **Do** keep every interactive element natively keyboard-accessible (`<button>`, `<select>`, `:focus-visible`, `useFocusTrap` on modals/popovers, `Escape` to dismiss).
- **Do** surface bridge, git, and API failures inline near the action with plain-language recovery steps (`role="alert"`).
- **Do** keep top-level tab bars at 5–6 items max, grouping secondary views into segmented sub-bars.
- **Do** use flat tonal layering and hairline dividers inside panels instead of nesting bordered boxes.

### Don't:
- **Don't** add colored glow `box-shadow`s, violet gradients on brand marks, or 3px left-edge side-tab stripes on rounded boxes.
- **Don't** nest `<button>` elements inside clickable `<div>` cards or tabs—keep the primary trigger and secondary actions as siblings.
- **Don't** ship functional text smaller than `11px` or apply `opacity` reductions to muted text that push contrast below `4.5:1`.
- **Don't** skip heading levels (`<h1>` straight to `<h3>` or `<h4>`) or strip `:focus-visible` outlines with bare `outline: none`.
- **Don't** display optimistic `"running"`, `"done"`, or `"Ready"` badges when a host bridge call failed, a socket closed abnormally, or quality gates carry warnings.
