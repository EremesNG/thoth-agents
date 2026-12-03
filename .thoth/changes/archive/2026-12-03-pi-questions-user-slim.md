# Change: pi-questions-user-slim

**Classification**: substantial
**Scope**: coordinated
**Uncertainty**: medium
**Risk**: medium

## Log

Verbatim request:

> Ok me queda claro, ahora, lo que pasa es que yo tengo un paquete para pi @pi-packages/pi-questions-user\ pero creo que sufre de "bloated", tiene mucha utilidad pero creo que hay cosas inecesarias y otras que se podrian mejorar, principalmente en la presentación UI/UX, en como el agente la consume, me refiero a los tokens que ocupa en descripciones y demás, creo que hay cosas como el lenguaje, que los botones básicos sean en ingles y ya, que el agente no gaste tokens en traducir en cada llamada a la tool los botones genericos y solo se centre en la pregunta y demás de valor...

Exploration (Explorer audit, read-only): tool definition ≈3,444 compact chars (budget test max 3,450); `labels` (46 optional strings) ≈1,530 schema chars plus a 295-char translation guideline. Model-facing result gives question ids and option labels but not values, while root Pi guidance tells the model to read `details.answers[id]`, which the model never sees. Questionnaire UI ≈1,228 of ~2,824 package LOC; geometry, the two preview modes and the transcript render dominate complexity. Consumers: `src/harness/adapters/pi.ts` root guidance, `evals/pi/harness.ts` (imports the real schema), `src/cli/pi-install.ts`, `scripts/build-pi-extensions.mjs`, `docs/agent/harness-packaging.md`, `docs/agent/cli-installation.md`; `pi-core` question-service contract consumed by `pi-askcodex` approvals (previews, `allowCustom:false`).

Exploration (Explorer, OpenCode v2.4.4 `question` tool reference): schema `questions[]: {question, header, options[]: {label, description}, multiple?}`; label is the answer (no separate value); auto-appended "Type your own answer"; "(Recommended)" label convention; model result `User has answered your questions: "Q"="A, B". You can now continue with the user's answers in mind.`, `Unanswered` for missing; hardcoded English controls; header tabs plus a `Submit` review tab with `Header: answer` rows and footer `⇆ tab  enter submit  esc dismiss`; a lone single-choice question submits on selection; no previews.

Resolution (user answers via question tool): remove `labels` (English-only controls); compact description, guidelines and field descriptions; adopt the OpenCode-style schema plus `preview`, with adjustments: modern, very friendly UI that works on narrow (mobile) terminals, and keep the ability to mark several options recommended in a multi-select question; remove `context`; free text ("Type your own answer") replaces the question-level note, but keep per-option notes (comment on an accepted option, or on each option of a multi-select); use the OpenCode result template; unify the two preview modes into one; model the review/final screen on OpenCode's Submit tab.

## Specs

### Intent

Slim `ask_user_question` in `@thoth-agents/pi-questions-user` so the agent spends tokens only on questions, options and their valuable extras, and modernize its TUI into a friendly, narrow-terminal-ready questionnaire modeled on OpenCode's question tool while keeping previews, multiple recommended options and per-option notes.

### Non-goals

- No change to the `pi-core` question-service contract version semantics beyond what the provider needs; AskCodex approval behavior stays as specified.
- No localization of controls, no UI language setting.
- No package version bumps; no changes to unrelated Pi packages.
- No change to Ctrl+] dock/focus behavior or overlay focus requirements.

### Acceptance

