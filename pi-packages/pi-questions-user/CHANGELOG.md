# Changelog

All notable changes to this Thoth package are documented here in Keep a Changelog style.

## [Unreleased]

## [0.7.0] - 2026-12-03

### Changed

- **Breaking:** Slim `ask_user_question` to `questions` with `header`, `question`, optional `multiple`, and optional `options` with `label`, `description?`, `preview?`, and `recommended?`. Recommendations are flags, never preselected, and several can be marked in multi-select.
- Use fixed English controls and add **Type your own answer** automatically. Service requests with `allowCustom: false` offer neither free text nor option notes.
- Return model-visible `User has answered your questions: "question"="answer". You can now continue with the user's answers in mind.` text. Multiple picks and custom text join with commas; selected option notes appear as `(note: <text>)`. Missing answers appear as `Unanswered`, and dismissal returns no answers.
- Render previews below options at every width; remove the `p` toggle and side-by-side preview. Scroll overflowing previews with `[` / `]`, `PgUp` / `PgDn`, or `Shift+↑` / `Shift+↓`.
- Add header tabs and a final **Submit** review for several questions or any multi-select, with compact navigation on narrow terminals. `Enter` submits, `Esc` dismisses, and `Tab` / `Shift+Tab` return to editing.
- Add notes with `n`; saving one on an unpicked option picks it. Use `x` to clear an answer. Recommendations show a `★ recommended` badge without preselecting anything. `Ctrl+]` hide/dock is unchanged.

### Fixed

- Keep questionnaire height and spacing stable across tabs. Prioritize options over previews in small terminals and improve tabs, footer, and transcript cards.

## [0.6.3] - 2026-11-27

### Changed

- Run side-effecting tools in the order the model emitted them by declaring `executionMode: "sequential"`, so a tool batch never reorders or overlaps their effects.

## [0.6.2] - 2026-11-24

### Changed

- Support read-only Markdown render output in questionnaire previews on Pi 1.6.

## [0.6.1] - 2026-11-15

### Fixed

- Avoid repeated markdown rendering when measuring questionnaires with shared option previews, while keeping measurement memory bounded.

## [0.6.0] - 2026-11-03

### Changed

- Require Pi 1.5.0 or newer and use injected expand-key hints that honor remapped or unbound actions.
- Size question panels to content, capped at 45% of terminal height without a baseline height floor; omit tabs/progress for single questions and clip hints to one row.
- Keep prompts pinned above options, prioritize option space over context, and bound context scrolling with Alt+arrows.
- Start narrow previews collapsed and toggle them with `p` outside editors, preserving the choice across tabs; wide previews remain visible.
- Limit tool `context` to 500 characters. Show longer proposals in response text before asking; internal question-service requests remain unrestricted.

### Fixed

- Return keyboard focus to the panel that was open before a question once the question closes.

## [0.5.3] - 2026-10-23

### Changed

- Shorten model-facing tool definitions without changing parameters.

## [0.5.2] - 2026-10-21

### Fixed

- Detach previous render components so question cards no longer retain a growing component chain.

## [0.5.1] - 2026-10-20

### Changed

- Replace per-key label descriptions with one shared description; keys, defaults, validation, and rendering are unchanged.

## [0.5.0] - 2026-10-18

### Added

- UI-only dock provider for pi-core's shared question service, with per-question free-text policy, abort cancellation, shutdown withdrawal, and truthful unavailable results for caller fallback.

### Fixed

- Wrap plain failure text and render SDK error results even when their details are empty.

## [0.4.0] - 2026-10-16

### Added

- Visible context-text priority and a context fallback field for question panels.

## [0.3.1] - 2026-10-13

### Changed

- Expose `ask_user_question` as model-only so codemode scripts cannot invoke it.

## [0.3.0] - 2026-10-10

### Added

- Questions docked in the shared editor slot with state-preserving Ctrl+] collapse and expansion.

### Fixed

- Preserve selection color on wrapped recommended options and render structured answers only once.

## [0.2.0] - 2026-10-08

### Changed

- Publish the extension as a built bundle.

### Fixed

- Keep question input focused over history/detail panel overlays.

## [0.1.0] - 2026-10-07

### Added

- First published root-owned `ask_user_question` extension with stable ids, single/multi/text/confirm questions, recommended options, previews, notes, localizable labels, and structured per-id answers.
- Framed questionnaire with adaptive height, tabs, windowed options, review screen, and Render KIT result cards.
- Sequential select/input fallback and truthful `no_ui` results without custom UI.

### Fixed

- Use preview-scroll keys that fullscreen Pi does not consume.
