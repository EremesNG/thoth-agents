# Change: sdd-process-unhobbling

**Classification**: substantial
**Scope**: cross-cutting
**Uncertainty**: medium
**Risk**: high

## Log

Verbatim request:

> Bien, sigamos avanzando con las fases que faltan

Context: phase 3 of the analysis of https://claude.dev/blog/unhobbling-agent-harnesses/ (phase 1+2 archived as `.thoth/changes/archive/2026-12-11-offered-delegation-slim-root.md`, which deferred these rituals and one constitution amendment, D-5).

Follow-up on unanswered questions (verbatim): "La finalidad de esos 3 intentos era para darle autonomia al root mientras intenta contactarse con el usuario, no quiero que nuestro workflow sea un bloqueante de caracteristicas como un `/goal`, que sugieres? puedes investigar como lo hace codex y claude"

- Explore: Explorer inventory of the rituals (constitution §2/§3/§4, `adaptive-sdd` and `multi-harness-agent-pack` specs, `skills/thoth-sdd/**`, `skills/plan-reviewer`, `skills/thoth-archive`, `skills/thoth-constitution` template, `src/harness/core/sdd.ts`, `src/agents/prompt-sections.ts`, validator `skills/thoth-sdd/scripts/validate.mjs`, tests, docs). Validator gates: review provenance/authorization (`SDD-AUTHORIZATION`, `SDD-REVIEW-SELECTION`, validate.mjs ~768–811) and verification format (`SDD-VERIFICATION-COVERAGE` ~868–889; duplicated verdict/digest checks ~586–607, 825–855). Prose-only rituals: answerless-return counting, per-unit `Commit:` SHA, fixed task field template, standalone archive-stage validation, specialist pre-action routine (`prompt-sections.ts` ~443–447). Archived records are not routinely revalidated.
- Explore (external): Claude Code `/goal` keeps work moving but does not treat an unanswered decision as approval; headless removes `AskUserQuestion`; Codex `/goal` pauses for decisions and `codex exec` rejects `request_user_input`; Anthropic Fable 5.2 guidance: carry on with work that does not depend on the answer, keep confirmation for risky or irreversible actions. No vendor uses an attempt counter.
- Resolve (user choices): single ready question Implement / Review plan first / Stop, skipped when implementation is already authorized; replace the three-answerless-returns rule with the autonomy rule in D-2; keep per-unit commits but drop SHA bookkeeping from the record; Oracle envelope is the sole verdict/digest authority and evidence rows may group several S-n; compact task template; drop the standalone archive validation instruction; drop the specialist pre-action routine; one constitution amendment (also clarifying §3 "owns").
- Classify: substantial — constitution amendment, validator change, three canonical capabilities, all harness prompts; named high risks below. Phase 4 (Pi runtime signals) is a separate later change.
- Plan review round 1 (EXPLICIT_REVIEW): REJECT, record sha256 12ae44df…c5c9. Repairs: ready option is now "Review plan, then implement if OKAY" as explicit conditional consent, and an unanswered-fallback review never authorizes implementation (S-1, D-1, D-2, delta); S-1 unit runs source-only checks with generated-asset parity deferred to S-6 after sync; S-1 unit owns the live PASS-write detector `evals/pi/record-verdict.ts` and its deterministic tests for envelope-only closeout.
- Plan review round 2: REJECT, record sha256 bac996c9…0a93 (consent repair accepted). Repairs: S-1 check excludes the packaged-validator parity case in `src/harness/core/validate-result.test.ts`, which moves to S-6 after sync; S-1 owns `evals/pi/live-graders.test.ts` and the grader sources it imports and updates active-flow assertions to the single ready decision.
- Plan review round 3: OKAY (record sha256 14293ead…999b); implementation authorized by the user.
- Implementation: S-5 constitution 13.0.0 c29d7a0c (root); S-3 validator/template ea651209; S-1/S-2/S-4 policy text and Pi graders ede16297 (roots: OpenCode 7,809 / Codex 8,433 / Codex hook 8,356 / Claude 7,843 / Pi 8,499 chars); S-6 docs + sync ca897384 (1,273 tests across src/agents, src/harness, evals; typecheck, check:ci, build pass). Remaining legacy mentions are validator tolerance for old records only.
- S-7 readiness: plan-stage validation passes; adaptive-sdd and multi-harness-agent-pack digests equal the Source entries; delta wording matches constitution 13.0.0 §3/§4, skills/thoth-sdd, rendered roots (e.g. plugin/agents/orchestrator.md ready line) and validator behavior; no contradiction found.
- Final verification round 1 (fresh Oracle subtask_thoth-oracle_1797025954876_e90065c7): FAIL, record sha256 264ec399…707f. R-4 pass. Open repairs: (1) R-2/S-3 validator evidence coverage must count only real Verification rows outside fences with non-placeholder check and evidence (PENDING, empty or delimiter-only rejected), canonical and packaged copies; (2) R-3/S-3 thoth-sdd compact-fallback text must not tell root to copy summary/digest into the record (plan review: record disposition; final: embed the unchanged PASS envelope); (3) R-1/S-1 Pi live grader must accept only an OKAY bound to the assigned record (or null for plan review) and revoke consent after a recorded cancellation, with negative trace tests. Owner: Worker; resync generated assets.
- Repair 5b15e76c787adcb0becff804a16b93e6d1ee0ab3 (Worker): validator coverage counts only real non-placeholder PASS rows outside fences (canonical + packaged); compact-fallback bookkeeping records only plan disposition or the unchanged final PASS envelope; Pi grader binds OKAY to the assigned record and revokes consent after cancellation/Stop; negative regressions added; sync, typecheck, check:ci, build pass; 1,280 tests pass with --maxWorkers=3 (default-concurrency run timed out on Windows).
- Final verification round 2 (same Oracle): FAIL, record sha256 5fe6231b…79c6. R-1 and R-3 pass. Remaining R-2/S-3: coverage still accepts rows that appear only inside an HTML comment or a <pre> block. Caution: literal pipes inside inline code split fields. Repair the whole class (non-rendered or preformatted Markdown) rather than single cases.
- Repair ec5f85bf22758a414a5cc1e58ff23dc25f9918cc (Worker diff, committed by root): evidence coverage counts only column-zero list rows outside HTML comments, raw HTML blocks, fenced/indented code and the envelope; pipes inside inline code stay literal; 14 regressions; packaged copy byte-identical; harness 830/830 incl. parity, typecheck, check:ci, build pass; root rerun: sdd-validator + sdd-archive + evals 420/420 with --maxWorkers=3.
- Final verification round 3 (same Oracle): FAIL, record sha256 ec152c7b…51ba. Remaining R-2/S-3 parser defects: comment state opened by a literal <!-- in the quoted Log suppresses all Verification coverage (valid record rejected); a markup-only evidence field (e.g. <br>) satisfies coverage. Three consecutive FAILs: escalated to the user.
- User decision after escalation: "Una reparación acotada y fijar el alcance de R-2 (Recomendado)". S-3, R-2 and D-8 amended accordingly; one bounded parser repair, then round 4 with the same Oracle.
- Repair ab5f791bc60f8518c9860f79cd736bf761115d0c (Worker diff, committed by root): coverage parsing confined to the Verification section; HTML tags/entities stripped before content checks; 6 regressions (Log comment/fence isolation, markup-only and entity-only evidence, wrapped placeholders, HTML-wrapped valid evidence); packaged copy identical; 408 tests in validator/archive/bundled-skills/validate-result/integration suites, typecheck, check:ci pass.