- S-1: The model-facing schema is `questions[]: {header, question, options?: [{label, description?, preview?, recommended?}], multiple?}` with no `id`, `value`, `type`, `required`, `title`, `context` or `labels`; several options may be `recommended` in one question; no maximum number of questions or options is declared; for every model `ask_user_question` call the UI offers a "Type your own answer" choice that the model never declares, while question-service requests keep the ability to disable free text per question.
- S-2: The serialized tool definition (name, description, schema, guidelines) contains no translation guidance and its package size budget test enforces a ceiling at most 1,800 chars.
- S-3: The model receives `User has answered your questions: "<question>"="<answer>"[, ...]. You can now continue with the user's answers in mind.`, where multi-select answers and custom text join with `, `, an option note renders as `<label> (note: <text>)`, a missing answer renders `Unanswered`, and dismissal returns a model-facing message stating the user dismissed the questions without any answers.
- S-4: All UI controls, hints and fixed strings are English constants; no agent-supplied UI string exists.
- S-5: The TUI uses one preview layout at every terminal width, stays usable at 40 columns (no clipped focused option, prompt or footer), shows header tabs plus a final `Submit` review tab listing `Header: answer` for multiple questions or a multi-select question, and submits a lone single-choice question on selection.
- S-6: The user can attach a note to any option (selected or, in multi-select, each option) and the note reaches the model per S-3; there is no question-level note editor.
- S-7: Without custom UI the tool falls back to sequential select/input with the same answer semantics; without UI it is not active / returns `no_ui`; the Ctrl+] dock and overlay focus behavior is unchanged.
- S-8: AskCodex approvals through the question service keep their preview, no recommended option, no free text and decline on cancel/abort/non-allow answer.
- S-9: Root Pi guidance (`src/harness/adapters/pi.ts` and any generated Pi assets), `evals/pi/harness.ts`, README, CHANGELOG (Unreleased) and `docs/agent` references describe the new schema and result format; no reference to `details.answers[id]`, `labels`, ids or types remains.

## Decisions

- Keep a structured `recommended?: boolean` per option (not the "(Recommended)" label suffix) so several options can be recommended in multi-select and the UI renders a badge; recommended options are not preselected.
- Label is the answer (OpenCode model); no option `value` or question `id` in the model contract. Internal indices may key state.
- `options` may be empty or omitted: the question is then free-text only.
- Dismissal discards answers; the model gets the dismissal message only.
- Preview single layout is chosen by the Designer within S-5; narrow terminals take priority.
- Split: Worker owns the agent contract, answer model, result, RPC/no-UI paths, question-service provider and consumers; Designer owns `src/ui/**` and `src/render.ts` presentation after the Worker interface is accepted.

## Risks

- R-1: Changing the provider/UI model breaks AskCodex approvals via the shared question service (preview, no free text, decline semantics) (S-8).
- R-2: The UI rewrite regresses Ctrl+] dock, keyboard focus over overlays or editor-slot height behavior (S-5, S-7).
- R-3: Root guidance, generated Pi assets or evals keep describing the old result/schema, so the model misreads answers (S-3, S-9).

## Deltas

- `MODIFIED pi-ecosystem` **Thoth Pi question tool** — The `@thoth-agents/pi-questions-user` package MUST register `ask_user_question` with a schema of questions carrying `header`, `question`, optional `multiple` and options with `label` and optional `description`, `preview` and `recommended` (several allowed per question), with no ids, option values, types, context or UI label fields and no declared maximum on questions or options; for model calls the UI MUST always offer a free-text answer and per-option notes using fixed English controls, while question-service requests MAY disable free text per question; it MUST return to the model `User has answered your questions: "<question>"="<answer>"` entries with multi-select answers joined by `, `, notes as `(note: <text>)`, `Unanswered` for missing answers and a dismissal message without answers; MUST fall back to sequential select/input without custom UI and return `no_ui` without UI; its TUI MUST use one preview layout usable on narrow terminals and show a final Submit review tab before submitting multiple questions or a multi-select question.
  - GIVEN a root session with the TUI; WHEN the model asks two questions, one multi-select with two recommended options and previews, and the user picks options, adds a note and submits from the Submit tab; THEN previews render in the single layout, both recommended options show a badge, and the model receives `"<question>"="<label> (note: <text>), <label>"` entries in the OpenCode template .

## Plan

Approach: test-first. Worker first replaces the agent contract and answer model, keeping the existing UI compiling with minimal mechanical adaptations, then updates consumers. Designer then redesigns the TUI and transcript card on the accepted model. Root commits each verified unit.

