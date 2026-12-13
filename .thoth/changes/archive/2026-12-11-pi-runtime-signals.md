# Change: pi-runtime-signals

**Classification**: substantial
**Scope**: coordinated
**Uncertainty**: medium
**Risk**: high

## Log

Verbatim request:

> Bien, sigamos avanzando con las fases que faltan

Context: phase 4 of the analysis of https://claude.dev/blog/unhobbling-agent-harnesses/ ("Resource signals and persistence": show real time limits; in unattended runs give the agent a way to report task/environment problems).

- Explore: Explorer mapped `@thoth-agents/pi-subagents` (independently versioned 0.19.0). The manager owns the clock (`timeout_started_at`, `timeout_deadline_at`, extension counters; fallback reuses the deadline; continuation starts a fresh window; ceiling = start + max(timeout_ms, max_total_timeout_ms)); the prompt is chosen in `runSdkSubagent` (`continuation?.prompt ?? buildPrompt`); default execution is out-of-process, so timestamps must cross `RunInput` in `process-host/protocol.ts`. The checkpoint request (manager ~1446–1477) has no figures; `subagent_extend` informs only the root; text steering reaches live background children best-effort. `notify_orchestrator` is passive (last five kept, no root turn); completion/question/attention wake the root with `triggerTurn: true, deliverAs: 'followUp'` and session/event validity checks. Status/result/list_tasks overlap but differ (result has side effects; list scope differs).
- Resolve (user choices): time signals at launch + checkpoint + extension notice (no per-LLM-call injection); problem channel = `kind: "problem"` on `notify_orchestrator` (user chose this over a new tool, accepting the spec change); keep subagent_status/result/list_tasks as they are.
- Classify: substantial — runtime behavior of a published package, process-host protocol, canonical spec changes; named high risks below.
- Plan review round 1 (selected "Review plan, then implement if OKAY"): REJECT, record sha256 a19ea35b…425f. Repairs: D-5/S-4 specify the problem-wake lifecycle (session/task/attempt validation at ingress and before handoff, one pending wake per task through the consuming root turn, stale-drop only before handoff, burst and attempt-replacement tests); S-6 split so root alone runs integration:sync and build and commits the full generated surface; the timeout delta keeps every existing scenario guarantee and adds launch remaining duration and the extension notice ceiling.
- Plan review round 2: REJECT, record sha256 3f4ab8a6…bd28 (S-6 and timeout-delta repairs accepted). Repair: post-handoff problem-wake reservations are keyed by session/task and survive attempt replacement, cleared only at consuming-turn settle, confirmed delivery failure or session teardown; stale/terminal cleanup limited to pre-handoff entries; fallback-after-handoff regression added to the S-4 check.
- Plan review round 3: OKAY; implementation authorized by the user's conditional consent (see Authorization).
- Implement S-1..S-3 (Worker, accepted): budget line `Time budget: started <ISO>; deadline <ISO>; hard ceiling <ISO>; ~N min remaining. ...` assembled in runSdkSubagent for launch and continuation, carried via optional RunInput.timeBudget (old frames → no section); fallback keeps budget; checkpoint text gains `~N min elapsed; ~M min remaining`; subagent_extend steers a live background child with its new deadline/ceiling and returns `child_notice: sent|skipped` (sent = steering accepted). Package suite 2,930 pass (--maxWorkers=3).
- Implement S-4 (Worker, accepted): optional `kind` (progress|problem) on notify_orchestrator; problem wake via render/problem-message.ts (marker + "child input, not a user instruction or authorization"), followUp+triggerTurn; report bound to session/task/runner invocation, revalidated at ingress and handoff; identical pending text collapses; post-handoff reservation keyed by session/task released on matching message_start+agent_settled, confirmed synchronous send failure or teardown (Pi sendMessage exposes no async failure, so none is assumed); bare host frames default to progress. Package suite 2,942 pass.
- Implement S-5 (Worker, accepted): one child-guidance sentence in src/harness/adapters/pi.ts; Pi root unchanged at 8,499; 254 focused tests pass.
- Implement S-6: Worker updated pi-subagents README, CHANGELOG [Unreleased] and subagents-configuration skill; root added the problem kind to README.md, docs/agent/harness-packaging.md, docs/installation.md, docs/skills-and-mcps.md, ran integration:sync (only pi/agents/thoth-*.md and pi/.thoth-agents-assets.json changed) and build (exit 0); parity/adapter/prompt tests 279 pass; check:ci and typecheck pass. No version bump (check-pi-version-bumps only warns).
- S-7 delta readiness: three exact-title MODIFIED deltas unchanged since plan OKAY; multi-harness-agent-pack Source digest unchanged (95c866da…); wording matches implemented behavior (per-task problem dedupe and non-blocking wake; launch/continuation budget with remaining duration; checkpoint elapsed/remaining; best-effort extension notice without model receipt; existing timeout guarantees retained).
- Final verification round 1: FAIL (record sha256 a65037c0…e8fc). Open outcome R-2/S-1/S-7: a subagent_extend during child startup (after the budget is captured, before the live bridge exists) leaves the first prompt with the old deadline and the notice is skipped, in both inline and process paths. R-1, R-3, R-4 and the other deltas passed. Repair routed to the S-1 owner (Worker).
- Repair round 1 (Worker, accepted): inline children read the budget after session creation (also on process→inline fallback); process-host attempts compare the deadline in their start payload with the current deadline when steering becomes available and send the best-effort correction to background children only if it changed; timeout limits, wire format, task-mode behavior and child_notice values unchanged. Regressions for inline and primary/fallback process attempts; package suite 2,945 pass (--maxWorkers=3); typechecks and check:ci pass.
- Final verification round 2: FAIL (record sha256 43fd7b10…63bc8). Inline startup race fixed. Open outcome R-2/S-1/S-7: the process-host child renders its first prompt from the frozen start payload, so an extension after the payload is sent still shows the old deadline (no correction in task mode; background correction is not the launch prompt). Repair routed to the S-1 owner (Worker).
- Repair round 2 (Worker, accepted): immediately before rendering its first prompt the process host requests the current deadline over the existing control channel; the parent samples the manager deadline and registers the live bridge in the same turn, so later extensions use normal live steering; the round-1 startup correction notice was removed (no duplicates); missing/invalid replies fall back to the start payload within 1 s; legacy payloads without a budget show no section. Regression captures the actual first prompt in a child process for primary/fallback × task/background; package suite 2,950 pass (--maxWorkers=3); typechecks and check:ci pass.

