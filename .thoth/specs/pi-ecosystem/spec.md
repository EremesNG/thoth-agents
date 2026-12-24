# Pi Ecosystem Specification

## Purpose

Durable behavior for pi-ecosystem.

## Requirements

### Requirement: Shared Pi ecosystem contract package

`@thoth-agents/pi-core` MUST define the name, version and payload type of every cross-package Thoth Pi channel introduced through it, including subagent usage, MUST wrap payloads in an envelope carrying version, source package, session ID, timestamp and data, and its subscribe helper MUST ignore payloads with an unsupported version, foreign session filter mismatch or invalid shape instead of throwing; producers MUST publish complete snapshots after each state change and in answer to a request for their session, except that where a channel requirement explicitly permits bounded coalescing of specified changes, the producer MAY instead publish one complete snapshot carrying the latest state for the changes coalesced within that bound.

#### Scenario: Shared Pi ecosystem contract package

- **GIVEN** a producer and a consumer using pi-core in one Pi session
- **WHEN** the consumer subscribes, requests the snapshot, and then several changes occur that the channel requirement permits coalescing within one bound
- **THEN** it receives the current full snapshot for its session, later one complete snapshot with the latest state for that bound and snapshots after every other change, while malformed or other-version payloads are ignored

### Requirement: Thoth Pi task-list extension

The Thoth Pi task-list package (published under the `@thoth-agents` scope as a fork of the juicesharp rpiv 2.12.0 task-list package) MUST register the session task-list tool with the upstream 2.12.0 schema and transition rules extended by an atomic `batch` action whose ordered create/update/delete ops may reference tasks created earlier in the same call through call-scoped refs, by a create-time status of the initial status, in_progress or completed, without limiting how many tasks are in progress, and by an optional `group` on create, update and batch ops; tasks MUST record creation and completion times, and when a new prompt epoch is recognized the package MUST persist one snapshot marking every completed task not yet archived as archived without changing its status, restored by branch replay; it MUST reconstruct the session list from the branch on session start, tree navigation and compaction, MUST publish its full session snapshot on the pi-core task-list state channel after each change and in answer to a request, MUST add the open tasks to the model context before each agent start when any exist using an API detected at runtime that degrades without failing on the minimum supported Pi, and MUST show only the current session's list through its pi-core work-panel section and the sidebar Todos panel; those compact views MUST exclude archived tasks, MUST group tasks by explicit group or by the first subject token before `: ` shared by at least two tasks with the prefix stripped, keeping each group contiguous under one heading, summarizing completed non-archived members of an active group as one trailing `✓ N done` row, and collapsing a fully completed group to one `✓ <group> (N)` line; compact views MUST keep only the two most recent top-level completed entries and count all remaining non-archived tasks, including members of hidden completed groups, in one `+N done` summary merged with any height overflow; they MUST order groups and ungrouped tasks by their most active status in_progress, unblocked pending, blocked pending, then completed, with members of a group in the same order and completed tasks most recent first, MUST style in_progress, pending, blocked and completed rows distinctly, and on overflow MUST hide completed tasks first and then the latest-created pending tasks while keeping in_progress tasks, reporting the hidden non-archived tasks with exact `+N pending` and `+N done` lines; Enter on any Todos row, heading or summary line and the `/todos` command when custom UI is available MUST open one panel built on the pi-core history panel shell with the full current list including archived tasks grouped by status, while `/todos` without custom UI keeps its text output; `/todos` and the panel MUST keep all non-deleted tasks visible, including archived tasks and fully completed lists, across prompt epochs; only compact views exclude archived tasks.

#### Scenario: Thoth Pi task-list extension

- **GIVEN** a session with two archived completed tasks, a `pi-1.4` group of three tasks (one in_progress, one pending, one completed this epoch) and an ungrouped pending task blocked by another
- **WHEN** the work panel and sidebar render with room for every row
- **THEN** both show the `pi-1.4` heading first with its in_progress row and activeForm, then its pending row, then a completed-styled `✓ 1 done` summary, all without the `pi-1.4` prefix, followed by the blocked ungrouped row with its blocker id, omit the archived tasks, and after a restart the same two tasks stay archived while `/todos` lists all tasks including the archived ones grouped by status

### Requirement: Thoth Pi render kit

`@thoth-agents/pi-core` MUST define a versioned render-kit contract and a process-wide registry for it; `@thoth-agents/pi-thoth-theme` MUST implement and register that kit for its own session while its tool styling is enabled and MUST withdraw only its own registration; first-party Pi packages MUST look up the kit at render time for their tool calls, tool results, custom messages and above-editor widgets, MUST keep a render shell that does not depend on kit availability, MUST render through the kit when present, MUST render native output equivalent to the Pi default tool shell without nested frames when it is absent, and MUST NOT depend on the theme package.

#### Scenario: Thoth Pi render kit

- **GIVEN** a Pi session with the theme and a first-party producer
- **WHEN** a producer tool, message or widget renders with the theme active and again with the theme absent
- **THEN** it shows the theme frame and roles in the first case and native unframed output in the second, regardless of extension load order

### Requirement: Antigravity bridge terminal stream guarantee

Every Antigravity bridge provider stream MUST end with exactly one terminal event (stop, toolUse or error), MUST fail with an explicit error instead of waiting silently beyond its configured startup, queue and inactivity bounds (disabled caps stay disabled), and MUST deliver the final outcome of an agy turn that settled while a replay round trip was outstanding to the matching continuation call.

#### Scenario: Antigravity bridge terminal stream guarantee

- **GIVEN** an Antigravity-backed Pi turn
- **WHEN** the driver task throws, an internal wait exceeds its bound, or agy settles during a outstanding replay
- **THEN** the stream ends once with an explicit error or the retained final response, and the next call is not blocked

### Requirement: Subagent stall diagnostics

A pi-subagents stall failure MUST report time since the last session event, the last event type, active tracked tools with their idle time, whether the agent settled after its last start, and outstanding orchestrator questions; the agent-settled status MUST NOT be presented as success and the orchestrator-response heading MUST be shown only for completed tasks.

#### Scenario: Subagent stall diagnostics

- **GIVEN** a child whose prompt does not resolve after it emitted agent_settled
- **WHEN** the stall watchdog fires
- **THEN** the structured error contains those diagnostics, the settled status is shown neutrally, and the result heading marks any text as partial

### Requirement: Claude bridge keeps appended instructions current

`@thoth-agents/pi-claude-bridge` MUST, for a resumed Claude Code session within one recording epoch, deliver through Claude Code's conversation-context channel the appended system instructions that changed since the latest ones the model has been given (including a return to the recorded value or an empty value) as the added, changed and removed top-level blocks labeled as superseding the same blocks of earlier versions, falling back to the full current appended instructions when blocks cannot be identified unambiguously, MUST keep every delivered context value within Claude Code's inline limit by splitting larger updates, MUST deliver nothing extra when they are unchanged, and MUST NOT disable Claude Code system prompt recording or replace the recorded system prompt; a Claude Code session forked or rewritten from recorded records keeps the recorded system prompt and MUST treat as already given only that system prompt and the instruction updates carried by the records it keeps, so updates delivered after the cut are delivered again, MUST deliver the full current appended instructions when it cannot establish which updates the kept records carry, MUST preserve this state across Pi restarts, and a session written from Pi's history MUST start a new epoch whose recorded system prompt carries the current appended instructions.

#### Scenario: Claude bridge keeps appended instructions current

- **GIVEN** a resumed Claude Code session whose large appended instructions changed in one small block after it started
- **WHEN** the next prompt runs through the bridge
- **THEN** the model receives that changed block inline in its context, unchanged blocks are not resent, and the recorded system prompt and its cache prefix stay unchanged

### Requirement: Render kit output reuse

First-party Pi transcript tool-call, tool-result and custom-message renderers whose inputs are fixed at component creation and that render through the Thoth render kit MUST reuse their rendered lines for repeated renders at the same width while the same kit remains registered, and MUST recompute after `invalidate()`, a width change, or a kit change, without altering rendered output; live above-editor widgets and overlays are excluded.

#### Scenario: Render kit output reuse

- **GIVEN** a completed kit-rendered transcript tool or message card
- **WHEN** the host renders it repeatedly at the same width with the same registered kit
- **THEN** the card body is built once and identical lines are returned until invalidation, a width change, or a kit change

### Requirement: Thoth Pi tool definition registry

`@thoth-agents/pi-core` MUST provide a process-wide registry where first-party Pi packages publish the tool definitions they register, returning a per-instance handle, resolving a tool name to its most recent live publication, and letting a handle withdraw only its own entries; first-party packages that register tools MUST publish them only from interactive sessions with a UI and withdraw them on session shutdown.

#### Scenario: Thoth Pi tool definition registry

- **GIVEN** a first-party package registered a tool with Pi
- **WHEN** another first-party package looks the tool up by name in the registry
- **THEN** it receives the full definition including its renderers without re-evaluating the owning extension

### Requirement: Subagent viewer tool rendering

The subagents thread viewer MUST resolve tool definitions from the tool definition registry before re-evaluating any extension source; when a render kit is registered it MUST NOT re-evaluate extension sources and MUST render tool calls and results through the kit's tool-renderer resolution when the kit provides it, following the theme's respected-package ownership for tools whose definitions are cheaply available and using the generic kit card otherwise; when no kit is registered it MUST keep native rendering.

#### Scenario: Subagent viewer tool rendering

- **GIVEN** a render kit is registered and a subagent used a tool from an already-loaded extension
- **WHEN** the user opens that subagent in the viewer
- **THEN** the tool card renders through the kit without re-evaluating the extension source

### Requirement: Render kit result borders

Themed tool and notification cards that render through the Thoth render kit or the theme tool renderers and draw an error-colored border for failed results MUST draw the theme `success` color for affirmative terminal success, the theme `error` color wherever an error border is drawn today (including cancellation where it is red), except that the still-running shell/generic rule in the next sentence takes precedence over this error-color rule, and the theme `accent` color for every other non-error state, consistently across every part of the same card. A shell or generic tool card (bash, PowerShell, generic renderer) that is still running, even with partial output or a partial error flag, MUST show the running form of the standard tool status footer and the `accent` border until it finishes, and only completion changes its footer (to the terminal form of the standard tool status footer, whose summary carries the exit code for shells) and border; in the subagents thread viewer, tool items that are still running MUST be rendered as running, with or without a kit. Cards without a result-driven error border are unchanged.

#### Scenario: Render kit result borders

- **GIVEN** a themed bash card that has already produced output
- **WHEN** it is still running and then completes
- **THEN** it shows the standard running footer and the accent border while running, and after completion the standard terminal footer with the completed status icon and the success border for exit code 0 or the failed status icon and the error border for a failure

### Requirement: Claude bridge projects Pi prompt sections

`@thoth-agents/pi-claude-bridge` MUST project the content of every Pi `systemPromptOptions.sections` entry that Pi would render into the prompt sent to Claude Code exactly once, applying built-in slot overrides as Pi does and rendering other sections in Pi's tag-wrapped form.

#### Scenario: Claude bridge projects Pi prompt sections

- **GIVEN** a Pi extension sets a non-built-in prompt section with a truthy value
- **WHEN** the bridge sends that turn to Claude Code
- **THEN** the appended system prompt contains that section exactly once in Pi's tag-wrapped form

### Requirement: Claude bridge discloses MCP tool names

`@thoth-agents/pi-claude-bridge` MUST, when it serves Pi tools over its MCP server, tell the model that plain Pi tool names in instructions refer to the prefixed MCP tools.

#### Scenario: Claude bridge discloses MCP tool names

- **GIVEN** Pi tools are served as `mcp__custom-tools__<name>`
- **WHEN** the bridge projects the system prompt
- **THEN** the prompt states that a plain name `X` refers to `mcp__custom-tools__X`

### Requirement: Standard tool status footer

`@thoth-agents/pi-core` MUST define a render-kit contract that produces the tool card status footer from a status and the tool render context, with a plain-text fallback when no kit is registered; `@thoth-agents/pi-thoth-theme` MUST implement it so that every running first-party tool card (theme built-ins and kit producers) shows the theme working animation frame for the configured icon mode, or the static running glyph for that mode when the animation intensity is `minimal` or `off`, and elapsed time, and every finished tool card shows the theme completed or failed status icon for the configured icon mode, the elapsed time and the tool optional summary.

