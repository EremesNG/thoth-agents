# Change: <id>

**Classification**: substantial
**Scope**: <local|coordinated|cross-cutting>
**Uncertainty**: <low|medium|high>
**Risk**: <low|medium|high>

## Log

TBD: Paste the verbatim request first, then append exploration, resolution, and progress notes.

## Specs

### Intent

TBD: State the accepted outcome.

### Non-goals

TBD: State boundaries and excluded work.

### Acceptance

- S-1: TBD

## Decisions

- PENDING: Record settled assumptions and human-owned decisions.

## Risks

List each named high-risk change as `- R-n: description (S-n)`, citing one or
more accepted outcomes. If there are no named high risks, write only `- None.`.

- R-1: TBD (S-1)

## Deltas

- None.

## Plan

TBD: Record the technical approach and focused verification seams.

Use one checkbox row per independently acceptable work unit. Keep each checkbox
on one line in the validator-compatible form `- [ ] S-n: ...`; indent the
remaining fields below it. Repeat an S number when separate units contribute
to that acceptance outcome. The row text names one reviewable result; do not
combine separately acceptable outcomes into a phase-sized task. Fill the
indented fields with concrete information. For a read-only unit, write `none`
for owned writes. Owner names the role executing the task unit; root always
writes the record.

- [ ] S-1: TBD
  - Outcome: one result that root can accept independently
  - Known entrypoints: exact paths needed for this outcome
  - SKILLS: each required skill's name and absolute `SKILL.md` path (global or project), or `none`
  - Inputs: concrete accepted evidence or upstream outputs
  - Dependencies: named upstream units and their accepted outputs, or none
  - Output: concrete finding, decision, or artifact
  - Owner: root or selected role
  - Writes: exact owned paths, or none for read-only work
  - Interface boundaries: relevant contracts and callers, or none
  - Focused check and PASS evidence: check to run and observable passing result
  - Return milestone: when root can review and accept this result
  - Stop / reassessment: smallest missing input, conflict, or new scope to return
  - Commit: local commit SHA for the verified unit (record before final review)

## Authorization

Accepted values: Plan review: `OKAY | SKIPPED`; Plan review selection:
`EXPLICIT_REVIEW | EXPLICIT_SKIP | DEFAULT_REVIEW_AFTER_3`; Implementation:
`AUTHORIZED`. Put notes on separate lines below the fields, never on field lines.

**Plan review**: PENDING
**Plan review selection**: PENDING
**Implementation**: PENDING

## Verification

Accepted values: Reviewer: `oracle`; Independent from implementer: `Yes`;
Verdict: `PASS`; Reviewed record SHA-256: 64 lowercase hex characters hashing
exact UTF-8 bytes before the case-sensitive `## Authorization` heading. Use
exactly one SHA field line; put notes on separate lines below the fields.

**Reviewer**: PENDING
**Independent from implementer**: PENDING
**Verdict**: PENDING
**Reviewed record SHA-256**: PENDING

**Oracle envelope**:

```thoth-result
PENDING
```

After PASS, root pastes the Oracle's unchanged final-verification envelope here.

- S-1: PENDING | check | evidence
- Source: relative/path | sha256:<actual-source-digest>
- Source: .thoth/specs/<capability>/spec.md | sha256:<actual-source-digest>
- Source: .thoth/specs/<new-capability>/spec.md | absent

Set Archive to `READY` after recording the final PASS and evidence for every S-n.

**Archive**: PENDING
