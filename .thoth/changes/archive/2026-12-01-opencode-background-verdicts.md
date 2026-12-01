# Change: opencode-background-verdicts

**Classification**: substantial
**Scope**: cross-cutting
**Uncertainty**: medium
**Risk**: high

## Log

Verbatim request:

> Si intentemos la 1 y también el subir a ≥2.3.0
> El resto de puntos se aceptan, son la forma en la que funciona opencode.

Context: "la 1" is the gap reported earlier in this session — OpenCode delivers Oracle `thoth-gate-verdict` lines only on completed foreground `subagent` tool results, while background completions (and verdict persistence across reloads) have no verdict; Pi already covers both. The other identified gaps were accepted as native OpenCode behavior.

Exploration (accepted):
- Current path: `src/hooks/oracle-gate-verdict/hook.ts:7-92` (foreground `tool.execute.after`, `summarizeGateResult` from `skills/thoth-sdd/scripts/validate-result.mjs:411-438`), wired in `src/opencode/delegation-hooks.ts:11-18`; `src/opencode/session-hooks.ts` registers no `context` hook (asserted at `session-hooks.test.ts:137`). Gap declared in `docs/agent/runtime-integrations.md:20-27`, `.thoth/specs/multi-harness-agent-pack/spec.md:465`, `skills/thoth-sdd/SKILL.md`.
- Pi reference design: `src/pi-gate-verdict.ts` freezes the first verdict, persists it before delivery, restores it on reload and appends only when absent.
- Upstream OpenCode (tags v2.3.0 and v2.4.3): the built-in `subagent` tool always runs in background from 2.3.0; `tool.execute.after` sees only the launch (`status: "running"`), so the foreground hook never sees a final Oracle answer on >=2.3.0. The final answer arrives as a stored `synthetic` message (`delivery: "steer"`) whose ID is the allocated notification ID (stable on replay, fresh per idle-to-idle run) and whose message metadata is exactly `{ source: "subagent", childID, agent, state }`; text wraps the child's last completed assistant text unmodified (2.3.0 `<subagent ...>`, 2.4.3 `<background-result kind="subagent">`). The plugin `session.context` hook runs on every primary request preparation (including the first after wake), receives projected messages with `id` and message-level metadata, and edits are request-local (provider receives edited text; stored transcript unchanged). Plugin `storage` (`get/set/remove/scan`) is durable global SQLite KV namespaced per plugin ID. npm `@opencode/plugin`/`client`/`schema` publish 2.3.0 and 2.4.3 (latest); 2.2.5 -> 2.3.0 changes the hook `Message` class to a role-discriminated union. Metadata `source: "subagent"` is not host-exclusive: authorized API callers can post synthetic messages with arbitrary metadata.
- Report wrapper sources: 2.3.0 `packages/core/src/session/subagent-completion.ts#L62-L80` (`<subagent ...>`), 2.4.3 `packages/core/src/session/subagent-completion.ts#L73-L94` (`<background-result kind="subagent" ...>`), both at github.com/anomalyco/opencode tags.
- Plan review round 1 (REJECT, fresh Oracle): (1) `summarizeGateResult` returns OKAY for a bare envelope and inside the 2.3.0 `<subagent>` wrapper but `ENVELOPE_FORMAT` inside the 2.4.3 `<background-result>` wrapper, so the bundled parser needs strict framing support used by both delivery and fallback; (2) the freeze clause in the verdict delta bound every harness although only OpenCode freezes; (3) `docs/installation.md:84-85`, `docs/agent/agents-and-delegation.md:113-121`, `docs/agent/harness-packaging.md:91-93` still direct OpenCode background completions to fallback but were outside S-4 writes. Repairs: S-2 owns parser framing and tests both tagged forms through delivery and fallback; freeze clause scoped to OpenCode; S-4 owns those three guide sections.
- Final verification round 1 (FAIL, Oracle subtask_thoth-oracle_1796150415263_3bffcff0, record digest 287168f4…): R-3 PASS. Open: (F1, R-1/S-2) the 2.4.3 header matcher stops at the first `">`+newline inside a multiline description, rejecting a legitimate report; (F2, R-1) the shared summarizer now accepts the 2.4.3 wrapper on raw Pi/Claude/Codex child deliveries, widening framing outside native OpenCode delivery; (F3, R-2/S-3) on a storage write failure the hook releases an unannotated report and annotates it on a later request (prefix change, possible later-record revalidation). Repair owner: S-2 worker.
- Repair round 1 (commit c77f158e): F1 header boundary located at the gate fence; F2 2.4.3 framing and strict screening opt-in via `summarizeGateResult(..., { openCodeReport: true })` / CLI `--opencode-report` (documented in thoth-sdd SKILL.md fallback; defaults restored to pre-change baseline; shared root prompt unchanged); F3 verdict committed in-process on first computation, appended even if persistence fails, persistence retried, replay reuses bytes without revalidation. Root re-ran 697 focused tests, typecheck and check:ci (pass).
- Final verification round 2 (FAIL, same Oracle, digest 9703370a…): F2 closed; failed uncached lookup fails closed (closed). Open: (G1, R-1/S-2) locating the 2.4.3 header end at the fence lets child prose ending in a quote-angle delimiter be consumed as header and approved — byte-identical to a legitimate multiline description, so text alone is ambiguous; (G2, R-2/S-3) a failed write still delivers a memory-only verdict that is lost on process replacement. Root decision (safe, recommended by Oracle): ambiguous 2.4.3 framing (more than one possible header end before the fence) fails closed as an invalid verdict in both hook and CLI; a durable write failure rejects the request (bytes retained in memory for retry), like an unreadable lookup.
- Repair round 2 (commit 014ef178): G1 ambiguous 2.4.3 header fails closed (`ENVELOPE_FORMAT`) in summary and CLI; G2 failed write rejects the request, retry persists identical pending bytes without revalidation before appending. Root re-ran 489 focused tests, typecheck, check:ci (pass); mirror byte-identical.
- Host floor sites: `src/cli/system.ts:161-175`, `src/cli/install.ts:134-157,383`, `src/cli/operations/opencode.ts:385,1085,1383,1904-1907`, `src/cli/commands.ts:340`; tests `src/cli/opencode-v2.test.ts:182-208`, `src/cli/install.test.ts:1050-1088`, `src/cli/operations/opencode.test.ts:345-365`, `src/cli/commands.test.ts:121`; docs `README.md:55,68`, `docs/installation.md:17,52,885`, `docs/provider-configurations.md:3`, `docs/quick-reference.md:43`, `docs/agent/{architecture.md:16,cli-installation.md:11,harness-packaging.md:17,923,runtime-integrations.md:5,testing.md:475,514}`, `opencode-packages/opencode-multi-codex/README.md:11`; SDK pins `package.json:120`, `opencode-packages/opencode-multi-codex/package.json:43`, `pnpm-lock.yaml`, `src/plugin-node-runtime.test.ts:82`.