## Specs

### Intent

Let Pi subagents see the real time they have and report task or environment problems to the root without blocking, so long and unattended delegations pace themselves and surface harness problems early.

### Non-goals

- No per-LLM-call time injection; no token budgets.
- No consolidation or renaming of subagent_status/result/list_tasks.
- No package version bump or release (release needs separate approval).
- No change to ask_orchestrator semantics.

### Acceptance

- S-1: Every child launch and continuation prompt (inline and process-host paths) states its execution budget: start time, current deadline and hard ceiling as absolute times plus a short human-readable remaining duration; model fallback keeps the original budget and a continuation shows its fresh window.
- S-2: The near-deadline checkpoint request to the child includes elapsed and remaining time.
- S-3: When the root extends a deadline with `subagent_extend`, a live background child receives a best-effort notice with its new deadline and ceiling (no claim of model receipt); task-mode or non-live children are not required to receive it and the root result states whether the notice was sent.
- S-4: `notify_orchestrator` accepts an optional `kind` (`progress` default, `problem`); existing `{ message }` calls behave as before; a problem report is recorded like progress and also wakes the root with a native follow-up notification that identifies the task and states it is child input (not a user instruction), deduplicated per task (identical pending reports collapse; at most one pending problem wake per task until the root turn), validated against session, task and runner attempt at ingress and before native handoff (stale reports dropped before handoff; no recall promised after handoff), with one pending wake per session/task retained through the consuming root turn (post-handoff reservations survive attempt replacement), delivered through the process host, and never blocks the child.
- S-5: Pi child guidance says when to send a problem report (missing file, broken credential, tool failing silently, environment blocker) versus progress; the Pi root stays ≤8,500 characters and keeps the phase 1–3 boundary assertions green.
- S-6: pi-subagents README and CHANGELOG (Unreleased) describe the new behavior; generated `pi/**` assets are synced; no version bump.
- S-7: Before final verification, declared deltas match the implemented behavior and preflight against an unchanged baseline; thoth-archive applies them after PASS.

## Decisions

