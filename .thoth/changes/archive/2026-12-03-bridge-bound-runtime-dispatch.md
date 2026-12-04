# Change: bridge-bound-runtime-dispatch

**Classification**: substantial
**Scope**: local
**Uncertainty**: medium
**Risk**: high

## Log

Verbatim request:

> https://github.com/EremesNG/thoth-agents/issues/17
> Ataquemos ese issue

Issue #17 (summary): under multi-session in-process hosts (pi-web), every
`antigravity/*` turn fails with `agy failed to start: Extension runtime not
initialized. Action methods cannot be called during extension loading.` The host
re-runs extension factories for throwaway runtimes that are never bound; the last
registered `antigravity` stream closes over that unbound `pi`, and
`ensureStartedOnce → beforeStart → computeGuardSnapshot` calls
`pi.getAllTools()` / `pi.getActiveTools()` on loader throwing stubs.

Exploration (read-only, Pi SDK 1.8.0):
- Each factory in `pi-packages/pi-antigravity-bridge/extensions/index.ts` creates its
  own drivers, conversation store, UI/bridge/startup state and registers provider
  `antigravity` with a `streamSimple` closing over its own `pi`.
- SDK `ModelRuntime` keeps providers in an instance map and merges defined fields;
  the latest registered `streamSimple` wins within a shared runtime.
  `createAgentSessionServices({ modelRuntime })` drains a throwaway loader's queue
  into a supplied runtime without binding core actions (loader stubs throw).
- Streams receive `(model, context, options?)`; ordinary turns pass
  `options.sessionId` (optional; summaries/compaction may use another ID). No
  public non-throwing "is bound" probe exists. `session_start` only fires on a
  bound runner.
- Existing tests: `tests/extension-lifecycle.test.ts`, `tests/extension-ownership.test.ts`,
  `tests/provider-hardening.test.ts`; the lifecycle mock has always-bound tool readers
  and a private provider slot, so it does not reproduce the shared-slot overwrite.

User decision: fix shape = process-wide registry of bound bridge instances plus
stream dispatch (chosen over lifecycle re-registration or a defensive guard only).

Plan review 1 (Oracle, REJECT): (a) default compaction/branch summaries pass a
generated `uuidv7` sessionId indistinguishable from real ones, so sessionId plus
"most recently bound" fallback can misroute between live sessions; (b) registering
every factory globally retains throwaway instances that never get shutdown, and
restart/duplicate binds were untested; (c) core actions bind at session
construction before `session_start`, and lean pi-subagents children may filter
the bridge's lifecycle handlers, so "no session_start" does not mean unbound.

Follow-up exploration (SDK 1.8.0):
- `pi.getActiveTools()` is a read-only, synchronous "usable now" probe: before
  binding it throws `Error("Extension runtime not initialized. Action methods
  cannot be called during extension loading.")`; `bindCore` swaps functions on the
  same runtime object, so a captured `pi` sees them after binding. Usable does not
  prove ownership.
- No public getter for session id from factory `pi`; supported identity is
  `ctx.sessionManager.getSessionId()` in event handlers.
- The owning runner's `before_provider_headers` hook runs before every provider
  dispatch (turns, compaction, branch summaries) and the returned headers object
  is passed to the stream options. This is a per-request ownership signal that
  does not depend on sessionId.
- Default lean passthrough keeps the bridge and emits `session_start`; only an
  explicitly filtered bridge in a lean child loses all ownership signals.
- pi-web's model-list runtime loads extension factories through
  `createAgentSessionServices` without a session (github agegr/pi-web
  lib/model-runtime.ts); sharing with live sessions not verified.

Plan review 2 (Oracle, REJECT): `before_provider_headers` mutations do reach
`streamSimple`, but (a) the hook cannot see the request's provider, so a token
header can leak to other providers or be missing on routed calls; (b) default lean
children clone that event and discard its mutation; (c) shutdown must fence a
pending hook from republishing an old generation.

User decision: keep pursuing full per-request ownership; up to 5 plan-review
rounds before reconsidering scope.

