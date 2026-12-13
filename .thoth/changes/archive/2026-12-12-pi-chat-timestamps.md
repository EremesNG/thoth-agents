# Change: pi-chat-timestamps

**Classification**: substantial
**Scope**: local
**Uncertainty**: medium
**Risk**: medium

## Log

Verbatim request:

> Quiero lograr que en Pi los mensajes y demás elementos del chat tengan un timestamp para identificar en que momento ocurrieron, de esa forma al ver el historial sabre cuando pasaron.
> NO TENGAS EN CUENTA la implementación anterior de otro worktree, lo estamos haciendo desde 0.

Resolution answers (verbatim, question tool):

- Ubicación: "pi-thoth-theme"
- Elementos: "Mensajes del usuario, Respuestas del asistente, Llamadas a herramientas, Mensajes custom y resúmenes"
- Formato: "HH:MM:SS + fecha si no es hoy"
- Por defecto: "Sí, con toggle para desactivar"

Exploration (root, Pi 1.10.0 runtime and 1.9.0 dev types):

- Public hooks only: `pi.registerMarkdownTransformer(fn, { messageTypes })` runs on `user`, `assistant`, `assistant-thinking`, `custom` (custom messages without own renderer, expanded skill blocks) and `summary` (expanded compaction/branch summaries). `MarkdownTransformContext` (`dist/core/extensions/types.d.ts:1196–1206` in 1.10) carries `messageType`, `isStreaming`, `availableWidth`, and `messageId`/`timestamp` (ISO) only when rendered from persisted session entries (`interactive-mode.js` `renderSessionEntries` → `messageMeta`); live messages get `undefined`.
- Assistant text blocks each get their own Markdown with transform; `isStreaming` is read per transform and `updateContent` calls `markdown.setText` at stream end, clearing the Markdown cache (`components/assistant-message.js`). Thinking blocks use `assistant-thinking`.
- Tool cards: `ToolRenderContext` has `toolCallId` but no time. History tool calls come from the assistant session entry containing the `toolCall` (`ctx.sessionManager.getEntries()`; `SessionEntryBase.timestamp` ISO). Live: `pi.on('tool_execution_start', { toolCallId })`.
- pi-thoth-theme: user box transformer in `src/index.ts` (top border `╭── <icon> user ───╮`, idempotency regex); tool frame footers via `toolFooter` (`src/render-kit/index.ts:259–292`), compact/line rows via `buildCompactRows` tail + `compactElapsed` (`src/tools/compact-row.ts`); settings in `src/shared/config.ts`, panel `src/settings/panel.ts`, live apply `src/shared/live-settings.ts`.
- Verified with pi-tui 1.9.0 `Markdown`: a line of U+00A0 padding followed by SGR-dim text renders right-aligned and keeps the escape codes.
- Plan review round 1 (Oracle `subtask_thoth-oracle_1797106893434_5b10f012`): REJECT, repaired here: (1) S-1 dropped seconds for other days against the answer "HH:MM:SS + fecha" → other days now `YYYY-MM-DD HH:MM:SS`; (2) S-1/S-3/R-2 live compaction summaries get no transformer metadata and render Markdown only when expanded (Pi 1.10 `components/compaction-summary-message.js:43-48`), so first-render time would be expansion time; identical live texts have indistinguishable transformer contexts → lookup misses consult a fresh session-entry snapshot by content, and the duplicate-text limitation is stated in S-1 and the delta; (3) S-4/R-2 `getEntries()` returns a snapshot and Pi rebuilds persisted cards without `session_start` (after compaction/notice changes; rebuilt cards have fresh state, `executionStarted` false) → the entry index refreshes on lookup miss when the transcript changed, and tool time always prefers the persisted assistant entry. Caution adopted: Pi keeps one Markdown transformer per extension (`core/extensions/loader.js:290-295`), so the user box and stamps share one registration.
- Implementation (Worker `subtask_thoth-worker_1797107296629_5018d5a8`): new `src/timestamps/` (source, Markdown transformer, Markdown block end, tool lookup), single transformer registration, footer/compact-row timestamp parts in every theme tool renderer and the render kit, `timestamps.enabled` config/panel/live apply, README and CHANGELOG. Theme tests 1844/1844, typecheck, build, test:pi-extensions 19/19.
- Root review repair: the entry index kept the oldest entry per text and live messages had no event source, so a new live `ok` resolved to an older (even previous-day) entry with the same text. Pi 1.10 emits `message_start`/`message_end` to extensions before UI listeners (`core/agent-session.js:826-829`), so the source now records live event times (user/custom at start, assistant at end) ahead of the index, and the index keeps the latest entry per text. Regression test `stamps a new live message with its own event time, not an older entry with the same text` (red before, green after); theme tests 1845/1845.
- Final verification round 1 (Oracle `subtask_thoth-oracle_1797108542272_b2ca0461`): FAIL with three findings, repaired by root: (1) R-2/S-1 a warmed index trusted an older equal custom/summary text and skipped the guarded refresh for standalone appends → content lookups now always run the dirty/leaf-guarded rebuild before using the index (tests `refreshes a warmed index before trusting an older equal custom|summary entry`); (2) R-1/S-4 fitting a stamped footer with `fitExpandHint` could replace the only glyph column with an ellipsis → a footer without room for the whole time is now exactly the unstamped footer, left to the frame's existing fitting (call frames without room show no footer, as before); (3) R-1/S-4 a `kit.toolFooter` result passed to `kit.card` without repeated context was not recognized as stamped → `kit.card` detects the standard timestamp suffix from the footer itself. Test `never changes a <icons> frame footer that cannot fit the time` sweeps widths 12–60 in all icon modes, with and without repeated context, asserting the stamped card either fits the whole time or equals the unstamped card. The earlier test expecting the key to survive at width 28 now asserts equality with the unstamped card: that truncation of card footers is pre-existing behavior the timestamp no longer changes. Theme tests 1850/1850, typecheck, biome (theme), root typecheck, build and test:pi-extensions 19/19 green.
- Final verification round 2 (same Oracle): prior three findings repaired; FAIL on one repair regression (R-1/S-4): the context-free suffix detector matched producer summary data shaped like a time (`2026-12-30 14:30:00`, `01:23:45`) and removed it even with timestamps disabled or the call unresolved. Root repair: provenance instead of pattern — `kit.card` drops only a suffix it appended itself or one `kit.toolFooter` recorded for that exact footer string (bounded map, 512 entries); disabled or unresolved footers record nothing. Test `keeps timestamp-shaped producer summaries with disabled timestamps|an unresolved call` (implicit, explicit and explicit+context footers at widths 37 and 80; red before, green after). Theme tests 1852/1852, tsc, biome (theme), root typecheck, build, test:pi-extensions 19/19.
- Final verification round 3 (same Oracle): FAIL (R-1/S-4): the string-keyed footer map misattributed byte-identical unstamped producer footers and forgot retained stamped footers after 512 insertions (expand key truncated at width 28). Third consecutive FAIL; user decision (question tool, verbatim): "Continuar con reparación enfocada". Root repair: no global history — the theme's time suffix now starts with a zero-width redundant SGR marker (`ESC[22;39;22;39m`, zero visible width and stripped by pi-tui), and `kit.card` drops only a suffix starting at that marker. Test `recognizes its own stamp without global history: no collisions, no eviction` (1,100 intervening footers; disabled-kit lookalike keeps its date; red on the map, green after). Theme tests 1853/1853, tsc, biome (theme), root typecheck, build, test:pi-extensions 19/19.