## Specs

### Intent

Remove or simplify SDD process rituals that add cost without improving outcomes, while keeping human authorization, independent final verification, gate retry bounds and envelope binding — and keep unattended runs (e.g. `/goal`) moving when nobody answers a question.

### Non-goals

- No change to final verification independence, the three REJECT/FAIL gate-round limit, envelope schema, record prefix digest binding, or archive transaction semantics.
- No Pi runtime changes (phase 4).
- No revalidation or migration of archived records.
- No package version bump.

### Acceptance

- S-1: At substantial ready, when implementation is not already authorized, every surface (constitution, thoth-sdd skill and plan phase, plan-reviewer skill, `sdd.ts`, all rendered roots) asks one question — Implement / Review plan, then implement if OKAY / Stop — recommending the review option when named high risks exist; when the request or goal already asks to implement, no question is asked; explicitly choosing the review option is conditional implementation consent, so its OKAY proceeds without another question, while a review run without an answer (D-2) never authorizes implementation and its OKAY leaves authorization pending; REJECT is repaired under bounded retries; Stop and cancellation prevail.
- S-2: The three-answerless-returns rule is replaced everywhere by the autonomy rule (D-2): unanswered (empty, unavailable, timeout) questions are not repeated mechanically; technical, reversible, in-scope choices proceed with the recommendation and the assumption is logged; human-owned decisions are never chosen, stay pending and reported while independent work continues; cancellation, denial and Stop prevail.
- S-3: The validator and record template accept the new Authorization form (plan review `OKAY` or `NOT_REQUESTED`, implementation `AUTHORIZED`, no selection-provenance field), treat the embedded final-verification envelope as the sole verdict/digest authority (no duplicated Verdict/Reviewed SHA/Reviewer/Independent fields), and accept evidence rows covering several S-n while still requiring evidence for every S-n, a valid PASS envelope bound to the record path and current prefix digest, unchanged source baselines, and `Archive: READY`; legacy fields in old records are tolerated, not required. Evidence coverage is a good-faith structural check scoped to the Verification section (top-level rows with non-placeholder, non-markup-only content); judging evidence quality and adversarially crafted Markdown is the independent Oracle's job, not the parser's (D-8).
- S-4: Per-unit local commits remain required but the record carries no `Commit:` SHA field; task rows use a compact form (checkbox naming one outcome plus only relevant details); thoth-archive no longer instructs a separate archive-stage validation run before `archive.mjs`; specialist prompts no longer contain the fixed "most likely failure mode and one meaningful alternative" routine.
- S-5: `.thoth/constitution.md` is amended to 13.0.0 (MAJOR) with a refreshed Sync Impact Report, original ratification preserved and last-amended set; §2 drops "task rows with commits"/SHA wording while keeping per-unit local commits; §3 states Designer/Worker ownership applies to delegated assignments (root may write directly), replaces the always-offer/separate Implement-Stop text with the single ready decision, replaces the answerless-returns rule with the autonomy rule, and updates archive provenance; the constitution validator passes; the constitution template is propagated.
- S-6: README, docs and generated `plugin/**`/`pi/**` reflect the new process; every rendered root stays ≤8,500 characters with the S-3 boundary tests (phase 1+2) green.
- S-7: Before final verification, declared deltas match the implemented wording and preflight against unchanged baselines; thoth-archive applies them after PASS.

