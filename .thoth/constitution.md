<!--
Sync Impact Report
- Version change: 10.2.0 -> 11.0.0
- Modified principles: Principle 2 redefines SDD as seven phases (explore, resolve uncertainty, classify, plan, implement, verify, archive), resume-test classification and the flat `.thoth/changes/<id>.md` record; Principle 3 replaces closeout with archive-stage provenance; Principle 4 scopes substantial final Oracle review to named R-n risks, requires cited blocking findings (max three) and bounds gate retries with three-round escalation and same-gate continuation.
- Added sections: None
- Removed sections: None
- Templates: ✅ skills/thoth-constitution/templates/constitution.md; ✅ skills/thoth-sdd (SKILL, references, template, validators); ✅ root/Oracle prompts and generated plugin/Pi assets; ✅ docs
- Follow-up TODOs: None (propagated in change sdd-odd-simplification)
-->
# thoth-agents Project Constitution

**Version**: 11.0.0<br>
**Ratified**: 2026-06-16<br>
**Last amended**: 2026-11-27

## Principles

### 1. Native runtime authority and human ownership

OpenCode, Codex, Claude Code, and Pi own dispatch, capacity, status, wait,
steering, cancellation, and terminal results through their native primitives.
thoth-agents MUST NOT implement a scheduler, queue, execution database, lifecycle
mirror, or per-change process tooling. Capability gaps MUST remain explicit and
use a truthful bounded fallback.

The root orchestrator owns intent, scope, material decisions, coordination,
semantic acceptance, and synthesis. Product, architecture, security, secret, and
destructive decisions remain human-owned. An unresolved material decision MUST
block classification and implementation; routine technical assumptions MUST be
bounded by evidence and accepted intent. Missing facts and secrets MUST NOT be
fabricated. When a human-owned choice remains unresolved, a safe recommendation
MUST defer it and preserve the unresolved state.

### 2. Proportional SDD and classification

Every change MUST complete explore and resolve uncertainty (intended outcome,
non-goals, observable acceptance, material decisions) in order, at a scale
proportional to its uncertainty and impact, before classification. These phases
MUST NOT force a saved document, specialist agent, or interview. Root MUST
investigate repository facts before asking the user, and MUST ask only when a
material human-owned decision cannot safely be inferred. Only after understanding
is settled may root classify: work is small only when it is resumable from the
original request and `git diff` alone with contained risk; otherwise it is
substantial, and any high named risk forces substantial. File count alone MUST
NOT classify. Substantial work then proceeds through plan, implement task by
task, verify, and archive. New material uncertainty, broader coordination, or increased risk MUST
reopen understanding and classification before work expands.

Small, clear, low-risk work MUST use test-first implementation and focused
verification without a persistent change record. Substantial work MUST use only
`.thoth/changes/<id>.md`, with a safe lowercase kebab-case ID, holding Log
(starting with the verbatim request), Specs (numbered S-n acceptance), Decisions,
Risks (named R-n high-risk changes), Deltas, Plan (task rows with commits),
Authorization, and Verification. Root commits each verified substantial task unit
locally; push, PR, and merge require separate authorization. A patch-sized
change may still require planning when its coordination impact, uncertainty, or
risk warrants it. No change alias, duplicate record, sidecar report, evidence
directory, or generated process tool is permitted. Package versions MUST NOT be
auto-incremented as part of workflow execution.

### 3. Bounded roles and authorization

The pack contains `orchestrator`, `explorer`, `librarian`, `oracle`, `designer`,
and `worker`. Explorer, librarian, and Oracle are read-only; designer owns
material UI/UX and creative/artistic work; worker owns bounded engineering
implementation regardless of complexity. Delegation depth is one, each mutable surface has one writer, and no
writer approves their own work.

For substantial work, optional read-only Oracle plan review follows ready only
when selected; root MUST always offer `Review plan with Oracle (Recommended)` or
`Proceed without review` at ready, even when implementation was already
authorized. An unanswered offer is never an explicit skip. Its result does not
authorize implementation. After a selected review returns `[OKAY]`, the root
MUST separately offer the `Implement (Recommended)` / `Stop` decision; prior
explicit authorization remains valid and a later explicit `Stop` supersedes it.

Every orchestrator choice with a meaningful recommended action MUST state that
recommendation. For each question independently, the root MUST repeat the same
question after the first and second confirmed answerless native returns and MUST
NOT begin dependent work. After the third confirmed answerless return, it MUST
select the recommendation. Explicit answers and `Stop` win. Pending, unavailable,
failed, interrupted, or host-prohibited question attempts MUST NOT count. The
root MUST report higher-priority host limits accurately and MUST NOT claim three
returns or an explicit user choice when they did not occur. A recommendation for
unresolved human-owned intent MUST preserve a blocker rather than choose for the
user.

At archive, plan-review selection provenance MUST be
`EXPLICIT_REVIEW`, `EXPLICIT_SKIP`, or `DEFAULT_REVIEW_AFTER_3`. `SKIPPED`
requires `EXPLICIT_SKIP`; `OKAY` requires `EXPLICIT_REVIEW` or
`DEFAULT_REVIEW_AFTER_3`. A selected plan review never replaces final
verification.

### 4. Independent verification and durable governance

Every change MUST be verified. Small low-risk work receives focused checks;
substantial work MUST receive a fresh independent read-only Oracle judgment of its
named R-n risks and regressions they touch, against the actual diff and executed
checks; other S-n close with focused-check evidence. Blocking findings MUST cite
S-n or R-n, at most three per round. Gate retries are scoped to the prior findings
ledger and repair-diff regressions, MAY continue the same Oracle when natively
supported, and MUST stop for user escalation after three consecutive REJECT or
FAIL rounds. A writer MUST NOT approve its own result. Failed verification blocks
archive until bounded same-intent corrections are reverified.

The active constitution MUST reside at `.thoth/constitution.md`; durable
specifications MUST reside at `.thoth/specs/<capability>/spec.md`; substantial
change records MUST remain at `.thoth/changes/<id>.md` and archives at
`.thoth/changes/archive/<ISO-date>-<id>.md`. `thoth-init`
MUST initialize only absent minimum `.thoth/` governance and preserve existing
project-owned content. Only explicit accepted governance amendments update the
constitution using its SemVer lifecycle, preserving original ratification.
Declared exact-title durable deltas MUST be applied transactionally only after
fresh passing verification. Historical changes remain preserved; archive
collisions, unsafe IDs, and symlinked ancestors fail closed. Historical material
under `.thoth/history/openspec/` is not active workflow state.

## Governance

- Amendments require explicit user direction, a refreshed Sync Impact Report,
  original ratification, an ISO last-amended date, and propagation to affected
  templates, instructions, specifications, and documentation.
- Routine work reads relevant active principles; it does not amend lifecycle
  metadata.
- MAJOR versions redefine or remove a principle or compatibility boundary.
- MINOR versions add a principle or materially expand guidance.
- PATCH versions clarify wording without changing semantic behavior.