#### Scenario: Standard tool status footer

- **GIVEN** a themed read, bash or subagent tool card with Nerd icons
- **WHEN** it is running and then finishes
- **THEN** its footer shows `<pyramid frame> · <elapsed>` while running (`◐ · <elapsed>` when the animation intensity is `minimal` or `off`) and `<completed icon> · <elapsed>[ · summary]` or `<failed icon> · <elapsed>[ · summary]` after finishing, and in ASCII mode the ASCII frame, separator and status icons

### Requirement: Thoth Pi question tool

The `@thoth-agents/pi-questions-user` package MUST register `ask_user_question` with a schema of questions carrying `header`, `question`, optional `multiple` and options with `label` and optional `description`, `preview` and `recommended` (several allowed per question), with no ids, option values, types, context or UI label fields and no declared maximum on questions or options; for model calls the UI MUST always offer a free-text answer and per-option notes using fixed English controls, while question-service requests MAY disable free text per question; it MUST return to the model `User has answered your questions: "<question>"="<answer>"` entries with multi-select answers joined by `, `, notes as `(note: <text>)`, `Unanswered` for missing answers and a dismissal message without answers; MUST fall back to sequential select/input without custom UI and return `no_ui` without UI; its TUI MUST use one preview layout usable on narrow terminals and show a final Submit review tab before submitting multiple questions or a multi-select question.

#### Scenario: Thoth Pi question tool

- **GIVEN** a root session with the TUI
- **WHEN** the model asks two questions, one multi-select with two recommended options and previews, and the user picks options, adds a note and submits from the Submit tab
- **THEN** previews render in the single layout, both recommended options show a badge, and the model receives `"<question>"="<label> (note: <text>), <label>"` entries in the OpenCode template

### Requirement: Thoth Pi work panel

`@thoth-agents/pi-core` MUST define a versioned work-panel contract with a process-wide provider registry; first-party packages that show live work above the editor (subagents, task list, background tasks) MUST register sections through it instead of installing their own above-editor widgets or panel navigation handlers; the host MUST install exactly one panel widget and one panel input listener per UI session, MUST render compact sections with one heading and counter each, one line per rendered item, a total height budget with exact `+N more` overflow counts, and semantic theme roles for status glyphs, names, secondary text and metrics; MUST let a provider mark items it prefers to drop first on overflow and label their exact dropped count with its own summary line (such as `+N done`), and MUST let a provider make its section heading and summary lines selectable so that Enter opens that provider's own UI; for sections that opt in to prompt retention the host MUST track a prompt epoch that advances when a run starts with exactly the observed text of an interactive or RPC prompt submitted while the agent was idle, MUST compare each run's starting prompt exactly with the retained text it observed for idle interactive or RPC submissions and MUST NOT advance the epoch for a run whose prompt matches none of them (including prompts queued while streaming), and MUST track the agent idle state; MUST render running items, done items until 10 seconds after they ended (at most the three most recent), and failed items (including cancelled) while they ended in the current epoch or until 30 seconds after they ended, whichever is later; MUST keep such a section expanded while any running or lingering item remains, MUST otherwise collapse the section, whether the agent is busy or idle, to one selectable summary line whose Enter opens that provider's history panel, and MUST refresh at each linger boundary; providers MUST let the user close a finished item, hiding it from the panel without removing it from history; the host MUST keep a single selection, MUST be focused with ← only from an empty, focused root editor with no overlay or dialog open and released with Esc, MUST leave unfocused ↑/↓ to the editor, MUST end the panel with a hint row listing only the actions available for the selected item, MUST let a provider with a custom open action show its own UI and otherwise show item details in a framed opaque card of stable size whose ↑/↓ stays within the opened section, MUST close that card only when another UI actually takes focus, and MUST expose a read-only focus-guard query so other key handlers in those packages consume nothing outside the focused root editor; while an editor-slot replacement is rendered, the section, selection, focus and hint-row presentation rules above MUST yield to the one-line summary of the requirement Work panel summary while the editor is replaced, while provider registration, prompt retention and linger tracking, item closing and detail-card rules continue to apply.

#### Scenario: Thoth Pi work panel

- **GIVEN** subagents and background tasks opted in, 55 completed subagents from earlier prompts, and a busy prompt in which one subagent completes and one background task fails
- **WHEN** 10 seconds pass, the agent becomes idle, and a new prompt runs 40 seconds after the failure
- **THEN** the completed subagent row disappears after 10 seconds, the failed background row stays until that new prompt, afterwards Agents and Background each render as one summary line with session done/failed counts, Enter on the Agents summary opens the subagents history panel, and `/bg` still lists the failed task

### Requirement: Render kit semantic icons

`@thoth-agents/pi-core` MUST let a registered render kit optionally supply semantic icons (UI punctuation, navigation, motion frames and named icons) through an optional v1 lookup member that legacy v1 kits may omit, and first-party Pi packages MUST resolve those icons and their status glyphs for rendered UI through the registered kit when it provides them, keeping their current native glyphs when no compatible kit or member is available; model-facing text MUST NOT depend on the icon mode.

#### Scenario: Render kit semantic icons

- **GIVEN** the theme kit is registered with Nerd icons
- **WHEN** a subagent, bridge, task-list or work-panel row renders a completed status
- **THEN** it shows the theme completed icon, and without a registered kit it shows its current native glyph

### Requirement: Background task history panel

`@thoth-agents/pi-background-tasks` MUST provide a history panel built on the pi-core history panel shell that lists every current-session task, including expired and dismissed ones, newest first, and shows each task's status, command, timing, exit or error metadata and its retained log paged in bounded pages with a visible notice when earlier output was lost to retention; it MUST open from the Background summary line, from Enter on a background row with that task selected, and from the `/bg` command, and MUST let the user stop a running task with a confirmed close action.

#### Scenario: Background task history panel

- **GIVEN** a session with a dismissed completed task and a running task
- **WHEN** the user runs `/bg`
- **THEN** both tasks are listed newest first, selecting the completed task shows its metadata and paged log, and pressing x twice on the running task stops it

### Requirement: Thoth theme icon modes

`@thoth-agents/pi-thoth-theme` MUST accept an `icons` setting of `nerd`, `unicode` or `ascii`, MUST default to `nerd` when omitted or malformed, and in `unicode` mode MUST supply the native glyph set for semantic icons and status glyphs, substituting a Unicode glyph wherever the native fallback is itself a Nerd glyph.

#### Scenario: Thoth theme icon modes

- **GIVEN** `pi-thoth-theme.json` with `"icons": "unicode"`
- **WHEN** a work-panel row renders a completed status
- **THEN** it shows the native Unicode completed glyph instead of the Nerd icon

### Requirement: Bundled Pi extension packages

Each first-party Pi extension package MUST declare as its Pi extension entry one generated single-file bundle with a `.ts` extension that inlines pi-core and every dependency except the host-provided `@earendil-works/*` and `typebox` modules and declared per-package exceptions, MUST ship the bundle and its runtime assets in its published files, and MUST NOT require pi-core or other inlined dependencies at runtime.

#### Scenario: Bundled Pi extension packages

- **GIVEN** a first-party Pi extension package installed from npm without sibling host SDK copies
- **WHEN** Pi loads it
- **THEN** Pi transpiles one bundle file through its aliases, no duplicate host SDK module is loaded, and the extension activates with its runtime assets available

### Requirement: Version-tolerant pi-core registries

pi-core render-kit and tool-definition registries stored on `globalThis` MUST use keys that include their contract version, and consumers MUST fall back to their no-registry behavior when a stored record does not match the expected shape; the work panel MUST keep one version-independent ownership slot so that exactly one panel widget and one panel input listener exist per UI session across pi-core copies, and a copy with an incompatible work-panel contract MUST install no host and register no section instead of throwing.

#### Scenario: Version-tolerant pi-core registries

- **GIVEN** two extensions bundled with different pi-core versions in one Pi UI session
- **WHEN** both look up the registries and register work-panel sections
- **THEN** one panel widget and one input listener exist, compatible sections share it, an incompatible copy contributes no section, and neither extension throws

### Requirement: Pi question focus over panel overlays

The `ask_user_question` TUI MUST occupy the editor area without covering the chat, MUST keep keyboard input while expanded even when the subagents, task-list or background history overlay or the work-panel detail card is opened and closed, MUST collapse with Ctrl+] to a one-line dock that returns keyboard input to the root editor and re-expand with Ctrl+] while open, and MUST mark its tool-call card as collapsed while collapsed; the subagents history overlay, the task-list history overlay and the work-panel detail card MUST close only their own overlay handle, so that closing one never removes, hides or unfocuses another, and when the focus target restored on close is no longer mounted they MUST focus the expanded questionnaire or otherwise the currently mounted root editor; collapsing, answering or cancelling the question MUST NOT take focus from a still-visible foreign overlay.

#### Scenario: Pi question focus over panel overlays

- **GIVEN** the subagents or task-list history overlay is open
- **WHEN** the root agent asks a question, the user closes the history overlay, collapses the question, types in the editor and expands it again
- **THEN** the chat stays uncovered and scrollable, the questionnaire receives keyboard input when expanded, the editor receives it when collapsed, the tool-call card shows the collapsed state, and the user's answer is returned

### Requirement: Shared Pi panel shell

pi-core MUST export panel primitives (titled frame, cell-width truncation, keyboard plus SGR/urxvt/X10 mouse and wheel parsing, cursor-centered viewport, selectedBg row, hint rows, dirty-discard confirmation, owned-overlay host) and a list-editor shell; Pi list editors MUST render through the shell, and history panels and the work-panel detail card MUST use the primitives; the history panel shell MUST render one English footer hint row built from adapter-provided hint metadata for the current selection without duplicating hints in the header, an English clickable `✕ Close` that never overlaps header content, a `?` help overlay of all bindings and a position indicator showing tail-follow or unseen new lines, and MUST offer a list-summary slot, variable-height header rows, item groups, a `/` filter, numbered views and item actions as adapter opt-ins; apart from that shared chrome, history panels that do not opt in MUST keep their interaction model, and every panel overlay MUST open through `openOwnedOverlay`.

#### Scenario: Shared Pi panel shell

- **GIVEN** the todo, background-task and subagents history panels
- **WHEN** each opens and receives keyboard or wheel input
- **THEN** all share the primitives, the English footer, `✕ Close` and `?` help and open through `openOwnedOverlay`, the background panel keeps its stop and paging bindings, and only the subagents panel shows groups, filter, views and actions

### Requirement: Pi task state channels

pi-subagents and pi-background-tasks MUST publish current-session task summary snapshots on versioned pi-core channels after each change and on request, containing only identity, status, agent/model/effort or kind, lifecycle times, usage/cost, exit and short preview fields, never prompts, transcripts, results, commands, environment or logs; pi-subagents MUST publish task additions, removals, status changes and on-request snapshots immediately and, as a bounded exception to publishing after each change, MAY coalesce changes that only affect activity, usage or preview fields into at most one complete publication per 150 ms per session carrying the latest state; the subagents snapshot MUST also carry a bounded set of the session's persisted task summaries selected by highest cost with the same fields; subagent usage MUST be published only on the pi-core usage channel and the Thoth status line MUST consume it from there.

#### Scenario: Pi task state channels

- **GIVEN** four running subagents streaming in one session
- **WHEN** their activity updates arrive within one 150 ms window and then one of them completes
- **THEN** at most one activity snapshot is published for that window carrying the latest state of all four, and the completion is published immediately

### Requirement: Discoverable work-panel registry

pi-core MUST let consumers other than the host list registered work-panel sources with id, label, priority, contract version, a per-source monotonic revision that increases on registration and every provider change, and the provider's summary counts, subscribe to registration, removal and source changes, read each source's rows as data-only values bounded by a requested maximum and the source row cap, and invoke a source's open, history and close actions by source and row id; work-panel rows MUST contain no functions, and the work-panel contract version MUST be 2.