## Decisions

- D-1: Ready decision = one question (Implement / Review plan, then implement if OKAY / Stop); no question when the request/goal already authorizes implementation; recommendation is the review option when named high risks exist, else Implement (user choice). Selecting the review option is explicit conditional consent to implement after OKAY; nothing else is (plan review round 1 repair).
- D-2: Autonomy rule replaces answerless counting (user accepted): (1) technical, reversible, in-scope decisions proceed with the recommendation and the assumption is logged in Decisions/Log (or the small in-session plan); (2) human-owned decisions — unsettled intent/scope, destructive or irreversible actions, security, push/PR/merge/release, spending, and implementation authorization of substantial work — are never chosen for the user, stay pending and reported while independent work continues; (3) no mechanical re-asking, re-ask only with new information; (4) prior authorization in the request/goal counts; an unanswered ready question lets root run the read-only plan review while implementation waits; that review's OKAY does not authorize implementation.
- D-3: Keep one local commit per verified unit; remove SHA bookkeeping from the record (user choice).
- D-4: Envelope is the authority for verdict and digest; evidence rows may group S-n (user choice).
- D-5: Compact task template; drop standalone archive validation instruction; drop specialist pre-action routine (user choice).
- D-6: Constitution amendment is MAJOR (13.0.0) because it removes mandatory rules; it also clarifies §3 "owns" as the delegated-assignment boundary, settling phase 1+2 D-5.
- D-8: After three consecutive final-verification FAILs on evidence-parser edge cases, the user chose a bounded repair plus scoping R-2/S-3: coverage parsing is confined to the Verification section, strips HTML tags before requiring content, and does not attempt to defeat adversarially crafted Markdown; the independent Oracle judges evidence quality.
- D-7: Legacy Authorization/Verification fields (`EXPLICIT_REVIEW`, `EXPLICIT_SKIP`, `DEFAULT_REVIEW_AFTER_3`, `SKIPPED`, Verdict/Reviewed SHA lines) are tolerated but not required; archived records are not migrated.