## Specs

### Intent

With pi-thoth-theme installed, every user message, assistant response, themed tool card, custom message without its own renderer, and expanded summary in the Pi chat shows when it happened, both live and when the session history is reloaded, with a setting to turn it off.

### Non-goals

- No changes to Pi core, other packages, or custom messages/cards that bring their own renderer (e.g. subagent notices); no timestamps on thinking blocks.
- No timestamps for tool renderers the theme respects from other packages unless they render through the theme render-kit tool footer/compact rows.
- No timezone or format configuration beyond the on/off setting; no version bump or release.
- Earlier implementations in other worktrees are not consulted or reused.

### Acceptance

- S-1: Timestamps use local time, formatted `HH:MM:SS` when the moment is today and `YYYY-MM-DD HH:MM:SS` otherwise. An element rendered with persisted metadata uses its session-entry time. An element rendered without metadata uses the time of the session entry whose content matches it (looked up in a fresh entry snapshot when the transcript changed), else the time of its first render; once shown, a live element's time does not change on re-render or resize. A live summary expanded later shows its entry time, not the expansion time. Documented limitation: a live message whose text is identical to an earlier live message of the same type in the same session shows the earlier occurrence time until Pi re-renders the transcript from session entries.
- S-2: User messages show the timestamp at the right end of the user box top border (`╭── user ─── 14:32:05 ─╮`); the box keeps its idempotency guard, and widths too narrow for title plus timestamp omit the timestamp instead of breaking the box.
- S-3: Each finished (non-streaming) assistant text block, each custom message without its own renderer, and each expanded summary ends with a dim right-aligned timestamp line; streaming text and thinking blocks get none.
- S-4: Every theme tool card (built-ins, generic, and render-kit producer tool cards using the theme footer or compact rows) shows the time the call was issued: in `frame` density as the last dim part of the status footer, in `compact`/`line` density as the last dim tail part of the first row; existing width-fitting keeps the status glyph and expand key visible at narrow widths (the timestamp is dropped before them). The time is the timestamp of the session entry whose assistant message contains the `toolCallId`, identical for live and rebuilt cards; the `tool_execution_start` time is used only when no entry contains the call (e.g. nested calls); while neither exists (arguments still streaming) no timestamp is shown and nothing is memoized.
- S-5: `pi-thoth-theme.json` accepts `timestamps: { enabled: boolean }`, default enabled when omitted or malformed; the `/thoth-theme` panel shows a `Timestamps` toggle that persists atomically and applies without `/reload` (new renders and settings-revision-aware tool cards immediately; already-cached message blocks on their next re-render); disabled removes all timestamps added by this change.
- S-6: Package README and `CHANGELOG.md` `[Unreleased]` document the feature and setting; package tests cover S-1–S-5.