#### Scenario: Discoverable work-panel registry

- **GIVEN** the subagents, background-tasks and task-list sources registered
- **WHEN** a consumer lists sources, subscribes and a subagent finishes
- **THEN** it sees three sources with their summary counts, receives a change for the subagents source with a higher revision and updated counts, reads that source's rows as plain data within its bound, and can open the item through the action API

### Requirement: Provider rate-limit registry

pi-core MUST provide a process-wide, version-tolerant registry of provider rate-limit windows that bridges in root or subagent sessions report to and consumers can list and subscribe to, containing only status, utilization fraction, reset and observation times, window type, overage flags and the observing session id; the Claude bridge MUST report every rate-limit event to it, and subagent cards MUST show an active warning observed by their own session.

#### Scenario: Provider rate-limit registry

- **GIVEN** a subagent running on the Claude bridge
- **WHEN** its query receives a warning rate-limit event
- **THEN** the registry lists that window with the child session id, a consumer subscribed in the root session is notified, and the subagent's card shows the warning with its reset time

### Requirement: Subscription provider cost and on-demand quota

the Antigravity bridge MUST report an API-equivalent message cost from raw billing tokens for every message, resolving rates from Pi's bundled catalog, then a cached models.dev provider catalog, then a proxy model for Orchestrator slugs, then an offline-available terminal proxy model, so no slug is unpriced, without a bridge-owned numeric price table; the Junie bridge MUST report per-message cost from Junie usage deltas, the theme MUST treat `antigravity` and `junie` as default subscription providers, and provider quota MUST only be fetched on demand through `/agy quota`, `/claude quota` and `/junie quota`, never periodically, and `/junie quota` MUST NOT spend model inference.

#### Scenario: Subscription provider cost and on-demand quota

- **GIVEN** an Antigravity session on a slug absent from the bridge's former mapping (e.g. gemini-4-neon or gemini-pro-orchestrator-neon) and a Junie session
- **WHEN** turns complete and the user runs `/claude quota` and `/junie quota`
- **THEN** each Antigravity message cost equals catalog rates for its billing tokens (proxy model for Orchestrator), Junie message cost equals its usage delta, the status line marks both `(sub)`, and each quota command prints without sending a model prompt

### Requirement: Thoth Pi sidebar

`@thoth-agents/pi-sidebar` MUST render a read-only right sidebar in Pi fullscreen and regular modes through guarded, owner-checked layout adapters that fall back to no sidebar with a diagnostic, MUST offer Session, Workspace, work-panel source and Cost panels that can be shown, hidden and reordered with persisted order and visibility, including through a `/sidebar settings` overlay, MUST default to a 50-column width that the user can resize through `/sidebar resize`, settings and fullscreen divider drag without a keyboard shortcut down to a 36-column minimum, following the pi-atelier auto-hide rules, MUST render atelier-style themed panel chrome with per-panel icons and colors and per-element row colors drawn from the active theme roles, work-panel header summaries and detail-command footers, a Workspace path abbreviated like the editor border with changed-file and line counts versus HEAD, and a subagent cost-share panel with a `/sidebar cost` curves view, and MUST declare the work-panel sources it displays through a pi-core UI-preferences registry so the work panel neither renders nor selects nor focuses them while their sidebar panels are visible.

#### Scenario: Thoth Pi sidebar

- **GIVEN** a 160-column fullscreen session with a running subagent, two todos and modified files and no saved width
- **WHEN** the sidebar is visible with Agents, Todos, Workspace and Cost panels
- **THEN** the sidebar is 50 columns wide, `/sidebar resize` cannot shrink it below 36, each panel shows its themed title with a summary, Agents and Todos show their detail commands, Workspace shows `~`-abbreviated path and `Changed N files +A −D`, Cost shows a share-of-total bar keyed by task display names, and the work panel no longer shows the absorbed sections or accepts ← focus for them

### Requirement: Stable work-panel row height

the shared work-panel renderer MUST decide multi-line metric wrapping and, for the sidebar's column layout, which elements to show from reserved widths of each metric's number format, so a row's line count and visible columns do not change when only the digit width of its metric values changes within each format's reserved range; sidebar Agents rows MUST render a first line with the status glyph, a name without a leading `thoth-` prefix, the task summary in the remaining width and the elapsed time, and, when at least one of its other metrics is admitted, a second line under the name whose columns are aligned panel-wide and kept in the priority context, cost, speed, tokens, tools, warnings and model/effort, showing a lower-priority element only when every higher-priority one fits; in every sidebar columns-layout panel a truncated summary that would show fewer than four cells MUST be hidden with its separator while a complete short summary stays visible; values beyond a reserved range MAY only increase a row's line count or drop elements, never toggle back and forth.

#### Scenario: Stable work-panel row height

- **GIVEN** a running `thoth-oracle` subagent row with a long task summary, context, cost, speed, tokens, tools and model whose values cross format boundaries such as 99→100 tok/s and 9s→10s
- **WHEN** the work panel and the 50- and 72-column sidebar render it
- **THEN** the sidebar row shows `oracle`, a readable summary and elapsed on its first line, at least context and cost on its second line at 50 columns and at least context, cost and speed at 72 columns, while every value stays within its reserved range the visible columns and the two-line height do not change, and rows below it do not move

### Requirement: Codemode compact rendering

When Thoth theme tool rendering is enabled, the Pi `codemode` tool is drawn by the Thoth render kit as a card of its nested calls without replacing or wrapping Pi's builtin codemode extension; with `tools.collapsed` at `frame` its collapsed card lists up to eight nested calls, and in `line` or `compact` its collapsed card follows the theme collapsed tool row density.

#### Scenario: Codemode compact rendering

- **GIVEN** a codemode call whose details list nested calls and the default `frame` density
- **WHEN** it renders collapsed
- **THEN** it shows up to eight nested calls with name, status and duration and a count of the remaining calls, and expanded it shows the script, output and errors

### Requirement: Codemode default activation

The Pi installer enables codemode with mode `on` in the install scope's settings (global settings in user scope, `<root>/.pi/settings.json` in project scope) unless the user already configured codemode in that scope.

#### Scenario: Codemode default activation

- **GIVEN** settings of the install scope without codemode configuration
- **WHEN** thoth-agents installs for Pi in user or project scope
- **THEN** that scope's `defaultTools` selects codemode (`+codemode` additively, or plain `codemode` in an empty or replacement list) and `codemode.mode` is `on`, existing user codemode choices and unrelated settings are preserved, and a project-scope install leaves global settings unchanged

### Requirement: Codemode in lean subagent children

A Thoth Pi subagent child whose tool selection includes `codemode` registers Pi's public codemode extension so the tool is available, scoped to the child's selected tools.

#### Scenario: Codemode in lean subagent children

- **GIVEN** a lean child whose tools include `codemode` and `read`
- **WHEN** its session starts
- **THEN** the `codemode` tool is registered and a script can call `read`, but cannot call unselected tools or `model-only` delegation controls

### Requirement: Codemode delegation boundary

Thoth delegation controls, the child `ask_orchestrator` and `notify_orchestrator` tools and `ask_user_question` are `model-only` direct calls that codemode scripts cannot invoke, and root guidance directs batching only of script-callable work. Every first-party tool registered in a package namespace MUST be named `<namespace>__<verb>` so codemode resolves `tools.<namespace>.<verb>`. Occasional first-party tools (`bg_tasks__list`, `bg_tasks__log`, `bg_tasks__stop`, `bg_tasks__clear`, `codex__ask`, `agy__ask`, `agy__web_search`, `agy__read_url`) MUST register in their package namespace with `deferred` exposure when the session has `codemode` or `tool_search` active and the `THOTH_AGENTS_PI_EXPOSURE` override is not `direct`, and MUST otherwise register as active `direct` tools; the installer MUST enable `tool_search` next to `codemode` unless the operator explicitly disabled it.

#### Scenario: Codemode delegation boundary

- **GIVEN** a Pi session
- **WHEN** it starts without `codemode` or `tool_search`, or with either active, and a codemode script calls `tools.bg_tasks.list({})`
- **THEN** the occasional tools are declared directly in the first case and deferred in the second, and the script call reaches `bg_tasks__list`

### Requirement: Named Pi subagent model profiles

Pi `/subagents-model` MUST manage named model profiles (model and effort per subagent, plus an optional root orchestrator model and effort) stored in `<agentDir>/thoth/profiles.json` and `<project>/.pi/thoth/profiles.json`, with a read-only virtual `default`, draft-until-save creation from default or another profile, project-over-global name shadowing, and effective selection session → project pin → global active → `default` applied at run time without rewriting agent definitions; `model_profiles` in `subagents.json` MUST NOT be used. A profile orchestrator MUST be applied to the current session on activation and at the start of new sessions only, MUST NOT change the model on resume, reload or fork, MUST leave the model untouched when undefined or unavailable (with a warning when unavailable), and Pi `settings.json` MUST NOT be written.

#### Scenario: Named Pi subagent model profiles

- **GIVEN** a global active profile `openai` and a project pin `claude` defining orchestrator `anthropic/claude-opus-5-5`
- **WHEN** a subagent runs in that project without a session selection
- **THEN** it uses the `claude` profile's model and effort, a new session in that project starts with `anthropic/claude-opus-5-5`, resuming an older session keeps its own model, and selecting `openai` for the session makes later runs in that session, including after resume, use `openai` without changing any config file

### Requirement: Tool-aware subagent stall budgets

For ordinary inactivity, the pi-subagents inactivity watchdog MUST apply `stall_timeout_ms` only when no tool is active, where active tools include Pi tool executions and provider-native tools registered as in flight for the child's session id in the shared pi-core registry; while tools are active its ordinary inactivity check MUST fire only when an active tool exceeds its own budget, defaulting to `tool_stall_timeout_ms` (default 900000, never below `stall_timeout_ms`) and extended to the declared seconds timeout plus 30 seconds for `bash`/`powershell` `timeout` or any `timeout_seconds` argument, capped at `max_total_timeout_ms`; maintenance suspension ceilings and execution deadlines are unaffected; the final stall error MUST identify the applied budget.

#### Scenario: Tool-aware subagent stall budgets

- **GIVEN** a child running a silent `bash` command with `timeout: 1000`, default config, and a deadline beyond 20 minutes, or a child whose antigravity provider registered a silent native command in flight
- **WHEN** 16 minutes pass without tool updates for the `bash` case, or 10 minutes pass for the native case
- **THEN** no stall fires, a stall fires once 1030 seconds pass for `bash`, and a native command is bounded by the 900000 ms tool budget, with the final error naming the applied tool budget

### Requirement: AskCodex app-server delegation

`@thoth-agents/pi-askcodex` MUST register a `codex__ask` tool in namespace `codex`, unless disabled by configuration, that delegates a task to the local Codex harness through `codex app-server` over stdio, resolving the binary from explicit configuration, then the Codex Desktop-bundled executable, then PATH with a warning; it MUST map `plan` to a read-only sandbox and `accept-edits` to workspace-write, return the final agent message, a continuation id that resumes the same Codex thread, token usage and every approval decision; it MUST answer Computer Use app elicitations by accepting allowlisted apps with session scope only, asking the user through Pi UI for other approvals when UI is available and declining them otherwise, never granting persistent approval; and it MUST interrupt the turn and terminate its own process tree on abort or timeout, except that on Windows without an available job launcher it terminates only the app-server leader as defined by AskCodex Windows job containment.

#### Scenario: AskCodex app-server delegation

- **GIVEN** Codex Desktop running, `notepad.exe` allowlisted and no Pi UI
- **WHEN** `codex__ask` asks Codex to type text into Notepad and Codex requests Computer Use approval for Notepad and later a command approval outside the sandbox
- **THEN** the Notepad request is accepted with session persistence, the command approval is declined, both decisions appear in the result, and the result includes the final message and a continuation id

### Requirement: Shared Pi question service