## Risks

- R-1: The autonomy rule lets root take a human-owned decision (implementation authorization, push/merge, destructive or security-relevant action) without the user, or treats cancellation/Stop as silence (S-1, S-2).
- R-2: Validator relaxation accepts an archive without a valid PASS envelope bound to the record path and current prefix digest, or a good-faith record with an S-n lacking evidence, or rejects a genuine record because of content outside the Verification section (S-3).
- R-3: Constitution, skills, specs, prompts, templates and docs drift (e.g. one surface still requires the always-offer, the three-returns rule or commit SHAs) (S-1, S-2, S-4, S-5, S-6).
- R-4: Prompt edits push a root over 8,500 characters or drop a pinned boundary (S-6).

## Deltas

- `RENAMED adaptive-sdd FROM Preserve selected review and implementation authorization` **Single ready decision and autonomous unanswered questions** — Substantial work MUST have a ready plan with task rows. Unless the request or goal already authorizes implementation, root MUST ask one ready question offering Implement, Review plan then implement if OKAY (recommended when named high risks exist) and Stop; explicitly selecting the review option is conditional implementation consent, so its OKAY proceeds without another question, whereas a review run without an answer never authorizes implementation; REJECT is repaired under `Bound gate retries`, and review never replaces final verification. Every orchestrator choice MUST present a meaningful recommendation. When a question gets no answer (empty, unavailable or timed out), root MUST NOT repeat it mechanically: it proceeds with the recommendation for technical, reversible, in-scope choices and records the assumption; it MUST NOT choose human-owned decisions (unsettled intent or scope, destructive or irreversible actions, security, push/PR/merge/release, spending, implementation authorization of substantial work), which stay pending and reported while independent work continues. Cancellation, denial and Stop always prevail, and missing facts or secrets MUST NOT be fabricated.
  - GIVEN a ready plan with a named high risk and no prior implementation authorization; WHEN the ready question returns empty; THEN root may run the read-only plan review, does not implement even after its OKAY, reports the pending authorization and does not repeat the question without new information .
- `MODIFIED adaptive-sdd` **Shape independently acceptable work units** — Root MUST own understanding and acceptance and MAY gather evidence directly or delegate it when worthwhile. Each substantial-record task row MUST name one independently acceptable outcome with the details relevant to it, and each delegated work unit MUST identify its outcome, concrete upstream inputs and produced result, owned writes and relevant interface boundaries, focused checks with pass evidence, and a meaningful return milestone/stop condition. A delegated phase containing separable outcomes MUST be split before dispatch; cohesive tiny edits MUST NOT be fragmented mechanically. Missing context, ownership conflicts or material scope growth MUST return bounded evidence for root reassessment before expansion. Native lifecycle, operator settings and independent verification remain unchanged.
  - GIVEN a planned delegated assignment containing several separately acceptable outcomes; WHEN the root prepares dispatch; THEN it separates the outcomes, records their concrete dependencies, and dispatches only ready conflict-free units with bounded ownership and return conditions .
