# Changelog

All notable changes to this Thoth package are documented here in Keep a Changelog style.

## [Unreleased]

## [0.9.1] - 2026-12-30

### Changed

- Speed up startup on Windows by finding the PowerShell candidate on `PATH` without launching `where.exe`.

## [0.9.0] - 2026-12-12

### Changed

- Renamed the seven background tools to `bg_tasks__spawn`, `bg_tasks__watch`, `bg_tasks__list`, `bg_tasks__status`, `bg_tasks__log`, `bg_tasks__stop` and `bg_tasks__clear`. In codemode use `tools.bg_tasks.<verb>(...)`.

## [0.8.6] - 2026-12-10

### Changed

- Guide codemode agents to discover deferred background task tools together with `api()` when available, with the previous lookup helpers as fallback.

## [0.8.5] - 2026-12-09

### Fixed

- Keep background task and command watch environment overrides from replacing the subagent host marker used by Linux process cleanup.

## [0.8.4] - 2026-12-03

### Fixed

- Run background tasks and command watches with Git Bash on Windows under Pi 1.8.

## [0.8.3] - 2026-11-27

### Changed

- Run side-effecting tools in the order the model emitted them by declaring `executionMode: "sequential"`, so a tool batch never reorders or overlaps their effects.

## [0.8.2] - 2026-11-24

### Fixed

- Keep an already scheduled or in-flight command watch on its existing schedule when it is resumed, instead of forcing an immediate poll.

### Changed

- Verify transcript and task log display with Pi 1.6.

## [0.8.1] - 2026-11-15

### Fixed

- Prevent Orca native-chat idle eviction while the session owns running background processes or command watches, without retaining unrelated sessions or completed work.

### Changed

- Discover unverified shell candidate paths during tool registration without starting PowerShell version probes; retain full validation and diagnostics at launch.

## [0.8.0] - 2026-11-11

### Added

- `/bg` history rows show a status glyph per state, elapsed duration and the exit code or signal of failed tasks.

### Changed

- The `/bg` panel uses the shared history panel chrome (single hint row, `✕ Close`, `?` help); stop and paging bindings are unchanged.

## [0.7.0] - 2026-11-10

### Changed

- `bg_task_list`, `bg_task_log`, `bg_task_stop` and `bg_task_clear` use adaptive exposure in the `bg_tasks` namespace: deferred when `codemode` or `tool_search` is active, direct otherwise.
- Shorter `bg_task_spawn` and `bg_task_watch` descriptions.

## [0.6.0] - 2026-11-03

### Fixed

- Lead budget-truncated status with the actionable incident text and label partial incident rows in the paging summary.
- Detect damaged log, metadata, and incident paging cursors with explicit copy/restart guidance; resume only independently witnessed source positions, rejecting unsafe legacy offsets without skipping retained evidence.
- Deduplicate ordinary completion callbacks by source and task ID even when status wording changes; urgent transitions remain distinct and immediate.
- Advance watch progress only when the observed outcome changes, ignoring poll timing, JSON formatting, and terminal redraws while preserving legacy progress clocks on resume.

### Changed

- Require Pi 1.5.0 or newer.
- Use Pi's injected expand-key hints, honoring remapped and unbound actions.
- Use shared compact Work panel counts.
- Include the local release history in the published package.

## [0.5.4] - 2026-10-29

### Fixed

- Cache registration-time PowerShell discovery to keep the TUI responsive during child launches; launches still revalidate their environment.

## [0.5.3] - 2026-10-23

### Changed

- Shorten model-facing tool definitions without changing parameters.

## [0.5.2] - 2026-10-23

### Fixed

- Hold completion callbacks until the parent agent is idle.

## [0.5.1] - 2026-10-21

### Fixed

- Detach previous render components so task cards no longer retain a growing component chain.

## [0.5.0] - 2026-10-20

### Changed

- Expose only standalone `bg_task_*` tools, removing action wrappers and legacy parameter aliases; condense tool guidance.

## [0.4.1] - 2026-10-18

### Fixed

- Recover failed Windows launcher starts on the next launch rather than caching failure for the session.

## [0.4.0] - 2026-10-18

### Added

- Distinct timeout, expected-exit, and resolved-failure statuses.

### Fixed

- Watch task directories so atomic metadata replacement publishes fresh task state.

## [0.3.0] - 2026-10-10

### Added

- Task-state publication through pi-core and discoverable data-only Work panel v2 rows.

### Changed

- Use shared panel primitives and overlay mouse handling for task history and detail views.

## [0.2.0] - 2026-10-08

### Changed

- Publish the extension as a built bundle; count cancelled tasks as failed and use semantic panel glyphs.

## [0.1.0] - 2026-10-07

### Added

- First published Thoth local-jobs fork of pi-better-background-tasks, with explicit spawn/watch/status/log/stop operations, framed tool cards, and compact automated completion notices.
- Reload-persistent jobs with verifiable cleanup on other shutdowns, Windows Job Object containment through a hidden PowerShell helper, and caller-declared shell execution.
- Render KIT integration, standard status/elapsed footers, and a Work panel section with task details and log tails.
- Task history panel and `/bg`, with prompt-retained Work panel rows.

### Fixed

- Retain cleanup ownership through termination verification, leader exits, helper failures, lost acknowledgements, and reload-gap watch completion.
- Serialize Windows job queries with release, allow sufficient time for PowerShell validation probes, and hide empty Work panel sections.