- D-1: Time-signal scope = launch + checkpoint + extension notice (user choice).
- D-2: Problem channel = optional `kind: "problem"` on `notify_orchestrator`, waking the root (user choice); the existing no-wake contract changes only for problem reports.
- D-3: Keep subagent_status/result/list_tasks unchanged (explorer recommendation, user agreed).
- D-4: No version bump; CHANGELOG entry under Unreleased.
- D-5: Problem wakes reuse the existing follow-up delivery path (idle send, hold while active until settled, session/event validity rechecks). Lifecycle: each report carries immutable session, task and runner-attempt identity validated at ingress and again before native handoff (reports from a replaced attempt or another session are dropped there); identical pending text collapses; at most one pending problem wake per session/task is retained from enqueue through the root turn that consumes it. Before native handoff an entry is cleared when its attempt turns stale or the task terminal; after handoff the reservation is keyed by session/task (not attempt) and is cleared only when the consuming root turn settles, on confirmed delivery failure, or on session teardown, so a replacement attempt (e.g. model fallback) cannot hand off a second wake while Pi still holds the first; stale-drop is promised only before native handoff, since Pi offers no selective recall afterwards (plan review rounds 1–2 repairs).
- D-6: Absolute times use ISO 8601 with offset; durations rounded to minutes.

## Risks

- R-1: Problem reports flood the root (wake storms) or are treated as user instructions/authorization (S-4, S-5).
- R-2: Time figures are wrong or misleading across fallback, continuation, extension or the process host, or the change alters actual timeout/extension behavior (S-1, S-2, S-3).
- R-3: The notify change breaks existing passive progress calls, Oracle's tool selection, or process-host protocol compatibility (S-4).
- R-4: Pi root exceeds 8,500 characters or loses a pinned boundary (S-5).

## Deltas

- `MODIFIED multi-harness-agent-pack` **Keep Pi progress session-owned** — Pi root instructions MUST use the session-local task-list tool for useful multi-step progress, with the extension owning session-local task state. That tool MUST NOT replace Pi-native delegation lifecycle or canonical `.thoth/` project artifacts; child agents MUST report progress to root, and Thoth-generated Pi child definitions MUST use explicit tool lists that omit that tool, while operators whose selections use globs deny it through `disallowed_tools`. A child MAY report interim progress through `notify_orchestrator`, which records it on its task without triggering a root turn or waiting for a reply; a report with `kind: "problem"` (a task or environment problem such as a missing file, a broken credential or a silently failing tool) is also recorded and wakes the root through the native follow-up notification, deduplicated per task, while the child continues without waiting; otherwise it reports through its return contract.
  - GIVEN a Thoth-generated child with its default explicit tool list and the task-list tool active in the root; WHEN it reports progress and later a missing credential with `kind: "problem"`; THEN the task-list tool is absent from the child, the progress update is recorded without a root turn, and the problem report is recorded and wakes the root once while the child keeps working .
- `MODIFIED multi-harness-agent-pack` **Pi children query the root orchestrator** — When enabled, every Pi child whose definition does not list it in `disallowed_tools` receives `ask_orchestrator` regardless of its tool selection form and may pose to its owning root a blocking question, continuing in the same live session with the root's `subagent_reply` answer; `ask_orchestrator` carries questions only. Independently, when `enable_notify_orchestrator` is enabled, every child whose definition does not deny it receives `notify_orchestrator`, a one-way message to its owning root that returns immediately and does not trigger a root turn, except that a `kind: "problem"` report wakes the root without blocking the child. Pi agent definitions MAY declare `disallowed_tools`, exact tool names removed after `tools` resolution for every selection form including injected tools, while the native `subagent_*` exclusions always apply; denied names that are not installed are ignored and malformed values fail closed. Explicit exact-name `tools` lists are the default; globs, including `*`, are manual selections over all registered root tools, and `disallowed_tools` is edited manually in the definition file for injected tools and glob trimming. Pi agent definition frontmatter MUST parse as strict YAML; a definition that does not fails to load with a diagnostic and does not fall back to a lower-priority definition. Frontmatter is restricted to plain scalars, sequences and mappings; anchors, aliases, merge keys and explicit tags are errors. A definition's identity is its filename; a `name` that differs from it is an error. Selection-dependent wording elsewhere means this effective permitted selection. Thoth's generated specialist definitions use explicit tool lists, and only Oracle's declares `disallowed_tools`, denying `ask_orchestrator` to preserve independent judgment while keeping `notify_orchestrator`; children still never delegate.
  - GIVEN `enable_ask_orchestrator` and `enable_notify_orchestrator` true and Thoth-generated worker and Oracle definitions; WHEN both launch; THEN both receive `notify_orchestrator`, only the worker receives `ask_orchestrator`, Oracle's definition is the only one declaring `disallowed_tools`, the worker's question returns the root's `subagent_reply` answer to that same child tool call, and a `kind: "problem"` notify from either wakes the root without blocking .