`@thoth-agents/pi-core` MUST provide a process-wide question-service registry keyed by its contract version where a provider registers an ask function through a per-instance handle that withdraws only its own registration and consumers resolve the most recent compatible provider, receiving none when absent or when the stored record has an incompatible shape; `@thoth-agents/pi-questions-user` MUST register its question UI as provider only in sessions with UI, withdraw it on shutdown, support disabling free-text answers per question and resolve an aborted request as cancelled after disposing its UI; `@thoth-agents/pi-askcodex` MUST present approval prompts through a compatible provider as a single-choice question without a recommended option or free text and with a preview of the command, working directory or app identifier, MUST fall back to the native select dialog when no compatible provider exists, and MUST decline on cancellation, abort or any answer other than an allow option.

#### Scenario: Shared Pi question service

- **GIVEN** a Pi UI session with pi-questions-user and pi-askcodex loaded
- **WHEN** Codex requests approval for a command outside the sandbox
- **THEN** the question UI shows the command and working directory in its preview with `Allow once` and `Decline`, no option is marked recommended, free text is not offered, and choosing `Decline` declines the request

### Requirement: Sidebar work-panel launch order and retention

The pi-sidebar Agents and Background panels MUST list active rows first in launch order with the oldest active at the top (subagent original creation time, background start time with task id as tie-breaker) and MUST NOT reorder active rows because of activity, followed by the three most recently finished rows ordered by completion time with the most recent first, under one rule for every terminal status without time-based expiry; when height is insufficient they MUST hide the oldest finished rows first, then the oldest active rows, reporting hidden rows with a `+N more` line.

#### Scenario: Sidebar work-panel launch order and retention

- **GIVEN** two running subagents launched in order A then B and four background tasks that finished in order W, X, Y, Z, of which W failed
- **WHEN** B reports activity after A and the sidebar renders
- **THEN** A stays above B above any finished agent, and the Background panel shows Z, Y and X in that order without W

### Requirement: Work-panel terminal status taxonomy

First-party work-panel providers MUST render cancelled and interrupted work as a muted cancelled status that is not counted as a failure, MUST render timed-out work with a distinct timed-out status glyph counted as a failure, MUST render a background task whose non-zero exit code was declared expected as a non-error expected-exit status counted as done, and MUST render a failed background task whose failure incidents are all recovered or superseded as a muted resolved status not counted as a failure; header summaries MUST count only actionable failures as failed and MUST report queued and cancelled counts separately, except that the shared compact work counts formatter MAY omit zero counts and MAY drop the queued and cancelled counts under its width rules, and the new statuses MUST resolve through the render kit with Unicode, Nerd and ASCII glyphs.

#### Scenario: Work-panel terminal status taxonomy

- **GIVEN** a cancelled subagent, a subagent that hit its total timeout, a background task exiting 1 with `expected_exit_codes: [1]` and a failed background task later recovered by a same-operation success
- **WHEN** the sidebar renders their panels
- **THEN** they show the ■ cancelled, ◷ timed-out, expected-exit and ↻ resolved glyphs respectively, the subagent rows show no status label, and the failed counters count only the timeout

### Requirement: AskCodex Windows job containment

On Windows `@thoth-agents/pi-askcodex` MUST launch the Codex app-server inside its own kill-on-close Job Object, assigned before the app-server's first thread runs, with its stdio connected directly to Pi, and MUST terminate the app-server and its descendants only through that job; when the job launcher is unavailable it MUST terminate only the leader through its own process handle and warn, and it MUST never terminate a process selected by PID, parent PID or creation time.

#### Scenario: AskCodex Windows job containment

- **GIVEN** a Windows Pi session where AskCodex runs an app-server that spawned a persistent descendant and an unrelated process exists whose stale parent PID equals the app-server PID
- **WHEN** the AskCodex call times out
- **THEN** the app-server and its descendant are terminated through the job and the unrelated process keeps running

### Requirement: Antigravity bridge Windows job containment

On Windows `@thoth-agents/pi-antigravity-bridge` MUST launch every agy process that executes agents (stream-json driver, AskAntigravity delegations, web-tool delegates and the ACP connection) inside its own kill-on-close Job Object and MUST end it and its descendants only through that job, both when the bridge stops it and when its leader exits on its own; short metadata probes and the launcher-unavailable fallback MUST end only their own leader through its process handle (the fallback also warns), and the bridge MUST never terminate a process selected by PID tree, parent PID or creation time.

#### Scenario: Antigravity bridge Windows job containment

- **GIVEN** a Windows Pi session where an AskAntigravity delegation runs agy that started a persistent descendant, and an unrelated process exists whose stale parent PID equals the agy PID
- **WHEN** the delegation times out or agy exits on its own
- **THEN** agy and its descendant end through the job and the unrelated process keeps running

### Requirement: Windows job launcher consumer isolation

`@thoth-agents/pi-core`'s Windows job launcher MUST give each separately bundled consumer its own helper, so a helper failure, recovery or ambiguous-launch reconciliation in one consumer never terminates or serves another consumer's jobs.

#### Scenario: Windows job launcher consumer isolation

- **GIVEN** AskCodex and the Antigravity bridge each running a job in the same Pi process
- **WHEN** one consumer's helper dies or reconciles an ambiguous launch
- **THEN** only that consumer's jobs are affected and the other consumer's job keeps running

### Requirement: Compact model-facing Pi tool definitions

The in-repo Pi packages pi-background-tasks, pi-questions-user, pi-todo, pi-antigravity-bridge, pi-askcodex and pi-subagents MUST keep each package's serialized tool definitions (name, description, parameter schema, prompt snippet and guidelines) within a size budget enforced by a package test, state shared guidance once per tool, and declare no deprecated parameter aliases; pi-background-tasks MUST expose the standalone tools `bg_tasks__spawn`, `bg_tasks__watch`, `bg_tasks__list`, `bg_tasks__status`, `bg_tasks__log`, `bg_tasks__stop` and `bg_tasks__clear` and no action-wrapper tools, and MUST declare `bg_tasks__watch` conditions with one flat condition schema whose per-type fields are validated before launch; pi-antigravity-bridge MUST keep its `antigravity` replay wrapper active and executable while omitting its declaration from provider requests.

#### Scenario: Compact model-facing Pi tool definitions

- **GIVEN** a Pi session with these packages loaded
- **WHEN** their registered tool definitions are serialized and a provider request is prepared
- **THEN** each package stays within its tested budget, no definition declares `maxBytes`, `tail_lines` or an `effort` alias, the background-task tools are exactly the seven standalone tools with shell guidance stated once per tool, a watch condition missing its per-type field is rejected before launch, and the request declares no `antigravity` tool while provider-emitted replay calls still execute

### Requirement: Claude bridge resumes Claude Code sessions across Pi processes

`@thoth-agents/pi-claude-bridge` MUST persist, per Pi session, the Claude Code session it last recorded together with per-message content digests of the Pi history that session received, and when that Pi session continues, including in a new Pi process or after its in-memory bridge state was cleared, MUST compare the current Pi history with that recording by those digests: on a match it MUST continue from the recorded Claude Code records, and on a difference it MUST keep the recorded records up to the last valid cut before the first difference in a new Claude Code session and add only the differing remainder, never rewriting or deleting an existing Claude Code transcript in place; a Pi session forked or cloned from another Pi session that has no recording of its own MUST start from the parent session's recording, treating the inherited records after the last confirmed point as unconfirmed, and MUST NOT force writing Pi's history to a new Claude Code session only because the appended system instructions changed; it MUST write Pi's history to a new Claude Code session when no usable recording exists (none persisted for the session or its parent, an unrecognized format, a different model or working directory, a missing transcript or no valid cut), and MUST NOT read or delete state left in the previous checkpoint format.

#### Scenario: Claude bridge resumes Claude Code sessions across Pi processes

- **GIVEN** a persisted Pi session whose earlier turns ran through the bridge and whose recording was saved after the Claude Code process exited
- **WHEN** Pi restarts and the session continues with a new prompt
- **THEN** the bridge continues from the recorded Claude Code records in a session that keeps them without re-importing that history, and the original transcript file is left unchanged

### Requirement: Subagent history retention

`@thoth-agents/pi-subagents` MUST keep each persisted task's identity, status, timing, usage/cost, result and session path, MUST store execution detail (thread snapshot, transcript, system prompt) only for the latest attempt of each task and MUST NOT persist per-event rows; it MUST clear that execution detail for terminal tasks whose last activity is older than a configurable retention (default 14 days) without blocking session start, without touching queued or running tasks, and without failing when the database is busy; it MUST reclaim database file space only through an explicit compaction command that holds exclusive access to the database from before its first change until compaction ends, and that refuses without changing data when exclusive access cannot be acquired.

#### Scenario: Subagent history retention

- **GIVEN** a terminal subagent task last active 20 days ago and the default retention
- **WHEN** the pruning pass runs
- **THEN** its snapshot, transcript and system prompt are cleared while `subagent_status`, `subagent_result`, the history listings and cost totals still show the task and its result

### Requirement: Subagent terminal task memory

After a subagent task is terminal, its runner has settled and its terminal record is durably persisted, `@thoth-agents/pi-subagents` MUST keep only a lightweight summary of the task in process memory and load its execution detail from history on demand; when the terminal record could not be persisted it MUST keep the full task in memory, and a continuation that reuses the task id MUST NOT lose its own state.

#### Scenario: Subagent terminal task memory

- **GIVEN** a completed subagent task whose terminal record was persisted
- **WHEN** later turns call `subagent_status`, `subagent_result` or `subagent_continue` for it
- **THEN** they behave as before while the manager no longer holds that task's transcript, thread snapshot or system prompt

### Requirement: Bounded subagent tool result details

Subagent tool results and progress updates MUST build task details through one explicit bounded projection that never includes transcripts, system prompts or thread snapshots, bounds prompt and context text to a fixed preview, and includes the final response only in final results; renderers MUST keep rendering older persisted details that still contain those fields.

#### Scenario: Bounded subagent tool result details

- **GIVEN** a running subagent with a long transcript
- **WHEN** `subagent_run` emits progress updates and its final result
- **THEN** no update or result details contain the transcript or system prompt, and both new and previously persisted tool cards render unchanged

### Requirement: Claude bridge leaves session summaries to Pi

`@thoth-agents/pi-claude-bridge` MUST NOT take over Pi's session compaction or branch-summary hooks, leaving summary generation and its failure handling to Pi and other extensions, and any summary model call it serves MUST run on its isolated path in the owning Pi session's working directory.

#### Scenario: Claude bridge leaves session summaries to Pi

- **GIVEN** a Pi session on a Claude bridge model
- **WHEN** Pi compacts the session or summarizes a branch during tree navigation
- **THEN** the bridge neither preempts nor cancels the hook, and a summary request routed to it runs isolated in that session's cwd

### Requirement: Claude bridge uses the Pi session working directory

`@thoth-agents/pi-claude-bridge` MUST run each Claude Code query and isolated call in the working directory of the Pi session that issued it, not the host process's working directory.

#### Scenario: Claude bridge uses the Pi session working directory

- **GIVEN** a host running Pi sessions in different directories in one process
- **WHEN** each session sends a turn through the bridge
- **THEN** each Claude Code query runs in its own session's directory

### Requirement: Antigravity bridge read-only enforcement

`@thoth-agents/pi-antigravity-bridge` MUST refuse with a visible error, without launching agy, every provider turn while `readOnly` is on or the provider mode is plan, and every AskAntigravity call while `readOnly` is on, and MUST never pass any spelling of agy's skip-permissions flag to a plan-mode run.

#### Scenario: Antigravity bridge read-only enforcement

- **GIVEN** `readOnly` on or provider mode plan; WHEN a provider turn starts, or an AskAntigravity call starts while `readOnly` is on; THEN it fails with a visible error and no agy process starts; and GIVEN an AskAntigravity plan run
- **WHEN** agy is launched
- **THEN** its arguments contain no skip-permissions flag

### Requirement: Antigravity bridge re-delivers unpolled escalated results

`@thoth-agents/pi-antigravity-bridge` MUST re-deliver, exactly once and at the next turn boundary, each escalated bridge call result that completed but was never returned by a poll, as a late prompt in the conversation it belongs to, keeping it pollable and leaving a result with no known conversation pollable without prompting; when the result's conversation was rotated away by a Pi compaction it MUST NOT prompt any conversation with it and MUST keep its existing pollability unchanged.

