# Change: pi-native-subagent-usage

**Classification**: substantial
**Scope**: coordinated
**Uncertainty**: medium
**Risk**: high

## Log

- Request (verbatim): "Adelante con el siguiente cambio" — the next change proposed after the Pi 1.8.0 analysis: adopt `pi.appendUsage()` so subagent cost and tokens count natively in Pi's footer and `/session` stats without double counting in Thoth UI.
- Exploration (Explorer, Pi 1.8.0 SDK installed): `pi.appendUsage({ kind, provider, model, usage, note? })` appends a fresh `type: "usage"` session entry at the current leaf (no dedup or upsert; identical calls count twice), persisted, surviving resume/reload, and counted by the native footer and `getSessionStats()` across all entries; `/session` attributes by provider/model; fork keeps only entries on the forked path. It emits `entry_appended` to `AgentSession.subscribe`, not a `pi.on` extension event. The API writes to the currently active parent session, not one captured earlier.
- Current flow: child `message_end` (assistant) → accounting projection (cost total only, provider/model dropped) → manager callback keyed by captured parent session/task → `SubagentUsageEvents` cumulative ledger persisted as `customType: "thoth:subagent-usage"` (5 s coalesced) and published on `thoth:subagents:usage` `{ totalCost, runCount }`. Consumers: pi-thoth-theme status line and pi-sidebar Session Cost row add the custom total to native session cost (would double count native appends); pi-sidebar Cost panel uses `max(custom total, task tracker sum)` from task state, independent of native totals; sidebar refreshes cached session cost on custom usage and lifecycle events only.
- Resolution (user, 2026-12-03): scope = direct child assistant-message spend only (matches today's ledger); legacy persisted custom cost stays counted in the custom total, no migration.
- Plan review round 1 (Oracle, REJECT, 3 findings): (1) R-1 replay reaches the same manager callback as new usage and dedup lives downstream in the custom ledger, so a native append before that gate would re-append on continuation replay; (2) R-2 a direct `AgentSession.dispose()` invalidates the loader without the shutdown drain, leaving a matching cached session ID while `appendUsage`, `appendEntry` and event publication throw; (3) R-1/S-5 a reduced custom total lowers the sidebar Cost panel (`max(custom, tracked)`) and an unchanged custom total does not invalidate the theme. Oracle smoke check: appending usage between a parent tool call and its result kept ancestry and projected context intact. Repairs: one identity gate before the native/custom split with identities persisted for both paths; stale-refusal handling; published subagent total stays the full subagent spend and native-combining consumers subtract natively counted subagent spend.
- Plan review round 2 (same Oracle, REJECT, 3 findings): (1) R-1 a fork cut can keep a native usage entry without its later identity checkpoint, so checkpoint-only identity cannot stop re-append; (2) R-2 a checkpoint flush timer armed before direct disposal calls `appendEntry` on a stale API with no further message; (3) R-1/S-5 subtracting every native record hides spend when no snapshot arrived, adding inherited native spend to the Cost floor changes a fork's total, and consumers ignore equal totals (zero-cost appends). Repairs: identity carried in each native record's `note` and restored from surviving native records as well as checkpoints (gate only, not owned spend); stale refusal handled in the flush path; usage channel v2 snapshot adds `nativeCost` (owned native spend already inside `totalCost`) so consumers subtract only what the received snapshot represents; consumers refresh on every received snapshot.
- Plan review round 3 (same Oracle, REJECT; R-2 stale flush confirmed closed): (1) R-1 the note lacks the originating session, so ownership after a checkpoint-less reopen vs a fork is ambiguous; (2) R-1 a v2-only producer silently drops cost for installed v1 theme/sidebar, and dual v1 publishing would double count in v1 consumers, so mixed-version parity is not achievable; (3) R-1 the producer unit's stop condition and write boundary contradicted the v2 work and its public exports. Escalated after three REJECTs; user chose (2026-12-03) "Aplicar los 3 arreglos y una 4ª revisión". Repairs: note carries the originating parent session ID; rollout constrained to coordinated upgrades of all Thoth Pi packages; v2 descriptor, guard and public exports assigned to the producer unit and made the S-5 dependency.

- Unit 1 (S-1..S-4) accepted, commit fb2dd247: pi-core exports `SUBAGENTS_USAGE_CHANNEL_V2`, `SubagentsUsageSnapshotV2`, `isSubagentsUsageSnapshotV2` (v1 kept). Root re-ran usage-events, lifecycle-events, runtime-metrics, native-usage-real-sdk (67 passed) and pi-core subagents (122 passed). Worker reported 4 pre-existing failures in pi-subagents `test/tools-panel/adapter.test.ts`, reproduced on clean HEAD; unrelated to this change.
- Unit 2 (S-5) accepted, commit 03a47435. Root re-ran pi-core session-cost, pi-sidebar session/cost and pi-thoth-theme status-line tests (all passed). Worker: full package suites core 1,420, sidebar 550, theme 1,806 passed; typechecks and check:ci passed. Worker reported `scripts/pi-extension-bundles.test.mjs:228` failing for touched and untouched packages (`ERR_PACKAGE_PATH_NOT_EXPORTED` vs expected `MODULE_NOT_FOUND`), likely from the Pi 1.8.0 baseline bump; tracked as a follow-up outside this change.
- Final verification round 1 (fresh Oracle subtask_thoth-oracle_1796317176392_3dba25db, valid FAIL, record sha256 03ef0bfa…): R-2 and R-3 PASS. Blocking (R-1/S-5): `evals/pi/harness.ts` subscribes only to usage v1, so child spend reads $0.00 in eval reports and case/run budget caps (`evals/pi/harness.test.ts:326`). Nonblocking caution: documented numeric `combineSessionAndSubagentCost(1, 0.25)` now throws. Open: repair by Worker — harness subscribes v2 alongside v1 and keeps cumulative `totalCost` (its parent counter excludes native usage entries); keep numeric input as legacy additive cost.
- Repair of final round 1 accepted, commit 71a54a63 (S-5 repair): eval harness subscribes to usage v1 and v2 and uses cumulative `totalCost` for child spend (parent counter reads assistant `message_end` only, so no `nativeCost` subtraction); numeric legacy argument restored. Root re-ran `evals/pi/harness.test.ts` (14 passed). Worker: pi-core 1,421 passed, typecheck and check:ci passed; no other v1 subscribers found.

## Specs

### Intent

On Pi versions exposing `pi.appendUsage`, record each subagent assistant message's spend natively in the owning parent session with real provider/model attribution and full token/cost breakdown, while every Thoth cost surface shows each dollar exactly once. Older Pi keeps today's behavior.

### Non-goals

- Recording child compaction, summary or tool usage entries (assistant messages only).
- Migrating or rewriting legacy `thoth:subagent-usage` checkpoints into native entries.
- Changing per-task cost tracking, the sidebar Cost panel semantics or totals, the meaning of `totalCost` in the `thoth:subagents:usage` payload, or peer ranges.
- Other Pi 1.8 adoptions (native MCP, service diagnostics).
- Mixed-version parity between a new pi-subagents and older installed pi-thoth-theme or pi-sidebar bundles; Thoth Pi packages are upgraded together from this repository.

### Acceptance

- S-1: With `pi.appendUsage` available, each child assistant `message_end` with usage appends exactly one native usage record to the owning parent session, with `kind: "subagent"`, provider and model `responseModel ?? model` from the child message, and the message's full `Usage` (tokens and cost breakdown); no native record is appended on session start restore, reload, resume, task continuation replay or snapshot republish.
- S-2: A single per-message identity gate runs before the native/custom split: a message identity already accounted is never appended natively nor added again. Identities are restored from checkpoints (legacy and new) and from the `note` of every surviving native `subagent` usage record in the session, which carries the originating parent session ID, task ID and message key, so replay is blocked even when a native record survives without its checkpoint (e.g. a fork cut or a checkpoint-less reopen). The persisted custom ledger holds only spend not recorded natively (legacy restored cost included) plus the accounted identities of both paths. The published snapshot's `totalCost` keeps its meaning, all subagent spend owned by this session (custom ledger + native records this session appended or restored as owned from its own checkpoint), and a new `nativeCost` field states the owned native part included in `totalCost`; a surviving native record is owned spend exactly when its note's originating session ID equals the current session ID (checkpoint present or not), while records inherited through a fork (different originating ID) gate replay but are not owned spend.
- S-3: When `pi.appendUsage` is unavailable (Pi < 1.8), all subagent spend accumulates in the custom total exactly as before and no native append is attempted.
- S-4: A child message whose captured parent session is no longer the live owner (switch, new, resume, fork, orderly shutdown or direct disposal) is never appended natively to another session and never throws out of the usage path: with an orderly shutdown the existing synchronous owner check and shutdown drain keep attributing it to the captured parent's custom ledger; when the API is stale (direct disposal) the refusal is caught without calling any other invalidated API, the spend stays in the captured parent's in-memory ledger, and a diagnostic is recorded; a checkpoint flush already scheduled before a direct disposal handles the same stale refusal in the flush path itself without throwing, even when no further child message arrives.
- S-5: Consumers that combine native session cost with the subagent total (pi-core `combineSessionAndSubagentCost`, theme status line, sidebar Session Cost) show native session cost + `totalCost` − `nativeCost` of the received snapshot, so each subagent message counts exactly once and no persisted spend is hidden before a snapshot arrives; they refresh on every received usage snapshot, not only when `totalCost` changes (zero-cost appends included); the sidebar Cost panel keeps its `max(subagent total, tracked task sum)` rule, per-task values and totals (e.g. $0.50 untracked legacy + $0.30 tracked native shows $0.80; a fork with no owned tasks or checkpoint keeps today's total, inherited native spend appearing only in native session cost); with a v1 snapshot from an older producer or Pi without native records the result equals today's.

## Decisions

- Scope: direct child assistant-message spend only (user decision).
- Legacy: keep persisted custom cost in the custom total; no migration (user decision).
- Feature detection: `typeof pi.appendUsage === "function"` at append time; no peer range change (`>=1.5.0`).
- Ledger split: the persisted custom ledger never stores natively recorded cost (replay of it cannot double count against native entries), but stores the message identities of both paths so one identity gate covers replay for both.
- Published total unchanged in meaning: `totalCost` = all subagent spend owned by the session, so the Cost panel keeps its authoritative input.
- Usage channel v2: pi-core defines `thoth:subagents:usage` v2 `{ totalCost, runCount, nativeCost }` (exact-shape validation rejects an extra v1 field); pi-subagents publishes v2; updated pi-core consumers also accept v1 from an older producer (v1 ⇒ `nativeCost` 0, today's behavior). The reverse mix (new producer, older theme/sidebar) is unsupported: Thoth Pi packages are upgraded together, and each touched CHANGELOG states it.
- The producer unit owns the v2 descriptor, its guard, the pi-core public exports for it and their tests; S-5 consumes that accepted interface.
- Native-combining consumers subtract only the received snapshot's `nativeCost`; inherited native records stay in native session cost.
- Native record `note` carries the stable identity `thoth-subagent:<parentSessionId>:<taskId>:<messageKey>` used for replay gating and for ownership (owned iff `parentSessionId` equals the current session ID).
- Consumers refresh on every received snapshot.
- Stale context: `appendUsage` refusal is caught; no other invalidated API (publish, `appendEntry`) is called on that path.

## Risks

- R-1: Double counting between native usage entries and the custom ledger, or duplicate native entries on replay/restore/continuation, inflates displayed cost (S-1, S-2, S-5).
- R-2: Late or background child messages appended natively into the wrong parent session, or throwing on a stale API, after a session switch, fork, shutdown or direct disposal (S-4).
- R-3: Appending usage entries (which advance the parent leaf) while the parent agent is streaming or a background child runs corrupts or reorders the parent session tree or LLM context (S-1).

## Deltas

- `ADDED pi-ecosystem` **Native subagent usage accounting** — On Pi versions exposing `pi.appendUsage`, `@thoth-agents/pi-subagents` MUST append exactly one native usage record of kind `subagent` per child assistant message with usage to the owning parent session, attributed to the child's provider and response model with its full token and cost breakdown, MUST gate every message by an accounted identity shared by native and custom paths so that restore, reload, resume, continuation replay or republish never appends again, MUST NOT append into any session other than the live captured parent and MUST NOT throw on a stale API, MUST restore that identity from checkpoints and from the note of surviving native records, which names the originating parent session so only the session's own records count as its spend, MUST keep natively recorded spend out of its persisted custom ledger while its published subagent total still covers all owned subagent spend and states the owned native part, and Thoth cost surfaces combining native session cost with that total MUST subtract only that stated native part so each subagent message counts exactly once; without `pi.appendUsage` all subagent spend MUST remain in the custom ledger as before.
  - GIVEN a Pi 1.8 parent session with a legacy restored subagent total of $0.50 and a running subagent; WHEN the child completes two assistant messages costing $0.10 and $0.20, a continuation replays them and the session is then reloaded; THEN the session holds exactly two native `subagent` usage records with the child's provider and model, the persisted custom ledger stays $0.50, the published subagent total is $0.80 with $0.30 native, the status line and sidebar Session Cost include $0.80 of subagent spend once, and the sidebar Cost panel total is at least $0.80.

## Plan

Approach: in pi-subagents, extend the per-message accounting projection to carry provider, `responseModel ?? model` and the full `Usage`. Move the existing per-run replay identity gate of `SubagentUsageEvents` ahead of the native/custom split so a message identity is decided once: new identities go native when `pi.appendUsage` exists and the captured parent is the live owner (existing synchronous owner check), else to the custom ledger; both paths record the identity in the persisted checkpoint (additive, backward-compatible fields; legacy checkpoints still load). Native records carry `note: "thoth-subagent:<parentSessionId>:<taskId>:<messageKey>"`; session start restores gate identities from checkpoints and from surviving native record notes, counting a record as owned native spend iff its `parentSessionId` equals the current session ID (inherited fork records gate replay only). Wrap `appendUsage` so a stale-API refusal is caught and the spend kept in the captured parent's in-memory ledger with a diagnostic, without calling publish or `appendEntry` on that path; the checkpoint flush path handles the same refusal itself. pi-core adds usage channel v2 `{ totalCost, runCount, nativeCost }` (consumers also accept v1 as `nativeCost` 0); pi-subagents publishes v2 immediately after each accounted message as today. `combineSessionAndSubagentCost` returns native session cost + `totalCost` − `nativeCost`; theme status line and sidebar Session Cost use it and refresh on every received snapshot; sidebar Cost panel keeps `max(total, tracked)`. Verify R-3 with a real-SDK test where a background child completes during an active parent turn.

- [x] S-1: pi-subagents appends native per-message subagent usage with attribution, never on replay
  - Outcome: native `subagent` usage records per child assistant message on Pi with `appendUsage`, none on restore/reload/resume/continuation/republish
  - Known entrypoints: pi-packages/pi-subagents/src/runner/event-processing.ts, src/runner/snapshot-builder.ts, src/manager.ts, src/usage-events.ts, src/extension/subagents-extension.ts
  - SKILLS: tdd C:\Users\EremesNG\.pi\agent\skills\tdd\SKILL.md; simplify C:\Users\EremesNG\.pi\agent\skills\simplify\SKILL.md
  - Inputs: Explorer findings in Log; Pi 1.8.0 SDK `UsageRecord` and `Usage` types
  - Dependencies: none
  - Output: implementation, unit tests, real-SDK test with a background child completing during an active parent turn (ancestry and projected context unchanged), CHANGELOG `[Unreleased]` entry
  - Owner: thoth-worker
  - Writes: pi-packages/pi-subagents/**; pi-core usage channel v2 surface: pi-packages/pi-core/src/subagents.ts, the usage-channel descriptor in pi-packages/pi-core/src/channels.ts if defined there, its public exports in pi-packages/pi-core/src/index.ts, and pi-packages/pi-core/test/subagents.test.ts
  - Interface boundaries: produces and exports the pi-core `thoth:subagents:usage` v2 contract `{ totalCost, runCount, nativeCost }` (v1 kept defined for older producers); `totalCost` meaning unchanged; other pi-core channels unchanged; Atelier projection consumers keep working
  - Focused check and PASS evidence: pi-subagents vitest (usage-events, runtime-metrics, new native-usage tests) pass; package typecheck passes
  - Return milestone: tests green with append count, attribution and no-replay assertions
  - Stop / reassessment: SDK behavior contradicting R-3 safety, or pi-core changes beyond the usage channel v2 surface
  - Commit: fb2dd247
- [x] S-2: One identity gate before the native/custom split; ledger split and full published total
  - Outcome: replayed identities never re-append or re-add; persisted ledger excludes native cost but records both paths' identities; published total covers all subagent spend
  - Known entrypoints: pi-packages/pi-subagents/src/usage-events.ts, src/manager.ts
  - SKILLS: tdd C:\Users\EremesNG\.pi\agent\skills\tdd\SKILL.md; simplify C:\Users\EremesNG\.pi\agent\skills\simplify\SKILL.md
  - Inputs: Decisions (ledger split, published total, legacy kept); plan review round 1 finding 1
  - Dependencies: none (same writer and unit as the S-1 row)
  - Output: ledger behavior and tests for legacy-to-native and native-to-native continuation replay, reload, mixed sessions, replay with the checkpoint absent but the native record present, and a fork that inherits native records
  - Owner: thoth-worker (same assignment as S-1)
  - Writes: pi-packages/pi-subagents/**; pi-core usage channel v2 surface: pi-packages/pi-core/src/subagents.ts, the usage-channel descriptor in pi-packages/pi-core/src/channels.ts if defined there, its public exports in pi-packages/pi-core/src/index.ts, and pi-packages/pi-core/test/subagents.test.ts
  - Interface boundaries: persisted `thoth:subagent-usage` v1 stays readable; only additive fields; publishes the pi-core usage channel v2 defined in this unit's pi-core edit (S-5 owner consumes it)
  - Focused check and PASS evidence: tests show replay appends zero extra native records (also with checkpoint absent), persisted custom total excludes native cost, legacy total unchanged, published v2 `totalCost` = custom + owned native and `nativeCost` = owned native, inherited fork records not owned, and a checkpoint-less reopen of the original session still counts its own native records as owned
  - Return milestone: with S-1
  - Stop / reassessment: incompatible persisted format change required
  - Commit: fb2dd247
- [x] S-3: Pre-1.8 fallback keeps today's accounting
  - Outcome: without `appendUsage`, all spend goes to the custom ledger, no append attempted
  - Known entrypoints: pi-packages/pi-subagents/src/manager.ts, src/extension/subagents-extension.ts
  - SKILLS: tdd C:\Users\EremesNG\.pi\agent\skills\tdd\SKILL.md
  - Inputs: Decisions (feature detection)
  - Dependencies: none (same assignment as S-1)
  - Output: fallback tests with a Pi API lacking `appendUsage`
  - Owner: thoth-worker (same assignment as S-1)
  - Writes: pi-packages/pi-subagents/**; pi-core usage channel v2 surface: pi-packages/pi-core/src/subagents.ts, the usage-channel descriptor in pi-packages/pi-core/src/channels.ts if defined there, its public exports in pi-packages/pi-core/src/index.ts, and pi-packages/pi-core/test/subagents.test.ts
  - Interface boundaries: peer `>=1.5.0` unchanged
  - Focused check and PASS evidence: fallback test asserts custom total includes all spend and no append call
  - Return milestone: with S-1
  - Stop / reassessment: none expected
  - Commit: fb2dd247
- [x] S-4: No native append into a non-owning session
  - Outcome: synchronous owner check plus shutdown drain attribute stale-parent spend to the captured parent's custom ledger; stale-API refusal is caught without calling other invalidated APIs
  - Known entrypoints: pi-packages/pi-subagents/src/manager.ts, src/extension/subagents-extension.ts
  - SKILLS: tdd C:\Users\EremesNG\.pi\agent\skills\tdd\SKILL.md
  - Inputs: Log (API writes to active session; stale contexts rejected by loader); plan review round 1 finding 2
  - Dependencies: none (same assignment as S-1)
  - Output: guard and tests for session switch, fork, orderly shutdown, direct `AgentSession.dispose()` during a running child, and direct disposal with a pending checkpoint flush and no further message
  - Owner: thoth-worker (same assignment as S-1)
  - Writes: pi-packages/pi-subagents/**; pi-core usage channel v2 surface: pi-packages/pi-core/src/subagents.ts, the usage-channel descriptor in pi-packages/pi-core/src/channels.ts if defined there, its public exports in pi-packages/pi-core/src/index.ts, and pi-packages/pi-core/test/subagents.test.ts
  - Interface boundaries: existing parent ownership checks in usage events
  - Focused check and PASS evidence: tests show zero native appends into another session, no throw on a stale API (append or pending flush), no publish/`appendEntry` call after refusal, and spend attributed to the captured parent ledger
  - Return milestone: with S-1
  - Stop / reassessment: no reliable active-parent identity available
  - Commit: fb2dd247
- [x] S-5: Native-combining consumers subtract native subagent records and refresh; Cost panel unchanged
  - Outcome: pi-core helper returns native + `totalCost` − `nativeCost` and accepts v1/v2 snapshots; theme status line and sidebar Session Cost use it and refresh on every received snapshot; sidebar Cost panel keeps `max(total, tracked)` and its values
  - Known entrypoints: pi-packages/pi-sidebar/src/session.ts, src/index.ts, src/panels/sidebar.ts, src/panels/rows.ts; pi-packages/pi-thoth-theme/src/status-line/index.ts, layout.ts; pi-packages/pi-core/src/session-cost.ts
  - SKILLS: tdd C:\Users\EremesNG\.pi\agent\skills\tdd\SKILL.md; simplify C:\Users\EremesNG\.pi\agent\skills\simplify\SKILL.md
  - Inputs: accepted S-1..S-4 output (published total semantics, native entry `kind`); plan review round 1 finding 3
  - Dependencies: S-1 row accepted, including its exported usage channel v2 contract
  - Output: refresh changes (if needed) and tests in sidebar/theme; CHANGELOG entries for touched packages
  - Owner: thoth-worker
  - Writes: pi-packages/pi-core/** except the producer unit's usage channel v2 surface, pi-packages/pi-sidebar/**, pi-packages/pi-thoth-theme/**
  - Interface boundaries: accepted pi-core `thoth:subagents:usage` v2 contract and exports from the S-1 unit (plus v1 fallback); `combineSessionAndSubagentCost`
  - Focused check and PASS evidence: pi-core session-cost/subagents, sidebar session/cost and theme status-line tests pass, including refresh on a zero-cost append, exactly-once combined cost, no hidden spend before any snapshot, v1 snapshot fallback, the $0.50 legacy + $0.30 native Cost panel case showing $0.80, and a fork with inherited native records and no owned tasks keeping today's Cost total
  - Return milestone: tests green
  - Stop / reassessment: needing changes to the usage channel v2 contract itself
  - Commit: 03a47435

## Authorization

Accepted values: Plan review: `OKAY | SKIPPED`; Plan review selection:
`EXPLICIT_REVIEW | EXPLICIT_SKIP | DEFAULT_REVIEW_AFTER_3`; Implementation:
`AUTHORIZED`. Put notes on separate lines below the fields, never on field lines.

**Plan review**: OKAY
**Plan review selection**: EXPLICIT_REVIEW
User selected "Revisar el plan con Oracle". Rounds 1–3 REJECT (valid verdicts); after escalation the user chose "Aplicar los 3 arreglos y una 4ª revisión"; round 4 OKAY, task subtask_thoth-oracle_1796313626424_ebfe3aa0, valid plan-review verdict.
**Implementation**: AUTHORIZED
User selected "Implementar" on 2026-12-03 after plan-review OKAY.

## Verification

Accepted values: Reviewer: `oracle`; Independent from implementer: `Yes`;
Verdict: `PASS`; Reviewed record SHA-256: 64 lowercase hex characters hashing
exact UTF-8 bytes before the case-sensitive `## Authorization` heading. Use
exactly one SHA field line; put notes on separate lines below the fields.

**Reviewer**: oracle
**Independent from implementer**: Yes
**Verdict**: PASS
**Reviewed record SHA-256**: d6603a271893f3d96ab9a503e126ef12db08529f52dd7d6834663ab0306d22bb
Round 1 FAIL (R-1 eval harness) repaired in 71a54a63; round 2 PASS by the same Oracle task subtask_thoth-oracle_1796317176392_3dba25db; R-2 and R-3 passed in round 1.

**Oracle envelope**:

```thoth-result
{
  "schemaVersion": 1,
  "role": "oracle",
  "status": "complete",
  "conclusion": "PASS: the repair restores child spend to Pi eval reports and both budget caps without double counting. Legacy numeric cost inputs work again. No regression found in the repair diff.",
  "evidence": [
    {
      "id": "E1",
      "kind": "test",
      "locator": "evals/pi/harness.ts:633-647; evals/pi/harness.test.ts",
      "claim": "All 14 tests passed. The harness accepts v1 and v2, counts cumulative child spend once, ignores unrelated sessions, and enforces both cost caps. The real-child fixture records $0.02 child spend plus $0.01 parent spend as $0.03.",
      "basis": "observed",
      "uncertainty": "Live paid evals were not run."
    },
    {
      "id": "E2",
      "kind": "test",
      "locator": "pi-packages/pi-core/src/session-cost.ts:50-58; pi-packages/pi-core/test/session-cost.test.ts",
      "claim": "All 6 tests passed. The documented numeric call returns 1.25, and absent, v1, and v2 snapshot behavior is unchanged.",
      "basis": "observed",
      "uncertainty": ""
    },
    {
      "id": "E3",
      "kind": "validation",
      "locator": ".thoth/changes/pi-native-subagent-usage.md",
      "claim": "Record validation through verify passed; the exact prefix digest was confirmed at HEAD 71a54a63.",
      "basis": "observed",
      "uncertainty": ""
    }
  ],
  "verification": [
    {
      "check": "R-1/S-5 eval accounting repair",
      "method": "Repair diff inspection and offline harness Vitest",
      "outcome": "pass",
      "evidenceIds": ["E1"],
      "reason": "Parent cost counts assistant messages only; child cost uses cumulative totalCost without subtracting nativeCost or summing snapshots."
    },
    {
      "check": "Legacy numeric compatibility",
      "method": "Repair diff and README inspection plus focused core Vitest",
      "outcome": "pass",
      "evidenceIds": ["E2"],
      "reason": "Numeric inputs take the additive path; snapshot arithmetic is unchanged."
    }
  ],
  "risks": [],
  "openQuestions": [],
  "nextAction": "Root → archive-stage validation",
  "review": {
    "kind": "final-verification",
    "verdict": "PASS",
    "reviewedRecord": ".thoth/changes/pi-native-subagent-usage.md",
    "reviewedRecordSha256": "d6603a271893f3d96ab9a503e126ef12db08529f52dd7d6834663ab0306d22bb"
  }
}
```

After PASS, root pastes the Oracle's unchanged final-verification envelope here.

- S-1: PASS | pi-subagents vitest runtime-metrics + native-usage-real-sdk | projection carries provider/responseModel/full Usage; one native record per child message during parent streaming (fb2dd247)
- S-2: PASS | pi-subagents usage-events tests | no re-append on continuation/reload/checkpoint-less reopen; fork records gate only; custom ledger excludes native cost (fb2dd247)
- S-3: PASS | pi-subagents lifecycle-events pre-1.8 fallback test | all spend in custom ledger, no append attempt (fb2dd247)
- S-4: PASS | lifecycle + real AgentSession.dispose refusal tests | no cross-session append, stale append and pending flush contained (fb2dd247)
- S-5: PASS | pi-core session-cost, pi-sidebar session/cost, pi-thoth-theme status-line, evals/pi/harness tests | exactly-once cost, refresh on every snapshot, Cost panel $0.80 case, v1 fallback, eval caps count child spend (03a47435, 71a54a63)
- Source: .thoth/specs/pi-ecosystem/spec.md | sha256:86a5168785a78e4bdc62f2cc6d4cedd4602909ee2f8a49e02a3e37c8d10e8ca4

Set Archive to `READY` after recording the final PASS and evidence for every S-n.

**Archive**: READY