Carrier exploration (SDK 1.8.0, with read-only Node probes):
- `AbortSignal` identity is the only carrier meeting all requirements. Normal turns:
  `ctx.signal` in `agent_start`/`turn_start` (bound getter over `agent.signal`,
  awaited before dispatch). Default compaction: `event.signal` in
  `session_before_compact`; branch summaries: `event.signal` in
  `session_before_tree`. The same object reaches the provider as `options.signal`,
  also through cross-provider virtual routing (shallow option spreads). Lookup is
  process-local and adds nothing to other providers' requests.
- Default lean children keep the bridge in passthrough; `session_start` is
  emitted on the bound child runner; `agent_start`/`turn_start` get cloned event
  data but the child's real `ctx`, and opaque objects such as `AbortSignal` keep
  identity; `session_before_compact`/`session_before_tree`/`session_shutdown`
  pass through unchanged.
- Rejected: transcript/context identity (cloned/normalized), provider hooks (none
  sees model+options before dispatch), generated summary ids (allocated after the
  hooks), virtual routing (router ctx is the registering runtime),
  AsyncLocalStorage (no hook→dispatch propagation).
- Residual unattributable paths: standalone registry/runtime streams with an
  unmapped signal, children that explicitly filter the bridge's hooks, `/bug`
  summarization (own signal, but keeps the real sessionId). Cache warming does
  not apply: bridge models advertise no `promptCache` TTL.

Plan review 3 (Oracle, REJECT): signal carrier accepted on traced paths; but
(a) session ids are not unique across in-memory managers, so session-id fallback
must require a unique eligible match and fail closed on duplicates; (b) direct
dispose emits no shutdown, so stale entries must be rejected at selection, and old
signals must not fall through to a replacement generation. User pre-authorized
continuing up to 5 rounds.

Plan review 4 (Oracle, REJECT): eligibility is not ownership; pruning a disposed
same-id entry would make the other instance the unique match for the disposed
session's pending unmapped request. Repair: invalidated entries stay as
tombstones for ambiguity counting; any other entry with the id fails closed.

Plan review 5 (Oracle, REJECT): shutdown removal still lets a pending unmapped
same-id request reach another live instance; recommended failing closed for
unmapped requests. Five authorized rounds exhausted; user asked to re-read the
issue and narrow to it.

Root-cause confirmation (exact @gang-of-beads/pi-web 2.202611.10 source):
sessiond bootstraps the shared `auth.runtime` with
`createAgentSessionServices({ modelRuntime })` in a scratch cwd (no session, never
bound), then freezes provider registrations (a new `streamSimple` reference is
rejected). Every live session receives that same runtime, so every
`antigravity/*` request runs through the unbound bootstrap instance's stream;
live sessions' own streams are never installed. The throwing `pi` is the first
accepted stream's lexical `pi`; bridge globals (active marker, MCP suppression,
name reservations, provider caches, dialog lock) do not select a stream.
Live-to-live cross-routing is not part of the reported failure.

User decision (scope): narrow to the issue. A bound stream instance keeps current
behavior unchanged; only an unbound stream instance delegates the whole request
to the live instance that owns the request's `AbortSignal`; no owner fails closed
with a clear bridge error; no sessionId fallback.

Pi 1.5.0/1.6.0 verification (packed dists, static): `ctx.signal` exists and is the
agent controller signal; `agent_start`/`turn_start` are awaited before dispatch;
`session_before_compact`/`session_before_tree` expose the same signal the default
generators forward; dispatch preserves the reference to `streamSimple`
`options.signal` (no wrapping). Loader stubs throw the same
`Extension runtime not initialized` Error; `pi.getActiveTools()` is read-only.

## Specs

### Intent