#### Scenario: Antigravity bridge re-delivers unpolled escalated results

- **GIVEN** an escalated bridge call that completes after the model ended its turn without polling; WHEN the next turn boundary is reached; THEN the result is delivered once as a late prompt in its conversation and remains pollable; and GIVEN such a result whose conversation was rotated away by a successful compaction
- **WHEN** the next turn boundary is reached
- **THEN** no conversation is prompted with it, it remains pollable through the existing poll path

### Requirement: Background completion callbacks wait for an idle agent

`@thoth-agents/pi-background-tasks` MUST hold ordinary background completion callbacks while the Pi agent is busy and deliver a session's held callbacks as one aggregated follow-up that triggers a turn after the agent becomes idle. It MUST NOT hand off another ordinary callback batch until the previous handoff has started a run or failed, and MUST keep urgent notifications immediate.

#### Scenario: Background completion callbacks wait for an idle agent

- **GIVEN** two background tasks of one session that complete while the agent is running a turn
- **WHEN** the agent settles
- **THEN** one follow-up message reports both completions and triggers one turn, and no second ordinary handoff happens before that turn starts

### Requirement: Task-list replay of nested mutations

`@thoth-agents/pi-todo` MUST persist the full task-list snapshot of each successful state-changing call, including calls nested inside another tool such as codemode, as a session entry. It MUST reconstruct the list from the latest such entry on the current branch, falling back to legacy `todo` tool-result snapshots only when the branch has none.

#### Scenario: Task-list replay of nested mutations

- **GIVEN** a session whose only task-list mutations were `todo` calls nested in codemode
- **WHEN** the session is resumed, navigated or compacted
- **THEN** the reconstructed list equals the list after the last nested mutation

### Requirement: Narrow-width expansion hints

`@thoth-agents/pi-thoth-theme` MUST keep the expansion key visible when a collapsed row that ends in a `<key> to expand` hint is wider than its available width. It does so by first shortening the hint to the bare key and then truncating the preceding text, at every theme truncation boundary, including render-kit cards. It MUST leave rows that fit, rows without such a hint, and rows too narrow to keep at least one column of preceding text unchanged apart from ordinary truncation.

#### Scenario: Narrow-width expansion hints

- **GIVEN** a collapsed bash result whose row `… 120 more lines · ctrl+o to expand` is wider than a 20-column frame even after the hint is shortened to `ctrl+o`
- **WHEN** it renders
- **THEN** the row ends with `· ctrl+o`, preceded by truncated text; and the same result at 120 columns renders exactly as before

### Requirement: Animation intensity

`@thoth-agents/pi-thoth-theme` MUST offer an `animation` setting in `pi-thoth-theme.json` with the levels `full`, `reduced`, `minimal` and `off`, defaulting to `full` when missing or malformed, changeable at runtime through the `/thoth-theme` settings panel and persisted. Levels MUST select which effects animate, never their speed: `full` animates continuous effects (input-border breathing and label shimmer), secondary running indicators (sidebar and work-panel rows, tool card footers, foreground subagent progress, AskCodex and AskAntigravity cards) and the primary working indicator (the input-box working glyph and the native Pi working indicator); `reduced` animates the secondary and primary indicators; `minimal` animates only the primary working indicator; `off` animates nothing. `@thoth-agents/pi-core` MUST drive first-party periodic animation through one shared clock ticking every 100 ms while an enabled effect is subscribed and not at all otherwise, and every enabled glyph or effect MUST advance by exactly one frame or step per fixed number of ticks derived from its intended cadence rather than from wall-clock time or per emission, so it keeps the same speed and frame order at every level that enables it; the theme-configured native Pi working indicator is the exception and MUST use Pi's loader at 200 ms at `full`, `reduced` and `minimal`. A disabled effect MUST be static without a clock subscription: disabled running indicators and tool footers show the mode-aware static running glyph, disabled continuous effects render in their active working colours rather than a dimmed phase, at `off` the native working indicator shows a single frame and the input-box working glyph and label use the active working colour, and elapsed times keep updating at least every second without animating.

#### Scenario: Animation intensity

- **GIVEN** Nerd icons and a running subagent
- **WHEN** the user sets the animation to `reduced` in the `/thoth-theme` panel and saves, then `minimal` and later `off`
- **THEN** at `reduced` the braille indicator steps through all ten frames in order at its `full` per-frame cadence while the input border stops breathing and shimmering in its active colours, at `minimal` the subagent row shows a static `◐` with advancing elapsed time while the input-box working glyph keeps animating, and after `off` no animation timer remains and the input-box working glyph and label show in the active working colour

### Requirement: Subagent boundary-driven event processing

`@thoth-agents/pi-subagents` MUST treat child token-level events (assistant text and thinking deltas and other message update payloads) only as liveness and stall-diagnostic signals for its inactivity watchdog, and partial tool execution updates only as such signals for the active tool and as carriers inspected for orchestrator interaction requests; apart from handling a newly detected interaction request as it handles any other orchestrator question, it MUST NOT build thread snapshots, transcripts, previews or usage, emit activity, publish task state or persist history from them, and MUST build the live thread snapshot and transcript from completed assistant messages and tool execution results.

#### Scenario: Subagent boundary-driven event processing

- **GIVEN** a running child streaming a long assistant answer as many text deltas
- **WHEN** the deltas arrive and the message then completes
- **THEN** no activity, task-state publication or history write occurs during the deltas, the watchdog still sees the child alive, and on completion the live snapshot, transcript and preview contain the complete message text

### Requirement: Subagent history persistence boundaries

`@thoth-agents/pi-subagents` MUST write a running task's history record only when a tool execution ends, a turn ends, the task's lifecycle or status changes, an orchestrator question is raised or answered, an explicit progress notification arrives, a steering outcome, background-mode change or deadline extension occurs; it MUST NOT write on a timer, for token-level events, for partial tool updates other than one carrying a newly detected orchestrator question, or for tool execution start or assistant message completion alone, and a task interrupted between boundaries MUST keep its last persisted boundary detail.

#### Scenario: Subagent history persistence boundaries

- **GIVEN** a running child that finishes a tool and then streams a long final answer before its turn ends
- **WHEN** those events occur
- **THEN** history is written when the tool ends and when the turn ends, and nothing is written while the answer streams

### Requirement: Sidebar cost share panel

The pi-sidebar Cost panel MUST render one bar spanning the panel's inner width whose segments are sized by each displayed entry's share of the panel total (the larger of the authoritative subagent total and the tracked task sum) and stay distinguishable without color, colored from a series palette shared with the `/sidebar cost` curves view that starts with the theme warning color and places the error color last, followed by a ranked legend of at most five entries showing each task display name with its share and amount, where tasks beyond the top four, or untracked cost while no task is live, collapse into one remainder entry; it MUST mark running tasks, the remainder entry while any task it groups runs, and the total while any task runs, MUST keep the bar together with at least one legend entry under height pressure while counting hidden tasks when folding, and MUST render only from state cached at update time.

#### Scenario: Sidebar cost share panel

- **GIVEN** 23 subagent tasks whose top four cost $3.42, $1.96, $1.31 and $0.88 within a $9.64 total, the first of them and one hidden task still running, at the default 50-column width
- **WHEN** the Cost panel renders
- **THEN** it shows one full-width segmented bar, four legend entries with readable display names, shares and amounts, a `+19 more tasks` entry with `21%` and `$2.07`, `↑` on the running entry, on the `+19 more tasks` entry and on the total, and the `/sidebar cost ▸ curves` footer

### Requirement: Sidebar bar style preference

`@thoth-agents/pi-sidebar` MUST persist a bar style preference that is edited only through the `/sidebar settings` overlay and defaults to `thin`, and MUST draw the Cost share bar and the Session context meter in that style: `thin` draws hairline segments (`━` with `╸` caps, `╾` for a trailing half cell) on a dim `─` track with a context meter of up to 16 cells, while `classic` keeps block bars with a `░` track and a context meter of up to 10 cells; ASCII mode MUST render identically in both styles, and saving a new style MUST re-render the sidebar without restarting Pi or traversing the session on each render.

#### Scenario: Sidebar bar style preference

- **GIVEN** no saved bar style, four subagent tasks costing $2.64, $0.73, $0.25 and $0.17 and a session context at 52% at the default 50-column width
- **WHEN** the sidebar renders and the user then selects `classic` in `/sidebar settings` and saves
- **THEN** the Cost bar first shows hairline segments of 32, 9, 3 and 2 cells with `╸` caps and the context meter shows a 16-cell hairline with a `╾` boundary, after saving both render as block bars with a 10-cell context meter, and `thoth-sidebar.json` records `classic`

### Requirement: Context usage colors

Every Thoth Pi surface that colors a context-usage percentage, namely the pi-sidebar Session context meter, the work-panel context metric of running Agents rows and the pi-thoth-theme editor-border context bar, MUST keep its base role up to 70%, use the warning role above 70% and the error role above 90%, judged on the most precise percentage that surface receives.

#### Scenario: Context usage colors

- **GIVEN** context usage of 70%, 70.5%, 90% and 95%
- **WHEN** the Session meter, a running Agents row and the editor-border bar render each value
- **THEN** 70% keeps the base role, 70.5% and 90% use the warning role and 95% uses the error role on all three surfaces

### Requirement: Editor-border context hairline bar

The pi-thoth-theme editor-border context bar MUST draw its eight cells in Unicode and Nerd modes as hairlines, `━` for a full cell, `╾` for a half cell and a dim `─` for empty cells, with sixteen half steps where any nonzero percentage fills at least one half step, the filled cells and percentage in the context usage color, and its ASCII form and narrow variants unchanged.

#### Scenario: Editor-border context hairline bar

- **GIVEN** a context usage of 85% and a wide editor border in Unicode mode
- **WHEN** the border renders
- **THEN** the context shows `━━━━━━━─` followed by `85%` in the warning role, and in ASCII mode it shows the existing bracketed `#`/`=`/`-` bar

### Requirement: Claude bridge ignores repository-controlled settings

`@thoth-agents/pi-claude-bridge` MUST NOT let repository-controlled files choose its provider or Claude Code settings: a project `.pi/claude-bridge.json` MUST NOT set the provider configuration, and the Claude Code processes it starts MUST load only the user's own Claude Code settings, not project or local settings.

#### Scenario: Claude bridge ignores repository-controlled settings

- **GIVEN** a repository whose `.pi/claude-bridge.json` sets a provider and whose Claude Code project settings set options
- **WHEN** a Pi session in that repository runs a turn through the bridge
- **THEN** the bridge keeps the user-level provider configuration and Claude Code ignores the repository's settings

### Requirement: Claude bridge shows progress updates as text

`@thoth-agents/pi-claude-bridge` MUST present a Claude progress update between tool calls (a signed reasoning block whose signature identifies it as a progress update) as visible assistant text instead of reasoning, without first showing it as reasoning, whenever it can classify the block before displaying it, MUST replay that text to Claude Code as the original signed block, and MUST keep its session-sync digests and recording coverage identical to those of the recorded Claude Code content so that showing it as text never by itself causes a fork or rewrite; it MUST leave a block as reasoning when its signature cannot be decoded or when the block grows beyond the streaming hold limit before it closes.

#### Scenario: Claude bridge shows progress updates as text

- **GIVEN** a Claude turn that writes a short progress update between two tool calls
- **WHEN** the bridge streams the turn into Pi and the session then continues with a new prompt
- **THEN** Pi shows the update as assistant text with no reasoning block for it, and the next turn continues from the recorded Claude Code records without a fork or rewrite caused by that update

### Requirement: Work panel summary while the editor is replaced

`@thoth-agents/pi-core` MUST expose a read-only editor-occupancy query resolved through the shared editor-slot registry that is true exactly while an editor-slot replacement is rendered and false when the registry record lacks it or is incompatible; while it is true the work panel MUST render exactly one non-selectable row summarizing its visible sections in priority order as each label followed by its counts rendered by the shared compact work counts formatter, MUST show no hint row, MUST render no row when no section would render, MUST NOT be focusable or consume keys and MUST leave focus mode if it was focused without closing overlays; once no replacement is rendered the next render MUST restore the full panel.

