# Change: <id>

**Classification**: substantial
**Scope**: <local|coordinated|cross-cutting>
**Uncertainty**: <low|medium|high>
**Risk**: <low|medium|high>

## Log

TBD: Paste the verbatim request first with secrets replaced by `[secret omitted]`. Exclude injected text. Then append exploration, resolution, and progress notes.

## Specs

### Intent

TBD: State the accepted outcome.

### Non-goals

TBD: State boundaries and excluded work.

### Acceptance

- S-1: TBD

## Decisions

- PENDING: Record settled assumptions and human-owned decisions.

For a Git Oracle gate keep a visible `**Review base tree**: <tree-id>`
before implementation and add `**Review candidate**: sha256:<candidateSha256>`
before final review. Use the plan and verify phase instructions.

For explicit skills-only work where permitted, add exactly one unbulleted
`**Final review mode**: standalone-native` or `**Final review mode**: standalone-self`
and explain the basis before validating the plan. Remove the Oracle marker and
fence from Verification entirely; see `final-verifier` for the standalone
receipt. In the full plugin omit the mode field for Oracle review. Only for
work tracked solely for resumption with low risk and no required independent
review, put `**Final review mode**: root-focused` here as a standalone line,
use `**Risk**: low` and exactly `- None.` in Risks. Remove the Oracle marker
and fence. Replace these instructions before validation.

## Risks

List each named high-risk change as `- R-n: description (S-n)`, citing one or
more accepted outcomes. If there are no named high risks, write only `- None.`.

- R-1: TBD (S-1)

## Deltas

- None.

## Plan

TBD: Record the technical approach and focused verification seams.

Use one checkbox per independently acceptable outcome: `- [ ] S-n: <one outcome>`.
Repeat an S number when separate work units contribute to it. Indent only the
relevant details below each row: `Needs`, `Produces` (what other rows rely on)
and `Writes` show which rows can run together. Owner names the role executing the task unit;
root always writes the record. For direct work use root; a delegated owner may
be a capable native agent rather than a plugin specialist.

- [ ] S-1: TBD
  - Owner: root or selected role
  - Needs: none, or the output it waits for and why
  - Writes: exact owned paths, or none for read-only work
  - Check: focused check and observable passing result

## Authorization

Accepted values: Plan review: `OKAY` or `NOT_REQUESTED`; Implementation:
`AUTHORIZED`. In explicit skills-only work with direct authorization, use
`NOT_REQUESTED` for the formal gate; plan advice is not Oracle OKAY and cannot
satisfy conditional Oracle consent. Put notes on separate lines below the fields.

**Plan review**: PENDING
**Implementation**: PENDING

## Verification

For Oracle review, after PASS root pastes exactly one unchanged final-verification
envelope bound to this record's path and the SHA-256 of the exact UTF-8 bytes
before the case-sensitive `## Authorization` heading. In explicit skills-only work,
record only the matching standalone review receipt after a current PASS.

**Oracle envelope**:

```thoth-result
PENDING
```

Record concrete PASS evidence for every S-n; a row can cover multiple outcomes,
for example `- S-1, S-2: PASS | check | evidence`.

- S-1: PENDING | check | evidence
- Source: relative/path | sha256:<actual-source-digest>
- Source: .thoth/specs/<capability>/spec.md | sha256:<actual-source-digest>
- Source: .thoth/specs/<new-capability>/spec.md | absent

Set Archive to `READY` after recording the final PASS and evidence for every S-n.

**Archive**: PENDING