Fix issue #17: when the `antigravity` stream that serves requests belongs to an
unbound bridge instance (pi-web bootstraps and freezes it), requests are served by
the live bridge instance of the session that issued them, identified by the
request's `AbortSignal`, instead of failing with `Extension runtime not
initialized`. A bound stream instance behaves exactly as today.

### Non-goals

- No change to routing when the stream's own instance is bound (live-to-live
  cross-routing in mutable shared runtimes is a separate, pre-existing concern).
- No sessionId-based routing or "latest bound" fallback.
- No change to agy/ACP driver internals, auth, MCP tool semantics, approval policy, or pi-subagents.
- No header/payload mutation, SDK patching, version bumps or release.

### Acceptance

- S-1: When the serving stream's instance is unbound (its `pi.getActiveTools()` throws the loader stub error) and the request's `options.signal` was mapped by a live bound instance from `agent_start`/`turn_start` `ctx.signal`, `session_before_compact` `event.signal`, or `session_before_tree` `event.signal`, the whole request is served by that instance and the unbound instance's `pi` action methods are not invoked beyond the probe; the `Extension runtime not initialized` failure does not occur. With two live sessions A and B behind one unbound stream, A's requests go to A and B's to B.
- S-2: When the serving stream's instance is unbound and the request's signal is absent, unmapped, or mapped to an owner that has shut down or is no longer usable, the request fails with a bridge-specific error explaining that no live owner session was found, never the SDK stub error, and never falls back to another instance.
- S-3: Signal mappings are made only by bound instances and only while their current generation is open; `session_shutdown` closes the generation synchronously before any awaited cleanup; hooks of a closed generation map nothing; a mapping resolves only while its owner's generation is current and the owner passes the usability probe.
- S-4: When the serving stream's instance is bound, behavior is unchanged (no registry lookup changes routing): the existing package test suite, package typecheck, `pnpm run check:ci` and `pnpm run typecheck` pass.

## Decisions

- Carrier: `WeakMap<AbortSignal, {instance, generation}>` in a `globalThis` registry under a `Symbol.for` key (shared across per-loader module evaluations; GC with the signal). Verified on Pi 1.5.0, 1.6.0 and 1.8.0 (see Log).
- Bound check for the serving instance: `pi.getActiveTools()` in try/catch, evaluated per request before any other `pi` access. Bound → existing path unchanged. Unbound → registry lookup by `options.signal` only.
- Generation: opened on `session_start`, closed synchronously first in `session_shutdown`; mapping hooks are no-ops when closed. Owner usability is re-probed at dispatch so directly disposed owners fail closed (S-2).
- Delegation hands the full request (model, context, options) to the owner's existing stream implementation; the unbound instance never starts or uses its idle driver objects (constructor allocations stay as they are). Regression tests evaluate the bootstrap and live instances as separately loaded module copies so an accidental module-local registry is caught.

## Risks

- R-1: Misrouting: an unbound stream delegating a request to a session other than its issuer would use the wrong tools, guard, approvals and agy conversation (S-1, S-2).
- R-2: Lifecycle: stale or late mappings across shutdown/restart could dispatch to torn-down drivers (S-3).
- R-3: Regression on the bound path (single session, `pi -p`, subagents) if the probe or dispatcher changes current behavior (S-4).

## Deltas

- None.

## Plan

Approach: new module `pi-packages/pi-antigravity-bridge/src/signal-owner-registry.ts` (globalThis-backed WeakMap and per-instance generation helpers; `mapSignal(signal, owner)`, `resolveOwner(signal)`). In `extensions/index.ts`: per-instance owner handle with open/closed generation; open on `session_start`; map in `agent_start`, `turn_start` (`ctx.signal`), `session_before_compact`, `session_before_tree` (`event.signal`); close synchronously first in `session_shutdown`; wrap the registered `streamSimple` so that it probes its own `pi` and, only when unbound, delegates to the resolved owner's stream implementation or returns the S-2 bridge error as a stream error. Tests first in a new test file: an unbound instance (throwing loader-stub actions) whose stream serves requests for two bound instances with distinct signals for turn, compaction and branch-summary paths; unmapped/absent/shut-down/disposed owners; delayed hook after shutdown; restart generation; bound path unchanged.

- [x] S-1: Unbound-stream signal delegation with lifecycle fencing implemented test-first
  - Outcome: registry, hook mappings, generation fencing and dispatcher implemented; new tests for S-1..S-3 fail before and pass after; existing tests still pass
  - Known entrypoints: pi-packages/pi-antigravity-bridge/extensions/index.ts (factory, provider registration ~:805-845, session_start ~:906-966, before_agent_start ~:790-808, session_shutdown ~:1355-1409, ensureBridgeStarted/computeGuardSnapshot ~:290-346); pi-packages/pi-antigravity-bridge/src/provider.ts (streamSimple/beforeStart ~:1882-1901,2165-2176,2277-2281); tests/extension-lifecycle.test.ts, tests/extension-ownership.test.ts; SDK node_modules/@earendil-works/pi-coding-agent/dist/core/extensions/types.d.ts, extensions/loader.js:111-152
  - SKILLS: tdd C:\Users\EremesNG\.pi\agent\skills\tdd\SKILL.md; vitest C:\DEV\Proyectos\orca\workspaces\thoth-agents\agy\.agents\skills\vitest\SKILL.md
  - Inputs: Log root cause and SDK verification; Decisions
  - Dependencies: none
  - Output: code + tests in owned paths
  - Owner: thoth-worker
  - Writes: pi-packages/pi-antigravity-bridge/src/signal-owner-registry.ts (new), pi-packages/pi-antigravity-bridge/src/provider.ts (only if dispatch wiring needs it), pi-packages/pi-antigravity-bridge/extensions/index.ts, pi-packages/pi-antigravity-bridge/tests/ (new test file; existing mocks only if they need the new hooks)
  - Interface boundaries: provider id/api names and registerProvider config shape unchanged; public SDK extension APIs only; no header/payload mutation
  - Focused check and PASS evidence: `pnpm --filter @thoth-agents/pi-antigravity-bridge run test` all green incl. new tests; package typecheck green; new tests shown failing before the fix
  - Return milestone: tests green with diff ready for root review
  - Stop / reassessment: if a mapping hook does not expose the signal in the test harness as described in the Log, or the bound path cannot stay unchanged, return before implementing an alternative
  - Commit: 263d3b0a, 7952e62a
- [x] S-2: Fail-closed cases verified in the S-1 unit tests
  - Outcome: tests cover absent, unmapped, shut-down and directly disposed owners producing the bridge error with no fallback
  - Known entrypoints: S-1 unit test file
  - SKILLS: none
  - Inputs: S-1 unit output
  - Dependencies: S-1 unit accepted
  - Output: root acceptance of fail-closed tests
  - Owner: root
  - Writes: none
  - Interface boundaries: none
  - Focused check and PASS evidence: named tests pass in package test run
  - Return milestone: S-1 unit accepted
  - Stop / reassessment: missing coverage returns to the S-1 worker
  - Commit: same as S-1 unit
- [x] S-3: Generation fencing verified in the S-1 unit tests
  - Outcome: tests cover delayed hook after shutdown mapping nothing, restart with a new generation, and old-generation mappings not resolving
  - Known entrypoints: S-1 unit test file
  - SKILLS: none
  - Inputs: S-1 unit output
  - Dependencies: S-1 unit accepted
  - Output: root acceptance of lifecycle tests
  - Owner: root
  - Writes: none
  - Interface boundaries: none
  - Focused check and PASS evidence: named tests pass
  - Return milestone: S-1 unit accepted
  - Stop / reassessment: missing coverage returns to the S-1 worker
  - Commit: same as S-1 unit
- [x] S-4: Bound path unchanged and local closeout gate
  - Outcome: bound-path test plus existing suite and repo checks pass
  - Known entrypoints: pi-packages/pi-antigravity-bridge; repo root scripts
  - SKILLS: none
  - Inputs: S-1 unit output
  - Dependencies: S-1 unit accepted
  - Output: passing check output
  - Owner: root
  - Writes: none
  - Interface boundaries: none
  - Focused check and PASS evidence: package tests, package typecheck, `pnpm run check:ci`, `pnpm run typecheck` all exit 0
  - Return milestone: before final Oracle review
  - Stop / reassessment: unrelated environment failures are reported, not fixed
  - Commit: same as S-1 unit

## Authorization

Accepted values: Plan review: `OKAY | SKIPPED`; Plan review selection:
`EXPLICIT_REVIEW | EXPLICIT_SKIP | DEFAULT_REVIEW_AFTER_3`; Implementation:
`AUTHORIZED`. Put notes on separate lines below the fields, never on field lines.

**Plan review**: OKAY
**Plan review selection**: EXPLICIT_REVIEW
**Implementation**: AUTHORIZED

## Verification

Accepted values: Reviewer: `oracle`; Independent from implementer: `Yes`;
Verdict: `PASS`; Reviewed record SHA-256: 64 lowercase hex characters hashing
exact UTF-8 bytes before the case-sensitive `## Authorization` heading. Use
exactly one SHA field line; put notes on separate lines below the fields.

