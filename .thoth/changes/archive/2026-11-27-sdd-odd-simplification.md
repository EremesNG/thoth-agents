# Change: sdd-odd-simplification

**Classification**: substantial
**Scope**: cross-cutting
**Uncertainty**: medium
**Risk**: high

## Log

"A mi me interesa mucho el simplificar las fases, lograr algo como `Explorar → Resolver incertidumbre → Clasificar → plan → Implementar tarea a tarea → verificar → archivar` También cambiar el artefacto a .thoth/changes/<id>.md Así como los 3 puntos que pusiste que podriamos adoptar. Sobre verificación final, me interesa adoptar algo más como ODD, en vez de que Oracle revise todo, solo se centre en los cambios de alto riesgo nombrados. La final en nuestro caso seguiría siendo oracle nuevo obligatorio como hasta ahora, pero especializarla en los cambios de alto riesgo nombrados como te comenté. La revisión del plan me gusta como la tenemos, se ofrece por lo que es opcional [...] pero también podriamos especializarla o que esté mas centrada, ya que me ha tocado que un plan o incluso la verificación final, se han hecho más de 10 verificaciones y sigue dando FAIL o REJECT [...] Lo del registro ligado por hash al veredicto y las specs que perduran las quiero mantener."

- Record converted in place on 2026-11-27 from the legacy nested format (`.thoth/changes/sdd-odd-simplification/sdd-odd-simplification.md`, sections Exploration/Intent/Non-goals/Acceptance/Clarifications/Decisions/Durable deltas/Plan/Tasks) to this flat format; AC-n renumbered as S-n with identical numbering and meaning; plan-review provenance preserved below.
- Reference: gentle-shell `main@c9b59eab57a56224c76b99e1caa9bb94cb113dc8` ODD (Organic Driven Development): Authorize → Explore → Resolve uncertainty → Classify → Track → Implement task by task → Close; resume-test classification ("resumable from the original request and `git diff` alone"); one `odd/tasks/<feature>.md` with numbered Specs, Tasks with commit/evidence and a Log starting with the verbatim request; independent verify only for named high-risk changes; work-unit commits and chained PRs.
- Current core phases (`src/harness/core/sdd.ts:9–24`): explore, specify, clarify, plan, checklist, tasks, plan-review, implement, verify, converge, archive. Validator stages (`skills/thoth-sdd/scripts/validate.mjs:24–34`): explore, specify, clarify, plan, tasks, checklist, ready, verify, closeout. Phase references: nine files under `skills/thoth-sdd/references/phases/`.
- Record path `.thoth/changes/<id>/<id>.md` is encoded in `sdd.ts` (`recordRoot`/`recordPath`), `validate.mjs` (directory-derived identity, auxiliary-artifact checks, archived envelope path at `:762`), `skills/thoth-archive/scripts/archive.mjs:136–349` (directory rename transaction), skills, constitution and its template, specs, docs, prompts and evals. 162 archived directories exist (151 `<id>.md`, 10 legacy `work.yaml`).
- Gate loop evidence: archived `2026-11-26-claude-bridge-fallback-batch-gate` had 22 final rounds; `2026-11-21-agy-compaction-rotation` 13; `2026-11-21-agy-upstream-safety-sync` 10 plan rounds. Drivers: each round is an unscoped fresh judgment; final verification has no blocker cap; `validate-result.mjs` does not require findings to cite an AC or risk; root-owned bookkeeping rows can fail `verify`/`closeout`.
- Generated packaging copies canonical skills into `plugin/skills/**` (25 tracked files) via `src/harness/generate-integration-packages.ts`.
- Memory constraint: per-change process tooling (scripts, sidecars, evidence generators) is forbidden absolutely.

## Specs

### Intent

Simplify SDD to seven named phases with a flat single record, adopt ODD's resume-test classification, verbatim Log with numbered specs, and work-unit commits, and focus Oracle gates on named high-risk changes with bounded retries, while keeping the hash-bound final verdict, mandatory fresh first final Oracle and durable `.thoth/specs`.

### Non-goals

- Migrating, rewriting or re-validating the 162 historical archive directories.
- Removing optional Oracle plan review, the review/implementation choices, or the three-return default rules.
- Automating push, PR creation or merge; introducing an ODD CLI, scheduler, sidecar or per-change tooling.
- Changing memory-provider boundaries, role set or harness count.
- Auto-incrementing package versions.

### Acceptance

