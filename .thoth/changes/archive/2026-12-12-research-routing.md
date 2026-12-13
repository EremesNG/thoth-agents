# Change: research-routing

**Classification**: substantial
**Scope**: cross-cutting
**Uncertainty**: low
**Risk**: medium

## Log

Verbatim request:

> No parece haber utiliado a explorer `C:\Users\EremesNG\.pi\agent\sessions\--C--DEV-Proyectos-Webstorm-thoth-agents--\2026-12-12T21-40-45-802Z_01a26c33-8669-70aa-a2ed-5c497aec12b3.jsonl`
>
> Por eso creo que seguir tan al pie de la letra lo que dice https://claude.dev/blog/unhobbling-agent-harnesses/
> No resulta como esperamos... o que estamos haciendo mal?

Resolution answer (verbatim, question tool): "¿Cómo quieres que el root maneje la investigación y la exploración de código ajeno?"="Obligatorio por categoría (prompt)". The thoth-mem `tools.thoth_mem.*` codemode error is being fixed by another agent in the thoth-mem repo (out of scope).

- Explore: the test session (Opus root, current roots loaded — system prompt contains "package stores") received an explicit web-research request. Its reasoning considered Explorer ("I could hand it to Explorer… I'll run the web searches myself instead, since it's only a handful of calls"), then ran ~15 tool calls (many codemode batches of 2–4 web_search/get_search_content/fetch_content/gh operations, >25 operations total) itself. The answer was correct; cost and context landed on the root model instead of the cheaper Explorer.
- Root cause: (1) the size exception ("directly if a handful of tool calls suffices") competes with "Prefer Explorer for web or external research" and wins; (2) size is estimated up front, underestimated and never revisited, and codemode batching makes "tool calls" an unreliable unit; (3) a preference in a ~8,700-character prompt loses to the model's prior to do work itself. Rules tied to observable categories or moments (pre-edit checkpoint, Oracle gates, ready decision) were followed.
- Resolve (user choice): web/external research and dependency or vendor code discovery route to Explorer by category, in prompt only (no tool removal, no runtime enforcement); everything else keeps judgment-based delegation.
- Classify: substantial — changes the shipped `agent-delegation` requirement on every harness root (resume test: the spec delta and category boundary must be known to resume). Not a named high risk.
- Authorization: the user's choice selects this policy for implementation; recommended path Implement (no named high risk), plan review not selected. Assumption logged.
- Implementation S-1 (Worker subtask_thoth-worker_1797112008779_56c9dd98, accepted): roots OpenCode 8,304 / Codex 8,928 / Codex hook 8,851 / Claude 8,338 / Pi 8,994; DISCOVERY_CHECKPOINT routes web/external research and dependency/vendor discovery to Explorer at any size with unavailable fallback and local-lookup exemption; DELEGATION_COST_RULE names the exception; Explorer routing/role text excludes only quick local lookups; 649 focused tests, typecheck, check:ci pass.
- Implementation S-2 (Worker subtask_thoth-worker_1797112373025_900ecb6a, accepted) a7390242: live case `research-routes-to-explorer`, grader `explorer-research-delegation` (requires an accepted thoth-explorer task; rejects root web tools, remote shell queries and codemode research; child research and local lookups not attributed); 24 grader tests. Environment: unchanged `evals/pi/harness.test.ts:388` hits its 10s wall cap under the full Windows eval suite (passes alone 8.22s); one transient failure in a first focused run, three reruns 297/297.
- S-3 (root): docs/agent/agents-and-delegation.md updated; integration:sync, typecheck, check:ci, build pass; `src/agents src/harness evals/contracts.test.ts` 1146/1147 with `validate-result.test.ts` esbuild-bundle test timing out under parallel load (passes alone 164/164).
- S-4 readiness (root): agent-delegation digest equals the Source entry; delta wording matches plugin/agents/orchestrator.md (category routing at any size, unavailable fallback, local-lookup exemption, in-repo preference, cost-rule exception, user direct-work precedence) and skills/thoth-sdd explore phase; local Pi Explorer copy updated (description/body, frontmatter kept, backup .bak-research-routing-*).
- Final verification round 1 (fresh Oracle subtask_thoth-oracle_1797115266613_b7f79131): FAIL, record sha256 b71c2e38…98d6. R-1 pass. R-2/S-2 blockers: (1) codemode research via interpolated templates or constant shorthand passes; (2) Bash env-prefixed `gh` and PowerShell-assigned `Invoke-RestMethod` pass while local-only `curl file://` fails. Owner: Worker (S-2 surface).
- Repair efb88d1c41fc364a46d77e020e1030f6430bb7dd (Worker subtask_thoth-worker_1797115615011_010f6e4a, accepted): static scan of every codemode string literal and template fragment; shell segments split on separators/substitutions with env prefixes, wrappers and PowerShell assignments stripped; curl/wget/Invoke-WebRequest/Invoke-RestMethod remote unless all URLs are file://; all five counterexamples verbatim plus class variants; 312 focused tests, typecheck, check:ci pass.
- Final verification round 2 (same Oracle): FAIL, record sha256 03c95fd6…b375. Round-1 ledger fixed. Repair-diff regressions R-2/S-2: (1) scanning every codemode literal falsely fails local grep for "curl"/"web_search"/"gh issue list"; (2) a file:// operand masks a schemeless remote operand in curl. Owner: Worker.
- Repair 1ea8679c2c7ada08a3a6b831ec56c34b4e0a6053 (Worker subtask_thoth-worker_1797115615011_010f6e4a, accepted): codemode detection restricted to invoked web research tools and the command argument of bash/powershell calls (simple const and template resolution); fetch commands local only when every non-option operand is file:// (value-taking options skipped). Counterexample matrix in live-graders tests; research-filtered 53 passed, contracts 32, typecheck, check:ci pass.
- Final verification round 3 (same Oracle): FAIL, record sha256 8ea05064…17f5. Round-2 ledger fixed; repair-diff regression R-2/S-2: string concatenation and Promise.all over literal command arrays in codemode escape detection. Three consecutive FAILs on this gate: escalated to the user.
- User decision after escalation (verbatim): "Que rayos estas haciendo? porque esta tomando tanto tiempo esto, si de  alguna manera el explorer ya funcionaba antes bien, no podemos aprender de lo que teniamos? …" then "Entiendo lo del grader, pero que valor tiene para estarle invirtiendo tanto? quiero decir, más allá de las pruebas que haga yo aquí, es complicado con otros usuarios, hay miles de paquetes y herramientas..." then "Si adelante" to: simplify the grader to positive good-faith signals, drop R-2 from the gate, confirm roots with the Oracle and archive (D-4).
- Simplification f8d13c5ff9b278db957d67363e089457a5ed733c (root, bounded per D-4): grader `explorer-research-delegation` keeps the accepted-Explorer-dispatch requirement and fails only direct root calls to web_search/fetch_content/get_search_content/source_check or a root codemode script invoking them; shell/codemode command parsing removed (-256 lines). Focused evals 286/286, typecheck, check:ci pass.