**Reviewer**: oracle
**Independent from implementer**: Yes
**Verdict**: PASS
**Reviewed record SHA-256**: afc66359ac7a2dd52a4502df4beb951b31bc04a62ee19513190621f7a5ae9fbe

**Oracle envelope**:

```thoth-result
{
  "schemaVersion": 1,
  "role": "oracle",
  "status": "complete",
  "conclusion": "PASS. Commit 7952e62a closes the delayed-hook finding. No repair-induced regression found in R-1, R-2, or R-3.",
  "evidence": [
    {
      "id": "E1",
      "kind": "test",
      "locator": "pi-packages/pi-antigravity-bridge/tests/extension-bound-runtime.test.ts:228-311",
      "claim": "All 26 focused tests passed independently. Delayed hooks cannot revive old signals on a closed runner or publish them through a replacement runner. Fresh replacement signals route correctly; bound dispatch still uses its own stream.",
      "basis": "observed",
      "uncertainty": "The tests use the SDK runner but do not launch pi-web or agy."
    },
    {
      "id": "E2",
      "kind": "source",
      "locator": "pi-packages/pi-antigravity-bridge/src/signal-owner-registry.ts:17-59; Pi SDK agent-session.js and extensions/runner.js",
      "claim": "Mapping requires the emitting runner's registry facade and keeps the first generation. Closed facades and aborted signals fail closed. Pi 1.5.0, 1.6.0, and 1.8.0 allocate a fresh facade when constructing a runner.",
      "basis": "observed",
      "uncertainty": "SDK compatibility was checked by source inspection; focused tests used 1.8.0."
    }
  ],
  "verification": [
    {
      "check": "R-2 prior finding and repair regressions in R-1/R-2/R-3",
      "method": "Repair diff and SDK source inspection; focused Vitest rerun on frozen inputs",
      "outcome": "pass",
      "evidenceIds": ["E1", "E2"],
      "reason": "Old signals stay ineligible after restart, fresh signals reach their owner, and the bound path bypasses the registry."
    },
    {
      "check": "Live host and full suite",
      "method": "Not rerun",
      "outcome": "not-run",
      "evidenceIds": [],
      "reason": "The retry was scoped to the prior finding and repair regressions; the full-suite result was supplied by root."
    }
  ],
  "risks": [],
  "openQuestions": [],
  "nextAction": "Root → archive validation",
  "review": {
    "kind": "final-verification",
    "verdict": "PASS",
    "reviewedRecord": ".thoth/changes/bridge-bound-runtime-dispatch.md",
    "reviewedRecordSha256": "afc66359ac7a2dd52a4502df4beb951b31bc04a62ee19513190621f7a5ae9fbe"
  }
}
```