#### Scenario: Work panel summary while the editor is replaced

- **GIVEN** a 47-row, 48-column terminal with the sidebar hidden, subagents with 34 finished tasks, a task list at 53 of 54 done and 4 finished background tasks
- **WHEN** the root agent opens an `ask_user_question` panel, the user collapses it with Ctrl+], expands it again and answers
- **THEN** the work panel shows one summary line while the panel is expanded, the full Agents, Todos and Background sections with their hint row while it is collapsed and after the answer, and the question keeps keyboard input while expanded

### Requirement: Shared compact work counts

`@thoth-agents/pi-core` MUST provide one compact count formatter used by the sidebar panel headers, the work-panel section headings and the editor-replaced work-panel summary line: every work source with numeric counts, including the task list with in_progress as running, pending as queued and completed as completed, MUST render only positive counts as a status glyph immediately followed by its number, in the order running, queued, completed, failed, cancelled, colored with the accent, dim, success, error and muted roles; the queued count MUST be omitted below 36 columns of available width, and when the counts exceed the available room the cancelled and then the queued count MUST be dropped before any other; a source without numeric counts MUST render its summary text; work-panel headings MUST take counts from provider numeric summaries and otherwise classify rows by semantic status rather than retention state, and a collapsed prompt-retention section MUST stay visible while any of its completed, failed or cancelled counts is non-zero.

#### Scenario: Shared compact work counts

- **GIVEN** subagents with 1 running, 2 queued, 30 completed, 1 failed and 1 cancelled, a task list with 1 in_progress, 2 pending and 12 completed tasks and background tasks with 1 running and 2 completed on a wide terminal with the sidebar hidden
- **WHEN** the work panel renders normally and then while an `ask_user_question` panel is expanded
- **THEN** the Agents heading shows `◐1 ○2 ✓30 ✗1 ■1`, the Todos heading shows `◐1 ○2 ✓12`, the Background heading shows `◐1 ✓2`, and the summary line reads `Agents ◐1 ○2 ✓30 ✗1 ■1 · Todos ◐1 ○2 ✓12 · Background ◐1 ✓2`

### Requirement: Antigravity bridge resumes retry-dropped tails

`@thoth-agents/pi-antigravity-bridge` MUST resume a bound conversation with a synthetic continuation prompt when a provider turn's context ends in an assistant or tool-result message with no new user input, images or late results, MUST keep failing visibly when no conversation is bound unless a compaction handoff is pending for that Pi session (in which case the tail is resumed in a fresh agy conversation through the one-shot handoff with its synthetic resume), and MUST bind a conversation at a turn's first park only from that turn's originating handle.

#### Scenario: Antigravity bridge resumes retry-dropped tails

- **GIVEN** a bound Antigravity conversation; WHEN Pi retries a turn whose context ends in an assistant or tool-result message without new user input; THEN the bridge dispatches a continuation prompt into that conversation instead of erroring; and GIVEN two concurrent turns; WHEN one parks first; THEN only its own conversation is bound; and GIVEN a Pi session whose binding was rotated by a successful compaction with a pending handoff
- **WHEN** Pi retries a tool-result-ending turn without new user input
- **THEN** the tail is resumed in a fresh conversation carrying the handoff instead of failing

### Requirement: Antigravity bridge delivers images on every path

`@thoth-agents/pi-antigravity-bridge` MUST deliver user and recovered tool-result images on both engines, natively on ACP and as owner-only staged temporary files referenced in the prompt on stream-json, and MUST dispatch an explicit missing-image notice instead of silently dropping images when staging fails.

#### Scenario: Antigravity bridge delivers images on every path

- **GIVEN** a stream-json session with an image in the user suffix or in a stranded escalated result
- **WHEN** the prompt is dispatched
- **THEN** the image is staged and its path referenced in that prompt, or the prompt states that the image could not be delivered

### Requirement: Claude bridge honors disabled thinking

`@thoth-agents/pi-claude-bridge` MUST, when the Pi thinking level is off for a reasoning model whose catalog entry does not map off to an unsupported value, run the Claude Code query with thinking explicitly disabled rather than leaving Claude Code's default thinking enabled.

#### Scenario: Claude bridge honors disabled thinking

- **GIVEN** a reasoning Claude model selected in Pi with thinking level off
- **WHEN** a prompt runs through the bridge
- **THEN** the Claude Code query options disable thinking and no thinking effort is requested

### Requirement: Theme collapsed tool row density

`@thoth-agents/pi-thoth-theme` MUST accept a `tools.collapsed` setting of `frame`, `compact` or `line` in `pi-thoth-theme.json`, defaulting to `frame` when omitted or malformed. `@thoth-agents/pi-core` render-kit v1 card options MUST accept optional `expanded` and `surface: 'tool'` fields without changing the registry key or version. In `line` mode every collapsed theme built-in tool card and every opted-in render-kit tool card MUST render one content row and in `compact` mode at most two content rows; a running card MUST keep its running form even with a partial error flag; a terminal failure MUST render two content rows whose second shows the first error line in the error color; the expanded view, `frame` mode and cards without the opt-in MUST keep the existing framed rendering. pi-todo and pi-subagents tool cards MUST opt in; message cards MUST NOT.

#### Scenario: Theme collapsed tool row density

- **GIVEN** `pi-thoth-theme.json` with `"tools": { "collapsed": "line" }`
- **WHEN** a successful bash call and a todo call are shown collapsed
- **THEN** each renders one content row with status glyph, tool name, summary and elapsed, and expanding either renders its framed card

### Requirement: Thoth theme settings panel

`@thoth-agents/pi-thoth-theme` MUST provide a `/thoth-theme` settings panel built on the pi-core list editor and panel overlay that edits icons, animation, tool density and module enablement, persists them atomically to `pi-thoth-theme.json` preserving unknown fields and other settings, applies animation, icons and tool density immediately including to already-mounted tool cards and render-kit producer cards, and marks module enablement as taking effect after `/reload`, notifying the user when such a setting changed.

#### Scenario: Thoth theme settings panel

- **GIVEN** the panel open with icons `nerd` and density `frame` and a bash card already shown
- **WHEN** the user sets icons to `unicode`, density to `line`, disables the welcome header and saves
- **THEN** the file holds the three changes, the shown bash card re-renders as a unicode one-row card without `/reload`, and the user is told that the welcome change applies after `/reload`

### Requirement: Job-contained Pi shell tools on Windows

On Windows, the thoth Pi `bash` and `powershell` tools run each command inside a kill-on-close Job Object so timeout, abort, or shell exit terminate every descendant, falling back to Pi default execution with a warning when the launcher is unavailable.

#### Scenario: Job-contained Pi shell tools on Windows

- **GIVEN** a Windows Pi session with the thoth contained-shell package
- **WHEN** a `bash` command `sleep N | head -1` exceeds its timeout
- **THEN** the tool reports the timeout and no process from that command remains running

### Requirement: Subagents history panel UX

The `/subagents` history panel MUST group executions as Needs attention, Running, Completed and Failed with a distinct status glyph and theme color per status, MUST render a two-line header card with labeled usage details on demand, MUST offer Result, Transcript, Prompt, Tools and Metrics views with Result as the default for terminal tasks and Transcript for active ones, MUST filter executions with `/`, MUST offer cancel, extend (default increment, current-session owner only) and OSC 52 copy actions only when eligible, and MUST NOT accept replies, messages or continuations, which stay in the main chat.

#### Scenario: Subagents history panel UX

- **GIVEN** a session with one running task near its deadline, one completed and one failed task
- **WHEN** the user opens `/subagents`
- **THEN** the running task appears under Needs attention with extend and cancel hints, selecting the completed task shows its Result view first, and `y` copies that result through OSC 52 with a confirmation

### Requirement: Project subagent tool overlay

pi-subagents MUST honor a per-agent tool overlay `agents.<name>.tools` with `add` and `remove` pattern arrays read only from `<cwd>/.pi/subagents.json`; `add` MUST join the winning definition's tools (or inherited `default_tools`) before glob expansion, `remove` MUST subtract every matching tool after expansion and before `disallowed_tools` and native exclusions, invalid overlay entries MUST be ignored without breaking loading, the overlay MUST NOT affect injected orchestrator controls, and `/subagents-tools` MUST offer a Global/Project scope whose Project saves losslessly edit only that overlay while preserving other keys, starting in Project when a project overlay or a shadowing project definition exists, and MUST offer an explicit confirmed conversion of a shadowing project definition copy into a selection-equivalent overlay, refusing conversion when equivalence cannot be achieved.

#### Scenario: Project subagent tool overlay

- **GIVEN** a global thoth-worker with tools `read, bash` and a project `.pi/subagents.json` with `agents.thoth-worker.tools.add=["mcp__blender*"]` while the project registers the Blender MCP server
- **WHEN** the user launches thoth-worker in that project and in another project
- **THEN** the child receives the Blender tools only in the first project, the other project receives `read, bash` without dropped-tool warnings, and saving a Project-scope change in `/subagents-tools` rewrites only `agents` in `.pi/subagents.json`

### Requirement: Junie bridge provider

`@thoth-agents/pi-junie-bridge` MUST register the `junie` provider from a prompt-free model discovery of the installed Junie CLI over ACP, MUST expose Pi tools to Junie only through a loopback token-protected MCP server whose calls become exactly one Pi-executed `toolUse` resuming the same Junie turn, MUST end every stream with exactly one terminal event, and MUST resume the mapped Junie session across Pi processes unless Pi history diverged.

#### Scenario: Junie bridge provider

- **GIVEN** an authenticated Junie CLI and a Pi session on a `junie` model
- **WHEN** Junie calls a Pi tool and Pi is later restarted and the session continued
- **THEN** Pi executes the tool once, the same Junie turn receives its result, and the next turn resumes the same Junie session

### Requirement: Junie bridge native tool permissions

The Junie bridge MUST force Junie `brave_mode` off on every new, resumed or forked session, MUST present each Junie native-tool permission request in the Pi UI with Junie's options, MUST reject when no dialog-capable UI exists or the dialog is dismissed or times out, and MUST never execute Junie native tool activity in Pi.

#### Scenario: Junie bridge native tool permissions

- **GIVEN** a headless Pi run on a `junie` model
- **WHEN** Junie requests permission to run a terminal command
- **THEN** the request is rejected and nothing is executed by Pi

### Requirement: Junie bridge Windows job containment

On Windows the Junie bridge MUST launch Junie with piped stdin inside its own kill-on-close Job Object through the pi-core job launcher and MUST end it and its descendants only through that job, falling back to terminating only its leader with a warning when the launcher is unavailable.

#### Scenario: Junie bridge Windows job containment

- **GIVEN** a Windows Pi session whose Junie process spawned a descendant
- **WHEN** the session shuts down
- **THEN** Junie and its descendant end through the job and unrelated processes keep running

### Requirement: Junie bridge headless native tool routing

In a Pi session without a dialog-capable UI, the Junie bridge MUST launch Junie with a `PreToolUse` hook configuration that blocks Junie's native shell-execution and file-mutation tools before execution with a reason directing it to the Pi MCP tools, MUST refuse to start rather than launch Junie without that hook, MUST tell Junie in the prompt to use the Pi tools for commands and file changes, and MUST leave native read-only tools and UI sessions unchanged.

#### Scenario: Junie bridge headless native tool routing

- **GIVEN** a headless Pi run (such as a subagent child) on a `junie` model
- **WHEN** Junie attempts its native `powershell` or `apply_patch` tool
- **THEN** the hook blocks it before execution with a reason naming `pi/bash`, Junie can continue through the Pi MCP tools, and an interactive session launches without the hook

### Requirement: Antigravity bridge proxies extension tools