- `MODIFIED multi-harness-agent-pack` **Pi subagent timeout attention and extension** — The Pi subagent runtime MUST give each child its execution budget at launch and on continuation (start, current deadline and hard ceiling as absolute times plus the remaining duration), MUST warn the owning root before a running child reaches its total execution deadline with progress context, MUST first hand off every blocking task-mode call of the same parent session to background when the warned child runs in task mode, MUST ask the child to checkpoint through `notify_orchestrator` with its elapsed and remaining time only when that tool is in the child's verified selection, MUST let the root extend the deadline only through `subagent_extend` within a configurable hard total ceiling and extension count and best-effort notify a live background child of its new deadline and ceiling without claiming model receipt, and MUST include available partial progress context in the terminal result of a total timeout.
  - GIVEN a running Pi child in task or background mode launched with its budget shown (start, deadline, ceiling, remaining) and approaching its deadline; WHEN the warning lead is reached; THEN task-mode calls of that parent session return as background handoffs, a checkpoint request with elapsed and remaining time is sent only if the child has `notify_orchestrator`, the root receives one attention notification with progress context and may call `subagent_extend`, bounded by `max_total_timeout_ms` and `max_timeout_extensions`, after which a live background child gets a best-effort notice of its new deadline and ceiling, otherwise the ceiling applies and the timeout result carries the latest checkpoint and preview .

## Plan

Approach: runtime clock signals first, then the problem channel (both in pi-subagents, sequential because both touch the manager), then guidance and docs (no sync in worker units), then root-owned generation/build, then delta readiness. Test-first in each unit; package tests via `pnpm --filter @thoth-agents/pi-subagents test`.

- [x] S-1: Launch and continuation prompts carry the execution budget
  - Owner: thoth-worker. Writes: `pi-packages/pi-subagents/src/**` (manager, runner prompt assembly, process-host protocol/RunInput) and `pi-packages/pi-subagents/test/**`. Check: tests for inline and process-host launch, fallback keeping the budget, continuation fresh window; package tests, typecheck.
- [x] S-2: Checkpoint request shows elapsed and remaining time (same unit as S-1)
  - Owner: thoth-worker (S-1 unit). Check: timeout-attention tests assert figures.
- [x] S-3: Extension notice to live background children (same unit as S-1)
  - Owner: thoth-worker (S-1 unit). Check: extension test asserts best-effort notice with new deadline and the root result reporting whether it was sent; task-mode unaffected.