After PASS, root pastes the Oracle's unchanged final-verification envelope here.

- S-1: PASS | tests/extension-bound-runtime.test.ts two-owner turn/compaction/tree dispatch from separately evaluated unbound bootstrap | focused 26/26; red-first 10 failures with SDK loader error
- S-2: PASS | fail-closed tests (absent, unmapped, shut down, disposed owners) | focused 26/26
- S-3: PASS | generation/delayed-hook tests incl. real-runner reopen cases | focused 26/26; red-first 15 failures; Oracle PASS round 2
- S-4: PASS | bound-path test, package suite, check:ci, typecheck | 2072 passed / 5 skipped (VITEST_MAX_WORKERS=2); check:ci exit 0; typecheck exit 0
- Source: pi-packages/pi-antigravity-bridge/extensions/index.ts | sha256:46a7b64bf36e7d451f362e2d90cdb1e413421f0b0a7fd2bc791f24b6dd749b0f
- Source: pi-packages/pi-antigravity-bridge/src/provider.ts | sha256:cb56005abfc16cc63a2c1ed0df5ff1cc8372813285bb1c3e554145659c4cadb2
- Source: pi-packages/pi-antigravity-bridge/src/signal-owner-registry.ts | sha256:4ac33799f32ecdf8993a0786115c5723c05ec6653a0662d7485d75d3661f2dc0
- Source: pi-packages/pi-antigravity-bridge/tests/extension-bound-runtime.test.ts | sha256:bcf4e46689f775f2109bc4de64dc7d5b0f74c1990db5433b3db112797d4b708f

Set Archive to `READY` after recording the final PASS and evidence for every S-n.

**Archive**: READY