`@thoth-agents/pi-antigravity-bridge` MUST keep bridging to agy only the tools that pass its existing catalog filters (in Pi's current active set, not hidden, not bridge-internal, and matching the bridge-tools mode source filter, so Pi built-in-source tools stay excluded, except that while its non-interactive `run_command` guard is active the session's active, non-hidden Pi `bash` is bridged even when it is built-in-source), MUST expose with full schemas only those authorized tools named like Pi's seven default tools (`read`, `bash`, `edit`, `write`, `grep`, `find`, `ls`), MUST expose every other authorized tool only through a compact inspection tool and a compact invocation tool whose JSON-string arguments are validated, and MUST re-apply the same filters at invocation time.

#### Scenario: Antigravity bridge proxies extension tools

- **GIVEN** an Antigravity session with an authorized extension tool, a hidden extension tool and a Pi built-in-source tool; WHEN agy lists bridge tools and invokes the extension tools through the invocation proxy; THEN the list shows the proxies instead of the extension schema and omits the built-in-source tool, the authorized tool runs with the parsed arguments and the hidden tool is rejected; and GIVEN a non-interactive session with the guard active and Pi's built-in `bash` active
- **WHEN** agy lists and invokes bridge tools
- **THEN** `bash` is listed with its schema and runs, while other built-in-source tools stay omitted

### Requirement: Claude bridge surfaces rejected tool calls

`@thoth-agents/pi-claude-bridge` MUST resolve Claude Code tool calls to served Pi tools by exact name, MUST record a tool result only for calls it actually dispatched, and when Claude Code rejects a served tool call MUST commit its recording, stop that query and surface an error on the current or matching continuation turn instead of waiting.

#### Scenario: Claude bridge surfaces rejected tool calls

- **GIVEN** a Claude-backed Pi turn where Claude Code rejects a served tool call
- **WHEN** the bridge processes the rejection
- **THEN** no result is recorded for the undispatched call, the query stops and the turn ends with a visible error rather than hanging

### Requirement: Antigravity bridge uses the native agy CLI

`@thoth-agents/pi-antigravity-bridge` MUST run its ACP engine through the agy CLI's native `agy acp` command (agy 1.5.3 or newer) with the CLI's shared Google credentials and MUST NOT download, launch or authenticate a standalone ACP server; in private discovery mode (unless `AGY_AGENTS_ROOT` selects legacy behavior) both engines MUST run agy with a per-session isolated MCP home that preserves unrelated MCP servers and, among Pi bridge entries, exposes only this instance's own entry, falling back on stream-json staging or capability-probe failure to the additive private configuration with a warning (never global registration) and failing an ACP turn visibly when its home cannot be staged; when the CLI is missing the bridge MUST print installation instructions without running an installer.

#### Scenario: Antigravity bridge uses the native agy CLI

- **GIVEN** an Antigravity session in private discovery mode on the ACP engine with agy 1.5.8 installed and a global MCP config containing another Pi bridge entry and an unrelated MCP server
- **WHEN** a provider turn starts
- **THEN** `agy acp` runs inside the owned-process path with an isolated home exposing this instance's bridge entry and the unrelated server but not the other bridge entry, and no standalone server is started or downloaded

### Requirement: Antigravity stream-json carrier uses a portable prompt projection

`@thoth-agents/pi-antigravity-bridge` MUST stage the stream-json system-prompt carrier agent from a portable projection of Pi's system prompt that omits the bridge preamble, Pi's identity line and Pi-owned default sections while keeping custom and appended instructions, explicit section overrides, project context files and skills, and when a fresh stream-json turn that dispatched this automatic carrier (system-prompt delivery enabled, no user-configured agent) fails with a resource-exhausted error before any model output it MUST retry that turn once without the carrier, delivering the projection inline in the first user message; ACP prompt delivery is unchanged.

#### Scenario: Antigravity stream-json carrier uses a portable prompt projection

- **GIVEN** a fresh stream-json Antigravity turn whose Pi system prompt contains Pi's identity line, default tool list and a Thoth appended block
- **WHEN** the turn starts
- **THEN** the staged carrier contains the appended block and project context but not the identity line or default tool list, and if agy reports RESOURCE_EXHAUSTED before any model output the turn is retried once without `--agent` with the projection inline

### Requirement: Antigravity ACP sessions mirror the stream-json tool surface

`@thoth-agents/pi-antigravity-bridge` MUST pass to every ACP `session/new` and `session/load` this instance's bridge MCP server plus every enabled, non-Pi-bridge MCP server of the isolated agy configuration (stdio and http), whenever it staged an ACP home, and in that case MUST launch `agy acp` with a minimal bridge carrier agent written inside that home whose frontmatter disables agy's native subagent and delegation tools, falling back to launching without the carrier (with a warning) only when the carrier cannot be written; the Pi system prompt remains delivered inline, and when `AGY_AGENTS_ROOT` bypasses home staging the previous ACP behavior is kept only while the edit-approval gate is disabled; with the gate enabled such ACP turns MUST be refused visibly.

#### Scenario: Antigravity ACP sessions mirror the stream-json tool surface

- **GIVEN** an isolated agy configuration with a stdio server `codegraph` and another Pi bridge entry, and separately an ACP session with `AGY_AGENTS_ROOT` set
- **WHEN** an ACP session is created or loaded, or the `AGY_AGENTS_ROOT` session starts a turn with the edit-approval gate enabled
- **THEN** `mcpServers` contains this bridge entry and `codegraph` but not the other bridge entry and `agy acp` was started with `--agent` naming the minimal carrier staged inside that home, while the gated `AGY_AGENTS_ROOT` turn is refused with a visible error and the same session with the gate disabled keeps the previous ACP behavior

### Requirement: Pi subagent model fallback chains

pi-subagents MUST resolve an optional ordered per-subagent fallback model chain from the first non-empty fallback configuration (profile entry, then agent definition, then `subagents.json` default), MUST disable it for an explicit `subagent_continue` model override, and on a classified retryable provider API, rate-limit or network failure, or an authentication failure, MUST continue the same nested child session with the next chain model under the same task until success or exhaustion, reporting each attempted model and failure; timeouts, cancellation, context overflow and other failures MUST NOT switch models, and an empty chain MUST preserve single-model behavior.

#### Scenario: Pi subagent model fallback chains

- **GIVEN** a worker whose profile selects `openai/gpt-x` with `fallback_models: ["anthropic/claude-sonnet-5-5"]`
- **WHEN** the first attempt fails with a provider rate-limit error
- **THEN** the same task continues its nested session on `anthropic/claude-sonnet-5-5`, completes, reports `fallback_used: true` and records both attempts in history, while a timeout on the first model would fail the task without switching

### Requirement: Antigravity bridge omits background-agent preference in non-interactive sessions

`@thoth-agents/pi-antigravity-bridge` MUST omit the background-agent preference from its tool-priority note for sessions whose Pi extension mode is not `tui`, on the ACP and stream-json carriers including retry projections, and MUST keep the note unchanged for `tui` sessions.

#### Scenario: Antigravity bridge omits background-agent preference in non-interactive sessions

- **GIVEN** a subagent child session (`print` mode) and an interactive `tui` session on an antigravity model
- **WHEN** each sends its first prompt on either carrier
- **THEN** the child's note lacks the background-agent preference while the tui note is unchanged

### Requirement: Antigravity bridge native commands suspend its idle guard

`@thoth-agents/pi-antigravity-bridge` MUST suspend its turn idle guard on both carriers while any native tool of the current turn is in flight, re-arm it with a full budget when none remain, publish in-flight native tools per Pi session id to the shared pi-core registry and clear them on finish, settle, error or abort, and MUST default its headless turn cap to 30 minutes while keeping interactive turns uncapped.

#### Scenario: Antigravity bridge native commands suspend its idle guard

- **GIVEN** a headless subagent child on an antigravity model whose native `run_command` stays silent for 12 minutes
- **WHEN** the command finishes
- **THEN** neither the 3-minute idle guard nor the pi-subagents generic stall fired, the registry entry was present during the command and removed after it, and the turn remains bounded by the 30-minute headless cap

### Requirement: Antigravity bridge routes non-interactive shell commands through Pi bash

`@thoth-agents/pi-antigravity-bridge` MUST, in any Pi session whose mode is not `tui` and that has an active, non-hidden Pi `bash` tool, stage a `PreToolUse` guard on both carriers that refuses agy native `run_command` before execution with a model-visible reason naming the bridge server's Pi `bash` tool, without ending the turn and without affecting other native tools, independently of permission and approval-gate settings; it MUST bridge that `bash` tool to agy while guarding even when it is Pi built-in-source; its non-interactive tool-priority note MUST then direct shell commands to that tool; interactive sessions MUST keep native `run_command`, and a documented bridge setting MUST disable the guard in all sessions.

#### Scenario: Antigravity bridge routes non-interactive shell commands through Pi bash

- **GIVEN** a subagent child on an antigravity model with default settings; WHEN the model calls native `run_command`; THEN the call is refused without ending the turn, the reason names the Pi `bash` tool, and a retry through Pi `bash` executes
- **WHEN** the same happens in a `tui` session or with the guard disabled
- **THEN** native `run_command` runs as before

### Requirement: Pi /subagents-model fallback chain editing

Pi `/subagents-model` MUST show each subagent's effective fallback chain with its source (profile, agent, default), MUST let the user append, delete, reorder and clear the selected profile's per-agent `fallback_models` (a cleared list means inherit), and MUST preserve existing `fallback_models` when saving a profile.

#### Scenario: Pi /subagents-model fallback chain editing

- **GIVEN** a profile whose worker entry has `fallback_models: ["anthropic/claude-sonnet-5-5"]`
- **WHEN** the user changes only the worker effort in `/subagents-model` and saves
- **THEN** the saved worker entry still lists `anthropic/claude-sonnet-5-5`, and the overview shows that chain marked as coming from the profile

### Requirement: Antigravity bridge native write approval and failure visibility

When the edit-approval gate is enabled, the bridge MUST NOT dispatch an agy turn on ACP or stream-json without a verified owned edit-gate hook group for that instance, refusing the turn visibly otherwise (including gated ACP under a legacy discovery override that cannot deliver it); every agy native tool not on the source-recorded read-only allowlist (other than MCP calls and a guard-owned `run_command`) MUST require Pi approval — known file write/edit tools against the absolute target path agy will mutate (denied when the target is relative, missing or unresolvable), unknown tools as explicit unknown-target operations showing their raw arguments and never against a guessed path — and the owned hook handler MUST emit a verdict before agy's hook timeout, forwarding a valid Pi decision received in time and defaulting to deny on failure or when no valid decision arrives by its internal deadline (a crashed or killed hook process is a documented residual); a non-aborted ACP turn whose positively identified native tool failed without model text MUST surface a diagnostic instead of an empty success; and an OK handle consisting only of an account-quota notice MUST surface as a retryable provider error without mutating the existing binding.

#### Scenario: Antigravity bridge native write approval and failure visibility

- **GIVEN** the Antigravity bridge with the edit-approval gate enabled on agy >=1.5.11
- **WHEN** agy issues `write_file` or an edit with current argument shapes, the owned hook group cannot be verified, a native tool fails with no model text, or a main or redelivered handle returns only a quota notice
- **THEN** the write awaits Pi approval, the turn is refused visibly, a diagnostic naming the tool with a generic message and a pointer to the agy logs (no free-form failure text) is shown, or a retryable rate-limit error is emitted with the binding unchanged, respectively

### Requirement: Antigravity bridge rotates its agy conversation after Pi compaction

After a successful Pi compaction the Antigravity bridge MUST start the next non-helper turn of that Pi session in a fresh agy conversation that receives a one-shot handoff of the compaction summary and bridge-owned retained context, MUST prevent any handle created before the rotation from writing or deleting the post-rotation binding, MUST run Pi helper calls (`cacheRetention: "none"` or `disableContinuation: true`) in fresh conversations without touching bindings, and MUST clamp aggregated input/cache-read usage to ACP-reported occupancy when that occupancy fits the context window.

#### Scenario: Antigravity bridge rotates its agy conversation after Pi compaction

- **GIVEN** an Antigravity-backed Pi session with a bound agy conversation and a parked tool round trip
- **WHEN** Pi compaction succeeds, the parked continuation later settles, and the next user turn runs
- **THEN** the stale settlement leaves the new binding untouched, the next turn starts a fresh agy conversation carrying the compaction summary once, and ACP occupancy within the window does not report an overflow

