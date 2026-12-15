# Changelog

All notable changes to this Thoth package are documented here in Keep a Changelog style.

## [Unreleased]

## [0.12.0] - 2026-12-15

### Added

- Show prompt-cache age with color thresholds based on the request provider. Override estimated lifetimes per provider with `providerTtlMinutes`.

## [0.11.0] - 2026-12-12

### Added

- Show local timestamps in live chat and history: in user box titles, after finished assistant text, default custom messages and expanded summaries, and in themed tool footers or compact rows. Times include seconds and add the date for other days. Disable them live with **Timestamps** in `/thoth-theme` (`timestamps.enabled` in JSON). Identical live texts can share an earlier time until Pi rebuilds the transcript from session entries; streaming text and thinking blocks are not stamped.

## [0.10.3] - 2026-12-09

### Fixed

- Avoid scanning entire session histories on startup or `/reload`. The welcome shows up to four sessions by file modification time and looks for session names and user text in the first and last 64 KiB of each selected file. Names and text outside those preview windows can be missed.

## [0.10.2] - 2026-12-03

### Fixed

- Count native subagent spend only once in the status line and refresh token totals even when newly recorded usage costs nothing. Upgrade Thoth Pi packages together.

## [0.10.1] - 2026-11-24

### Changed

- Support read-only component output in welcome, editor, and tool views on Pi 1.6.

## [0.10.0] - 2026-11-15

### Added

- `cacheExpiry` settings section for an estimated prompt-cache countdown on the editor's bottom border, immediately left of the context segment: `60` minute default lifetime with `openai`/`openai-codex` overrides at `30` minutes, a `muted` countdown down to five minutes, `warning` below that and `cache cold` in the error color once expired. It anchors on the latest assistant request in the current session branch, hides before the first reply and while a request is in flight, refreshes on a one-second idle timer, and drops before the context segment degrades. `enabled` and `ttlMinutes` are editable live in `/thoth-theme`; `providerTtlMinutes` is JSON-only.

## [0.9.0] - 2026-11-08

### Added

- Opt-in `tools.collapsed` density (`frame` | `compact` | `line`): collapsed tool cards render one row (compact adds a continuation row) and terminal errors show the first error line; expanded and `frame` output are unchanged.
- `/thoth-theme` settings panel to edit icons, animation, tool density and module toggles; icons, animation and density apply live, module toggles take effect after `/reload`.

### Removed

- `/thoth-animation`; use `/thoth-theme` instead.

## [0.8.0] - 2026-11-03

### Changed

- Require Pi 1.5.0 or newer and preserve the empty-editor placeholder with current TUI cursor markers.
- Animation levels select enabled effects at full speed: reduced disables border breathing/shimmer, minimal keeps only the working indicator, and off is static.
- Use Pi's injected expand-key hints, honoring remapped and unbound actions and fitting arbitrary configured key tokens on narrow terminals.
- Include the local release history in the published package.

## [0.7.1] - 2026-10-30

### Changed

- Mark running cost remainder and align context colors with the sidebar.

## [0.7.0] - 2026-10-29

### Added

- `/thoth-animation` selector/direct setting for full/reduced/minimal/off intensity, persisted without overwriting malformed configuration.

### Fixed

- Coordinate input, tool, and working-indicator animation through the shared clock and update usage rendering only when cost changes.

## [0.6.3] - 2026-10-23

### Fixed

- Keep the expand key visible at narrow widths.
- Remove spurious write-preview blank lines, tolerate absent/null read ranges, and avoid treating bash's no-output sentinel as output.
- Keep welcome-card spacing consistent and show overflow when more than four providers are present.

## [0.6.2] - 2026-10-21

### Fixed

- Detach previous render components so tool cards no longer retain growing component chains.

## [0.6.1] - 2026-10-20

### Fixed

- Renew Orca child-work hold leases with a heartbeat.

## [0.6.0] - 2026-10-18

### Added

- Keep the Orca pane working while background work is pending.

### Fixed

- Keep editor working status active until background work settles.

## [0.5.0] - 2026-10-18

### Added

- Framed user messages with white text on Nile green.

### Changed

- Use shared Work panel column roles and terminal-status semantics.

## [0.4.0] - 2026-10-13

### Added

- Compact nested-call cards for Pi codemode tools.

## [0.3.0] - 2026-10-10

### Added

- Subagent usage from pi-core channels, shared subscription-aware session cost, shared cwd formatting, elapsed icon, and a diamond context gauge.

### Fixed

- Render untitled frame dividers continuously.

## [0.2.0] - 2026-10-08

### Added

- Unicode icon mode alongside Nerd Font and ASCII modes.

### Changed

- Publish the extension as a built bundle with packaged themes.

## [0.1.0] - 2026-10-07

### Added

- First published Egyptian theme with welcome card, status line, cumulative cost, styled tools, rounded input box, and modular configuration.
- Native tool-renderer integration, generic third-party frames, structured argument/result summaries, and configurable respect for package-owned renderers.
- Session-owned Render KIT provider with cached cards, semantic icons, standard animated status/elapsed footers, and result-driven success borders.
- Editor working status, breathing/shimmer effects, total-input/cache-hit metrics, and tokens-per-second display.

### Changed

- Remove the Orca Kitty fallback while retaining native image passthrough.