- `MODIFIED adaptive-sdd` **Closeout requires the validated Oracle envelope** — The `archive` validator stage and archive MUST require the record's Verification section to contain exactly one unchanged Oracle final-verification `thoth-result` envelope that the bundled validator accepts for this record's path and current prefix SHA-256 with verdict PASS; the envelope is the sole authority for verdict and reviewed digest, and every S-n MUST have evidence in at least one Verification row, where a row MAY cover several S-n. A missing, invalid, non-PASS or mismatched envelope MUST fail the archive stage.
  - GIVEN a record whose embedded Oracle envelope says FAIL or binds a different prefix digest; WHEN `archive` stage validation runs; THEN it fails and archive is refused, while a PASS envelope bound to the current digest with one evidence row covering S-1 and S-2 passes .
- `MODIFIED adaptive-sdd` **Commit verified work units** — Root MUST make one local commit per verified substantial task unit; the record MUST NOT require commit SHAs; push, PR and merge MUST require separate authorization.
  - GIVEN a verified task unit; WHEN root accepts it; THEN a local commit exists, the task row is checked without a SHA field, and nothing is pushed .
- `MODIFIED multi-harness-agent-pack` **Bundle the proportional SDD contract** — Canonical skills and generated prompts MUST encode the seven phases explore, resolve, classify, plan, implement, verify, archive, the resume-test classification and the flat `.thoth/changes/<id>.md` record, keeping optional plan review inside the single ready decision (Implement / Review plan, then implement if OKAY / Stop).
  - GIVEN generated plugin skills; WHEN packaging runs; THEN they match canonical skills with the seven-phase vocabulary and the single ready decision .

## Plan

Approach: amend the constitution first (governing source), then change the validator and record template with tests, then align policy text (skills, `sdd.ts`, roots, specialist prompts), then docs and generated artifacts, then delta readiness. Units run sequentially because skills, templates, tests and generated outputs overlap. Test-first for validator and prompt units.

- [x] S-5: Constitution amended to 13.0.0 and validated
  - Owner: root. Writes: `.thoth/constitution.md` only. Check: `node skills/thoth-constitution/scripts/validate.mjs --constitution .thoth/constitution.md --json` passes; §2/§3/§4 wording matches D-1..D-7. Commit locally.
- [x] S-3: Validator and record template accept the new Authorization and Verification forms
  - Owner: thoth-worker. Writes: `skills/thoth-sdd/scripts/validate.mjs` (and helpers it needs), `skills/thoth-sdd/templates/change.md`, `src/harness/sdd-validator.test.ts`, related validator tests; not `archive.mjs` transaction logic. Check: validator tests cover NOT_REQUESTED review, absent selection field, legacy fields tolerated, envelope-only verdict/digest, grouped rows, missing-S-n evidence rejected, FAIL/mismatched envelope rejected; `pnpm vitest run src/harness/sdd-validator.test.ts src/harness/sdd-archive.test.ts` green.
  - The same unit also delivers the S-4 template part: compact task rows, no `Commit:` field.
- [x] S-1: Policy text implements the single ready decision and the autonomy rule
  - Owner: thoth-worker. Writes: `skills/thoth-sdd/SKILL.md`, `skills/thoth-sdd/references/phases/{resolve,plan,verify}.md`, `skills/plan-reviewer/SKILL.md`, `skills/thoth-archive/SKILL.md`, `skills/thoth-constitution/{SKILL.md,templates/constitution.md}`, `src/harness/core/sdd.ts`, `src/agents/prompt-sections.ts`, `src/harness/core/agent-pack.ts`, adapters if needed, and their source tests (`sdd-protocol.test.ts`, source-only assertions in `bundled-skills.test.ts`, `prompt-rendering.test.ts`, adapter tests), `evals/contracts.json`, `evals/pi/live-cases.ts`, the live-grader tests `evals/pi/live-graders.test.ts` and the grader sources they import (e.g. `evals/pi/live-cases.ts`) (update active-flow assertions from the two-question flow to the single ready decision; keep any historical replay explicitly separate), and the live PASS-write detector `evals/pi/record-verdict.ts` with deterministic tests `evals/pi/record-verdict.test.ts` (detect a newly embedded PASS envelope, not only a legacy Verdict line, and check it against prior Oracle delivery). Check: tests assert absence of always-offer/answerless counting/commit-SHA/specialist routine, presence of the single ready question with conditional-consent wording and the autonomy rule on all roots, that an unanswered-fallback review OKAY leaves authorization pending and Stop/cancel prevail; phase 1+2 boundary tests green; roots ≤8,500; source-only suites (`pnpm vitest run src/agents src/harness/core src/harness/adapters evals/contracts.test.ts evals/pi/record-verdict.test.ts evals/pi/live-graders.test.ts` plus the non-parity cases of `src/harness/bundled-skills.test.ts`, excluding the packaged-validator byte-parity case in `src/harness/core/validate-result.test.ts`), typecheck, check:ci pass. Generated-asset parity checks (bundled-skills parity, generate-integration-packages, packaged-validator parity in validate-result.test.ts) are deferred to S-6 after sync; no sync in this unit.
