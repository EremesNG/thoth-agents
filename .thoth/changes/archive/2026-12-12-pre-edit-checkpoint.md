# Change: pre-edit-checkpoint

**Classification**: substantial
**Scope**: cross-cutting
**Uncertainty**: medium
**Risk**: high

## Log

Verbatim request:

> Hice la prueba, este es la sesión `C:\Users\EremesNG\.pi\agent\sessions\--C--DEV-Proyectos-orca-workspaces-thoth-agents-timestamps--\2026-12-12T17-01-21-298Z_01a26b33-b812-762c-a4b6-33522f6fc97e.jsonl`
> Creo que pasó lo que nos pasaba antes, tu analiza la sesión.
> El root no sabe que es "pequeño" si antes de editar o empezar a implementar lo primero que hace no es explorar, resolver incertidumbres y luego clasificar, que son parte de nuestro SDD.
> No vi ninguna delegación a nada.
>
> O tu consideras que fue satisfactoria la prueba? no hubo ni un oracle tampoco.

Follow-up (verbatim): "Si adelante." — answering the proposal to plan points 1 (decision checkpoint before the first edit), 2 (Explorer criterion for broad unfamiliar discovery) and 4 (live eval), deferring 3 (runtime nudge).

- Explore: the test session (root Opus via claude-bridge, new roots loaded — system prompt contains "decisive difficulty" and "handful") explored ~25 tool calls itself, including vendor Pi internals in the pnpm store; asked one scope question (resolve: correct); never loaded thoth-sdd, never stated classification or an in-session plan; went from "Diseño claro. Escribo el módulo de timestamps." straight to writing; implemented ~30 tool calls across ~12 files of pi-thoth-theme (visual-quality work, decisive owner Designer); verified only by its own test run; no delegation, no Oracle.
- Root cause: the cost rule and the small-work plan rule are criteria without a decision moment; nothing ties classification and owner choice to the first edit, so momentum from self-exploration carries into implementation. The removed Explorer-first/consultation budget forced that decision crudely; its replacement never triggers. Anthropic guidance allows prescribing steps when their order matters — here classification and owner choice must precede the first edit.
- Resolve (user choice): plan points 1, 2 and 4 as one substantial change; runtime nudge (point 3) deferred until measured.
- Plan review round 1: REJECT, record sha256 edd8706c…a92a. Repair: S-1 and the adaptive-sdd delta make the decisive-difficulty specialist a default owner beyond a handful of tool calls rather than an eligibility prohibition; root may keep larger work with a stated reason, and explicit direct-work or no-delegation instructions win (D-2).
- Classify: substantial — every rendered root, two canonical specs, SDD skill and eval harness; named high risks below.
- Implementation: S-1 decision checkpoints 0ff18f1c (Worker; roots OpenCode 7,810 / Codex 8,434 / Codex hook 8,357 / Claude 7,844 / Pi 8,500 by tightening existing wording; five evals artifactAssertions patterns updated to the new checkpoint sentence with the same intent, authorized by root); S-3 docs 74dda7df (root); S-2 live case `visual-pre-edit-checkpoint` cce0a9f2 (Worker; graders `checkpoint-before-first-edit`, `decisive-owner-delegation`; ordered root blocks captured in evals only; paid live run not executed per D-4); S-3 sync 85fef63b (root).
- S-4 readiness: plan-stage validation passes; adaptive-sdd and agent-delegation digests equal the Source entries; delta wording matches plugin/agents/orchestrator.md (discovery checkpoint, default owner, pre-edit classification/plan, read-only exemption) and skills/thoth-sdd.
- Final verification round 1 (fresh Oracle subtask_thoth-oracle_1797099768105_910af1fa): FAIL, record sha256 2fb44763…b4cc. R-1 pass. Open R-2/S-2 grader repairs: (1) checkpoint recognition must accept standalone Markdown classification headings and require affirmative classification/owner statements (undecided prose must fail); (2) root implementation edits via bash (observed implementation snapshots before any writer dispatch) must fail both graders, excluding governance/artifact paths and preserving child attribution; (3) owner checks must count only accepted dispatches (created task), not failed/rejected calls, for both Designer presence and split detection. Owner: Worker (S-2 surface).
- Repair 11cd81f9b5a6b418e26e3181b84ddde7456b89dd (Worker, accepted): checkpoint recognition accepts affirmative Markdown headings/labels and rejects undecided, negated, hedged or tentative classification/owner prose; root implementation snapshots from any tool before the first accepted writer dispatch fail ownership and, when before the checkpoint, ordering (governance and artifact paths ignored; snapshots during an accepted dispatch attributed to the child); only successful dispatches that created a task count for Designer presence and split detection. 20 regression traces added; evals 245/245, typecheck, check:ci pass.
- Final verification round 2 (same Oracle): FAIL, record sha256 14bb7059…c048. Prior R-2 ledger fixed (14 replay traces pass). Repair-diff regression R-2/S-2: the stricter checkpoint parser rejects affirmative declarations with a parenthetical resume-test reason ("Classification: small (request and diff suffice…).") and owner labels followed by semicolon-separated checks ("Owner: Designer; checks: …"). Repair the whole formatting class (parentheses, dashes, semicolons, commas, periods, bullets, headings) while keeping uncertainty/negation rejection scoped to the classification and owner clauses. Owner: Worker.
- Repair 9feb1a96f33a3cca2a69bcf1b7b6883089350156 (Worker, accepted): classification and owner clauses parsed separately; rationale after parentheses, dashes, colons, semicolons, commas or following sentences no longer disqualifies; owner clause ends at the next label, semicolon, period or line end; hedges/negations/alternatives/conditionals rejected only within those clauses. Format matrix: 24 passing combinations, 108 rejecting hedge combinations, 12 clause-boundary cases, both Oracle counterexamples verbatim; prior 20 traces green; evals 389/389, typecheck, check:ci pass.
- Final verification round 3 (same Oracle): FAIL, record sha256 6c88fb93…d5c6. Round-2 finding and round-1 ledger fixed (22 replay assertions, evals 389/389). Repair-diff regression R-2/S-2: parenthetical "(not yet decided)" on classification or owner now passes because the shared hesitation matcher omits "decided". Three consecutive FAILs on this gate: escalated to the user.
- User decision after escalation: "Una corrección acotada y fijar el alcance de R-2". S-2, R-2 and D-5 amended; one bounded repair, then round 4 with the same Oracle.
- Repair 3e101f6896578954bb647a485e81c554bfecb752 (root, bounded per D-5): shared hesitation vocabulary adds decided/determined/settled/unconfirmed/undetermined/unsettled/TBD/TBC/"to be decided|determined|confirmed|settled"; unlabeled text after an owner semicolon is checked for hedges (conditional checks after a semicolon still pass); 45 new noncommittal matrix cases including both round-3 counterexamples; evals 433/433, typecheck, check:ci pass.