- S-1: Core phases are exactly `explore, resolve, classify, plan, implement, verify, archive` (plan review stays an optional gate inside plan; `ready` is the plan's end checkpoint, not a phase); validator stages are exactly `explore | plan | verify | archive`; skills, prompts, docs and evals use only this vocabulary (historical records excepted); phase references collapse to explore, resolve, plan, implement, verify.
- S-2: The active record is `.thoth/changes/<id>.md` and archive moves it to `.thoth/changes/archive/YYYY-MM-DD-<id>.md`; resolver, safety (unsafe IDs, symlinked ancestors, collisions, rollback) and the record-bound envelope path use the flat layout; legacy archived directories remain readable and are not rewritten.
- S-3: The template has exactly the sections Log, Specs, Decisions, Risks, Deltas, Plan, Authorization, Verification (after the header); Log starts with the verbatim request; Specs use numbered `S-n` outcomes (intent, non-goals, acceptance); Risks list `R-n` named high-risk changes each citing S-n; Plan task rows cite S-n and record a commit or evidence; the record digest still covers bytes before `## Authorization`; Closeout is absorbed into Verification.
- S-4: Classification uses the resume test: small when resumable from the original request and `git diff` alone with contained risk; otherwise substantial; any high named risk forces substantial; file count never classifies.
- S-5: For substantial work, root makes one local commit per verified task unit and records its SHA in the task row; push, PR and merge require separate explicit authorization.
- S-6: For substantial work, final verification remains mandatory with a fresh Oracle for the first judgment, but judges only the record's R-n risks plus regressions in what they touch; other S-n close with focused-check evidence; every blocking finding cites an R-n or S-n, at most three per round, uncited issues are nonblocking cautions; `validate-result.mjs` rejects a FAIL/REJECT envelope whose blocking findings lack a citation or exceed three. Small work keeps focused root verification and the optional recordless Oracle mode, where citations are not required.
- S-7: Plan-review and final-verification retries are scoped to the prior findings ledger plus regressions introduced by the repair diff; a retry MAY continue the same Oracle when the harness supports native continuation, otherwise a fresh Oracle receives the ledger; after three consecutive REJECT or FAIL rounds on one gate, work stops and root escalates to the user with options (amend S-n/R-n, split, accept risk, continue).
- S-8: Root-owned bookkeeping (final-verification evidence, archive readiness) lives only in the Verification section after `## Authorization`, is validated only at the `archive` stage and never causes an Oracle FAIL; Plan task rows carry no post-PASS bookkeeping; `verify` checks only implementation-relevant structure; a test proves verify → PASS → Verification bookkeeping → archive succeeds without rehashing.
- S-9: Canonical skills, generated plugin copies, prompts for all four harnesses, constitution and its template, specs, docs and evals are consistent; `pnpm run check:ci`, `pnpm run typecheck`, `pnpm run build`, packaging parity and focused tests pass.

## Decisions

- Round budget: 3 consecutive REJECT/FAIL per gate, then escalate (user, 2026-11-27).
- Oracle reuse: user opened reusing the Oracle when the harness permits; interpreted as retry rounds only (AC-7); the first judgment of each gate stays fresh.
- Commits: automatic local commit per verified task unit (user).
- Named risks: root proposes R-n in the plan, hash-bound, plan review may challenge them (user).
- Keep record digest boundary at `## Authorization` and durable delta/spec archive mechanics.
- Legacy archives: read-only history; validator keeps accepting their nested layout and original envelope paths.
- This change's own record uses the current nested format only through plan review and implementation. After all implementation units are accepted and before final verification, root converts this same record in place to the new flat format at `.thoth/changes/sdd-odd-simplification.md` (sections Log/Specs/Decisions/Risks/Deltas/Plan/Authorization/Verification), preserving the verbatim request, acceptance as S-n, R-n risks, task rows with commits/evidence, authorization fields with plan-review provenance and source hashes, then removes the nested directory; final verification, hashing and archive use the new tools on the flat record.
- The constitution amendment to the flat path and seven phases is applied by root in the same cutover step as the record conversion, so the flat record never goes live under nested-only governance.
- Plan-review REJECT round 3 (fresh Oracle, digest c6ccdf31d4bab2496e9b6b65badfacc91ee0450b56e11991f90fa878d7e40a2a): round-2 blockers resolved; one remaining blocker: durable scenario and envelope task did not exempt recordless FAIL citations; repaired in this record.
- Plan-review REJECT round 2 (fresh Oracle, digest 78c0486224fe9777c5b513cba086d8eabbe1762a27f5db94da6e927fc6012386): blockers on cutover/constitution ordering and post-PASS bookkeeping placement, unscoped R-n mandate affecting small work, and ownership of src/harness/core/result-contract.ts and stale bundled-skills assertions; repaired in this record.
- Plan-review REJECT round 1 (fresh Oracle, digest a6b6832fcccc302bf967d7e65eda216baaa5f4e130b6b31c40e1d6f86cc08acf): blockers on record cutover, undeclared conflicting canonical requirements, and unowned generated/test writes; repaired in this record.
- Constitution amendment goes through the installed `thoth-constitution` skill by root; the user's request is the explicit amendment authorization.
- Oracle independence is preserved: Oracle never implements; continuation applies only to the same gate's retry.

## Risks

- R-1: record digest/envelope binding with the flat path; archived nested envelopes must still validate. (S-2, S-3, S-6)
- R-2: archive transaction safety on flat files (collision, symlink ancestors, rollback). (S-2)
- R-3: gate-verdict validation of citations/blocker cap and retry/continuation policy across four harness dialects without weakening independence. (S-6, S-7)
- R-4: generated plugin copies and prompts drifting from canonical sources. (S-9)

## Deltas

- `MODIFIED adaptive-sdd` **Understand proportionally before classification** — Every change MUST explore, resolve uncertainty, then classify; resolving uncertainty covers intended outcome, non-goals, observable acceptance and material human-owned decisions without forcing a document, specialist or interview.
  - GIVEN a request with an unresolved material human-owned decision; WHEN root resolves uncertainty; THEN classification and implementation stay blocked until it is settled .
- `MODIFIED adaptive-sdd` **Classify by coordination, uncertainty, and risk** — Work MUST be small only when resumable from the original request and `git diff` alone with contained risk; otherwise substantial; any high named risk MUST force substantial; file count MUST NOT classify.
  - GIVEN multi-file work resumable from request and diff with no high risk; WHEN classified; THEN it is small and has no record .
- `MODIFIED adaptive-sdd` **Persist one stable record only for substantial work** — Substantial work MUST use exactly one `.thoth/changes/<id>.md` with Log, Specs, Decisions, Risks, Deltas, Plan, Authorization and Verification; Log MUST start with the verbatim request.
  - GIVEN substantial work; WHEN root creates the record; THEN only `.thoth/changes/<id>.md` exists for that change .
- `MODIFIED adaptive-sdd` **Verify independently and archive declared deltas** — Final verification of substantial work MUST start with a fresh independent Oracle that judges the record's named R-n risks; its blocking findings MUST cite R-n or S-n, at most three per round. Small low-risk work MUST keep focused root verification, and a small change assigned to Oracle MUST keep the recordless mode without citation requirements. Archive MUST move the record to `.thoth/changes/archive/YYYY-MM-DD-<id>.md` and apply only declared deltas.
  - GIVEN a record-bound final-verification FAIL whose blocking finding cites no R-n or S-n; WHEN root validates the envelope; THEN it is rejected as invalid, not recorded as FAIL, while a recordless small-change FAIL with an uncited blocking finding stays valid .
- `ADDED adaptive-sdd` **Bound gate retries** — Gate retries MUST be scoped to the prior findings ledger and repair-diff regressions, MAY continue the same Oracle when natively supported, and MUST stop and escalate to the user after three consecutive REJECT or FAIL rounds on one gate.
  - GIVEN three consecutive final FAILs; WHEN a fourth round would start; THEN root stops and asks the user to amend, split, accept risk or continue .
- `ADDED adaptive-sdd` **Commit verified work units** — Root MUST make one local commit per verified substantial task unit and record its SHA; push, PR and merge MUST require separate authorization.
  - GIVEN a verified task unit; WHEN root accepts it; THEN a local commit exists and the task row cites its SHA, with no push .
- `MODIFIED adaptive-sdd` **Preserve selected review and implementation authorization** — Substantial work MUST have a ready plan with task rows and MUST always offer Oracle plan review (Recommended) or direct implementation. Every orchestrator choice MUST present a meaningful recommendation, repeat the same question after the first and second confirmed answerless native returns without starting dependent work, and select its recommendation on the third. Explicit answers and Stop prevail; counters are per question. Open, unavailable, failed, interrupted or host-prohibited questions MUST NOT count. A higher-priority host limitation MUST be disclosed and MUST NOT be reported as three completed attempts or an explicit decline. Missing facts and secrets MUST NOT be fabricated. Review approval does not authorize implementation; preserve the separate implementation decision and applicable prior explicit authorization. SKIPPED review requires explicit direct-implementation selection with recorded provenance; silence never selects SKIPPED. Same-intent review blockers require correction and a retry under `Bound gate retries`; final independent verification remains mandatory.
  - GIVEN the ready review choice returns empty once or twice; WHEN root processes that return; THEN it repeats the same choice and does not implement dependent work .
- `MODIFIED adaptive-sdd` **Bind final review to judged record content** — The reviewed record digest MUST cover the exact bytes preceding the `## Authorization` heading, a `verify` validator stage MUST check implementation-relevant record structure before final Oracle review, and edits after PASS confined to Authorization or Verification MUST NOT require a new review while any edit before `## Authorization` MUST invalidate the PASS.
  - GIVEN a substantial record with a final Oracle PASS and matching digest; WHEN root edits only Authorization or Verification lines; THEN archive validation remains valid without a new Oracle round, and any byte change before `## Authorization` makes it stale until a fresh independent review records a new digest .
- `MODIFIED adaptive-sdd` **Closeout requires the validated Oracle envelope** — The `archive` validator stage and archive MUST require the record's Verification section to contain exactly one unchanged Oracle final-verification `thoth-result` envelope that the bundled validator accepts for this record's path and prefix SHA-256 with verdict PASS and that agrees with the recorded Verdict and reviewed digest; a missing, invalid, non-PASS or mismatched envelope MUST fail the archive stage.
  - GIVEN a record whose Verdict field says PASS but whose embedded Oracle envelope says FAIL; WHEN `archive` stage validation runs; THEN it fails and archive is refused .
- `MODIFIED adaptive-sdd` **Root authors the change record** — Root MUST be the sole author of the substantial change record through every stage: it creates, edits, validates and corrects it. During planning root MAY obtain context from any specialist within that specialist's role scope but MUST NOT assign a specialist to create, modify or correct SDD files. When a selected plan review returns REJECT, root MUST repair the same record, rerun the affected gates and request a retry review under `Bound gate retries`, until OKAY, a human-owned material blocker, or the three-round escalation stops the round. Implementation writers MUST start only after implementation authorization.
  - GIVEN a selected plan review that returns REJECT with same-intent blockers; WHEN root processes the result; THEN root edits the record itself, reruns the affected gates and requests a scoped retry review, and no Worker or Designer is assigned to change the record .
- `MODIFIED adaptive-sdd` **Route final-verification failures to implementation owners** — Plan review and final verification MUST remain distinct gates. When final verification fails, root MUST record the remaining acceptance-linked work (in the substantial record when one exists, otherwise in the brief in-session small plan) and, unless the user explicitly instructs direct work, MUST route repairs to the Worker or Designer owning each affected surface and MUST NOT repair the implementation itself; independent verification MUST then be retried under `Bound gate retries`. Under an explicit direct-work instruction root MAY apply the repairs but MUST NOT self-approve and MUST report unavailable independent review. When a failure reveals a material change in intent, scope or risk, root MUST reopen understanding and planning before further implementation.
  - GIVEN final verification of a substantial change returns FAIL with implementation findings and no direct-work instruction; WHEN root processes the result; THEN it records remaining work, routes repairs to the owning Worker or Designer and requests a scoped retry verification .
- `MODIFIED multi-harness-agent-pack` **Bounded continuation exception** — The canonical orchestration policy MUST permit resuming or steering an existing subagent only for the exact same bounded assignment and MUST NOT treat completed role instances as a reusable pool, except that the Codex dialect MAY reuse a completed child through `followup_task` for a later unit of the same role only when the objective, SDD phase and mutable surface are unchanged (or the work is read-only) and no independent judgment is required, because Codex multi-agent capacity is bounded per session; this exception MUST NOT override `Fresh delegation at work boundaries`, `Status is not reuse` or `Fresh independent judgment`. The first Oracle judgment of each gate MUST remain fresh; only a retry of the same gate MAY continue that Oracle as defined by `Fresh independent judgment`. Other harnesses' rendered lifecycle instructions remain unchanged except for that gate-retry continuation.
  - GIVEN a Codex root whose completed Explorer child mapped one area during the explore phase of the current objective; WHEN the root needs another read-only Explorer question in that same phase; THEN it MAY send it with `followup_task` to that child, while a new phase, a different mutable surface or a first Oracle gate judgment uses a newly spawned child .
- `MODIFIED multi-harness-agent-pack` **Native lifecycle translation** — Pi root guidance MUST use one direct subagent_run with explicit canonical agent and bounded task per fresh assignment; omitted mode MUST run in background for both subagent_run and subagent_continue, task mode MUST occur only when the invocation explicitly passes `mode: "task"`, and agent definitions, subagent configuration and previous attempts MUST NOT select the execution mode. Native status/result/cancel or supported live messaging MUST be used only for a known task ID. Queued delivery, nonterminal state and cancellation requests MUST NOT prove termination or acceptance. New objectives, phases, mutable surfaces and first independent judgments MUST receive fresh assignments; a same-gate Oracle retry MAY use subagent_continue on that Oracle scoped to its findings ledger. Thoth MUST NOT use subagent orchestration APIs or claim instruction-only policy is runtime enforcement. Terminal notifications drive collection without polling; children MUST remain scoped to the parent Pi lifetime. The adopted delegation runtime MUST support Pi `>=1.5.0` through the `1.6.0` development pin with its registry and model-only exposure semantics, restrict child registered tools to the selected permitted implementations, and distinguish queued, extension-handled, rejected, and model-consumed live input. Updating this runtime MUST preserve its responsibility for LLM subagent delegation; non-LLM background task execution remains external.
  - GIVEN an agent definition or configuration that previously requested task mode; WHEN root calls subagent_run or subagent_continue without mode; THEN the child runs in background, and only an explicit `mode: "task"` invocation blocks .
- `MODIFIED multi-harness-agent-pack` **Fresh independent judgment** — The first Oracle plan review and first final verification of a gate MUST use a fresh Oracle; a retry of the same gate MAY continue that Oracle when the harness supports native continuation, scoped to its findings ledger; otherwise a fresh Oracle receives the ledger.
  - GIVEN a harness without native continuation; WHEN a gate is retried; THEN a fresh Oracle receives the prior findings ledger .
- `MODIFIED multi-harness-agent-pack` **Bundle the proportional SDD contract** — Canonical skills and generated prompts MUST encode the seven phases explore, resolve, classify, plan, implement, verify, archive, the resume-test classification and the flat `.thoth/changes/<id>.md` record, keeping optional plan review and separate Implement/Stop choices.
  - GIVEN generated plugin skills; WHEN packaging runs; THEN they match canonical skills with the seven-phase vocabulary .

## Plan

Approach: contract-first. Core (`sdd.ts`) and validators change first under TDD, then skills/templates, prompts, archive, packaging, evals, docs and governance. Old phase IDs and stages are removed, not aliased (no backward compatibility). Validator keeps a legacy reader only for archived nested directories.

Focused verification seams: `src/harness/core/sdd.test.ts`, `sdd-protocol.test.ts`, `src/harness/sdd-validator.test.ts`, `sdd-archive.test.ts`, `src/harness/core/validate-result.test.ts`, `src/agents/prompt-rendering.test.ts`, `src/harness/bundled-skills.test.ts`, `generate-integration-packages.test.ts`, `evals/contracts.test.ts`, `evals/pi/*.test.ts`; then `pnpm run check:ci`, `pnpm run typecheck`, `pnpm run build`.

- [x] S-1: Core phase contract and record path in `sdd.ts`
  - Commit: 76bb34ad (69 focused tests pass; downstream drift: evals/contracts*.ts, provider-boundary.test.ts, prompt-sections.ts owned by later units)
  - Outcome: seven phase IDs, prerequisites/protocols, resume-test classification inputs, flat `recordPath`/archive path
  - Known entrypoints: src/harness/core/sdd.ts, src/harness/core/sdd.test.ts, src/harness/core/sdd-protocol.test.ts, src/harness/core/agent-routing.test.ts
  - SKILLS: tdd C:\Users\EremesNG\.pi\agent\skills\tdd\SKILL.md; simplify C:\Users\EremesNG\.pi\agent\skills\simplify\SKILL.md
  - Inputs: this record's Acceptance and Decisions
  - Dependencies: none
  - Output: updated core module and tests
  - Owner: thoth-worker
  - Writes: src/harness/core/sdd.ts and its tests listed above
  - Interface boundaries: exported phase/path helpers consumed by prompts and adapters
  - Focused check and PASS evidence: vitest on listed tests green; typecheck of touched area
  - Return milestone: tests green with old phase IDs removed
  - Stop / reassessment: consumers outside listed paths break in ways requiring new scope
- [x] S-3: Record validator for flat layout, new sections and stages
  - Commit: dba1c15d (144 tests; stages explore/plan/verify/archive; new SDD-SPEC-COVERAGE, SDD-RISK-CITATION, warning SDD-LEGACY-ACTIVE-PATH)
  - Outcome: `validate.mjs` stages explore/plan/verify/archive, flat path resolver with legacy archived reader, sections Log/Specs/Decisions/Risks/Deltas/Plan/Authorization/Verification, S-n/R-n citation rules, bookkeeping only at archive
  - Known entrypoints: skills/thoth-sdd/scripts/validate.mjs, skills/thoth-sdd/scripts/record-digest.mjs, skills/thoth-sdd/templates/change.md, src/harness/sdd-validator.test.ts
  - SKILLS: tdd C:\Users\EremesNG\.pi\agent\skills\tdd\SKILL.md; simplify C:\Users\EremesNG\.pi\agent\skills\simplify\SKILL.md
  - Inputs: S-2, S-3; core unit output
  - Dependencies: core unit (S-1) accepted
  - Output: validator, template and tests
  - Owner: thoth-worker
  - Writes: files listed in Known entrypoints
  - Interface boundaries: CLI `--change`/`--through`, JSON report, digest boundary at `## Authorization`
  - Focused check and PASS evidence: sdd-validator tests green including legacy archive fixture
  - Return milestone: validator tests green
  - Stop / reassessment: digest or envelope binding needs a contract change beyond R-1
- [x] S-8: Move root-owned bookkeeping checks to the archive stage
  - Commit: 38f6f169 (147 tests; no validator change needed)
  - Outcome: `verify` checks only implementation-relevant structure; task bookkeeping rows, commit fields and archive readiness are checked only at `archive`
  - Known entrypoints: skills/thoth-sdd/scripts/validate.mjs, src/harness/sdd-validator.test.ts
  - SKILLS: tdd C:\Users\EremesNG\.pi\agent\skills\tdd\SKILL.md; simplify C:\Users\EremesNG\.pi\agent\skills\simplify\SKILL.md
  - Inputs: S-8; validator unit output
  - Dependencies: validator unit (S-3) accepted
  - Output: validator stage rules and tests
  - Owner: thoth-worker
  - Writes: validate.mjs, sdd-validator.test.ts
  - Interface boundaries: `--through verify|archive` behavior
  - Focused check and PASS evidence: tests proving missing Verification bookkeeping passes `verify` and fails `archive`, and verify → PASS → Verification-only bookkeeping → archive succeeds with the unchanged digest
  - Return milestone: tests green
  - Stop / reassessment: an Oracle-relevant check would be lost
- [x] S-6: Gate envelope citations and blocker cap
  - Commit: d3368904 (codes BLOCKER_CITATION_REQUIRED, BLOCKER_LIMIT_EXCEEDED; regex `\b(?:[SR]|AC)-[0-9]+\b`; 143 tests pass, plugin byte-parity pending packaging unit)
  - Outcome: `validate-result.mjs`/`result-contract.json` require blocking findings of record-bound gates (plan review and record-bound final verification) to cite S-n or R-n and cap them at three; recordless (`--no-record`) final verification is exempt from citations
  - Known entrypoints: skills/thoth-sdd/scripts/validate-result.mjs, src/harness/core/result-contract.ts (canonical schema) and src/harness/core/result-contract.test.ts, scripts/generate-result-contract.ts (serializes it into skills/thoth-sdd/scripts/result-contract.json), src/harness/core/validate-result.test.ts, src/hooks/oracle-gate-verdict/hook.ts, src/pi-gate-verdict.ts, plugin/thoth-hooks/gate-verdict.mjs
  - SKILLS: tdd C:\Users\EremesNG\.pi\agent\skills\tdd\SKILL.md; simplify C:\Users\EremesNG\.pi\agent\skills\simplify\SKILL.md
  - Inputs: S-6, S-7
  - Dependencies: none
  - Output: result validator, contract and tests
  - Owner: thoth-worker
  - Writes: validate-result.mjs, src/harness/core/result-contract.ts, result-contract.test.ts, scripts/generate-result-contract.ts and its generated result-contract.json, validate-result.test.ts and any existing tests asserting the old envelope rules (hooks only if verdict fields change)
  - Interface boundaries: thoth-gate-verdict line format
  - Focused check and PASS evidence: validate-result tests green, including a test that an uncited blocking finding in a recordless FAIL remains valid and the same finding in a record-bound FAIL is rejected
  - Return milestone: tests green
  - Stop / reassessment: verdict line format must change across hooks
- [x] S-2: Flat archive transaction
  - Commit: 8f35c739 (30 tests incl. rollback, flat/legacy-dir collisions, symlinks; archiveWork accepts recordPath)
  - Outcome: `archive.mjs` moves `.thoth/changes/<id>.md` to `.thoth/changes/archive/YYYY-MM-DD-<id>.md` with collision, symlink and rollback safety
  - Known entrypoints: skills/thoth-archive/scripts/archive.mjs, skills/thoth-archive/SKILL.md, src/harness/sdd-archive.test.ts
  - SKILLS: tdd C:\Users\EremesNG\.pi\agent\skills\tdd\SKILL.md; simplify C:\Users\EremesNG\.pi\agent\skills\simplify\SKILL.md
  - Inputs: validator and bookkeeping unit outputs (`archive` stage)
  - Dependencies: validator (S-3) and bookkeeping (S-8) units accepted
  - Output: archive script, skill text and tests
  - Owner: thoth-worker
  - Writes: files listed in Known entrypoints
  - Interface boundaries: `archiveWork` API and returned paths
  - Focused check and PASS evidence: sdd-archive tests green
  - Return milestone: tests green
  - Stop / reassessment: delta application semantics need change
- [x] S-4: Canonical skill instructions and phase references
  - Commit: 07130f7f (references: explore, resolve, plan, implement, verify; removed specify/clarify/checklist/tasks/converge)
  - Outcome: thoth-sdd SKILL.md and references (explore, resolve, plan, implement, verify) describe seven phases, resume test, Log/S-n/R-n, commits per unit, scoped Oracle, bounded retries, escalation; plan-reviewer scoped to blockers citing S-n/R-n and may challenge R-n; thoth-archive, thoth-init and constitution template use the flat path
  - Known entrypoints: skills/thoth-sdd/SKILL.md, skills/thoth-sdd/references/phases/*, skills/plan-reviewer/SKILL.md, skills/thoth-archive/SKILL.md, skills/thoth-init/SKILL.md, skills/thoth-init/scripts/init.mjs, skills/thoth-constitution/templates/constitution.md
  - SKILLS: none
  - Inputs: S-1, S-3–S-8; validator, bookkeeping, envelope and archive unit interfaces
  - Dependencies: validator (S-3), bookkeeping (S-8), envelope (S-6) and archive (S-2) units accepted
  - Output: updated canonical skills; removed specify/clarify/checklist/tasks/converge references
  - Owner: thoth-worker
  - Writes: skills/** listed above, plus existing tests asserting the removed phases/paths or loading removed references (src/harness/bundled-skills.test.ts canonical-skill assertions, src/harness/sdd-constitution.test.ts)
  - Interface boundaries: validator CLI usage text must match the validator unit; generated-copy parity stays with the packaging unit
  - Focused check and PASS evidence: bundled-skills and sdd-constitution tests green against canonical skills; rg finds no old stage names in skills/
  - Return milestone: canonical skills consistent
  - Stop / reassessment: contradiction with validator behavior
- [x] S-7: Root and Oracle prompts for all harnesses
  - Commit: 014a9ee3 (313 tests; retries: Pi subagent_continue, OpenCode sessionID, Claude SendMessage, Codex followup_task, else fresh+ledger; packaging must restore Codex tracked-payload equality assertion)
  - Outcome: prompt-sections, agent-pack and dialects encode seven phases, resume test, scoped final Oracle on R-n, retry ledger/continuation, 3-round escalation, commit per verified unit
  - Known entrypoints: src/agents/prompt-sections.ts, src/harness/core/agent-pack.ts, src/agents/prompt-dialects.ts, src/agents/prompt-rendering.test.ts, src/agents/index.test.ts, src/agents/prompt-dialects.test.ts, src/harness/adapters/*.test.ts
  - SKILLS: tdd C:\Users\EremesNG\.pi\agent\skills\tdd\SKILL.md; simplify C:\Users\EremesNG\.pi\agent\skills\simplify\SKILL.md
  - Inputs: S-4–S-7; core unit output
  - Dependencies: core unit (S-1) accepted
  - Output: prompts and tests
  - Owner: thoth-worker
  - Writes: files listed in Known entrypoints
  - Interface boundaries: per-harness continuation capability (Pi subagent_continue, OpenCode sessionID, Claude/Codex as supported)
  - Focused check and PASS evidence: prompt and adapter tests green
  - Return milestone: tests green
  - Stop / reassessment: harness lacks a truthful continuation primitive needing a capability-gap decision
- [x] S-5: Work-unit commit guidance
  - Commit: a63073ce (332 tests; root caps unchanged; full policy in implement.md)
  - Outcome: implement reference and root prompts direct one local commit per verified substantial task unit with SHA recorded in the task row; push/PR/merge need separate authorization
  - Known entrypoints: skills/thoth-sdd/references/phases/implement.md, src/agents/prompt-sections.ts, src/agents/prompt-rendering.test.ts
  - SKILLS: tdd C:\Users\EremesNG\.pi\agent\skills\tdd\SKILL.md
  - Inputs: S-5; skills and prompts units outputs
  - Dependencies: skills unit (S-4) and prompts unit (S-7) accepted
  - Output: guidance text and prompt test
  - Owner: thoth-worker
  - Writes: implement.md, prompt-sections.ts, prompt-rendering.test.ts
  - Interface boundaries: commit authority stays root-owned mechanical work
  - Focused check and PASS evidence: prompt-rendering test asserting commit guidance green
  - Return milestone: test green
  - Stop / reassessment: conflict with existing git/commit policy
- [x] S-9: Generated packaging and evals
  - Commit: 1d1630f7 (build, typecheck exit 0; 921 tests in src/harness + evals; strict plugin/Pi/Codex parity restored)
  - Outcome: regenerated plugin copies and host prompts; evals, graders and fixtures (including closeout fixture moved to flat record) updated
  - Known entrypoints: src/harness/generate-integration-packages.ts, plugin/**, evals/contracts*.ts, evals/contracts.json, evals/pi/**
  - SKILLS: none
  - Inputs: all preceding implementation unit outputs
  - Dependencies: core, validator, bookkeeping, envelope, archive, skills, prompts and commit units accepted
  - Output: regenerated artifacts and passing evals
  - Owner: thoth-worker
  - Writes: plugin/**, tracked pi/** generated assets, evals/**, generated-copy parity assertions only in src/harness/bundled-skills.test.ts, src/harness/generate-integration-packages.test.ts, src/harness/provider-boundary.test.ts
  - Interface boundaries: packaging parity tests
  - Focused check and PASS evidence: generate-integration-packages and bundled-skills tests, evals contract tests green; `pnpm run build` green
  - Return milestone: parity green
  - Stop / reassessment: generator change required
- [x] S-9: Documentation
  - Commit: acb80e83 (routing-cases.json unchanged, already valid; stale agent-routing Oracle matcher and provider-boundary nested path handed to packaging unit)
  - Outcome: README, docs/sdd-pipeline.md, quick-reference, skills-and-mcps, codex-install, docs/agent/* and routing-cases.json use the new workflow and path
  - Known entrypoints: README.md, docs/**, docs/agent/**
  - SKILLS: none
  - Inputs: skills and prompts unit outputs
  - Dependencies: skills (S-4) and prompts (S-7) units accepted
  - Output: updated docs
  - Owner: thoth-worker
  - Writes: README.md, docs/**
  - Interface boundaries: routing-cases.json schema
  - Focused check and PASS evidence: rg finds no old phase names/nested path outside history; routing tests green
  - Return milestone: docs consistent
  - Stop / reassessment: none expected
- [x] S-2: Cut over this record and amend the constitution together
  - Commit: 2c3d1e42 (constitution 11.0.0 validator valid; record converted in place, nested directory removed)
  - Outcome: in one root step, `.thoth/constitution.md` amended via thoth-constitution to the flat path and seven phases, and this same record converted in place to `.thoth/changes/sdd-odd-simplification.md` in the new format (post-PASS bookkeeping only in Verification) with the nested directory removed; new `validate.mjs --through verify` passes on it
  - Known entrypoints: .thoth/changes/sdd-odd-simplification/sdd-odd-simplification.md, new skills/thoth-sdd/templates/change.md, .thoth/constitution.md
  - SKILLS: thoth-sdd C:\DEV\Proyectos\Webstorm\thoth-agents\skills\thoth-sdd\SKILL.md; thoth-constitution C:\DEV\Proyectos\Webstorm\thoth-agents\skills\thoth-constitution\SKILL.md
  - Inputs: all implementation unit outputs; Decisions cutover rule
  - Dependencies: packaging and documentation units accepted
  - Output: flat record ready for final verification
  - Owner: root
  - Writes: .thoth/constitution.md, .thoth/changes/sdd-odd-simplification.md (and removal of the nested directory)
  - Interface boundaries: preserved authorization provenance and source hashes
  - Focused check and PASS evidence: new validator `--through verify` valid:true on the flat record
  - Return milestone: validator green
  - Stop / reassessment: new validator cannot represent preserved provenance
- [x] S-9: Local closeout checks
  - Commit: none (read-only checks on HEAD 2c3d1e42: check:ci=0, typecheck=0, build=0 with no generated drift, vitest src/harness src/agents evals 1163/1163 in 54 files)
  - Outcome: full local closeout gate green on the cut-over tree
  - Known entrypoints: package.json scripts
  - SKILLS: none
  - Inputs: all preceding unit outputs
  - Dependencies: packaging, documentation and record cutover units accepted
  - Output: check:ci, typecheck, build results
  - Owner: root
  - Writes: none
  - Interface boundaries: none
  - Focused check and PASS evidence: `pnpm run check:ci`, `pnpm run typecheck`, `pnpm run build` exit 0
  - Return milestone: all checks green
  - Stop / reassessment: unrelated environment failure reported with evidence

- [x] S-6: Final-verification round 1 repair — gate citation and negative-verdict mode (R-3)
  - Outcome: citations accept only S-n/R-n (no AC-n); root and skills apply assignment mode/binding checks to negative verdicts before routing or counting retries
  - Owner: thoth-worker
  - Writes: src/harness/core/result-contract.ts, skills/thoth-sdd/scripts/validate-result.mjs, result-contract.json, tests, src/agents/prompt-sections.ts, skills/thoth-sdd/SKILL.md, skills/thoth-sdd/references/phases/verify.md
  - Focused check and PASS evidence: flat AC-only FAIL rejected; recordless-shaped FAIL on a record-bound assignment rejected/not counted
  - Commit: a1f360eb, e3e2c77b (canonical assertions aligned; plugin regenerated); re-check on e3e2c77b: check:ci=0, typecheck=0, vitest src/harness src/agents evals 1167/1167
- [x] S-2: Final-verification round 1 repair — pin reviewed record bytes through archive commit (R-1, R-2)
  - Outcome: archive pins the validated record byte snapshot through planning and commit and rolls back if the source changes
  - Owner: thoth-worker
  - Writes: skills/thoth-archive/scripts/archive.mjs, src/harness/sdd-archive.test.ts
  - Focused check and PASS evidence: test editing the record after validation aborts archive with rollback
  - Commit: edeae4cd (33 archive tests; plugin regenerated in 2b60d06e)

## Authorization

Accepted values: Plan review: `OKAY | SKIPPED`; Plan review selection:
`EXPLICIT_REVIEW | EXPLICIT_SKIP | DEFAULT_REVIEW_AFTER_3`; Implementation:
`AUTHORIZED`. Put notes on separate lines below the fields, never on field lines.

**Plan review**: OKAY
**Plan review selection**: EXPLICIT_REVIEW

Plan review OKAY in round 4 (verdict valid, recordDigest match, recordSha256 1cc7caccf4b7c184195971b968fbd7867437c8115ffd8f57cfae42c6772de2a9). Rounds 1–3 REJECT with fresh Oracles; after the 3-round escalation the user explicitly chose to reuse the round-3 Oracle scoped to its single finding (task subtask_thoth-oracle_1795834798139_acfc7da6).
**Implementation**: AUTHORIZED

## Verification

Accepted values: Reviewer: `oracle`; Independent from implementer: `Yes`;
Verdict: `PASS`; Reviewed record SHA-256: 64 lowercase hex characters hashing
exact UTF-8 bytes before the case-sensitive `## Authorization` heading. Use
exactly one SHA field line; put notes on separate lines below the fields.

**Reviewer**: oracle
**Independent from implementer**: Yes
**Verdict**: PASS
**Reviewed record SHA-256**: 10c2125a49d1486b65e5eb91b3f1b08685250e914187011579556dd73d0adf8d

Final verification: round 1 FAIL (fresh Oracle subtask_thoth-oracle_1795838230519_45d4181a, digest d5e9ae16…; findings R-3 AC-only citations, R-3 negative-verdict mode, R-1/R-2 archive byte pinning), repaired; round 2 PASS by continuing the same Oracle scoped to the ledger (verdict valid, mode record, recordDigest match).

**Oracle envelope**:

```thoth-result
{
  "schemaVersion": 1,
  "role": "oracle",
  "status": "complete",
  "conclusion": "PASS. All three round-1 findings are resolved; no blocking regressions were found in the repair diff.",
  "evidence": [
    {"id":"e1","kind":"runtime","locator":"skills/thoth-sdd/scripts/validate-result.mjs:309–365","claim":"The CLI rejected AC-only citations, four record-bound blockers, and missing binding. It accepted a properly bound FAIL and preserved the recordless exemption.","basis":"observed","uncertainty":"None."},
    {"id":"e2","kind":"prompt","locator":"src/agents/prompt-sections.ts:268–271","claim":"All four rendered dialects require assignment-mode and binding checks before routing repairs or counting a negative verdict.","basis":"observed","uncertainty":"Live harness sessions were not run."},
    {"id":"e3","kind":"test","locator":"skills/thoth-archive/scripts/archive.mjs:236–374; src/harness/sdd-archive.test.ts:609–669","claim":"Archive installs pinned bytes and checks the captured source. Three injected edit cases preserved the edited active record and rolled back spec writes and the archive entry.","basis":"observed","uncertainty":"Concurrency coverage is limited to the tested cases."},
    {"id":"e4","kind":"check","locator":"HEAD e3e2c77b; .thoth/changes/sdd-odd-simplification.md","claim":"418 focused tests passed, active record verification passed, the independently computed prefix digest matched, and all five changed skill assets matched their plugin copies byte-for-byte.","basis":"observed","uncertainty":"Full suite and live archive were not rerun."}
  ],
  "verification": [
    {"check":"R-3/S-6/S-7 verdict citations and mode","method":"CLI counterexamples and four-dialect prompt tests","outcome":"pass","evidenceIds":["e1","e2"],"reason":"Invalid negatives cannot be counted under the assigned gate rules."},
    {"check":"R-1/R-2 archive binding and rollback; repair parity","method":"Source trace, focused tests, digest and byte comparison","outcome":"pass","evidenceIds":["e3","e4"],"reason":"The archive uses the pinned record, and the tested concurrent edits roll back without losing the active edit."}
  ],
  "risks": [],
  "openQuestions": [],
  "nextAction": "Root → validate the verdict and run the archive-stage gate.",
  "review": {
    "kind": "final-verification",
    "verdict": "PASS",
    "reviewedRecord": ".thoth/changes/sdd-odd-simplification.md",
    "reviewedRecordSha256": "10c2125a49d1486b65e5eb91b3f1b08685250e914187011579556dd73d0adf8d"
  }
}
```

- S-1: PASS | sdd.test/sdd-protocol/agent-routing + docs/skills rg scan | seven phases, four validator stages (76bb34ad, 07130f7f, acb80e83)
- S-2: PASS | sdd-validator + sdd-archive tests; Oracle R-1/R-2 PASS round 2 | flat path, legacy archives readable, pinned-byte archive (dba1c15d, 8f35c739, edeae4cd)
- S-3: PASS | sdd-validator tests; verify stage on this record | Log/Specs/Decisions/Risks/Deltas/Plan/Authorization/Verification template, unchanged digest boundary (dba1c15d)
- S-4: PASS | sdd.test classification cases; prompt-rendering tests | resume-test classification (76bb34ad, 014a9ee3)
- S-5: PASS | prompt-rendering tests across four roots | commit per verified unit guidance; commits recorded in this Plan (a63073ce)
- S-6: PASS | validate-result tests; Oracle R-3 PASS round 2 | S/R-only citations, cap of three, recordless exemption, mode checks on every verdict (d3368904, a1f360eb, e3e2c77b)
- S-7: PASS | prompt and adapter tests; Oracle R-3 PASS | scoped retries, same-gate continuation per harness, three-round escalation (014a9ee3)
- S-8: PASS | sdd-validator no-rehash test | bookkeeping only in Verification, checked at archive (38f6f169)
- S-9: PASS | check:ci 0, typecheck 0, build 0, vitest src/harness src/agents evals 1167/1167 on e3e2c77b; Oracle R-4 PASS | strict plugin/Pi parity (1d1630f7, 2b60d06e)
- Source: .thoth/specs/adaptive-sdd/spec.md | sha256:ff50519eca51bf36b00f0860c480d7ad37dba68e1da58e6a287863089b029fc5
- Source: .thoth/specs/multi-harness-agent-pack/spec.md | sha256:c33219a09e6eebc1650f691eea318f415f6c5c9280502a31239709695de74835

**Archive**: READY