- [x] S-1: Agent contract, answer model and model result implemented in pi-questions-user
  - Outcome: new schema/validation/normalization/answers/result/RPC fallback/question-service provider with English constants, labels removed, compact description and guidelines, budget test ≤1,800
  - Known entrypoints: pi-packages/pi-questions-user/src/{schema.ts,validate.ts,answers.ts,index.ts,rpc.ts,question-service.ts}, src/ui/questionnaire.ts (minimal compile adaptations only), test/{tool-budget,validate,answers,index,rpc}.test.ts
  - SKILLS: tdd C:\Users\EremesNG\.agents\skills\tdd\SKILL.md; simplify C:\Users\EremesNG\.agents\skills\simplify\SKILL.md
  - Inputs: Specs S-1..S-4, S-6, S-7, S-8; Decisions; Explorer audit and OpenCode reference in Log
  - Dependencies: none
  - Output: passing package tests; exported internal question/answer interface documented in the return for the Designer
  - Owner: worker
  - Writes: pi-packages/pi-questions-user/src/** except presentation redesign, pi-packages/pi-questions-user/test/**
  - Interface boundaries: pi-core question-service contract; pi-askcodex consumer (S-8, R-1)
  - Focused check and PASS evidence: `pnpm --filter @thoth-agents/pi-questions-user test` and typecheck pass; `pnpm --filter @thoth-agents/pi-askcodex test` passes; budget test measures the full serialized definition (name, description, schema, prompt snippet, guidelines) and asserts ≤1,800; a test proves a model call offers custom text while a question-service request with free text disabled does not
  - Return milestone: contract and tests green with interface summary
  - Stop / reassessment: question-service contract change required, or UI cannot compile without presentation redesign
  - Commit: 5355a016
- [x] S-3: Root guidance, evals, docs and generated Pi assets aligned
  - Outcome: consumers describe the new schema/result; regenerated assets committed
  - Known entrypoints: src/harness/adapters/pi.ts, src/harness/adapters/pi.test.ts, src/pi.ts, src/agents/prompt-sections.ts, evals/pi/harness.ts, evals/pi/catalog-grading.test.ts, evals/pi/live-graders.test.ts, docs/agent/harness-packaging.md, docs/agent/cli-installation.md, pi-packages/pi-questions-user/{README.md,CHANGELOG.md}, pi/ generated assets
  - SKILLS: tdd C:\Users\EremesNG\.agents\skills\tdd\SKILL.md
  - Inputs: accepted S-1 unit
  - Dependencies: S-1 contract unit
  - Output: updated guidance/docs/evals with tests
  - Owner: worker
  - Writes: listed entrypoints, any eval fixtures using the old `ask_user_question` fields, and regenerated pi/ assets
  - Interface boundaries: harness adapter tests and generated-asset drift checks (R-3)
  - Focused check and PASS evidence: pi.test.ts asserts the new model-visible answer format guidance and no `details.answers[id]`; eval fixtures use the new schema; affected adapter/eval tests pass; `rg "details.answers|labels\?|allowCustom" ` shows no stale model-facing references; `pnpm run typecheck` and `pnpm run check:ci` pass
  - Return milestone: consumers aligned and checks green
  - Stop / reassessment: generated assets require unrelated regeneration
  - Commit: 2a160d4d
- [x] S-5: TUI redesigned: single preview layout, Submit review tab, narrow-terminal friendly, option notes UX
  - Outcome: modern friendly questionnaire and transcript card per S-5/S-6 with dock/focus intact
  - Known entrypoints: pi-packages/pi-questions-user/src/ui/**, src/render.ts, test/{ui,render,focus,duplicate}.test.ts
  - SKILLS: tdd C:\Users\EremesNG\.agents\skills\tdd\SKILL.md; simplify C:\Users\EremesNG\.agents\skills\simplify\SKILL.md
  - Inputs: accepted S-1 interface; OpenCode reference in Log; user preference for OpenCode's Submit screen
  - Dependencies: S-1 contract unit
  - Output: redesigned UI with tests at 40/80/120 columns, plus note interaction tests (note on a selected single-choice option and on each multi-select option reaching the model text)
  - Owner: designer
  - Writes: pi-packages/pi-questions-user/src/ui/**, src/render.ts, test/{ui,render,focus,duplicate}.test.ts
  - Interface boundaries: editor-slot height rules, Ctrl+] dock, overlay focus (R-2); question-service preview rendering for AskCodex (R-1)
  - Focused check and PASS evidence: package tests and typecheck pass, including width-40 render tests, focus/dock tests and AskCodex tests
  - Return milestone: UI tests green with rendered samples at 40 and 120 columns
  - Stop / reassessment: answer model change needed
  - Commit: c5161b4c
- [x] S-6: Option notes verified end-to-end through UI and result (read-only root check after S-5 acceptance)
  - Outcome: root confirms the S-5 unit's note tests prove a note on a selected option and on each multi-select option reaches the model text, with no question-level note editor
  - Known entrypoints: pi-packages/pi-questions-user/test/ui.test.ts
  - SKILLS: none
  - Inputs: accepted S-5 unit (which writes the note interaction tests)
  - Dependencies: S-5 UI unit
  - Output: test evidence
  - Owner: root
  - Writes: none
  - Interface boundaries: none
  - Focused check and PASS evidence: named note tests pass in the package run
  - Return milestone: with S-2 checks
  - Stop / reassessment: missing coverage routes to the designer
  - Commit: none (read-only root check)
- [x] S-2: Size budget, S-4 English constants, S-7 fallback and S-8 AskCodex closed by focused checks
  - Outcome: root runs package, AskCodex, typecheck and check:ci; confirms budget and string grep
  - Known entrypoints: pi-packages/pi-questions-user, pi-packages/pi-askcodex
  - SKILLS: none
  - Inputs: accepted S-1, S-3, S-5 units
  - Dependencies: all implementation units
  - Output: check evidence in Verification
  - Owner: root
  - Writes: none
  - Interface boundaries: none
  - Focused check and PASS evidence: all listed commands exit 0
  - Return milestone: before final Oracle
  - Stop / reassessment: any failure routes to owning writer
  - Commit: none (read-only root check)
- [x] S-4: English constants confirmed (covered by S-1 unit tests and root grep)
  - Outcome: no agent-supplied UI string path remains
  - Known entrypoints: pi-packages/pi-questions-user/src
  - SKILLS: none
  - Inputs: accepted S-1 and S-5 units
  - Dependencies: S-5 UI unit
  - Output: grep evidence
  - Owner: root
  - Writes: none
  - Interface boundaries: none
  - Focused check and PASS evidence: `rg "labels" pi-packages/pi-questions-user/src` shows no UI-label plumbing
  - Return milestone: with S-2 checks
  - Stop / reassessment: stale plumbing routes to owner
  - Commit: none (read-only root check)
- [x] S-7: Fallback and dock/focus behavior covered (RPC, no_ui, focus tests green)
  - Outcome: rpc/index/focus tests pass on new model
  - Known entrypoints: pi-packages/pi-questions-user/test/{rpc,index,focus}.test.ts
  - SKILLS: none
  - Inputs: accepted S-1 and S-5 units
  - Dependencies: S-5 UI unit
  - Output: test evidence
  - Owner: root
  - Writes: none
  - Interface boundaries: none
  - Focused check and PASS evidence: named test files pass
  - Return milestone: with S-2 checks
  - Stop / reassessment: failure routes to owner
  - Commit: none (read-only root check)
- [x] S-8: AskCodex approvals verified through the new provider
  - Outcome: pi-askcodex tests green
  - Known entrypoints: pi-packages/pi-askcodex/tests/{ask-tool,approvals}.test.ts
  - SKILLS: none
  - Inputs: accepted S-1 and S-5 units
  - Dependencies: S-5 UI unit
  - Output: test evidence
  - Owner: root
  - Writes: none
  - Interface boundaries: none
  - Focused check and PASS evidence: pi-askcodex tests pass and the S-1 provider test shows free text absent when a service request disables it
  - Return milestone: with S-2 checks
  - Stop / reassessment: failure routes to owner
  - Commit: none (read-only root check)
- [x] S-9: Consumer references verified (covered by S-3 consumers unit)
  - Outcome: no stale references remain
  - Known entrypoints: src/, evals/, docs/agent/, pi/
  - SKILLS: none
  - Inputs: accepted consumers unit
  - Dependencies: consumers unit
  - Output: grep evidence
  - Owner: root
  - Writes: none
  - Interface boundaries: none
  - Focused check and PASS evidence: grep for `details.answers`, `ask_user_question` field names shows only new contract
  - Return milestone: with S-2 checks
  - Stop / reassessment: stale references route to owner
  - Commit: none (read-only root check)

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
**Reviewed record SHA-256**: c6d08fd9d01ece3b458a5eddf7ef577966ddcd32f79532b23de42f30c35c6388

**Oracle envelope**:

```thoth-result
{
  "schemaVersion": 1,
  "role": "oracle",
  "status": "complete",
  "conclusion": "PASS at 2a160d4d. AskCodex approvals remain fail-closed, dock focus and height behavior are preserved, and the reviewed Pi consumers use the model-visible answer text.",
  "evidence": [
    {
      "id": "E1",
      "kind": "source",
      "locator": "pi-packages/pi-questions-user/src/question-service.ts:21-88; pi-packages/pi-askcodex/src/ask-tool.ts:489-532",
      "claim": "The approval request supplies previews, no recommendation, and allowCustom:false. The provider maps selections to the original offered values. Cancellation and abort cannot authorize; only unavailable permits fallback.",
      "basis": "observed",
      "uncertainty": ""
    },
    {
      "id": "E2",
      "kind": "source-and-tests",
      "locator": "pi-packages/pi-questions-user/src/ui/questionnaire.ts:350-445; test/focus.test.ts:67,272 and test/ui.test.ts:1219,1453 in that package",
      "claim": "Collapsed rendering uses one row; expanded rendering retains the adaptive cap and caches height by terminal dimensions. Tests exercise Ctrl+] takeover from history, next-key routing, height bounds and shared approval preview scrolling.",
      "basis": "observed",
      "uncertainty": "No manual terminal session."
    },
    {
      "id": "E3",
      "kind": "diff-and-search",
      "locator": "src/harness/adapters/pi.ts:49; evals/pi/harness.ts:555-596; docs/agent/harness-packaging.md:124; 86205ae2..2a160d4d",
      "claim": "Root guidance and docs describe question/answer pairs; the eval uses the production schema, validation and result builder. Independent search found no details.answers reference in src, evals, docs, pi or the question package.",
      "basis": "observed",
      "uncertainty": ""
    },
    {
      "id": "E4",
      "kind": "supplied-checks",
      "locator": "Root final-verification dispatch for 2a160d4d",
      "claim": "Question package: 222 passed; AskCodex: 319 passed, 4 skipped; Pi adapter: 28 passed. Integration sync produced no diff and integration verification passed 13 checks.",
      "basis": "observed",
      "uncertainty": "Reported results reused, not independently rerun."
    }
  ],
  "verification": [
    {"check":"R-1 approval integrity","method":"Trace approval payload, provider mapping and cancellation checks against approval tests.","outcome":"pass","evidenceIds":["E1","E2","E4"],"reason":"Only an explicit offered decision qualifies; dismissal or abort is not an allow."},
    {"check":"R-2 dock, focus and height","method":"Compare height policy with base and inspect focus and geometry coverage.","outcome":"pass","evidenceIds":["E2","E4"],"reason":"Height bounds remain intact and the overlay-to-question keyboard handoff is exercised."},
    {"check":"R-3 consumer contract","method":"Inspect consumer diff, search for stale answer access, and reuse generated-asset drift checks.","outcome":"pass","evidenceIds":["E3","E4"],"reason":"Guidance and eval results agree with the production result text; no stale lookup or generated drift found."}
  ],
  "risks": [],
  "openQuestions": [],
  "nextAction": "root",
  "review": {
    "kind": "final-verification",
    "verdict": "PASS",
    "reviewedRecord": ".thoth/changes/pi-questions-user-slim.md",
    "reviewedRecordSha256": "c6d08fd9d01ece3b458a5eddf7ef577966ddcd32f79532b23de42f30c35c6388"
  }
}
```

After PASS, root pastes the Oracle's unchanged final-verification envelope here.

- S-1: PASS | pnpm --filter @thoth-agents/pi-questions-user test | 10 files, 222 tests passed (schema/validate/index tests; model call offers custom text, service allowCustom:false does not)
- S-2: PASS | test/tool-budget.test.ts | serialized definition 853 chars ≤ 1,800 asserted; no translation guideline
- S-3: PASS | src/harness/adapters/pi.test.ts + package result tests | 28 adapter tests pass; result template incl. multi, note, custom, Unanswered, dismissal covered
- S-4: PASS | rg labels/context in package src | only render context and service-contract `labels` output remain; English strings in src/controls.ts
- S-5: PASS | test/ui.test.ts width 40/80/120 suites | 222 package tests pass; single preview layout, Submit tab, lone single-choice submit
- S-6: PASS | test/ui.test.ts:1490 "option notes reach the model" | passes in package run
- S-7: PASS | rpc/index/focus/tool-budget tests | 4 files, 55 tests passed
- S-8: PASS | pnpm --filter @thoth-agents/pi-askcodex test | 319 passed, 4 skipped; Oracle E1
- S-9: PASS | rg details.answers in src evals docs pi package; pnpm run typecheck | no matches; typecheck exit 0; integration:sync no diff
- Source: .thoth/specs/pi-ecosystem/spec.md | sha256:1832eaa28478898de4dfffcf5af3faaf410e8a008e54967ec0ea61f31a588f67

Set Archive to `READY` after recording the final PASS and evidence for every S-n.

**Archive**: READY