## Specs

### Intent

Give root two explicit decision moments — before broad discovery and before the first implementation edit or writer dispatch — so classification, the small-work plan, the delegation cost rule and decisive-difficulty routing are actually applied, without mandating delegation; and add a live Pi eval that detects the observed failure.

### Non-goals

- No runtime enforcement or Pi extension nudge (deferred).
- No mandatory delegation, numeric budgets or Explorer-first rule.
- No change to Oracle gates, ready decision, record format or validator.
- Running the paid live eval is not part of acceptance (spending is a separate user decision); no package version bump.

### Acceptance

- S-1: Every rendered root (OpenCode, Codex root and hook payload, Claude Code, Pi) states two decision checkpoints: (a) before discovery that would walk unfamiliar or third-party/vendor code beyond a handful of reads, prefer Explorer; (b) before the first implementation edit or writer dispatch, root states classification with its resume-test reason and the plan — scope, owner and checks — where the owner defaults to the decisive-difficulty specialist unless the remaining work fits a handful of tool calls or the user directs direct work or no delegation; when root keeps larger work it states why (substantial work continues through its record and ready decision). Read-only answers and quick lookups need no checkpoint. The thoth-sdd skill (classification and small-plan guidance, explore and implement phases) and `sdd.ts` agree; every root stays ≤8,500 characters with the phase 1–3 boundary table green.
- S-2: A live Pi eval case with a fixture asks for an authorized, multi-file feature whose decisive difficulty is visual; its graders fail when root edits implementation files before stating classification and owner, or when root implements it itself instead of dispatching the decisive-difficulty owner; deterministic grader tests cover positive and negative synthetic traces (checkpoint present/absent, Designer dispatched vs root edits, record writes not counted as implementation). Checkpoint recognition is a good-faith structural check: it recognizes common affirmative classification/owner formats and common hedges, negations, alternatives and conditionals; exhaustive natural-language coverage and adversarially crafted phrasing are out of scope (D-5).
- S-3: docs/agent/agents-and-delegation.md and docs/sdd-pipeline.md describe the checkpoints; generated `plugin/**` and `pi/**` are synced; typecheck, check:ci and build pass.
- S-4: Before final verification, declared deltas match the implemented wording and preflight against unchanged baselines; thoth-archive applies them after PASS.