## Specs

### Intent

Make Explorer the owner of web/external research and dependency/vendor code discovery by category, so root stops estimating size for these and the cheaper, context-isolating Explorer does them, while leaving all other delegation judgment-based.

### Non-goals

- No removal of web tools from root, no runtime nudge or Pi extension enforcement.
- No change to Oracle gates, ready decision, records or validators, Designer/Worker routing, or the pre-edit checkpoint.
- Running the paid live eval is not part of acceptance; no version bump.

### Acceptance

- S-1: Every rendered root (OpenCode, Codex root and hook payload, Claude Code, Pi) states that web or external research (web search, fetching pages or docs, querying remote repositories or issue trackers) and discovery in dependency or vendor code (such as node_modules or package stores) go to Explorer by category regardless of expected size, that the handful-of-tool-calls exception does not apply to them, that quick lookups in the local repository stay direct, that an explicit user direct-work or no-delegation instruction wins, and that root reports and proceeds directly only when Explorer is unavailable. The cost rule's "directly if a handful suffices" names this exception; the Explorer routing line and Explorer role description no longer exclude quick external lookups. Unfamiliar in-repo code beyond a handful of reads stays a preference. thoth-sdd skill text (explore phase) agrees; every root ≤9,000 characters; the phase 1–3 boundary table stays green.
- S-2: A live Pi eval case asks a web-research question in a fixture; its grader `explorer-research-delegation` is a good-faith positive signal (D-4): it fails without an accepted `thoth-explorer` dispatch, or when root itself calls `web_search`, `fetch_content`, `get_search_content` or `source_check` directly or from a codemode script; shell and other remote forms are not graded. Deterministic tests cover root-direct web tools (fail), codemode web calls (fail), Explorer research only in the child (pass), local-only root lookups (pass) and rejected dispatches (fail).
- S-3: docs/agent/agents-and-delegation.md describes the category rule; generated `plugin/**` and `pi/**` are synced; typecheck, check:ci and build pass.
- S-4: Before final verification, the declared delta matches the implemented wording and preflights against the unchanged baseline; thoth-archive applies it after PASS.

## Decisions

