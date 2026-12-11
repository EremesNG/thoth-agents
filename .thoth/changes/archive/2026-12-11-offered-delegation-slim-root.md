# Change: offered-delegation-slim-root

**Classification**: substantial
**Scope**: cross-cutting
**Uncertainty**: medium
**Risk**: high

## Log

Verbatim request:

> Anthropic acaba de lanzar esto y merece la pena que lo analicemos, con el objetivo de mejorar nuestro proyecto
>  https://claude.dev/blog/unhobbling-agent-harnesses/

Follow-up (verbatim): "Si me agrada, podemos probar así. Entiendo que openai también tiene algo relacionado https://learn.chatgpt.com/docs/agent-configuration/subagents"

Follow-up (verbatim): "Bien, si vamos por tu recomendacion"

- Explore: two read-only Explorer audits mapped the article's anti-patterns (mandatory delegation, fixed process guidance, verification rituals, hidden resource signals, boosters) onto prompt sources, SDD skills and the Pi runtime. Highest-cost match: delegation mandated by default (`src/harness/core/agent-pack.ts:252-269`, "specialists execute by default", Explorer-before-read, two fragments/~200 lines budget, single literal-edit exception). Rendered roots measure OpenCode 14,346 / Codex 15,608 (hook payload 15,531) / Claude 14,974 / Pi 17,356 characters. Memory: `prompts/unhobbling-audit`.
- Explore: OpenAI Codex docs state Codex spawns subagents only when asked directly or when AGENTS.md/skill instructions request it; subagents suit read-heavy parallel work and context isolation, return summaries, and need care for parallel writes.
- Explore (planning context): one shared root composition (`createOrchestratorPromptSections` → `renderRolePrompt`, `src/agents/prompt-sections.ts`; `renderConfiguredRolePrompt` for Pi/Codex/Claude; adapters add native guidance). Old policy also lives in `skills/thoth-sdd/SKILL.md:49-65,93-99`, `references/phases/explore.md:3-5`, `verify.md:74-78`, `src/harness/core/sdd.ts:193-196,261,330,386,399`, README/docs/`docs/agent/**`, `docs/agent/routing-cases.json`, `evals/contracts.json` (`gate-contrast-fail-owner-routing`), generated `plugin/**` (synced by `integration:sync`, parity test `src/harness/generate-integration-packages.test.ts`). Tests pinning it: `src/agents/prompt-rendering.test.ts` (ownership, refill, size caps :1401, inline snapshots :1418/:1464), `src/harness/core/agent-pack.test.ts`, `agent-routing.test.ts`, `src/agents/index.test.ts`, adapter tests, `sdd-protocol.test.ts`, `bundled-skills.test.ts`, `evals/contracts.test.ts`.
- Resolve: user chose offered delegation with criteria, root target ≤8,500 characters per harness (~50%), validation by contract/size tests plus later manual cost comparison (optional `pnpm run eval:pi`), root may repair after final FAIL with fresh Oracle re-verification, and no constitution amendment in this change (one amendment deferred to the follow-up phase that removes SDD rituals).
- Classify: substantial — cross-harness policy, three canonical specs, generated artifacts; named high risks below.
- Plan review round 1 (EXPLICIT_REVIEW): REJECT, record sha256 107b66ed…062ba. Repairs: S-6 became a pre-PASS delta-readiness row with application as archive postcondition; routing-cases.json moved into the S-1 unit with its coupled test and the S-5 scan limited to shipping surfaces; the direct-work branch of `Expose routable role contracts` and S-1 now keep mandatory fresh Oracle final verification for root-written substantial work, with the unavailable branch limited to prohibited/unavailable review.
- Plan review round 2: REJECT, record sha256 3ea2e34f…5dc6 (routing repair accepted). Repairs: S-6 check is now runnable before completion (plan-stage exact-title preflight, digest comparison, wording comparison) with a committed record update; S-1 acceptance, the `Root delegates when worthwhile` delta and the S-1 unit check now require a fresh Oracle for the first final judgment and an independent ledger-scoped retry after root repairs (same-Oracle continuation allowed).
- Plan review round 3: REJECT, record sha256 76a2a0f5…c5ef3 (S-6 accepted). Remaining finding: the `Expose routable role contracts` delta still says direct work obtains verification "from a fresh Oracle" without the same-gate retry qualification. Three consecutive REJECTs: escalated to the user, who chose to fix the phrase and run a fourth round. Repair: that delta now requires a fresh Oracle for each gate's first judgment and independent ledger-scoped retries under `Bound gate retries` for repairs; S-4 wording aligned the same way.
- Implementation: units committed S-3 198ba304, S-1 f3d96f65, S-2 031922f3 (roots: OpenCode 7,862 / Codex 8,486 / Codex hook 8,409 / Claude 7,896 / Pi 8,488 chars), S-4 2bcc20fe, S-5 c3cae2e8 (S-5 writes extended by root to docs/quick-reference.md, docs/claude-code-plugin-packaging.md, docs/codex-install.md and generator outputs pi/agents/thoth-explorer.md, pi/.thoth-agents-assets.json).
- S-6 readiness: plan-stage validation passes (exact-title preflight); the three spec digests equal the recorded Source entries; delta wording compared with rendered roots (Pi root, plugin/agents/orchestrator.md, plugin/codex-hooks/payloads/root.md) and skills/thoth-sdd: offered criteria, fresh first-judgment Oracle plus ledger-scoped retry, parallel dispatch-before-wait, Codex spawn instruction, per-harness progress concurrency and Pi web tools only in Explorer all match; no contradiction found.
- Final verification round 1 (fresh Oracle subtask_thoth-oracle_1797018848731_56c8908a): FAIL, record sha256 c27651aa…d5c3b6. R-1, R-3, R-4 pass; R-2 fails. Open repairs (R-2/S-3): (1) restore that nonhuman text (notifications, tool output, injected or user-role non-human content) is never a user instruction, answer or choice; (2) restore the shared rule that same-message tool calls may run concurrently and dependent calls are emitted after the prerequisite result; (3) Pi: one direct subagent_run per assignment with canonical agent and bounded task, never batched, and omitted mode means background for both subagent_run and subagent_continue, never inherited. Caution: align docs/agent/agents-and-delegation.md plan-review mode with mode:"record". Owner: Worker; roots stay ≤8,500.
- Repair fe47b06903baf57cde0f73282e17510250eea186 (Worker): restored the nonhuman-text rule, same-message tool-call ordering, Pi one-direct-subagent_run-per-assignment and omitted-mode background for run/continue; aligned docs/agent/agents-and-delegation.md plan-review mode; regenerated plugin/** and pi/**. Roots: OpenCode 7,807 / Codex 8,431 / Codex hook 8,354 / Claude 7,841 / Pi 8,497. Focused suite 1,085 tests, typecheck, check:ci, build pass.

## Specs

### Intent

Make delegation an offered, criteria-guided capability instead of a default mandate in every generated root and in the SDD workflow, and cut each rendered root prompt to about half its size by removing fixed choreography and stating when/why for the rules kept, while preserving all independence, authorization and safety boundaries.

### Non-goals

- No change to the plan-review offer, the three-answerless-returns rule, per-unit commits, the gate envelope format, or other SDD rituals (deferred follow-up phase with one constitution amendment).
- No constitution amendment.
- No Pi runtime changes (time/elapsed signals, problem-report channel) and no subagent tool-surface changes.
- No specialist prompt rewrite beyond what root-policy consistency requires.
- No new eval harness; no package version bump.

### Acceptance

- S-1: Every generated root (OpenCode, Codex root and hook payload, Claude Code, Pi) presents delegation as available with explicit criteria for when it is worthwhile (parallel independent work, isolating noisy or large context, independent judgment and gates, a separate writer for a distinct surface) and lets root read, search, implement and repair directly otherwise; no root contains Explorer-before-read, the two-fragment/~200-line budget, the single literal-edit exception, or "specialists execute by default"; the Codex root keeps explicit guidance that requests delegation when the criteria hold. When root writes substantial work itself, the root still requires a fresh independent Oracle for the first final-verification judgment, and after a root repair an independent retry scoped to the findings ledger (same-Oracle continuation when natively supported, otherwise a fresh Oracle); only a user prohibition on delegation/review or an unavailable Oracle leads to reporting independent review as unavailable without claiming PASS or archive. Selected plan review stays optional; substantial final verification stays mandatory.
- S-2: Each rendered root measures ≤8,500 characters (OpenCode, Codex root, Codex hook payload, Claude Code, Pi), enforced by an updated size test.
- S-3: Every root still states, with a brief reason where useful: fresh independent Oracle for each gate's first judgment and final verification, no self-approval, gate-verdict validation before acting, the three-round gate limit, one writer per mutable surface, delegation depth ≤1, human approval for push/PR/merge, memory identity/recall/save rules, native lifecycle (terminal results only, no polling), and the reply-language rule; tests assert these.
- S-4: The SDD skill, phase references and `sdd.ts` contract match the offered policy: explore has no Explorer-first rule, implementation owner is chosen by worthwhile-delegation criteria, root may repair after final FAIL with independent ledger-scoped re-verification under `Bound gate retries` and no self-approval; SDD tests and `evals/contracts.json` reflect this.
- S-5: README, docs, `docs/agent/**` and `docs/agent/routing-cases.json` describe the offered policy; generated `plugin/**` artifacts are re-synced and the integration parity test passes.
- S-6: Before final verification, the declared deltas match the implemented policy wording and preflight against unchanged canonical baselines (`agent-delegation`, `multi-harness-agent-pack`, `adaptive-sdd`); thoth-archive applies them after PASS as an archive postcondition, not as a pre-verdict task.

## Decisions

- D-1: Delegation posture = offered with criteria (user choice). Oracle gates remain mandatory because they are the independent final check, not delegation for its own sake.
- D-2: Root size target ≤8,500 characters per rendered root, including Pi and the Codex hook payload (user choice).
- D-3: Validation = contract and size tests; cost comparison done manually afterwards, optionally with `THOTH_EVAL_MODEL=... pnpm run eval:pi` before/after (user choice).
- D-4: Root may repair after final FAIL under the same criteria; a fresh/same-gate Oracle re-verifies and the writer never approves its own work (user choice).
- D-5: Constitution §3 "designer owns… / worker owns…" is read as the boundary for delegated assignments, not exclusive writer eligibility; no amendment now. One amendment is deferred to the SDD-rituals phase (user accepted recommendation).
- D-6: Kept rules are phrased with when/why and without blanket boosters; harness-native facts (tool names, delivery semantics) stay where needed for correctness.

## Risks

- R-1: Relaxing delegation lets root skip or weaken independent verification, self-approve, or bypass gate-verdict validation (S-1, S-3, S-4).
- R-2: Slimming to ≤8,500 characters silently drops a safety, authorization, memory-identity or native-lifecycle boundary on some harness (S-2, S-3).
- R-3: Codex stops delegating useful parallel or independent work because its instructions no longer request delegation (S-1).
- R-4: Generated plugin artifacts, bundled skill copies or docs drift from the new source policy (S-4, S-5).

## Deltas

- `RENAMED agent-delegation FROM Root coordinates and specialists execute by default` **Root delegates when worthwhile** — Shipped root instructions on every harness MUST present specialist delegation as available rather than mandatory, MUST state when it is worthwhile (parallel independent work, isolating noisy or large context, independent judgment and gates, a separate writer for a distinct surface), MUST let root read, search, implement and repair directly otherwise, and MUST keep a fresh independent Oracle for each gate's first judgment, including mandatory substantial final verification even when root wrote the change, with repairs re-verified by an independent ledger-scoped retry under `Bound gate retries`; selected plan review remains optional.
  - GIVEN a root prompt rendered for any supported harness; WHEN root locates and implements a substantial change itself without dispatching Explorer or Worker; THEN the prompt still requires a fresh independent Oracle final verification before PASS or archive .
- `MODIFIED agent-delegation` **Planning authorship stays with root on every harness** — Shipped root instructions on every harness MUST present change-record authorship and plan-review repair as root work, MUST present specialists during planning only as context sources within their role scope, and write-capable specialist instructions MUST exclude `.thoth/changes/` records from assignable surfaces.
  - GIVEN a root prompt rendered for any supported harness and a plan review that returned REJECT; WHEN root needs the record corrected; THEN the prompt directs root to edit the record itself and Worker or Designer instructions refuse `.thoth/changes/` writes .
- `MODIFIED multi-harness-agent-pack` **Use adaptive-root delegation** — When root chooses to delegate independent ready units in parallel, it MUST give each a fresh bounded native assignment, dispatch the units admitted by current native capacity before the first blocking wait or result collection, accept only terminal native evidence for fan-in, and fall back truthfully to sequential execution when native concurrency is unavailable or unproven.
  - GIVEN independent ready units that fit current native capacity and that root chose to delegate; WHEN implementation begins; THEN root issues all their native dispatches before the first wait, status or result call .
- `MODIFIED multi-harness-agent-pack` **Expose routable role contracts** — Every root MUST present the specialist roster with positive and negative triggers and when delegation to each is worthwhile: `explorer` for read-heavy or external discovery whose raw output would crowd root context or can run in parallel; `designer` for user-facing presentation and creative work; `worker` for bounded engineering with one checkable outcome; a fresh read-only `oracle` for gates and for material architecture, security, persistent diagnosis or contradictory-evidence judgment. Roots MUST NOT require dispatch when direct work is cheaper and no independent judgment is needed. When the user requests direct work, root performs the authorized scope itself, preserves operator-selected model and effort, and still obtains required independent verification: a fresh Oracle for each gate's first judgment, with repairs re-verified by an independent ledger-scoped retry under `Bound gate retries`; only when the user prohibits delegation or independent review, or no Oracle is available, does root report independent review as unavailable without claiming independent PASS or archive. For a delegated assignment, when native attention fires, an agreed milestone is missed, or two consecutive attempts make no progress, root inspects and steers, narrows or safely stops it, with native notifications authoritative and no polling or custom scheduler.
  - GIVEN a request needing a library's current API facts and a known one-file fix; WHEN the root shapes work; THEN it may delegate the external research to `explorer`, may apply the fix itself, and no `librarian` role is offered .
- `REMOVED multi-harness-agent-pack` **Bound direct root consultation** — Superseded by offered delegation; roots no longer carry an Explorer-first rule, a two-fragment/~200-line budget, or the literal-edit exception.
- `MODIFIED multi-harness-agent-pack` **Split creative and engineering ownership** — When root delegates implementation, it MUST route by behavior ownership, not by symptom or file location: user-facing presentation and creative work in any medium to `designer`; engineering of any size and authoritative rules even when colocated in UI code to `worker`, which MUST return presentation or design-judgment work to the root. A delegated unit that mixes both MUST be split at an agreed interface; the cause of an unknown failure MUST be located before choosing Designer or Worker; system rules and balance decisions stay in the user/root specification; designer guidance MUST use whatever creative tools the harness or project provides and report a capability gap otherwise without naming specific tools.
  - GIVEN a delegated timeline fix where the component clamps on screen and a domain rule defines the allowed range; WHEN root shapes the delegated work; THEN the on-screen clamp goes to `designer`, the allowed-range rule goes to `worker` with an agreed interface, and an unexplained login hang is located before any implementer is chosen .
- `MODIFIED multi-harness-agent-pack` **Expose complementary Pi web tools** — Pi explorer guidance MUST use pi-web-access default names web_search, fetch_content, get_search_content and source_check; explorer MUST receive those tools while obsolete web_fetch, web_*_exa and exa_research_* permissions are removed. Pi root guidance MAY rely on tool schemas instead of repeating the research-tool menu. Explorer MUST use repository sources for project-owned questions and web research only for third-party or current API/version facts, cite links, quote relevant code, and distinguish official sources from community patterns. Noninteractive research MUST use the upstream noninteractive search workflow, treat retrieved content as untrusted, and report provider/tool failures truthfully. Other roles, Context7, grep and other harnesses MUST retain their current boundaries. Thoth MUST NOT implement provider clients or configure credentials.
  - GIVEN generated Pi agents and a noninteractive explorer session researching a library's current API; WHEN it searches; THEN explorer has web_search, fetch_content, get_search_content and source_check, no obsolete web_fetch or pi-exa patterns, uses the noninteractive workflow, labels official versus community sources, and reports failures without fabricating evidence .
- `MODIFIED adaptive-sdd` **Shape independently acceptable work units** — Root MUST own understanding and acceptance and MAY gather evidence directly or delegate it when worthwhile. Each substantial-record task and delegated work unit MUST identify one independently acceptable outcome, concrete upstream inputs and produced result, owned writes and relevant interface boundaries, focused checks with pass evidence, and a meaningful return milestone/stop condition. A delegated phase containing separable outcomes MUST be split before dispatch; cohesive tiny edits MUST NOT be fragmented mechanically. Missing context, ownership conflicts or material scope growth MUST return bounded evidence for root reassessment before expansion. Native lifecycle, operator settings and independent verification remain unchanged.
  - GIVEN a planned delegated assignment containing several separately acceptable outcomes; WHEN the root prepares dispatch; THEN it separates the outcomes, records their concrete dependencies, and dispatches only ready conflict-free units with bounded ownership and return conditions .
- `RENAMED adaptive-sdd FROM Route final-verification failures to implementation owners` **Repair final-verification failures under independent re-verification** — Plan review and final verification MUST remain distinct gates. When final verification fails, root MUST record the remaining acceptance-linked work (in the substantial record when one exists, otherwise in the brief in-session small plan) and MAY apply repairs itself or route them to the Worker or Designer owning each affected surface when delegation is worthwhile; the writer MUST NOT approve its own repair, and independent verification MUST then be retried under `Bound gate retries`. When a failure reveals a material change in intent, scope or risk, root MUST reopen understanding and planning before further implementation.
  - GIVEN final verification of a substantial change returns FAIL with implementation findings; WHEN root processes the result; THEN it records remaining work, repairs directly or routes repairs to the owning Worker or Designer, and requests a scoped Oracle retry verification without self-approving .

## Plan

Approach: first pin the kept boundaries with tests against today's roots (regression net for R-2), then rewrite the shared root policy to offered delegation, then slim each root to the size target, then SDD contract consistency, then docs and generated artifacts. Root policy is specified by D-1..D-6 and S-1..S-3: keep boundaries with brief reasons, replace the ownership block, consultation budget and literal-edit exception with a short "delegate when worthwhile" criteria list, compress dispatch/refill to the parallel fan-out rule, drop todo micro-rules beyond native concurrency, drop the Pi research-tool menu from root, avoid blanket boosters. Each unit is test-first: update the pinning tests to the new contract (expect failure), then change source. Units run sequentially because tests and generated outputs overlap.

- [x] S-3: Boundary-preservation tests pin the kept rules on every root
  - Outcome: one test table asserts, for OpenCode, Codex root and hook payload, Claude Code and Pi roots, the presence of each S-3 boundary concept (fresh independent Oracle for gates/final verification, no self-approval, gate-verdict validation, three-round gate limit, one writer per surface, depth ≤1, push/PR/merge approval, memory identity rules, terminal-results/no-polling lifecycle, reply-language rule) using short stable phrases; it passes against the current roots
  - Known entrypoints: src/agents/prompt-rendering.test.ts; root render entrypoints used by its "keeps generated roots compact" test (~:1401)
  - SKILLS: tdd C:\Users\EremesNG\.pi\agent\skills\tdd\SKILL.md
  - Inputs: this record's S-3 and D-6
  - Dependencies: none
  - Output: new boundary test block; list of the anchor phrases chosen per boundary
  - Owner: thoth-worker
  - Writes: src/agents/prompt-rendering.test.ts only
  - Interface boundaries: no source changes
  - Focused check and PASS evidence: `pnpm vitest run src/agents/prompt-rendering.test.ts` passes with the new block
  - Return milestone: boundary tests green on current roots
  - Stop / reassessment: a boundary absent from some root today (report, do not add source)
  - Commit: 198ba304fb35fa4a801cebeb34e869e9ac621e4c
- [x] S-1: Shared root policy rewritten to offered delegation with criteria across all four harnesses
  - Outcome: all generated roots render the offered delegation policy of S-1 while the S-3 boundary tests stay green
  - Known entrypoints: docs/agent/routing-cases.json with its consumer src/harness/core/agent-routing.test.ts (coupled fixture, owned here); src/harness/core/agent-pack.ts; src/agents/prompt-sections.ts; src/agents/prompt-dialects.ts; src/agents/configured-role-prompt.ts; src/agents/orchestrator.ts; src/harness/adapters/{pi,codex,claude-code,opencode}.ts; tests src/agents/prompt-rendering.test.ts, src/harness/core/agent-pack.test.ts, src/harness/core/agent-routing.test.ts (or its actual path), src/agents/index.test.ts, src/harness/adapters/*.test.ts
  - SKILLS: tdd C:\Users\EremesNG\.pi\agent\skills\tdd\SKILL.md; simplify C:\Users\EremesNG\.pi\agent\skills\simplify\SKILL.md
  - Inputs: this record's Specs, Decisions, Deltas; accepted audit anchors in Log; accepted S-3 boundary tests
  - Dependencies: S-3 unit accepted
  - Output: source + test changes; measured per-harness root character counts
  - Owner: thoth-worker
  - Writes: the entrypoint source and test files above, including docs/agent/routing-cases.json; snapshots/hashes inside those tests
  - Interface boundaries: specialist prompts unchanged except where shared sections force it (report any); Oracle gate prompts and envelope contract unchanged; skills/, plugin/ and docs other than routing-cases.json not touched
  - Focused check and PASS evidence: `pnpm vitest run src/agents src/harness/core src/harness/adapters` passes; tests assert absence of the old phrases, presence of the criteria list and Codex delegation-request guidance, that root-written substantial work still requires a fresh independent Oracle for the first final-verification judgment and that a root repair is re-verified by an independent ledger-scoped retry (same-Oracle continuation allowed), and that the unavailable-review branch applies only when the user prohibits delegation/review or no Oracle is available; S-3 tests unchanged and green; `pnpm run typecheck` and `pnpm run check:ci` pass
  - Return milestone: tests green with measured sizes reported
  - Stop / reassessment: a required change to specialist prompts, skills, docs or plugin output
  - Commit: f3d96f65c690ceeefca4c16c56649cdfdf3d16ad
- [x] S-2: Every root slimmed to ≤8,500 characters with an enforcing size test
  - Outcome: fixed choreography removed (dispatch/refill detail beyond the parallel fan-out rule, todo micro-rules beyond native concurrency, Pi research-tool menu, duplicated adapter text, blanket boosters), kept rules phrased with when/why; size test caps OpenCode, Codex root, Codex hook payload, Claude Code and Pi at 8,500
  - Known entrypoints: same source files as the S-1 unit; src/agents/prompt-rendering.test.ts size and snapshot tests (~:1401, :1418, :1464, :1486)
  - SKILLS: tdd C:\Users\EremesNG\.pi\agent\skills\tdd\SKILL.md; simplify C:\Users\EremesNG\.pi\agent\skills\simplify\SKILL.md
  - Inputs: accepted S-1 and S-3 outputs
  - Dependencies: S-1 unit accepted
  - Output: slimmer source, updated caps and snapshots, before/after character counts per root
  - Owner: thoth-worker
  - Writes: same files as the S-1 unit
  - Interface boundaries: S-3 boundary tests unchanged and green; specialist prompts unchanged unless a shared section forces it (report)
  - Focused check and PASS evidence: `pnpm vitest run src/agents src/harness/core src/harness/adapters` passes with caps at 8,500; typecheck and check:ci pass
  - Return milestone: tests green with measured sizes
  - Stop / reassessment: if 8,500 is unreachable on a harness without dropping an S-3 boundary, return the smallest blocker and measurements
  - Commit: 031922f39ac2b6ed27986a9adc15214773ff41f8
- [x] S-4: SDD skill and contract aligned with offered delegation and root repairs
  - Outcome: thoth-sdd skill, phase references and sdd.ts contract text match D-1/D-4; SDD tests and evals contracts updated
  - Known entrypoints: skills/thoth-sdd/SKILL.md; skills/thoth-sdd/references/phases/{explore,implement,verify}.md; src/harness/core/sdd.ts; src/harness/core/sdd-protocol.test.ts; src/harness/bundled-skills.test.ts; evals/contracts.json; evals/contracts.test.ts
  - SKILLS: tdd C:\Users\EremesNG\.pi\agent\skills\tdd\SKILL.md; simplify C:\Users\EremesNG\.pi\agent\skills\simplify\SKILL.md
  - Inputs: accepted S-1 and S-2 unit outputs and their wording for criteria
  - Dependencies: S-1 and S-2 units accepted
  - Output: skill/contract/test changes
  - Owner: thoth-worker
  - Writes: the entrypoint files above only
  - Interface boundaries: plan-review offer, three-answerless rule, commits, envelope and validator scripts unchanged (non-goals); `.thoth/` untouched
  - Focused check and PASS evidence: `pnpm vitest run src/harness/core/sdd-protocol.test.ts src/harness/bundled-skills.test.ts evals/contracts.test.ts` passes; typecheck and check:ci pass
  - Return milestone: tests green
  - Stop / reassessment: a required change to a non-goal surface or the constitution
  - Commit: 2bcc20fe4747ea4033703fe678d9319206b810ea
- [x] S-5: Docs, routing cases and generated plugin artifacts synced
  - Outcome: README, docs and routing cases describe the offered policy; `pnpm run integration:sync` output committed and parity test passes
  - Known entrypoints: README.md; docs/claude-code-install.md; docs/sdd-pipeline.md; docs/agent/agents-and-delegation.md; docs/agent/sdd-and-skills.md; docs/agent/memory-governance.md; plugin/** via `pnpm run integration:sync`; src/harness/generate-integration-packages.test.ts
  - SKILLS: none
  - Inputs: accepted S-1, S-2 and S-4 outputs
  - Dependencies: S-1, S-2 and S-4 units accepted
  - Output: doc edits and regenerated artifacts
  - Owner: thoth-worker
  - Writes: the doc files above, docs/quick-reference.md, docs/claude-code-plugin-packaging.md, docs/codex-install.md (stale choreography found during S-5; same intent), and plugin/** plus pi/agents/thoth-explorer.md and pi/.thoth-agents-assets.json (generated by integration:sync only); routing-cases.json belongs to the S-1 unit
  - Interface boundaries: no source policy changes; generated files only via the sync script
  - Focused check and PASS evidence: `pnpm vitest run src/harness/generate-integration-packages.test.ts` plus any routing-cases consumer test pass; `rg -n "specialists execute by default|~200 code lines|two fragments" README.md docs plugin src skills --glob '!*.test.ts' --glob '!*.test.tsx'` (shipping surfaces only; negative test literals excluded) returns no matches; check:ci passes; `pnpm run build` passes
  - Return milestone: parity and docs checks green
  - Stop / reassessment: a doc claim requiring a policy decision not in this record
  - Commit: c3cae2e893581391fab13189055a3867b80595ee
- [x] S-6: Delta readiness confirmed before final verification
  - Outcome: root confirms each declared delta matches the implemented wording (and amends Deltas if implementation refined it, rerunning plan validation), and the three canonical baselines still match the recorded Source digests; application itself is the post-PASS archive postcondition via thoth-archive
  - Known entrypoints: this record's Deltas; .thoth/specs/{agent-delegation,multi-harness-agent-pack,adaptive-sdd}/spec.md
  - SKILLS: thoth-sdd C:\DEV\Proyectos\Webstorm\thoth-agents\skills\thoth-sdd\SKILL.md
  - Inputs: accepted S-1 through S-5 outputs
  - Dependencies: S-1, S-2, S-3, S-4 and S-5 units accepted
  - Output: confirmed or amended Deltas section; digest comparison result
  - Owner: root
  - Writes: this record only
  - Interface boundaries: no .thoth/specs writes before PASS
  - Focused check and PASS evidence: `validate.mjs --through plan --json` passes (exact-title delta preflight against baselines); `sha256sum` of the three spec files equals the recorded Source digests; each delta statement compared against the rendered root/skill wording with no contradiction noted in Log; `--through verify` is then run as the next gate, not as this unit's check
  - Return milestone: readiness checks green and the record update committed
  - Stop / reassessment: baseline digest mismatch or a delta needing a new human decision
  - Commit: 1743445db77a2c50f8492ab4313e66472880ce1e

## Authorization

Accepted values: Plan review: `OKAY | SKIPPED`; Plan review selection:
`EXPLICIT_REVIEW | EXPLICIT_SKIP | DEFAULT_REVIEW_AFTER_3`; Implementation:
`AUTHORIZED`. Put notes on separate lines below the fields, never on field lines.

**Plan review**: OKAY
**Plan review selection**: EXPLICIT_REVIEW
Round 4 OKAY (same-gate retry, task subtask_thoth-oracle_1797015758304_0f024552), recordSha256 65616883216a40fd8c1be1824a474a55fdfd1302c029ec98068f135a896391f9.
**Implementation**: AUTHORIZED
User selected "Implementar (Recomendado)" after round-4 OKAY; push/PR require separate approval.

## Verification

Accepted values: Reviewer: `oracle`; Independent from implementer: `Yes`;
Verdict: `PASS`; Reviewed record SHA-256: 64 lowercase hex characters hashing
exact UTF-8 bytes before the case-sensitive `## Authorization` heading. Use
exactly one SHA field line; put notes on separate lines below the fields.

**Reviewer**: oracle
**Independent from implementer**: Yes
**Verdict**: PASS
**Reviewed record SHA-256**: 14c6ab3994aff2cbec993438efed63afb38be3db09a16e04012d3dbe074e15ac
Round 1 FAIL (R-2) repaired in fe47b069; round 2 same-gate PASS (task subtask_thoth-oracle_1797018848731_56c8908a), thoth-gate-verdict valid, recordDigest match.

**Oracle envelope**:

```thoth-result
{
  "schemaVersion": 1,
  "role": "oracle",
  "status": "complete",
  "conclusion": "PASS on round 2. All three prior R-2 findings and the documentation caution are resolved. No blocking regression found in the repair diff.",
  "evidence": [
    {
      "id": "E1",
      "kind": "rendered prompts",
      "locator": "src/agents/prompt-sections.ts:150–154,200–204,218–239; all five shipped roots",
      "claim": "Every root explicitly rejects nonhuman text as user authorization, even in the user role, and requires dependent tool calls to be emitted in a later message. Native question tools and gate-verdict checks still render correctly. Root lengths: OpenCode 7807, Codex 8431, Codex hook 8354, Claude 7841, Pi 8497.",
      "basis": "observed",
      "uncertainty": "Static render verification; no live model behavior tested."
    },
    {
      "id": "E2",
      "kind": "Pi prompt and documentation",
      "locator": "src/agents/prompt-dialects.ts:316–320; docs/agent/agents-and-delegation.md:70–75",
      "claim": "Pi requires one direct, unbatched launch per fresh assignment. Run and continuation default to background without inheriting mode; blocking task mode requires an explicit request to wait. The guide now requires plan-review mode:\"record\".",
      "basis": "observed",
      "uncertainty": "No live Pi session exercised."
    },
    {
      "id": "E3",
      "kind": "executed checks",
      "locator": "git diff f9ea2136..922a9dd5; focused Vitest suite; typecheck; SDD verify validator",
      "claim": "371 tests passed across 9 files, including generated integration parity. Typecheck, diff check and verify-stage validation passed. Independently hashing the exact record-prefix bytes produced the digest below.",
      "basis": "observed",
      "uncertainty": "The full suite and build were not rerun in this retry."
    }
  ],
  "verification": [
    {
      "check": "Prior R-2 findings and documentation caution",
      "method": "Compare the repair diff and assert the restored rules in the rendered roots and guide",
      "outcome": "pass",
      "evidenceIds": ["E1", "E2"],
      "reason": "All findings are resolved and all roots remain within 8500 characters."
    },
    {
      "check": "Repair-diff regressions and record binding",
      "method": "Run focused tests, integration parity, typecheck and verify validation; hash the record prefix independently",
      "outcome": "pass",
      "evidenceIds": ["E1", "E3"],
      "reason": "Gate safeguards remain in the rendered prompts, generated artifacts match, and the record digest agrees."
    }
  ],
  "risks": [],
  "openQuestions": [],
  "nextAction": "root → archive-stage validation",
  "review": {
    "kind": "final-verification",
    "verdict": "PASS",
    "reviewedRecord": ".thoth/changes/offered-delegation-slim-root.md",
    "reviewedRecordSha256": "14c6ab3994aff2cbec993438efed63afb38be3db09a16e04012d3dbe074e15ac"
  }
}
```

After PASS, root pastes the Oracle's unchanged final-verification envelope here.

- S-1: PASS | offered-delegation assertions in src/agents/prompt-rendering.test.ts, adapter and agent-routing tests; legacy-phrase rg scan on shipping surfaces | f3d96f65 + fe47b069; focused suite 1,085 tests green; Oracle R-1/R-3 pass
- S-2: PASS | size caps 8,500 in prompt-rendering.test.ts (roots + Codex hook) | OpenCode 7,807 / Codex 8,431 / Codex hook 8,354 / Claude 7,841 / Pi 8,497 chars
- S-3: PASS | boundary block from 198ba304 unchanged and green on all five roots, plus restored injected-input/tool-ordering/Pi-dispatch assertions | Oracle round 2 R-2 pass
- S-4: PASS | sdd-protocol.test.ts, bundled-skills.test.ts, evals/contracts.test.ts | 2bcc20fe; contract evals 29/29; parity green after sync
- S-5: PASS | generate-integration-packages.test.ts parity, build, rg scan | c3cae2e8 + fe47b069; build and parity pass; no legacy phrases on shipping surfaces
- S-6: PASS | validate.mjs --through plan exact-title preflight; Source digests unchanged | 1743445d; deltas applied by thoth-archive at archive
- Source: .thoth/specs/agent-delegation/spec.md | sha256:252c78b9952c74c5c4547bc7178d3c666d6ea6ab5dde6d8498d1d08a021db872
- Source: .thoth/specs/multi-harness-agent-pack/spec.md | sha256:e0b34a4b4a67d3d44f2946b0a2bd28121830deb6933a785518934a36e32cf958
- Source: .thoth/specs/adaptive-sdd/spec.md | sha256:8d7a9351706b54dadb7a6d0935fd4f71756db74239ab7889aa4f0ee08705c554

Set Archive to `READY` after recording the final PASS and evidence for every S-n.

**Archive**: READY