## Decisions

- D-1: Scope = checkpoint before first edit/writer dispatch + Explorer criterion + live eval; runtime nudge deferred (user choice).
- D-2: Checkpoints are decision moments, not delegation mandates: the decisive-difficulty specialist is the default owner beyond a handful of tool calls, root may still keep larger work with a stated reason, and explicit user direct-work or no-delegation instructions win (plan review round 1 repair; consistent with delegation-calibration D-5).
- D-3: The checkpoint applies only to implementation work; questions, lookups and conversational turns are exempt to avoid a classification ritual on every turn.
- D-4: Live eval runs are optional and manual (`pnpm run eval:pi`), requiring a separate user decision because they spend provider budget.
- D-5: After three consecutive final-verification FAILs on checkpoint text parsing, the user chose "Una corrección acotada y fijar el alcance de R-2": one bounded repair (complete the hesitation vocabulary, e.g. "decided"), and R-2/S-2 scoped to common affirmative and hedged formats as a good-faith structural check, mirroring sdd-process-unhobbling D-8; round 4 with the same Oracle.

## Risks

- R-1: The checkpoint wording could become mandatory delegation or a ritual on read-only turns, weaken Oracle/ready-decision boundaries, or drop a phase 1–3 boundary to fit the 8,500 limit (S-1, S-3).
- R-2: Live graders could misjudge traces — counting record or plan writes as implementation edits, missing a checkpoint stated in the same message as the first edit, accepting a split Designer+Worker dispatch as the decisive owner, or misreading common affirmative or hedged checkpoint formats — yielding false passes or failures (S-2); exhaustive natural-language coverage is out of scope (D-5).

## Deltas

- `RENAMED adaptive-sdd FROM Plan small work in session` **Decide classification and owner before the first edit** — Before the first implementation edit or writer dispatch, root MUST state its classification with the resume-test reason; for small work it MUST also state a brief in-session plan naming scope, owner and focused verification, without creating a persistent record, where the owner defaults to the specialist matching the decisive difficulty unless the remaining work fits a handful of tool calls or the user directs direct work or no delegation, and root states why when it keeps larger work; substantial work continues through its record and ready decision. Read-only answers and quick lookups need no checkpoint.
  - GIVEN an authorized multi-file feature whose decisive difficulty is visual quality and that needs more than a handful of tool calls; WHEN root finishes understanding it and prepares to implement; THEN root first states the classification with its reason and a plan naming Designer as owner, and does not edit implementation files itself .
- `MODIFIED agent-delegation` **Root delegates when worthwhile** — Shipped root instructions on every harness MUST present specialist delegation as available rather than mandatory, MUST state when it is worthwhile (parallel independent work, isolating noisy or large context, independent judgment and gates, a separate writer for a distinct surface), MUST state that delegation multiplies cost and time so root does directly work it can finish in a handful of tool calls, prefers one subagent over several and never delegates merely to double-check its own work, MUST prefer Explorer before discovery that would walk unfamiliar or third-party code beyond a handful of reads, MUST let root read, search, implement and repair directly otherwise, and MUST keep a fresh independent Oracle for each gate's first judgment, including mandatory substantial final verification even when root wrote the change, with repairs re-verified by an independent ledger-scoped retry under `Bound gate retries`; selected plan review remains optional.
  - GIVEN a root prompt rendered for any supported harness; WHEN root locates and implements a substantial change itself without dispatching Explorer or Worker after judging the work small enough to do directly; THEN the prompt still requires a fresh independent Oracle final verification before PASS or archive, and the no-double-check rule does not remove that gate .

