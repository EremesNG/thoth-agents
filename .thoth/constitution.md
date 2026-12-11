<!--
Sync Impact Report
- Version change: 12.0.0 -> 13.0.0
- Modified principles: Principle 1 lets independent work continue while a human-owned decision stays unresolved. Principle 2 keeps one local commit per verified substantial unit but drops commit SHAs from the record. Principle 3 scopes designer/worker ownership to delegated assignments (root may write directly), replaces the always-offer plan review and separate Implement/Stop offer with one ready decision (Implement / Review plan, then implement if OKAY / Stop), replaces the three-answerless-returns rule with the unanswered-question autonomy rule, and updates archive authorization provenance. Principle 4 makes the embedded final-verification envelope the sole verdict/digest authority and allows evidence rows covering several S-n.
- Added sections: None
- Removed sections: None
- Templates: ⏳ skills/thoth-constitution/templates/constitution.md, skills/thoth-sdd/** (SKILL.md, references, templates/change.md, scripts/validate.mjs), skills/plan-reviewer, skills/thoth-archive, src/harness/core/sdd.ts, root prompts, generated plugin/Pi assets and docs (propagated by change sdd-process-unhobbling)
- Follow-up TODOs: Complete propagation in change sdd-process-unhobbling
-->
# thoth-agents Project Constitution

**Version**: 13.0.0<br>
**Ratified**: 2026-06-16<br>
**Last amended**: 2026-12-11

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
MUST defer it and preserve the unresolved state; work that does not depend on it
continues.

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
Risks (named R-n high-risk changes), Deltas, Plan (one task row per acceptable
outcome), Authorization, and Verification. Root commits each verified substantial
task unit locally without recording commit SHAs in the record; push, PR, and
merge require separate authorization. A patch-sized
change may still require planning when its coordination impact, uncertainty, or
risk warrants it. No change alias, duplicate record, sidecar report, evidence
directory, or generated process tool is permitted. Package versions MUST NOT be
auto-incremented as part of workflow execution.

### 3. Bounded roles and authorization

The pack contains `orchestrator`, `explorer`, `oracle`, `designer`, and
`worker`. Explorer (local and external evidence) and Oracle are read-only;
when work is delegated, designer owns user-facing presentation and creative work
in any medium and worker owns bounded engineering of any size, including
authoritative rules in UI code; root may instead write directly. Delegation depth
is one, each mutable surface has one writer, and no writer approves their own work.

For substantial work, unless the request or goal already authorizes
implementation, root MUST ask one ready decision: `Implement`, `Review plan,
then implement if OKAY`, or `Stop`, recommending the review option when named
high risks exist. Explicitly choosing the review option is conditional consent:
its read-only Oracle `[OKAY]` proceeds to implementation without another
question, and `[REJECT]` is repaired under bounded gate retries. A review run
without an answer never authorizes implementation. A later explicit `Stop` or
cancellation always supersedes authorization.

Every orchestrator choice with a meaningful recommended action MUST state that
recommendation. When a question gets no answer (empty, unavailable, or timed
out), root MUST NOT repeat it mechanically: it proceeds with the recommendation
for technical, reversible, in-scope choices and records the assumption; it MUST
NOT choose human-owned decisions (unsettled intent or scope, destructive or
irreversible actions, security, push/PR/merge/release, spending, implementation
authorization of substantial work), which stay pending and reported while
independent work continues. Cancellation, denial, and `Stop` always prevail.
Root MUST NOT claim an explicit user choice that did not occur.

At archive, the record MUST show plan review `OKAY` or `NOT_REQUESTED` and
implementation `AUTHORIZED`; legacy provenance fields in older records are
tolerated, not required. A plan review never replaces final verification.

### 4. Independent verification and durable governance

Every change MUST be verified. Small low-risk work receives focused checks;
substantial work MUST receive a fresh independent read-only Oracle judgment of its
named R-n risks and regressions they touch, against the actual diff and executed
checks; other S-n close with focused-check evidence, and one evidence row MAY
cover several S-n. The embedded final-verification envelope is the sole authority
for verdict and reviewed digest. Blocking findings MUST cite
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
