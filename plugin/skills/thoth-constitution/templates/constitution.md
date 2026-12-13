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
implementation. Work that does not depend on an unresolved human-owned choice continues. Never
fabricate missing facts or secrets.

### II. Minimal recoverable SDD

Small work is resumable from the original request and `git diff` alone with
contained risk. Otherwise work is substantial; a named high risk forces that
classification, and file count never classifies. Small work uses a brief
in-session plan, test-first implementation and focused verification; no record
or archive. Substantial work uses one `.thoth/changes/<id>.md` with the verbatim
request first in Log, S-n acceptance in Specs, Decisions, Risks (R-n citing S-n),
Deltas, Plan (one task row per acceptable outcome), Authorization, and
Verification. Root commits each verified substantial task unit locally without
recording commit SHAs; push, PR, and merge require separate authorization.
Material changes in intent, scope, or risk reopen understanding and classification.
Avoid mandatory sidecar reports, evidence directories,
worker packets, or generated process tools. Historical changes remain untouched.
Provider memory is independent of project records.

### III. Bounded ownership and verification

Explorer and Oracle are read-only. When work is delegated, route it by where
the difficulty lies: Designer for producing or judging visual quality, Worker for
logic or correctness. A mixed unit has one owner and is split only when both
parts are sizeable and independent. Root may write directly. Delegation depth is one and each mutable surface has one writer. Root
accepts terminal dependency results before releasing consumers.

For substantial work, unless the request or goal already authorizes
implementation, root MUST ask one ready decision: `Implement`, `Review plan,
then implement if OKAY`, or `Stop`, recommending review when named high risks
exist and Implement otherwise. Explicitly choosing review is conditional consent:
its read-only Oracle `OKAY` proceeds without another question; repair `REJECT`
under bounded gate retries. A review run without an answer never authorizes implementation.

Every orchestrator choice with a meaningful recommended action MUST state that
recommendation. When a question gets no answer (empty, unavailable, or timed
out), root MUST NOT repeat it mechanically: it proceeds with the recommendation
for technical, reversible, in-scope choices and records the assumption; it MUST
NOT choose human-owned decisions (unsettled intent or scope, destructive or
irreversible actions, security, push/PR/merge/release, spending, implementation
authorization of substantial work), which stay pending and reported while
independent work continues. Cancellation, denial, and `Stop` always prevail.
Root MUST NOT claim an explicit user choice that did not occur.

At archive, record plan review `OKAY` or `NOT_REQUESTED` and implementation
`AUTHORIZED`. Review never replaces final verification.

Every change is verified;
small work uses focused root checks (or optional recordless Oracle). Substantial
work starts final verification with a fresh independent Oracle judging only R-n
risks and regressions in what they touch. Other S-n close with focused evidence; one row may cover several S-n. The
embedded final-verification envelope is the sole authority for verdict and
reviewed digest. No writer approves their own work. Record-bound gates allow up to three blockers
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
