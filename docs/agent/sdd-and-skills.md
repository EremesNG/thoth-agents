# SDD and bundled skills

This surface owns mandatory proportional understanding, post-understanding
classification, one ID-named record for substantial work, independent judgment,
and transactional `.thoth` deltas. Read the [public pipeline guide](../sdd-pipeline.md)
for the end-to-end lifecycle.

## Entrypoints

- `src/harness/core/sdd.ts`: understanding and phase contracts, semantic scope,
  risk-aware classification, phase prerequisites, and verification decisions.
- `src/agents/prompt-sections.ts`: root SDD and bounded phase-dispatch guidance.
- `skills/thoth-sdd/`: current phase references, ID-named record template, and
  maintained `explore | plan | verify | archive` validator.
- `skills/thoth-sdd/scripts/review-candidate.mjs`: committed Git projection for
  active Oracle records. Verify and archive check the original base tree and
  candidate in Decisions, the index and pending edits to reviewed paths.
- `skills/thoth-archive/`: transactional declared `.thoth/specs` updates and
  flat dated archive at `.thoth/changes/archive/YYYY-MM-DD-<id>.md`.
- `skills/thoth-constitution/`: explicit versioned governance lifecycle.
- `skills/thoth-init/`: offline, preserving initialization of minimum `.thoth`
  governance.
- `skills/plan-reviewer/`: optional blocker-focused read-only review, with
  a distinct advice-only skills path.
- `skills/final-verifier/`: shared risk/regression method, Oracle reviewer
  instructions, and the distinct standalone review receipt.
- `src/harness/core/owned-skills.ts`: shared owned-skill inventory consumed by
  OpenCode, Codex, Claude Code, and Pi.
- `.thoth/constitution.md` and `.thoth/specs/`: active project governance and
  durable product contracts; `.thoth/history/openspec/` is historical only.

## Product workflow ownership

The phases are explore ↔ resolve uncertainty → classify → plan → implement
task by task → verify → archive. The resume test classifies work as small only
if the original request and `git diff` suffice and risk is contained. A named
high risk forces substantial. Small work needs a brief in-session plan (scope,
owner, focused verification), not a persistent record or archive.

Repeat explore and resolve as new facts or answers reveal gaps. Investigate
local or primary web evidence as needed. Interview only for material human
decisions, grouping independent questions with settled prerequisites in rounds.

For substantial work, root alone authors `.thoth/changes/<id>.md` at every stage;
specialists supply planning context without writing SDD files. Root may gather
evidence directly. After authorization, it implements small or
coupled tasks directly and runs sizeable independent rows together. Rows can state
`Needs`, `Produces` and `Writes`: without a mutual need or a shared write they can
overlap. When a change crosses several layers, the first task connects the whole
path. Root commits each accepted verified unit locally without adding
its commit SHA to the record; push, PR, and merge require separate explicit
authorization.

At ready, ask one question only if the request or goal does not already authorize
implementation: **Implement / Review plan, then implement if OKAY / Stop**.
An explicit review choice is conditional consent. A fallback review while the
ready question is unanswered never authorizes implementation, even on OKAY.
Substantial work requires final verification even when root wrote the change.
In the full plugin, a record needed only for resumption at low risk can use
`**Final review mode**: root-focused` in Decisions with no mode flag and no
Oracle fields. Require low risk, exactly `- None.` in Risks, all S-n evidence,
authorization and current sources. Stricter governance still applies.
For other substantial records, root supplies `final-verifier` to the Oracle.
A fresh independent Oracle gives the first judgment on named R-n risks and
regressions in what they touch; root closes other S-n outcomes with focused
checks. The unchanged PASS envelope is the sole authority for verdict and digest.
Evidence must cover every S-n but may be grouped. `archive.mjs` validates the
closeout before archiving; no separate validation run is needed. The
[pipeline guide](../sdd-pipeline.md) covers unanswered decisions, validator stages,
and bounded gate retries.
These contracts ship in installed skills, not in this development documentation.

Skills-only use explicitly records `standalone-native` or `standalone-self`
under Decisions and passes matching `--review-mode` to validation and archive.
Standalone requires current record binding and a distinct receipt (no Oracle
marker or envelope), plus the same S-n evidence and source baselines. It neither
changes full-plugin defaults nor amends existing stricter governance. Native
read-only review is preferred; documented self-review applies only when native
review is unavailable or delegation is prohibited and governance permits it.

Owners: `src/harness/core/sdd.ts` (`classifySddChange`,
`SDD_PHASE_PROTOCOLS`, `getSddFinalVerificationDecision`),
`src/agents/prompt-sections.ts`, and `skills/thoth-sdd/` (especially
`templates/change.md` and `scripts/validate.mjs`). Review, archive, init, and
constitution behavior live in their respective skill trees listed above.
Tests: `src/harness/core/sdd.test.ts`, `src/harness/core/sdd-protocol.test.ts`,
and `src/harness/sdd-*.test.ts`.

The change template uses one compact checkbox row per independently acceptable
outcome, with only relevant details underneath. Use those rows and the ready
summary to show what can run in parallel and which inputs must be accepted first.
Root owns feature integration. Include the input, write,
interface, and verification boundaries needed to dispatch delegated work. For
example, parser and installer investigations can yield independent evidence,
while an investigation connecting the two consumes both results. Task shaping
is owned by `src/harness/core/agent-pack.ts` and the change template.

## Resumption

Follow the [resume procedure](../../skills/thoth-sdd/SKILL.md#resume-an-interrupted-change).
For a valid active flat plan the validator emits an advisory `resume` object.
Use the one-based task position and S-n together. Never infer authorization
from the hint or a memory pointer. Reconcile the requested feature, current
authorization, local record, Git and checks before proceeding. Preserve the
original Git review base. Never pick the latest memory by default.

## Verification

For changed SDD contracts or skills, select relevant `src/harness/core/sdd*.test.ts`,
`src/harness/sdd-*.test.ts`, and prompt/adapter/bundle/CLI initialization tests.
Apply the repository-specific [local-closeout gate](testing.md#local-closeout-gate)
for touched-area typechecks/tests, repository checks, and conditional build or
release-tooling tests; the full suite is the post-push/PR CI safety net, not a
local blocker. Tests show rendered guidance and structural behavior, not automatic
model compliance or provenance of claimed independent review.