- [x] S-4: notify_orchestrator problem kind wakes the root
  - Owner: thoth-worker. Writes: `pi-packages/pi-subagents/src/**` (orchestrator tool schema, manager reportProgress, extension follow-up delivery, render) and tests. Check: `{ message }` unchanged and bare process-host notify frames default to progress; problem wakes once per task with dedupe across idle and settle bursts; one pending wake retained through the consuming root turn then cleared; attempt replacement and foreign-session reports dropped at ingress and before handoff; fallback-after-handoff regression (attempt A hands off, becomes stale, attempt B reports before the root consumes A's wake → no second wake); pre-handoff stale/terminal cleanup; post-handoff cleanup only on consuming-turn settle, confirmed delivery failure or session teardown; process-host delivery; child not blocked; message labelled as child input; package tests, typecheck.
- [x] S-5: Pi child guidance for problem reports; root within budget
  - Owner: thoth-worker. Writes: `src/harness/adapters/pi.ts` (child guidance), `src/agents/prompt-dialects.ts` only if needed, tests (`src/harness/adapters/pi.test.ts`, `src/agents/prompt-rendering.test.ts`). Check: child guidance assertion; Pi root ≤8,500; boundary tests green.
- [x] S-6: Docs and generated assets
  - Owner: thoth-worker for docs (`pi-packages/pi-subagents/README.md`, `pi-packages/pi-subagents/CHANGELOG.md` Unreleased; check: no sync or build in that unit). Then root alone, after accepting S-5 and the docs, runs `pnpm run integration:sync` and `pnpm run build` and commits the full generated surface (root owns every generated artifact; any diff outside the expected `pi/**`/`plugin/**` regeneration is inspected before commit). Check: parity tests (`src/harness/generate-integration-packages.test.ts`, `src/harness/bundled-skills.test.ts`), build.
- [x] S-7: Delta readiness
  - Owner: root. Writes: this record. Check: plan-stage exact-title preflight, Source digest unchanged, wording compared with implementation.

## Authorization

Accepted values: Plan review: `OKAY` or `NOT_REQUESTED`; Implementation:
`AUTHORIZED`. Put notes on separate lines below the fields.

**Plan review**: OKAY
**Implementation**: AUTHORIZED
User chose "Revisar el plan y luego implementar si sale OKAY" (conditional consent); round 3 OKAY (task subtask_thoth-oracle_1797030408480_456b272e, recordSha256 3ae7c85a…79cb4). Push/PR/release require separate approval.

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
  "conclusion": "PASS: inline and process-host children now render the updated deadline in their first prompt after a startup extension. The timeout delta matches the repair, and no blocking protocol or hang regression was found.",
  "evidence": [
    {
      "id": "E1",
      "kind": "record",
      "locator": ".thoth/changes/pi-runtime-signals.md; HEAD 22130e418d73cd3a15b73f40fdc7ff640ac0ba4c",
      "claim": "The clean checkout matched the assigned record-prefix digest and passed verify-stage validation against the unchanged spec baseline.",
      "basis": "observed",
      "uncertainty": ""
    },
    {
      "id": "E2",
      "kind": "test",
      "locator": "pi-packages/pi-subagents/test/manager-startup-persistence.test.ts:107; test/runner/process-host-fallback.test.ts:337; process-host parity/control/core and timeout-attention suites",
      "claim": "Six focused suites passed: 67 tests, one POSIX-only skip on Windows. The regressions check the first inline prompt and the first real process-host prompt for primary and fallback attempts in task and background modes.",
      "basis": "observed",
      "uncertainty": ""
    },
    {
      "id": "E3",
      "kind": "source",
      "locator": "pi-packages/pi-subagents/src/process-host/host.ts:149–165,228–253; src/process-host/client.ts:189–198; src/runner/sdk-runner.ts:1140–1149",
      "claim": "The parent samples the deadline and publishes the bridge in the same turn. The host checks reply identity and bounds, clears its one-second wait on reply or cancellation, and renders the prompt only after resolving the budget refresh.",
      "basis": "observed",
      "uncertainty": "Cancellation during this exact wait was source-checked, not separately forced in a test."
    }
  ],
  "verification": [
    {
      "check": "R-2/S-1/S-7: startup extension and timeout delta",
      "method": "Independent digest and validator, focused first-prompt regressions, and repair-diff review",
      "outcome": "pass",
      "evidenceIds": ["E1", "E2", "E3"],
      "reason": "The first prompt shows the current deadline without relying on a startup steering notice; enforcement still uses the manager's deadline."
    },
    {
      "check": "R-3: protocol compatibility and bounded wait",
      "method": "Focused wire tests and source review of timeout and abort paths",
      "outcome": "pass",
      "evidenceIds": ["E2", "E3"],
      "reason": "Legacy payloads omit the budget section, bare notify remains passive, and missing or invalid deadline replies fall back without hanging."
    }
  ],
  "risks": [],
  "openQuestions": [],
  "nextAction": "root → validate envelope and archive",
  "review": {
    "kind": "final-verification",
    "verdict": "PASS",
    "reviewedRecord": ".thoth/changes/pi-runtime-signals.md",
    "reviewedRecordSha256": "7c95b6e37848f4c18f5845ea871fd27b6f3c8ef4c06d82ccac086e8bacb27bfc"
  }
}
```

Record concrete PASS evidence for every S-n; a row can cover multiple outcomes,
for example `- S-1, S-2: PASS | check | evidence`.

- S-1, S-2, S-3: PASS | pi-subagents package suite (--maxWorkers=3) + first-prompt regressions | 2,950 pass; inline and process-host first prompts (primary/fallback × task/background) show start/deadline/ceiling/remaining after a startup extension; checkpoint text has elapsed/remaining; subagent_extend returns child_notice sent|skipped (Oracle round 3 PASS E2/E3)
- S-4: PASS | notification-outbox, orchestrator-tool, process-host control/fallback suites | problem kind wakes root once per session/task with dedupe, stale/foreign drops, post-handoff reservation surviving fallback; bare frames passive (Oracle round 1 R-1/R-3 pass)
- S-5: PASS | src/harness/adapters/pi.test.ts + src/agents/prompt-rendering.test.ts | child guidance asserted for all four Pi roles; Pi root 8,499 ≤ 8,500; boundaries green (254 tests)
- S-6: PASS | integration:sync + build + parity tests, check:ci, typecheck | README/CHANGELOG [Unreleased]/skill and four repo docs updated; only pi/agents/thoth-*.md and pi/.thoth-agents-assets.json regenerated; 279 tests pass; no version bump
- S-7: PASS | verify-stage validator + Oracle delta comparison | three exact-title MODIFIED deltas match implementation; Source digest unchanged
- Source: .thoth/specs/multi-harness-agent-pack/spec.md | sha256:95c866dade495a1302b65a559f9dc16916aed3e754d1c5f2569df02257a72ec4

Set Archive to `READY` after recording the final PASS and evidence for every S-n.

**Archive**: READY