- [x] S-2: Autonomy rule present on every root and in skills (delivered by the S-1 policy unit)
  - Owner: thoth-worker (S-1 unit). Check: per-root assertion that unanswered technical choices proceed with logged assumptions, human-owned decisions stay pending, Stop/cancel prevail.
- [x] S-4: Commit-SHA, archive-validation and specialist-routine text removed from policy surfaces (delivered by the S-1 policy unit)
  - Owner: thoth-worker (S-1 unit). Writes: `skills/thoth-sdd/references/phases/{plan,implement}.md`, `skills/thoth-archive/SKILL.md`, `src/agents/prompt-sections.ts` specialist section. Check: template and references carry no `Commit:` SHA requirement; thoth-archive has no standalone `--through archive` step; specialist prompts lack the routine; bundled-skills and prompt tests green.
- [x] S-6: Docs and generated artifacts synced
  - Owner: thoth-worker. Writes: README.md, docs/** that describe the rituals (e.g. `docs/sdd-pipeline.md`, `docs/quick-reference.md`, `docs/codex-install.md`, `docs/agent/{index,sdd-and-skills}.md`, `docs/skills-and-mcps.md`), `plugin/**` and `pi/**` via `pnpm run integration:sync` only. Check: generated-asset parity tests (`src/harness/bundled-skills.test.ts` full, `src/harness/generate-integration-packages.test.ts`, `src/harness/core/validate-result.test.ts` full) after sync, full `pnpm vitest run src/agents src/harness evals`, build, `rg` scan for "answerless|DEFAULT_REVIEW_AFTER_3|always offer|Commit: " on shipping surfaces (excluding tests and the validator's legacy-tolerance code) returns only intended legacy-tolerance mentions.
- [x] S-7: Delta readiness
  - Owner: root. Writes: this record only. Check: plan-stage validation (exact-title preflight), spec digests equal Source entries, delta wording compared with implemented text and logged.

## Authorization

Accepted values: Plan review: `OKAY` or `NOT_REQUESTED`; Implementation:
`AUTHORIZED`. Put notes on separate lines below the fields.

**Plan review**: OKAY
**Implementation**: AUTHORIZED
Plan review round 3 OKAY (task subtask_thoth-oracle_1797022316325_2d715ea6, recordSha256 14293ead…999b) under the pre-amendment flow (explicit review selection); implementation authorized by the user ("Implementar (Recomendado)"); push/PR require separate approval.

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
  "conclusion": "PASS. Both round-3 findings are resolved under amended S-3/R-2 and D-8. Content in the Log no longer suppresses genuine Verification rows, and markup-only fields no longer satisfy coverage. Envelope binding remains intact.",
  "evidence": [
    {
      "id": "coverage",
      "kind": "runtime",
      "locator": "skills/thoth-sdd/scripts/validate.mjs:709–790,999–1028 and packaged copy",
      "claim": "Both validators accepted real grouped rows after a quoted literal comment opener or an unclosed fence in the Log. They rejected tag-only and entity-only evidence, wrapped placeholders, and rows found only inside comments or preformatted blocks. HTML-wrapped genuine evidence and inline-code pipes still passed.",
      "basis": "observed",
      "uncertainty": "Temporary fixtures outside the repository; adversarial Markdown was outside scope."
    },
    {
      "id": "binding",
      "kind": "runtime",
      "locator": "skills/thoth-sdd/scripts/validate.mjs:1009–1020",
      "claim": "Both validators rejected missing envelopes, wrong record paths, stale prefix digests, and missing S-n coverage.",
      "basis": "observed",
      "uncertainty": ""
    },
    {
      "id": "freeze",
      "kind": "check",
      "locator": "79f889b6545b440652d9f6aa9b8394c95c5dd0da",
      "claim": "Verify-stage validation and all 401 independently rerun focused tests passed. The validator copies were byte-identical, the independently computed record-prefix digest matched the dispatch, and the worktree stayed clean.",
      "basis": "observed",
      "uncertainty": "Full suite and live evaluations were not rerun."
    }
  ],
  "verification": [
    {
      "check": "Amended S-3/R-2: Verification isolation and concrete structural coverage",
      "method": "Replay both round-3 counterexamples and positive controls against both validators",
      "outcome": "pass",
      "evidenceIds": ["coverage"],
      "reason": "The valid record now passes and markup-only evidence fails."
    },
    {
      "check": "Envelope binding, package parity, and focused regressions",
      "method": "Run negative binding fixtures, compare validator bytes, hash the record prefix, and run focused Vitest suites",
      "outcome": "pass",
      "evidenceIds": ["binding", "freeze"],
      "reason": "No regression found in the assigned repair diff."
    }
  ],
  "risks": [],
  "openQuestions": [],
  "nextAction": "Root → validate and embed PASS → archive",
  "review": {
    "kind": "final-verification",
    "verdict": "PASS",
    "reviewedRecord": ".thoth/changes/sdd-process-unhobbling.md",
    "reviewedRecordSha256": "020d10d965bd20083855a021949f4c36f68dbd83d5bc155359abbf60363aa11f"
  }
}
```

Final verification: fresh Oracle subtask_thoth-oracle_1797025954876_e90065c7; rounds 1–3 FAIL repaired (5b15e76c, ec5f85bf, ab5f791b), round 4 same-gate PASS after the user-scoped R-2/S-3 amendment (D-8).

- S-1, S-2: PASS | prompt-rendering, adapter, sdd-protocol and bundled-skills tests plus Pi live-grader traces | ede16297 + 5b15e76c; single ready decision with conditional consent, unanswered-fallback OKAY stays pending, autonomy rule on all five roots; Oracle R-1 pass
- S-3: PASS | sdd-validator and sdd-archive suites with grouped, placeholder, markup-only, hidden-row and stale-digest fixtures | ea651209 + 5b15e76c + ec5f85bf + ab5f791b; Oracle round 4 R-2 pass
- S-4: PASS | bundled-skills and prompt tests; rg scan of shipping surfaces | ede16297 + 5b15e76c; no commit-SHA field, no archive pre-run, no specialist routine
- S-5: PASS | thoth-constitution validator | c29d7a0c; constitution 13.0.0 valid with Sync Impact Report
- S-6: PASS | full src/agents, src/harness and evals suites with parity, build, root size caps | ca897384; 1,273 tests then 1,280 after repair; roots at or under 8,500 characters
- S-7: PASS | plan-stage exact-title preflight and digest comparison | Source digests unchanged; deltas applied by thoth-archive
- Source: .thoth/specs/adaptive-sdd/spec.md | sha256:9e473e0a33d8045649e2e531c96fd80baa4b884ac7fe666c1276d0cc921aa13a
- Source: .thoth/specs/multi-harness-agent-pack/spec.md | sha256:87e232acc42cf112906fca6f5c386c1344cfeb7e2e6ff2b0d9ad1e391ad23a8f

Set Archive to `READY` after recording the final PASS and evidence for every S-n.

**Archive**: READY