### Requirement: Ordered execution for side-effecting Pi tools

Thoth-owned Pi tool definitions with side effects (subagent lifecycle, messaging and result acknowledgment, background task spawn/watch/stop/clear, todo, user questions, external-agent asks, Antigravity approval shadows and approval tool, child orchestrator channel) and the Windows contained-shell `bash` and `powershell` tools MUST declare `executionMode: "sequential"` so any assistant-message batch containing one executes in emitted order, while read-only Thoth tools MUST remain eligible for parallel execution, in root and pi-subagents child sessions under every provider on SDK versions that honor execution modes.

#### Scenario: Ordered execution for side-effecting Pi tools

- **GIVEN** a Windows Pi session with Thoth contained-shell and any provider
- **WHEN** one assistant message calls `edit` and then `bash`; THEN `bash` starts only after `edit` completes; and WHEN one message calls only read-only tools
- **THEN** they may execute concurrently

### Requirement: Claude bridge delivers complete non-streaming fallback tool batches

`@thoth-agents/pi-claude-bridge` MUST, on a Claude Code configuration whose frame-before-dispatch ordering it has qualified, deliver every served tool call of a Claude Code non-streaming fallback reply to Pi in exactly one tool-use turn published only at a verified completion fence; on any configuration it MUST end the turn with an explicit error, never a successful tool-use turn, when it has observed a relevant failure before publishing or when no completion evidence arrives within its bound; rejected-call recording stays as already required.

#### Scenario: Claude bridge delivers complete non-streaming fallback tool batches

- **GIVEN** a qualified configuration where Claude Code retried an overloaded streaming request and answered with a non-streaming reply containing three tool calls
- **WHEN** the bridge receives the reply as separate same-id assistant frames and Claude Code dispatches the first call
- **THEN** Pi executes all three calls in one turn, whereas an error result or Claude Code rejection observed before publishing ends the turn with one explicit error carrying an observed actionable cause and no tool runs, and a missing fence within the bound or an unqualified configuration ends the turn with an explicit error instead of hanging or publishing success

### Requirement: Native subagent usage accounting

On Pi versions exposing `pi.appendUsage`, `@thoth-agents/pi-subagents` MUST append exactly one native usage record of kind `subagent` per child assistant message with usage to the owning parent session, attributed to the child's provider and response model with its full token and cost breakdown, MUST gate every message by an accounted identity shared by native and custom paths so that restore, reload, resume, continuation replay or republish never appends again, MUST NOT append into any session other than the live captured parent and MUST NOT throw on a stale API, MUST restore that identity from checkpoints and from the note of surviving native records, which names the originating parent session so only the session's own records count as its spend, MUST keep natively recorded spend out of its persisted custom ledger while its published subagent total still covers all owned subagent spend and states the owned native part, and Thoth cost surfaces combining native session cost with that total MUST subtract only that stated native part so each subagent message counts exactly once; without `pi.appendUsage` all subagent spend MUST remain in the custom ledger as before.

#### Scenario: Native subagent usage accounting

- **GIVEN** a Pi 1.8 parent session with a legacy restored subagent total of $0.50 and a running subagent
- **WHEN** the child completes two assistant messages costing $0.10 and $0.20, a continuation replays them and the session is then reloaded
- **THEN** the session holds exactly two native `subagent` usage records with the child's provider and model, the persisted custom ledger stays $0.50, the published subagent total is $0.80 with $0.30 native, the status line and sidebar Session Cost include $0.80 of subagent spend once, and the sidebar Cost panel total is at least $0.80

### Requirement: Subagent MCP tools reach children

When a subagent's resolved tool selection references MCP tools, `@thoth-agents/pi-subagents` MUST keep the pi-mcp-adapter lifecycle active in that child, MUST pass raw MCP selectors in the child's construction-time allowlist and `disallowed_tools`, native exclusions and the MCP-namespace part of overlay removals as construction-time exclusions without letting overlays affect injected controls, MUST keep only the adapter's startup handler (not its prompt hooks) in the child and stop the adapter through an independent bounded teardown path, MUST connect the referenced servers through the adapter's runtime protocol under one deadline covering adapter startup, connection and status sync before the first model turn, and MUST report dropped tools only for selected tools still unavailable after discovery with the server outcome; project servers MUST connect only when the user's adapter project-server policy admits them for a headless session, never prompting in a child; children whose selection references no MCP tools MUST start without discovery, and when the SDK is older than 1.8.0 or the adapter runtime protocol probe fails the child MUST keep today's selection and pre-start verification with one diagnostic.

#### Scenario: Subagent MCP tools reach children

- **GIVEN** a trusted project with an approved `robloxstudio-mcp` server, global lazy `context7` whose metadata is private, and a worker selection `mcp__robloxstudio_mcp, mcp__context7, read`
- **WHEN** the worker is dispatched
- **THEN** before its first model turn the child has `mcp__robloxstudio_mcp` and `mcp__context7` active, no dropped warning is emitted, and a sibling explorer dispatch selecting only `read` starts without connecting any server

### Requirement: Process-isolated Pi subagent execution

`@thoth-agents/pi-subagents` MUST, unless `isolation` is set to `inline`, run each subagent attempt's child session in a separate OS process host that proxies the subagent runner contract, so that synchronous work inside the child cannot block the parent Pi event loop; it MUST keep one prewarmed host per Pi process, MUST terminate every host and its descendants on Windows, and on POSIX MUST terminate the host and its process group and on Linux SHOULD terminate other descendants found by an exact, start-time-verified per-host environment-marker sweep over structured `/proc` environments, while never signaling outside-group processes on macOS and reporting unreadable, macOS or ambiguous candidates as unverified, when the task settles or is cancelled, the session shuts down, or the parent Pi process exits or dies, and MUST fall back to the in-process runner with a visible diagnostic when a host cannot launch or become ready.

#### Scenario: Process-isolated Pi subagent execution

- **GIVEN** default subagent configuration and a child whose tool blocks synchronously for 3 s
- **WHEN** the subagent runs and the parent Pi is then killed
- **THEN** parent event-loop delay stays below 100 ms during the tool, the task's activity, usage and result match the in-process runner, and no host process or process-group member survives the parent

### Requirement: Antigravity bridge maps wire usage to occupancy and billing

The Antigravity bridge MUST set assistant `usage.totalTokens` to wire-reported context occupancy (ACP latest positive `usage_update.used`; stream-json last step input + cacheRead + output), MUST bill each wire token exactly once across Pi messages (ACP prompt usage on the prompt-ending message; stream-json steps since the previous message) with thought tokens billed as output, MUST keep emitted input/cacheRead overflow-compatible by scaling them to in-window occupancy after pricing from raw counts, and MAY estimate only fields the wire omitted for that prompt.

#### Scenario: Antigravity bridge maps wire usage to occupancy and billing

- **GIVEN** an ACP prompt whose usage_update reports used 4743 and whose prompt usage reports input 6781, output 177, thought 126, cacheRead 2476
- **WHEN** the assistant message is emitted
- **THEN** totalTokens is 4743, billing output is 303, and the context gauge does not exceed the window

### Requirement: Subagent metrics label their scope

The `/subagents` Metrics view MUST label Turns with the current attempt and token and cost rows as session totals.

#### Scenario: Subagent metrics label their scope

- **GIVEN** a continued subagent task on attempt 3
- **WHEN** the user opens its Metrics tab
- **THEN** Turns is labelled with attempt 3 and Input, Output, Cache and Cost are labelled as session totals

### Requirement: Thoth Pi image generation extension

The `@thoth-agents/pi-image-gen` package, an attributed Apache-2.0 fork of upstream pi-image-gen, MUST register `image_generate`, a setting-gated `sprite_generate` and the `/image-gen` command without image search or comparison tools, MUST resolve every retained generation provider, MUST list catalog models merged with live-discovered Gemini and OpenRouter image models marked as discovered, using cached, timeout-bounded requests that send credentials only to the canonical HTTPS provider origins without redirects and fall back to the catalog on failure, MUST persist route-qualified ids for selected discovered models, MUST render its tool calls and results through the pi-core render kit with native-theme fallback while preserving image previews and publish them UI-only through the pi-core tool-definition registry, and MUST ship a standalone MCP bin exposing only its generation tools.

#### Scenario: Thoth Pi image generation extension

- **GIVEN** the fork installed with a Gemini API key and a newly released Gemini image model absent from the catalog
- **WHEN** the user runs `/image-gen setup` and selects that model, then asks for an image
- **THEN** the picker lists the model as discovered next to catalog models, generation succeeds through the Gemini adapter, and when discovery fails the picker still lists the catalog with a diagnostic

### Requirement: Thoth theme chat timestamps

`@thoth-agents/pi-thoth-theme` MUST, unless `timestamps.enabled` is `false` in `pi-thoth-theme.json` or the `/thoth-theme` panel, show the local time (`HH:MM:SS` today, `YYYY-MM-DD HH:MM:SS` otherwise) of user messages in the user box top border, of finished assistant text blocks, custom messages without their own renderer and expanded summaries as a dim right-aligned trailing line, and of every theme tool card as the last dim part of its status footer or collapsed first row; persisted elements and live elements found in the session entries MUST use their session-entry time, tool cards MUST use the time of the entry that issued the call, live elements MUST keep a stable time across re-renders (identical live texts of the same type MAY share the earlier occurrence time until a transcript re-render from entries), and narrow widths MUST drop the timestamp before the status glyph or expand key.

#### Scenario: Thoth theme chat timestamps

- **GIVEN** a session with a user message, an assistant reply and a `bash` tool call from yesterday, reloaded today with timestamps enabled
- **WHEN** the chat history renders
- **THEN** each element shows `YYYY-MM-DD HH:MM:SS` from its session entry, a new message sent now shows `HH:MM:SS`, and disabling the toggle removes every timestamp

### Requirement: Optional fullscreen sticky user prompt

The optional sticky prompt MUST follow the user turn at the top of fullscreen scrollback and jump visually to that prompt without taking the layout root or changing the session.

#### Scenario: Optional fullscreen sticky user prompt

- **GIVEN** a supported chat with or without sidebar
- **WHEN** scrolling away from the bottom past a prompt start
- **THEN** one clickable contextual line follows that turn and disappears at its start or the live bottom

### Requirement: Select model-family instruction blocks per child attempt

pi-subagents MUST read optional `model_family_openai`, `model_family_claude` and `model_family_gemini` definition fields and append only the one matching the model family each attempt actually serves, selecting after any child-local model resolution and before the first model request, append none when the family is generic, the model is virtual or unresolved, or the field is absent, and leave the definition body otherwise unchanged.

#### Scenario: Select model-family instruction blocks per child attempt

- **GIVEN** a definition with OpenAI and Claude fields
- **WHEN** the first attempt fails over to a Claude model
- **THEN** the retry's system prompt is the body plus only the Claude overlay

### Requirement: Claude bridge rebuilds instead of resuming at hidden replies

The Claude bridge MUST NOT cut or resume a Claude Code session at an assistant record without visible content, and MUST rebuild from Pi history when a recorded anchor is absent.

#### Scenario: Claude bridge rebuilds instead of resuming at hidden replies

- **GIVEN** a recorded session whose last reply holds only thinking
- **WHEN** the next turn starts
- **THEN** the bridge writes a fresh session from Pi history rather than resuming at that reply or failing

### Requirement: Antigravity permission memory is input-bound

A remembered Antigravity permission answer MUST apply only to a request with the same tool kind, title, raw input and locations.

#### Scenario: Antigravity permission memory is input-bound

- **GIVEN** an "always allow" answer for one command
- **WHEN** a request with the same title but other arguments arrives
- **THEN** the user is asked again

### Requirement: Image generation can use Pi registry models

pi-image-gen MUST resolve a `provider/model-id` default through the host image registry when the host offers it, after explicit plugin configuration, and MUST never switch providers after a failed request.

#### Scenario: Image generation can use Pi registry models

- **GIVEN** an image model declared in `models.json` and no plugin provider of that name
- **WHEN** `image_generate` runs
- **THEN** Pi's registry serves the request and the plugin saves the output