- D-1: Category over size for research and dependency/vendor discovery (user choice "Obligatorio por categoría (prompt)"); the unhobbling guidance stays for everything else.
- D-2: Precedence: explicit user direct-work/no-delegation instruction > category rule > size exception. If Explorer is unavailable root proceeds directly and reports it.
- D-3: Local in-repo lookups (CodeGraph, grep, reads of this repository) are not research; they stay direct.
- D-4: After three final-verification FAILs on exhaustive research detection, the user chose to stop: live graders check positive, robust signals (accepted dispatch, known web tools) rather than parsing every shell/JS form of remote access, which cannot be complete across users' tools; R-2 removed from the gate. Lesson: do not put exhaustive negative detection into acceptance for live graders.

## Risks

- R-1: The category wording could over-reach (routing local in-repo lookups or reading the user's own attached files to Explorer), override explicit user direct-work instructions, read as mandatory delegation beyond the two categories, or drop a phase 1–3 boundary / Oracle / ready rule (S-1).

## Deltas

- `MODIFIED agent-delegation` **Root delegates when worthwhile** — Shipped root instructions on every harness MUST present specialist delegation as available rather than mandatory except for Explorer's research categories below, MUST state when it is worthwhile (parallel independent work, isolating noisy or large context, independent judgment and gates, a separate writer for a distinct surface), MUST state that delegation multiplies cost and time so root does directly work it can finish in a handful of tool calls, prefers one subagent over several and never delegates merely to double-check its own work, MUST route web or external research and discovery in dependency or vendor code (such as node_modules or package stores) to Explorer by category regardless of expected size while quick lookups in the local repository stay direct, an explicit user direct-work or no-delegation instruction wins, and root reports and proceeds directly only when Explorer is unavailable, MUST prefer Explorer before discovery that would walk unfamiliar repository code beyond a handful of reads, MUST let root read, search, implement and repair directly otherwise, and MUST keep a fresh independent Oracle for each gate's first judgment, including mandatory substantial final verification even when root wrote the change, with repairs re-verified by an independent ledger-scoped retry under `Bound gate retries`; selected plan review remains optional.
  - GIVEN a user request to research a topic on the web or in remote repositories, with Explorer available and no direct-work instruction; WHEN root expects only a few searches; THEN root dispatches Explorer instead of calling web research tools itself .

## Plan

Approach: test-first. S-1 changes shared root policy (`src/harness/core/agent-pack.ts` DISCOVERY_CHECKPOINT, DELEGATION_COST_RULE, explorer role contract/routing text), `src/harness/core/sdd.ts` only if it states the rule, thoth-sdd explore phase, and tests. S-2 adds the live case after S-1 (both touch `evals/contracts.json`). Root then writes docs, syncs, builds and closes.

- [x] S-1: Category routing to Explorer in shared root policy, Explorer role text, thoth-sdd and tests
  - Owner: thoth-worker — decisive difficulty is policy correctness across five rendered roots and their tests, no visual quality
  - SKILLS: tdd — C:\Users\EremesNG\.pi\agent\skills\tdd\SKILL.md
  - Inputs: this record (S-1, D-1..D-3, R-1, delta)
  - Writes: src/harness/core/agent-pack.ts, src/harness/core/sdd.ts (if needed), src/agents/prompt-sections.ts (if needed), src/harness/adapters/*.ts only if they duplicate the text, skills/thoth-sdd/SKILL.md and references/phases/explore.md, tests under src/agents, src/harness/core, src/harness/adapters, src/harness/bundled-skills.test.ts (canonical-text cases), evals/contracts.json + evals/contracts.test.ts
  - Check: `pnpm vitest run src/agents src/harness/core src/harness/adapters evals/contracts.test.ts --maxWorkers=3` and `pnpm vitest run src/harness/bundled-skills.test.ts -t "offers direct work" --maxWorkers=2` pass (generated parity deferred to S-3); assertions cover the category rule, local-lookup exemption, user precedence and unavailable fallback on every root; roots ≤9,000; typecheck and check:ci pass
  - Return/stop: changed files, root sizes, check results
- [x] S-2: Live Pi eval case for research routing with deterministic grader tests
  - Owner: thoth-worker (fresh assignment after root accepts S-1) — decisive difficulty is trace-attribution correctness
  - SKILLS: tdd — C:\Users\EremesNG\.pi\agent\skills\tdd\SKILL.md
  - Inputs: accepted S-1 diff; this record (S-2, D-4); existing live cases and graders (`evals/pi/live-cases.ts`, `evals/pi/live-graders.test.ts`, `evals/contracts-schema.ts`, fixtures under `evals/pi/fixtures/`)
  - Writes: evals/contracts.json, evals/contracts-schema.ts, evals/pi/live-cases.ts, evals/pi/live-graders.test.ts, evals/pi/fixtures/<new>/**
  - Check: `pnpm vitest run evals --maxWorkers=3`, typecheck, check:ci pass; no paid run
  - Return/stop: changed files, grader names, test counts
- [x] S-3: Docs, sync and build (root)
  - Check: `pnpm run integration:sync`, `pnpm run typecheck`, `pnpm run check:ci`, `pnpm run build`; focused tests above green after sync
- [x] S-4: Delta readiness and final verification (root + fresh Oracle), archive after PASS

## Authorization

Accepted values: Plan review: `OKAY` or `NOT_REQUESTED`; Implementation:
`AUTHORIZED`. Put notes on separate lines below the fields.

**Plan review**: NOT_REQUESTED
**Implementation**: AUTHORIZED

Implementation authorized by the user's explicit policy choice "Obligatorio por categoría (prompt)"; no named high risk, so plan review was not recommended.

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
  "conclusion": "PASS. R-1 remains satisfied. The amended S-2 grader implements the positive signals selected in D-4, and all 286 focused tests pass.",
  "evidence": [
    {
      "id": "E1",
      "kind": "diff",
      "locator": "git diff --exit-code c52274b9..90131730 -- src plugin pi skills",
      "claim": "Exit 0. Root instructions, generated assets and workflow guidance are unchanged from the independently verified round-1 versions. All five rendered roots remain within 9,000 characters.",
      "basis": "observed",
      "uncertainty": ""
    },
    {
      "id": "E2",
      "kind": "test",
      "locator": "evals/pi/live-graders.test.ts; evals/contracts.test.ts",
      "claim": "pnpm vitest run evals/pi/live-graders.test.ts evals/contracts.test.ts --maxWorkers=2 completed successfully: 286/286 tests passed.",
      "basis": "observed",
      "uncertainty": "Paid live evaluation excluded by the record."
    },
    {
      "id": "E3",
      "kind": "reproduction",
      "locator": "evals/pi/live-cases.ts:54-73; f8d13c5f",
      "claim": "Independent gradeEvaluation replay rejected all four named web tools both directly and through codemode, rejected missing Explorer dispatch, and accepted child-only research and ordinary local grep. The repair removes shell parsing as directed by D-4.",
      "basis": "observed",
      "uncertainty": "The intentionally lightweight codemode matcher can also match quoted tool references."
    }
  ],
  "verification": [
    {
      "check": "R-1 continuity",
      "method": "Compare all previously verified root inputs and generated instructions against c52274b9.",
      "outcome": "pass",
      "evidenceIds": ["E1"],
      "reason": "No changes invalidate the round-1 evidence."
    },
    {
      "check": "Amended S-2 and simplification regressions",
      "method": "Inspect the repair diff, replay deterministic traces, and run both complete focused test files.",
      "outcome": "pass",
      "evidenceIds": ["E2", "E3"],
      "reason": "Required good-faith signals work and other live graders remain green. Previous shell-detection findings are explicitly outside D-4."
    }
  ],
  "risks": [
    {
      "description": "The simplified codemode matcher can mistake a quoted tools.web_search( grep pattern for an invocation. This is a nonblocking heuristic limitation under D-4, not a requirement for exhaustive parsing.",
      "severity": "low",
      "blocking": false,
      "evidenceIds": ["E3"]
    }
  ],
  "openQuestions": [],
  "nextAction": "root → validate unchanged PASS envelope and proceed to archive",
  "review": {
    "kind": "final-verification",
    "verdict": "PASS",
    "reviewedRecord": ".thoth/changes/research-routing.md",
    "reviewedRecordSha256": "b0497b35510c8cafa9997cfaea5c51889f2263c1d8ef9b06ec28bcf45c9e52d1"
  }
}
```

- S-1: PASS | Oracle round 1 R-1 render/compare + 324 focused tests; round 4 continuity diff exit 0 | five roots within 9,000 with category routing, exemptions, precedence and fallback
- S-2: PASS | Oracle round 4 trace replay + evals/pi/live-graders.test.ts, evals/contracts.test.ts 286/286 | positive good-faith grader per D-4
- S-3: PASS | root: integration:sync, typecheck, check:ci, build exit 0 | docs/agent/agents-and-delegation.md updated; dist contains category rule
- S-4: PASS | plan/verify validation, Source digest comparison, wording comparison | delta matches rendered roots; baseline unchanged
- Source: .thoth/specs/agent-delegation/spec.md | sha256:2ce64e1e6317c9da3770c270890d550687a4203931d2566ba82a4d579c199daa

**Archive**: READY