## Decisions

- Implemented inside `@thoth-agents/pi-thoth-theme` (user choice), using only public Pi extension APIs (Markdown transformers, tool renderers/render kit, events, `ctx.sessionManager`); no prototype patching of Pi components.
- Tool cards place the time in the status footer / compact tail (central `toolFooter`/`buildCompactRows` path) rather than each renderer's top border, so built-ins, generic and kit producers share one code path (root, reversible technical choice).
- Assistant/custom/summary stamp: one trailing line, right-aligned with U+00A0 padding and dim SGR from the active Pi theme; if an assistant message has several text blocks, each block is stamped with the same time (accepted limitation: transformers cannot see block position).
- Message time without metadata: memo per (messageType, text) → else content match in the session-entry index (user/assistant message text, custom message content, compaction/branch summary text; the Worker verifies the exact Markdown Pi passes for each surface) → else first non-streaming render time; the resolved value is memoized. Identical live texts share the first time (accepted limitation stated in S-1). Persisted renders always use `context.timestamp`.
- Session-entry index: built lazily from `ctx.sessionManager.getEntries()` (context bound on `session_start`), marked dirty on `message_end`, `tool_execution_start`, `session_compact`, `session_tree` and `session_start`; a lookup miss rebuilds it only when dirty, so rebuilds without `session_start` resolve newly appended entries without rescanning on every render.
- Tool time: entry index by `toolCallId` (preferred, live and rebuilt alike) → `tool_execution_start` time → none (not memoized).
- One Markdown transformer registration (Pi keeps one per extension) handles `user`, `assistant`, `custom` and `summary`; tests assert the registered surface list.
- "Today" is evaluated at render time.

## Risks

- R-1: Inserting the timestamp into width-constrained rows (user box border, tool footers, compact/line rows) could overflow the width, displace the status glyph or expand key, or break the user box idempotency guard, regressing existing tool-card and user-box rendering (S-2, S-4).
- R-2: Wrong time attribution between live and history renders (e.g. a re-render or resize changing a live time, or tool cards resolving to the wrong session entry) would make the history misleading (S-1, S-4).

## Deltas

- `ADDED pi-ecosystem` **Thoth theme chat timestamps** — `@thoth-agents/pi-thoth-theme` MUST, unless `timestamps.enabled` is `false` in `pi-thoth-theme.json` or the `/thoth-theme` panel, show the local time (`HH:MM:SS` today, `YYYY-MM-DD HH:MM:SS` otherwise) of user messages in the user box top border, of finished assistant text blocks, custom messages without their own renderer and expanded summaries as a dim right-aligned trailing line, and of every theme tool card as the last dim part of its status footer or collapsed first row; persisted elements and live elements found in the session entries MUST use their session-entry time, tool cards MUST use the time of the entry that issued the call, live elements MUST keep a stable time across re-renders (identical live texts of the same type MAY share the earlier occurrence time until a transcript re-render from entries), and narrow widths MUST drop the timestamp before the status glyph or expand key.
  - GIVEN a session with a user message, an assistant reply and a `bash` tool call from yesterday, reloaded today with timestamps enabled; WHEN the chat history renders; THEN each element shows `YYYY-MM-DD HH:MM:SS` from its session entry, a new message sent now shows `HH:MM:SS`, and disabling the toggle removes every timestamp .