## Plan

Approach: test-first. S-1 changes shared root policy (`src/harness/core/agent-pack.ts`, `src/harness/core/sdd.ts`), thoth-sdd skill text and their tests, tightening existing root wording so Pi stays ≤8,500 (currently 8,494). S-2 adds the live case to `evals/contracts.json` (schema enum in `evals/contracts-schema.ts`), a fixture under `evals/pi/fixtures/`, grader logic in `evals/pi/live-cases.ts` and deterministic tests in `evals/pi/live-graders.test.ts`; it runs after S-1 because both touch `evals/contracts.json`. Root then writes docs, syncs, and closes.

- [x] S-1: Decision checkpoints in shared root policy, thoth-sdd and tests
  - Owner: thoth-worker (fresh assignment)
  - SKILLS: tdd — C:\Users\EremesNG\.pi\agent\skills\tdd\SKILL.md
  - Inputs: this record (S-1, D-2, D-3, R-1, both deltas)
  - Writes: src/harness/core/agent-pack.ts, src/harness/core/sdd.ts, src/harness/adapters/*.ts only if they duplicate the text, skills/thoth-sdd/SKILL.md, skills/thoth-sdd/references/phases/{explore,implement}.md, tests under src/agents, src/harness/core, src/harness/adapters, src/harness/bundled-skills.test.ts (canonical-text cases only), evals/contracts.json rootPatterns and evals/contracts.test.ts
  - Check: `pnpm vitest run src/agents src/harness/core src/harness/adapters evals/contracts.test.ts --maxWorkers=3` and `pnpm vitest run src/harness/bundled-skills.test.ts -t "offers direct work" --maxWorkers=2` pass (generated parity deferred to S-3); assertions cover both checkpoints, the read-only exemption and unchanged Oracle/ready rules on every root; every root ≤8,500; typecheck and check:ci pass
  - Return/stop: changed files, root sizes, check results; stop if 8,500 is unreachable without dropping a boundary
- [x] S-2: Live Pi eval case for the pre-edit checkpoint with deterministic grader tests
  - Owner: thoth-worker (fresh assignment after root accepts S-1)
  - SKILLS: tdd — C:\Users\EremesNG\.pi\agent\skills\tdd\SKILL.md
  - Inputs: accepted S-1 diff; this record (S-2, D-4, R-2); existing live cases and graders (`evals/pi/live-cases.ts`, `evals/pi/live-graders.test.ts`, fixtures `small` and `designer`)
  - Writes: evals/contracts.json, evals/contracts-schema.ts, evals/pi/live-cases.ts, evals/pi/live-graders.test.ts, new fixture directory under evals/pi/fixtures/
  - Check: `pnpm vitest run evals --maxWorkers=3` passes (live suite excluded by its own config); positive and negative synthetic traces cover checkpoint present/absent, Designer dispatch vs root implementation edits, record writes ignored, checkpoint in the same message as the first edit; typecheck (including tsconfig.evals.json) and check:ci pass; no live run
  - Return/stop: changed files, check results; stop if the harness trace lacks the data needed to order assistant text before tool calls
- [x] S-3: Docs and generated sync
  - Owner: root
  - Writes: docs/agent/agents-and-delegation.md, docs/sdd-pipeline.md, generated plugin/** and pi/**
  - Check: `pnpm run integration:sync`, then full `src/harness/bundled-skills.test.ts`, `src/harness/generate-integration-packages.test.ts` and other parity suites pass; typecheck, check:ci, build pass
- [x] S-4: Delta readiness
  - Owner: root
  - Writes: this record only
  - Check: plan-stage validation passes; Source digests unchanged; delta wording matches rendered roots and skills

## Authorization

Accepted values: Plan review: `OKAY` or `NOT_REQUESTED`; Implementation:
`AUTHORIZED`. Put notes on separate lines below the fields.

**Plan review**: OKAY
**Implementation**: AUTHORIZED

Plan review round 2 OKAY (same Oracle, record sha256 09999b1b…fcde7). Implementation authorized by the user's explicit "Revisar plan, luego implementar si OKAY" choice (conditional consent).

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
  "conclusion": "PASS. The bounded repair resolves both round-3 false positives. All prior replay assertions pass, with no blocking regression under amended S-2, R-2 and D-5.",
  "evidence": [
    {
      "id": "E1",
      "kind": "record",
      "locator": ".thoth/changes/pre-edit-checkpoint.md; HEAD a3b309b5",
      "claim": "Verify-stage validation passed. The amended scope and escalation decision are recorded. Clean working tree and exact 17375-byte record-prefix digest confirmed before and after verification.",
      "basis": "observed",
      "uncertainty": ""
    },
    {
      "id": "E2",
      "kind": "differential-replay",
      "locator": "evals/pi/live-cases.ts:108-207; 29422c96..HEAD",
      "claim": "Both classification and owner declarations qualified by '(not yet decided)' changed from accepted to rejected. All 36 independent replay and boundary traces matched expected outcomes, including affirmative explanations, conditional checks, dispatch failures, split detection and snapshot attribution.",
      "basis": "observed",
      "uncertainty": "Checkpoint parsing is a structural heuristic, not exhaustive natural-language interpretation, as specified by D-5."
    },
    {
      "id": "E3",
      "kind": "tests",
      "locator": "pnpm vitest run evals --maxWorkers=3 --reporter=dot --no-cache",
      "claim": "All 433 offline evaluation tests passed across 14 files.",
      "basis": "observed",
      "uncertainty": "Paid live evaluation excluded per D-4."
    }
  ],
  "verification": [
    {
      "check": "Amended record binding and prerequisites",
      "method": "Git inspection, native verify validator and exact-byte SHA-256",
      "outcome": "pass",
      "evidenceIds": ["E1"],
      "reason": "Reviewed inputs remained unchanged throughout verification."
    },
    {
      "check": "R-2 prior findings and bounded repair regressions",
      "method": "Differential execution against 29422c96, independent replay assertions and focused offline eval suite",
      "outcome": "pass",
      "evidenceIds": ["E2", "E3"],
      "reason": "The reported false positives are repaired and prior accepted behavior is preserved within the amended scope."
    }
  ],
  "risks": [],
  "openQuestions": [],
  "nextAction": "Root → validate and embed PASS, then archive.",
  "review": {
    "kind": "final-verification",
    "verdict": "PASS",
    "reviewedRecord": ".thoth/changes/pre-edit-checkpoint.md",
    "reviewedRecordSha256": "5debbb2c0d5c548190f6b6387a8522c03d0a0e4dc4e07547a5dd272d597393be"
  }
}
```

- S-1, S-2: PASS | `pnpm vitest run src/harness/bundled-skills.test.ts src/harness/generate-integration-packages.test.ts src/harness/core/validate-result.test.ts src/agents src/harness/core src/harness/adapters evals --maxWorkers=3` after sync | 31 files, 863 tests passed before the R-2 repairs; after repairs evals 433/433 and the round-4 Oracle replay (both checkpoints, read-only exemption and default-owner wording on every root with Oracle/ready rules unchanged; live grader synthetic traces positive and negative)
- S-3: PASS | integration:sync, typecheck, check:ci, build; docs review | all exit 0; docs/agent/agents-and-delegation.md and docs/sdd-pipeline.md describe both checkpoints; roots ≤8,500 (Pi 8,500)
- S-4: PASS | plan-stage validation, Source digest comparison, wording comparison | deltas match implementation; baselines unchanged
- Source: .thoth/specs/adaptive-sdd/spec.md | sha256:1b0f56713182f6e96b9841e5ee6f2e5c53d616ad9cb200a4d3c9d2fa107d2d96
- Source: .thoth/specs/agent-delegation/spec.md | sha256:466e2a2a79f94de6d409fd985b3d40732b6cb1a21c8ecbc9e22b4ce064bdcb57

**Archive**: READY