## Specs

### Intent

On OpenCode >=2.3.0, root receives exactly one validated `thoth-gate-verdict` line on every background Oracle gate completion report, frozen at first validation and stable across later requests and plugin reloads, and the supported OpenCode host floor becomes 2.3.0 with the plugin SDK pinned to 2.3.0.

### Non-goals

- No other OpenCode gaps (child-to-parent questions, subagent timeouts, todo reinjection, outbound provider bridges, quota panels, header/tool-frame UI).
- No cryptographic proof of native report origin against authorized API writers of synthetic messages (host exposes none).
- No mutation of stored transcripts, separate synthetic verdict messages, or keyed instructions for verdict delivery.
- No package version bumps or release; no changes to Pi, Claude Code or Codex delivery.
- No backward compatibility with OpenCode <2.3.0.

### Acceptance

- S-1: OpenCode install/update fail before writing any configuration for hosts missing, unparseable, prerelease or older than 2.3.0 (2.2.6 rejected, 2.3.0 accepted); all user-facing messages, help and routed docs state the 2.3.0 minimum; root and `opencode-multi-codex` build and typecheck against `@opencode/plugin` 2.3.0.
- S-2: The bundled validator (`summarizeGateResult` and the explicit CLI fallback) accepts an otherwise valid gate envelope delivered unchanged inside either tagged OpenCode report wrapper (2.3.0 `<subagent ...>` and 2.4.3 `<background-result kind="subagent" ...>`) while still rejecting malformed framing and extra or child-supplied verdict lines; and a parent-session `session.context` request containing a projected message whose metadata is `source: "subagent"`, `agent: "oracle"`, `state: "completed"` and whose text contains a standalone ```` ```thoth-result ```` fence gets exactly one `thoth-gate-verdict <JSON>` line appended to that message's text for that request, with the envelope unaltered; reports from other agents, `error`/`cancelled` states, non-gate Oracle text, messages without that metadata, and all other messages are unchanged; nothing is written to the stored transcript.
- S-3: The verdict bytes for a report are computed once, persisted in plugin storage keyed by parent session ID and report message ID before first delivery, and reused byte-identically on every later request and after plugin reload without revalidation; concurrent first requests for the same report yield one verdict; a verdict line already present in the request for that report is not duplicated, while text authored by the child cannot suppress or replace the adapter's verdict.
- S-4: The obsolete foreground Oracle verdict hook is removed (delegation-retry and JSON-recovery hooks remain), and guidance (`skills/thoth-sdd/SKILL.md`, the OpenCode prompt dialect, `docs/agent/runtime-integrations.md`) states that OpenCode delivers verdicts on background Oracle reports and that the explicit validator fallback applies only when no verdict was delivered; generated plugin assets are in sync.

## Decisions

- Raise the OpenCode host floor to 2.3.0 (user decision) and pin `@opencode/plugin` devDependency to 2.3.0 in the root package and in `opencode-packages/opencode-multi-codex` so types match the floor (no version bump of either package).
- Deliver verdicts via the `session.context` hook, request-locally, appending to the report message's text — mirroring Pi's `context` delivery. Rejected: separate `synthetic` verdict message (no same-turn ordering guarantee), keyed instructions (session state, not report-local), `tool.execute.after` (never sees the final answer on >=2.3.0).
- Identity: `<parentSessionID>/<reportMessageID>`; the notification ID is stable on replay and fresh per new report, so continued Oracle runs get new verdicts.
- Freeze and persist verdict bytes in plugin storage before first append so the record digest is never recomputed later and the request prefix stays byte-stable from the first request that sees the report. In-process single-flight per key handles concurrent first requests (storage has no compare-and-set; one plugin process per host).
- Trust model: metadata `source/agent/state` set by the host plus a standalone `thoth-result` fence is the admission signal; forging by authorized API writers of synthetic messages is accepted residual risk equivalent to a user typing text, documented as such. Root still judges content and validator fields.
- The deterministic verdict append is an allowed exception to "MUST NOT rewrite prior messages per request" because it is applied identically from the first request onward and keeps the prefix byte-stable.
- Remove the foreground verdict hook entirely (dead on >=2.3.0; backward compatibility ignored per repository policy).

## Risks

- R-1: Admission, framing or spoofing error — a verdict attached to a non-Oracle, error/cancelled, user-authored or non-gate message, a parser relaxation that accepts malformed framing or extra verdict lines, or child-authored text suppressing, duplicating or impersonating the adapter verdict, could let root accept a gate it should not or reject a valid one (S-2, S-3).
- R-2: Verdict or prefix instability — revalidation after record edits, reload, replay, compaction or concurrent first requests producing different verdict bytes or breaking the byte-stable request prefix and gate digest binding (S-3).
- R-3: SDK 2.3.0 type migration (role-discriminated `Message` union) breaking existing session-state, profile, permission or command hooks at runtime, or the floor change leaving an inconsistent enforcement site (S-1).

## Deltas

- `MODIFIED multi-harness-agent-pack` **Delivery-time Oracle gate verdicts** — Each harness integration MUST validate Oracle gate envelopes at native result delivery with the bundled validator and add exactly one compact `thoth-gate-verdict` line per delivered message (Pi background completion notifications, `subagent_result` and task-mode `subagent_run` results, OpenCode background `subagent` completion reports projected into the parent session request whose host metadata names the `oracle` agent in `completed` state, Claude Code `SubagentHandback` reports delivered to the root as `<agent-message>` prompts and completed foreground `Agent` results whose content carries the report, Codex multi-agent v1 `wait_agent` results) without altering the envelope, MUST for OpenCode background Oracle reports freeze each verdict at first validation and deliver the same bytes on every later request or reload for that report, MUST leave non-Oracle and non-gate results unchanged, and root MUST NOT re-emit an envelope to validate it when a verdict was delivered; where a delivery path exposes no native hook (Codex multi-agent v2 `FINAL_ANSWER` inter-agent messages, Claude Code background runs without hand-back), the integration MUST declare that capability gap and root MUST use the explicit validator fallback, which MUST print only the compact summary.
  - GIVEN an OpenCode 2.3.0 root whose background `subagent` call to the Oracle completes with a valid plan-review envelope; WHEN the completion report is projected into the next parent request and again after the plugin reloads; THEN exactly one identical `thoth-gate-verdict` line reporting valid, plan-review and the verdict follows the unaltered envelope in both requests, and the stored transcript is unchanged.
- `MODIFIED multi-harness-agent-pack` **Native OpenCode v2 plugin integration** — The OpenCode integration MUST be a `@opencode/plugin` v2 plugin that registers the six roles, tools, MCP servers, `/thoth-init` and owned skills through OpenCode domain APIs, delegates through the native `subagent` tool, enforces role delegation boundaries through OpenCode permissions, and MUST NOT rewrite the system prompt, tool list or prior messages per request, except that it MAY append a frozen Oracle gate verdict to a background Oracle completion report identically on every request from the first request that contains it.
  - GIVEN OpenCode 2.3.0 with thoth-agents installed; WHEN a session starts and the orchestrator delegates; THEN the six roles are listed with `orchestrator` as default, delegation uses `subagent`, a non-orchestrator `subagent` call is denied, and successive requests keep a byte-stable system prompt and message prefix.
- `RENAMED cli-installation FROM Require OpenCode 2.2.6 or later` **Require OpenCode 2.3.0 or later** — OpenCode installation and update MUST parse the detected host version and MUST fail before writing any configuration when OpenCode is missing, unparseable, a prerelease or older than 2.3.0.
  - GIVEN an OpenCode host reporting version 2.2.6; WHEN `install --agent=opencode` runs; THEN it fails with a message requiring OpenCode 2.3.0 or later and writes no configuration.
- `MODIFIED cli-installation` **Provide owned OpenCode workflow skills from the plugin package** — The OpenCode plugin MUST register the five canonical thoth-owned workflow skills from its installed package through the OpenCode skill domain; the OpenCode installer MUST NOT copy them into or delete anything from the OpenCode skills directory, and when legacy same-name copies exist there it MUST move them, only after explicit operator confirmation, into a new no-clobber backup below a hidden (dot-prefixed) directory segment that host skill scanning does not traverse, otherwise (including when a move fails) leaving them untouched with a warning that they shadow the packaged skills.
  - GIVEN a complete installed thoth-agents package and a stale `thoth-sdd` copy under `~/.config/opencode/skills/`; WHEN `install --agent=opencode` runs and the operator confirms the move; THEN the copy is moved unchanged into the backup directory and OpenCode 2.3.0 lists all five owned skills once with paths inside the installed package.
- `MODIFIED cli-installation` **Document the explicit update contract** — CLI help, status and operation messaging, and routed public installation guidance SHALL describe exact OpenCode version pinning, the minimum OpenCode host version, the last complete CLI-managed version, native marketplace independence, and the complete CLI-driven update path consistently.
  - GIVEN installation and update help or documentation; WHEN an operator reads the OpenCode guidance; THEN it explains the exact-version pin, the OpenCode 2.3.0 minimum and that re-running the latest CLI installer or applying Update is the supported update mechanism.

## Plan

Implementation note: root approved S-2 syncing the byte-identical generated mirror `plugin/skills/thoth-sdd/scripts/validate-result.mjs` (equality-gated by tests); remaining generated assets stay with S-4.

Approach: (1) raise the host floor and SDK pin first and repair any type fallout; (2) replace the foreground verdict hook with a `session.context` hook that admits only host-tagged completed Oracle reports with a standalone `thoth-result` fence, computes the verdict once via the existing `summarizeGateResult`, persists it in plugin storage under `gate-verdict/<sessionID>/<messageID>` before appending, and reuses stored bytes thereafter (single-flight per key); (3) update guidance and regenerate assets. Focused seams: CLI version tests, unit tests of the context hook with fake storage and projected messages, cache-stability test, bundled-skill/prompt rendering tests.

- [x] S-1: OpenCode host floor 2.3.0 and `@opencode/plugin` 2.3.0 pin with green typecheck
  - Outcome: floor 2.3.0 enforced everywhere it is encoded; SDK 2.3.0 types compile without behavior change to existing hooks
  - Known entrypoints: `src/cli/system.ts`, `src/cli/install.ts`, `src/cli/operations/opencode.ts`, `src/cli/commands.ts`, `package.json`, `opencode-packages/opencode-multi-codex/package.json`, `pnpm-lock.yaml`, `src/plugin-node-runtime.test.ts`, CLI tests and docs listed in Log
  - SKILLS: tdd C:\Users\EremesNG\.pi\agent\skills\tdd\SKILL.md; simplify C:\Users\EremesNG\.pi\agent\skills\simplify\SKILL.md
  - Inputs: Log host-floor inventory; upstream 2.3.0 type change (role-discriminated `Message` union)
  - Dependencies: none
  - Output: code, tests, docs and lockfile updated
  - Owner: thoth-worker
  - Writes: files above plus `README.md`, `docs/installation.md`, `docs/provider-configurations.md`, `docs/quick-reference.md`, `docs/agent/{architecture,cli-installation,harness-packaging,runtime-integrations,testing}.md` (floor text only), `opencode-packages/opencode-multi-codex/README.md`, any `src/opencode/**` type fixes
  - Interface boundaries: no change to package versions; no `.thoth/` writes; runtime-integrations verdict section left to S-4 unit
  - Focused check and PASS evidence: boundary tests (2.2.6 rejected, 2.3.0 accepted) pass; `pnpm run typecheck`, `pnpm --filter @thoth-agents/opencode-multi-codex run typecheck`, `pnpm run check:ci`, focused CLI/opencode vitest pass; `rg "2\.2\.6"` shows no remaining floor references outside history
  - Return milestone: all checks green
  - Stop / reassessment: type migration requires behavioral changes to existing hooks, or lockfile resolution fails
  - Commit: 39890280
- [x] S-2: Background Oracle report verdict via `session.context` with frozen, persisted bytes
  - Outcome: context hook admits only host-tagged completed Oracle gate reports, appends exactly one frozen verdict request-locally, persists before first append, reuses after reload, single-flight per key; foreground verdict hook removed
  - Known entrypoints: `skills/thoth-sdd/scripts/validate-result.mjs` (framing, ~L128-159), `src/harness/core/validate-result.test.ts`, `src/hooks/oracle-gate-verdict/hook.ts`, `src/hooks/oracle-gate-verdict/index.test.ts`, `src/opencode/delegation-hooks.ts`, `src/opencode/session-hooks.ts`, `src/opencode/session-hooks.test.ts`, `src/opencode/cache-stability.test.ts`, `src/index.ts`; reference `src/pi-gate-verdict.ts`
  - SKILLS: tdd C:\Users\EremesNG\.pi\agent\skills\tdd\SKILL.md; simplify C:\Users\EremesNG\.pi\agent\skills\simplify\SKILL.md
  - Inputs: Log upstream evidence (metadata shape, message ID semantics, context hook timing, storage API); Decisions
  - Dependencies: S-1 accepted (SDK 2.3.0 types)
  - Output: implementation and tests
  - Owner: thoth-worker
  - Writes: `skills/thoth-sdd/scripts/validate-result.mjs` (and its `.d.mts` if the API changes), `src/harness/core/validate-result.test.ts`, `src/hooks/oracle-gate-verdict/**`, `src/opencode/delegation-hooks.ts`, `src/opencode/session-hooks.ts`, their tests, `src/opencode/cache-stability.test.ts`, new `src/opencode/*gate-verdict*` module and test if needed
  - Interface boundaries: `summarizeGateResult` contract unchanged; Pi/Claude/Codex verdict paths unchanged; delegation-retry and JSON-recovery hooks preserved
  - Focused check and PASS evidence: validator tests where the same valid envelope yields valid verdicts bare, in the 2.3.0 wrapper and in the 2.4.3 wrapper through both `summarizeGateResult` and the CLI fallback (stdin), and malformed framing / extra verdict lines stay invalid; tests covering admit/reject matrix (agent, state, metadata absent, non-gate, user role spoof without metadata), exactly-once append, child-authored verdict line not suppressing adapter verdict, storage persisted before append, reuse after simulated reload without revalidation (validator spy), concurrent first requests -> one validation, byte-stable request prefix across requests; `pnpm run typecheck`, `pnpm run check:ci` pass
  - Return milestone: tests green
  - Stop / reassessment: hook API at 2.3.0 does not expose message id/metadata or storage as evidenced
  - Commit: 2c5f88e8 (repairs c77f158e, 014ef178)
- [x] S-4: Guidance and generated assets describe OpenCode background verdict delivery
  - Outcome: thoth-sdd SKILL.md, OpenCode prompt dialect and runtime-integrations docs updated; generated assets regenerated
  - Known entrypoints: `skills/thoth-sdd/SKILL.md`, `src/agents/prompt-dialects.ts`, `docs/agent/runtime-integrations.md`, `docs/quick-reference.md`, `docs/agent/testing.md`, `docs/installation.md` (~L84-85), `docs/agent/agents-and-delegation.md` (~L113-121), `docs/agent/harness-packaging.md` (~L91-93), tests `src/agents/prompt-rendering.test.ts`, `src/harness/bundled-skills.test.ts`, `src/harness/core/validate-result.test.ts`
  - SKILLS: none
  - Inputs: accepted S-2 behavior
  - Dependencies: S-1 and S-2 accepted
  - Output: updated guidance, tests and regenerated assets
  - Owner: thoth-worker
  - Writes: files above and build-regenerated plugin assets
  - Interface boundaries: other harness guidance text unchanged except shared sentences naming OpenCode
  - Focused check and PASS evidence: `pnpm run build` regenerates assets with clean diff afterward; prompt/bundled-skill tests, `pnpm run typecheck`, `pnpm run check:ci` pass; no remaining claim that OpenCode background Oracle completions lack verdicts
  - Return milestone: checks green
  - Stop / reassessment: generated-asset drift outside named surfaces
  - Commit: 85bb8999
- [x] S-3: Persistence, single-flight and child-text non-suppression covered by S-2 unit tests
  - Outcome: S-3 acceptance demonstrated by the S-2 unit's persistence, reload, concurrency and non-suppression tests
  - Known entrypoints: S-2 test files
  - SKILLS: none
  - Inputs: S-2 accepted output
  - Dependencies: S-2 accepted
  - Output: root acceptance of the S-3 evidence (no extra writes)
  - Owner: root
  - Writes: none
  - Interface boundaries: none
  - Focused check and PASS evidence: named S-2 tests for persistence-before-append, reload reuse without revalidation, single validation under concurrency, non-duplication and non-suppression pass
  - Return milestone: S-2 accepted
  - Stop / reassessment: any S-3 behavior lacks a test
  - Commit: 2c5f88e8

## Authorization

Accepted values: Plan review: `OKAY | SKIPPED`; Plan review selection:
`EXPLICIT_REVIEW | EXPLICIT_SKIP | DEFAULT_REVIEW_AFTER_3`; Implementation:
`AUTHORIZED`. Put notes on separate lines below the fields, never on field lines.

**Plan review**: OKAY
**Plan review selection**: EXPLICIT_REVIEW

Plan review: round 1 REJECT (3 findings, repaired), round 2 OKAY by Oracle task subtask_thoth-oracle_1796149013051_524bd295; delivered verdict valid:true kind plan-review verdict OKAY mode record.
**Implementation**: AUTHORIZED

## Verification

Accepted values: Reviewer: `oracle`; Independent from implementer: `Yes`;
Verdict: `PASS`; Reviewed record SHA-256: 64 lowercase hex characters hashing
exact UTF-8 bytes before the case-sensitive `## Authorization` heading. Use
exactly one SHA field line; put notes on separate lines below the fields.

**Reviewer**: oracle
**Independent from implementer**: Yes
**Verdict**: PASS
**Reviewed record SHA-256**: ea660a950e47cea4c218ef9cabbb0d8bd7a9e1db6f794f7db4352ba6799ddb28

Final verification: round 1 FAIL, round 2 FAIL, round 3 PASS (Oracle task subtask_thoth-oracle_1796150415263_3bffcff0); delivered verdict valid:true kind final-verification verdict PASS mode record recordDigest match.

**Oracle envelope**:

```thoth-result
{
  "schemaVersion": 1,
  "role": "oracle",
  "status": "complete",
  "conclusion": "PASS. G1 and G2 are closed at 014ef178. No blocking regression was found in the repair diff.",
  "evidence": [
    {
      "id": "E1",
      "kind": "framing regression test",
      "locator": "skills/thoth-sdd/scripts/validate-result.mjs:148-167; src/harness/core/validate-result.test.ts:685-728",
      "claim": "The summary and CLI both reject the byte-identical ambiguous reports with ENVELOPE_FORMAT; the CLI exits 1. An unambiguous multiline description remains valid. The bundled validator mirror is byte-identical.",
      "basis": "observed",
      "uncertainty": "Checked against tagged-format fixtures, not a live host."
    },
    {
      "id": "E2",
      "kind": "persistence and replay tests",
      "locator": "src/hooks/oracle-gate-verdict/hook.ts:26-43,71-88; src/hooks/oracle-gate-verdict/index.test.ts:234-309",
      "claim": "A shared failed write rejects both concurrent requests without modifying either projection. After a record edit, retry persists the original bytes before appending. A reloaded hook reads those bytes from storage; validation ran once.",
      "basis": "observed",
      "uncertainty": "Storage failure and hook reload were simulated."
    },
    {
      "id": "E3",
      "kind": "record binding",
      "locator": ".thoth/changes/opencode-background-verdicts.md",
      "claim": "Verify-stage validation passed. The independently computed record-prefix SHA-256 matched the assigned digest.",
      "basis": "observed",
      "uncertainty": ""
    }
  ],
  "verification": [
    {
      "check": "G1, G2 and repair regressions",
      "method": "Inspect c77f158e..014ef178 and run the OpenCode framing and verdict-hook test groups.",
      "outcome": "pass",
      "evidenceIds": ["E1", "E2"],
      "reason": "43 selected tests passed; ambiguity and failed persistence both prevent approval or delivery as required."
    },
    {
      "check": "Reviewed record identity",
      "method": "Run --through verify and hash the exact bytes before the Authorization heading.",
      "outcome": "pass",
      "evidenceIds": ["E3"],
      "reason": "Validation and digest agree with the round-three assignment."
    }
  ],
  "risks": [],
  "openQuestions": [],
  "nextAction": "Root → validate the delivered verdict and run the archive gate.",
  "review": {
    "kind": "final-verification",
    "verdict": "PASS",
    "reviewedRecord": ".thoth/changes/opencode-background-verdicts.md",
    "reviewedRecordSha256": "ea660a950e47cea4c218ef9cabbb0d8bd7a9e1db6f794f7db4352ba6799ddb28"
  }
}
```

After PASS, root pastes the Oracle's unchanged final-verification envelope here.

- S-1: PASS | CLI boundary tests + typecheck (root and multi-codex) | 2.2.6 rejected, 2.3.0 accepted before any write (src/cli/opencode-v2.test.ts, install.test.ts, operations/opencode.test.ts: 80 passed); both packages pin @opencode/plugin 2.3.0; Oracle R-3 pass (commit 39890280)
- S-2: PASS | validate-result + oracle-gate-verdict + session-hooks + gate-hook-script tests | both OpenCode wrappers accepted with opt-in via summary and CLI `--opencode-report`, raw paths unchanged, ambiguous/malformed/forged framing invalid, admission matrix and request-local exactly-once append (489 focused tests passed; commits 2c5f88e8, c77f158e, 014ef178)
- S-3: PASS | oracle-gate-verdict persistence/replay tests + cache-stability | persisted before first append, failed write rejects request and retries identical bytes, reload reuses stored bytes without revalidation, single validation under concurrency, child verdict does not suppress adapter verdict (Oracle round 3 E2)
- S-4: PASS | prompt-rendering + bundled-skills tests, build twice | guidance states background verdict delivery and `--opencode-report` fallback; generated SKILL/validator mirrors byte-identical; no stale claims (225 tests passed; commit 85bb8999)
- Source: .thoth/specs/multi-harness-agent-pack/spec.md | sha256:30e312bc7618b7bfb855e5d4719764173050881b81dffe69b8d5b003b8d39fd1
- Source: .thoth/specs/cli-installation/spec.md | sha256:3e379452ed8416b39c72d44d8efeba7cfdc99e2059a8e601b966893d3b885f72

**Archive**: READY