## Plan

Approach: one Worker unit inside `pi-packages/pi-thoth-theme`, test-first. A `src/timestamps/` module owns formatting, the live/persisted time source (memo, `tool_execution_start` map, lazy session-entry index bound on `session_start`) and the Markdown stamp line; `src/index.ts` registers the transformer for `assistant`/`custom`/`summary` and extends the user box title; `toolFooter` and `buildCompactRows`/`compactElapsed` callers gain the tool time part; config/panel/live-settings gain `timestamps.enabled`. Root reviews and commits on branch `timestamp-history`. Verification seams: package vitest + typecheck, root `pnpm run check:ci`, `pnpm run typecheck`, `pnpm run build`, `pnpm run test:pi-extensions` (bundle smoke).

- [x] S-1: Timestamp formatting and time sources (persisted entry time, stable live memo, tool start index)
  - Owner: thoth-worker
  - Writes: `pi-packages/pi-thoth-theme/src/**`, `pi-packages/pi-thoth-theme/test/**`
  - Check: unit tests for format (today `HH:MM:SS`, other day `YYYY-MM-DD HH:MM:SS`, local time); persisted vs live resolution; memo stability across repeated calls; live summary expanded later resolves to its compaction entry time (via `session_compact`-dirtied index), not expansion time; tool lookup by `toolCallId` preferring the entry over `tool_execution_start`; a tool call appended after the index was built is resolved on a rebuild without `session_start`; no rescan on misses while not dirty
- [x] S-2: User box top border carries the timestamp with narrow-width omission and idempotency guard
  - Owner: thoth-worker
  - Writes: `pi-packages/pi-thoth-theme/src/**`, tests
  - Check: transformer tests at wide/narrow widths, re-application of transformed markdown, disabled setting
- [x] S-3: Assistant, custom and summary trailing timestamp line
  - Owner: thoth-worker
  - Writes: `pi-packages/pi-thoth-theme/src/**`, tests
  - Check: registered transformer surface list is exactly user/assistant/custom/summary in one registration; transformer tests for streaming (no stamp), thinking (no stamp), finished assistant/custom/summary (right-aligned dim line within `availableWidth`), disabled setting; real pi-tui `Markdown` render keeps the line right-aligned
- [x] S-4: Tool card start time in frame footers and compact/line rows
  - Owner: thoth-worker
  - Writes: `pi-packages/pi-thoth-theme/src/**`, tests
  - Check: footer and compact-row tests showing the time part, narrow-width tests proving glyph and expand key survive and the time drops first, existing tool render/golden tests unchanged except intended timestamp parts
- [x] S-5: `timestamps.enabled` setting, panel toggle, live apply
  - Owner: thoth-worker
  - Writes: `pi-packages/pi-thoth-theme/src/shared/config.ts`, `src/settings/panel.ts`, `src/shared/live-settings.ts`, tests
  - Check: config parse defaults, patch save preserves other fields, panel toggle row and patch, live apply flips rendering without reload
- [x] S-6: README and CHANGELOG `[Unreleased]`
  - Owner: thoth-worker
  - Writes: `pi-packages/pi-thoth-theme/README.md`, `pi-packages/pi-thoth-theme/CHANGELOG.md`
  - Check: docs describe placement, format, setting and limitations

## Authorization

Accepted values: Plan review: `OKAY` or `NOT_REQUESTED`; Implementation:
`AUTHORIZED`. Put notes on separate lines below the fields.

**Plan review**: OKAY
**Implementation**: AUTHORIZED

Plan review OKAY in round 2 (Oracle `subtask_thoth-oracle_1797106893434_5b10f012`); user chose "Revisar plan, luego implementar si OKAY".

## Verification

After PASS, root pastes exactly one unchanged final-verification envelope bound to
this record's path and the SHA-256 of the exact UTF-8 bytes before the
case-sensitive `## Authorization` heading.

**Oracle envelope**:

