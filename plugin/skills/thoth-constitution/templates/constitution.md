<!--
Sync Impact Report
- Version change: N/A -> 1.0.0
- Modified principles: None (initial ratification)
- Added sections: Principles; Governance
- Removed sections: None
- Templates: ✅ initialized by thoth-init
- Follow-up TODOs: None
-->
# Project Constitution

**Version**: 1.0.0<br>
**Ratified**: YYYY-MM-DD<br>
**Last amended**: YYYY-MM-DD

## Principles

### I. Native authority and human choice

The active harness owns dispatch, status, wait, cancellation, and terminal
results. Workflow guidance MUST NOT build a scheduler, state mirror, or process
tools. The phases are explore → resolve uncertainty → classify → plan → implement
task by task → verify → archive.
Explore and resolve uncertainty in proportion to the request before classifying.
Material product, architecture, security, and destructive decisions
remain human-owned; unresolved material intent blocks classification and
implementation. Whenever an orchestrator presents a choice with a meaningful
recommended action, it states that recommendation. For each choice separately,
repeat the same question after the first and second confirmed answerless native
returns without taking dependent action; after the third, select the
recommendation. Explicit answers and `Stop` win. Pending, unavailable, failed,
interrupted, or host-prohibited attempts do not count; report higher-priority
host limits accurately. Never fabricate facts or secrets. A safe deferral may be
the recommendation for unresolved human-owned intent and leaves it unresolved.

### II. Minimal recoverable SDD

Small work is resumable from the original request and `git diff` alone with
contained risk. Otherwise work is substantial; a named high risk forces that
classification, and file count never classifies. Small work uses a brief
in-session plan, test-first implementation and focused verification; no record
or archive. Substantial work uses one `.thoth/changes/<id>.md` with the verbatim
request first in Log, S-n acceptance in Specs, Decisions, Risks (R-n citing S-n),
Deltas, Plan task rows, Authorization, and Verification. Material changes in
intent, scope, or risk reopen understanding and classification. Avoid mandatory sidecar reports, evidence directories,
worker packets, or generated process tools. Historical changes remain untouched.
Provider memory is independent of project records.

### III. Bounded ownership and verification

Delegation depth is one and each mutable surface has one writer. Root accepts
terminal dependency results before releasing consumers. At substantial `ready`,
root always offers Oracle plan review (Recommended) or `Proceed without review`,
even if implementation was authorized; an unanswered offer never means skip.
After `[OKAY]`, root separately offers the Implement (Recommended) / Stop choice,
honors prior explicit authorization, and lets explicit Stop supersede it. Record
selection provenance as `EXPLICIT_REVIEW`, `EXPLICIT_SKIP`, or
`DEFAULT_REVIEW_AFTER_3`; only `EXPLICIT_SKIP` permits `SKIPPED`, and `OKAY`
requires explicit review or the third-return recommendation. A plan review is not
implementation authorization or final verification. Every change is verified;
small work uses focused root checks (or optional recordless Oracle). Substantial
work starts final verification with a fresh independent Oracle judging only R-n
risks and regressions in what they touch. Other S-n close with focused evidence;
no writer approves their own work. Record-bound gates allow up to three blockers
citing S-n or R-n per round. Retry only the prior findings ledger and repair-diff
regressions, using the same Oracle only for native same-gate continuation. After
three consecutive REJECT or FAIL rounds on one gate, stop and escalate to the user.
Archive to `.thoth/changes/archive/<date>-<id>.md` (ISO calendar date) only after
complete evidence, a current record-bound PASS, and successful archive-stage
validation.

### IV. Durable governance

Declare ADDED, MODIFIED, REMOVED, or RENAMED requirement deltas by capability and
exact title against `.thoth/specs/`. Apply only reviewed deltas at transactional
archive; preserve unaffected canonical requirements and historical changes.
Recovery inspects retained transactions before retry and never blindly replays
external effects.

## Governance

- Amendments require explicit user direction, a refreshed Sync Impact Report,
  and propagation to affected templates and instructions.
- Routine work reads relevant active principles; it does not amend lifecycle metadata.
- MAJOR versions remove or redefine a principle or compatibility boundary.
- MINOR versions add principles or materially expand guidance.
- PATCH versions refine wording without changing semantic behavior.