```thoth-result
{
  "schemaVersion": 1,
  "role": "oracle",
  "status": "complete",
  "conclusion": "PASS: the remaining R-1/S-4 collision and eviction finding is resolved. No blocking regression was found in the repair diff.",
  "evidence": [
    {
      "id": "E1",
      "kind": "git",
      "locator": "e2c5d16c..9fb66847",
      "claim": "Inspected the three-file repair diff, confirmed clean HEAD 9fb66847 and independently matched the record-prefix SHA-256.",
      "basis": "observed",
      "uncertainty": ""
    },
    {
      "id": "E2",
      "kind": "test",
      "locator": "pi-packages/pi-thoth-theme/src/index.test.ts:926",
      "claim": "All 17 selected Vitest tests passed, including provenance, retained footers, narrow-width fitting and persisted tool renderers.",
      "basis": "observed",
      "uncertainty": "Focused selection; unrelated tests were not rerun."
    },
    {
      "id": "E3",
      "kind": "runtime-probe",
      "locator": "src/render-kit/index.ts:305-327,407-414",
      "claim": "Repeated both prior counterexamples with Pi 1.10. Disabled and unresolved lookalike footers retained producer dates. Retained stamped footers remained byte-identical through 1,100 intervening calls, preserving ctrl+o at width 28 with and without repeated context.",
      "basis": "observed",
      "uncertainty": ""
    },
    {
      "id": "E4",
      "kind": "runtime-probe",
      "locator": "src/render-kit/index.ts:231,305-385",
      "claim": "Pi 1.10 measures the marker at zero cells and strips it from plain text. All 4,800 frame comparisons across widths 1–80, three icon modes, both timestamp lengths and five footer paths passed without overflow, partial stamps or changes to unstamped narrow rows.",
      "basis": "observed",
      "uncertainty": "Bounded rendering matrix using the real Pi dark theme."
    }
  ],
  "verification": [
    {
      "check": "Frozen repair inputs and focused tests",
      "method": "Git inspection, independent record hashing and targeted Vitest execution",
      "outcome": "pass",
      "evidenceIds": ["E1", "E2"],
      "reason": "Reviewed inputs match the assignment and all selected tests passed."
    },
    {
      "check": "R-1/S-4 suffix provenance",
      "method": "Repeat the identical-looking producer collision and retained-footer eviction reproductions",
      "outcome": "pass",
      "evidenceIds": ["E3"],
      "reason": "Provenance travels with the generated suffix and no longer depends on shared history."
    },
    {
      "check": "Repair-diff width and styling regressions",
      "method": "Real Pi 1.10 marker measurements and comparative frame sweep",
      "outcome": "pass",
      "evidenceIds": ["E4"],
      "reason": "The marker adds no visible width, and narrow frames preserve baseline rendering."
    }
  ],
  "risks": [],
  "openQuestions": [],
  "nextAction": "Root: validate the gate result and proceed with archive-stage bookkeeping.",
  "review": {
    "kind": "final-verification",
    "verdict": "PASS",
    "reviewedRecord": ".thoth/changes/pi-chat-timestamps.md",
    "reviewedRecordSha256": "663fe681acfc87a496410ac230864de1a2e0b8f7908cc1daa53d5e415c68deb2"
  }
}
```

- S-1: PASS | theme vitest (src/index.test.ts chat timestamp transformer + tool timestamps) | format today/other day with seconds, persisted override, live memo stable across resize, live event time beats older equal entry, delayed summary expansion uses entry time, warmed-index refresh, tool entry preferred over tool_execution_start, appended call resolved without session_start; Oracle PASS on R-2
- S-2: PASS | theme vitest (user border test) + Oracle R-1 sweeps | width-safe idempotent user border, narrow widths omit the time
- S-3: PASS | theme vitest (assistant/custom/summary stamp, real pi-tui Markdown, streaming/thinking excluded, single registration surface list) | dim right-aligned trailing line
- S-4: PASS | theme vitest (all built-ins + generic in frame/compact/line, footer sweeps 12–60 x 3 icon modes, provenance/eviction tests) + Oracle PASS (4,800-case frame sweep) | time in footer/compact tail, dropped whole before glyph/key, producer data preserved
- S-5: PASS | theme vitest (config defaults, panel toggle/patch, live apply) | `timestamps.enabled` default true, `/thoth-theme` toggle applies live
- S-6: PASS | README `Chat timestamps` section and CHANGELOG `[Unreleased]` Added entry | documents placement, format, setting, limitations
- Checks: theme vitest 1853/1853, theme tsc, biome (theme) clean, root `pnpm run typecheck`, `pnpm run build`, `pnpm run test:pi-extensions` 19/19; repo-wide `pnpm run check:ci` fails only on untouched files (pi-contained-shell, pi-core, pi-junie-bridge; unchanged from 6e82c83d), reported as unrelated
- Source: .thoth/specs/pi-ecosystem/spec.md | sha256:4c7ab325da770fec400f279f44ba94b7e82138a9a8b349baa5fdafe98fa59cd0

**Archive**: READY
