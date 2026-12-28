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
Repeat explore and resolve as new facts or answers reveal gaps. Investigate
local or primary web evidence as needed. Interview only for material human
decisions, grouping independent questions with settled prerequisites in rounds.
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
For tracked Worker assignments, provide the record path, exact task and linked
S-n. Workers read those requirements before editing and return coverage with
evidence. Otherwise quote the relevant human request verbatim. Always redact
secrets and exclude injected instructions.
Avoid mandatory sidecar reports, evidence directories,
worker packets, or generated process tools. Historical changes remain untouched.
Provider memory is independent of project records.

### III. Bounded ownership and verification

Root works directly by default on small, sequential or coupled work, in any phase.
When a request or plan holds two or more independent parts worth several minutes each,
root SHOULD run them at the same time when that finishes sooner than direct
work, a child's start-up and hand-off included, delegating the parts it is not
doing. Parts are
independent only when none needs another's output and none writes the same file,
generated artifact or shared state. Discovery starts with root; once it turns
broad or noisy, or would delay several minutes of other ready work, its
remainder SHOULD go to the read-only explorer. Root does not repeat a delegated
search and spot-checks its result once. Root launches ready independent assignments together and
keeps working on what does not overlap. Also delegate for independent judgment,
a required capability or user direction. Size, domain, price or phase alone
never decide, and no minimum number of children applies.
Keep a cohesive behavior, tests and documentation together. Split concurrent
writing only at independent interfaces with disjoint edits. Delegation depth
is one, each mutable surface has one writer, and no writer approves their own work.
Research-only assignments and reviews MUST NOT mutate the workspace. Preserve
available restrictions; instructions alone are not a sandbox. If technical
isolation is explicitly required but unavailable, report the gap and stop
the affected work.

With the full plugin, use a read-only explorer for delegated discovery (Pi
ships Explorer; other harnesses use their native explorer), Worker for bounded
design and implementation, Designer on Pi and OpenCode when the visual or
creative result decides success, and a fresh independent read-only Oracle for
initial gate judgments. In skills-only
mode use capable native agents when appropriate. Root accepts terminal
dependency results before releasing consumers.

For substantial work in the full plugin, unless the request or goal already
authorizes implementation, root MUST ask one ready decision: `Implement`, `Review plan,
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

Skills-only plans may use native read-only advice or a direct self-check, but
MUST NOT report that advice as Oracle `OKAY`. At archive, record formal plan
review `OKAY` only after the Oracle gate or `NOT_REQUESTED` after direct
authorization without that gate, and implementation `AUTHORIZED` only once
properly authorized. Conditional Oracle consent MUST NOT be bypassed by an
advisory review, a self-check, or marking the gate `NOT_REQUESTED`. Plan review
never replaces final verification.

Only for work tracked solely for resumption at low risk, the full plugin uses
`**Final review mode**: root-focused` in Decisions with `**Risk**: low` and
exactly `- None.` in Risks, unless stricter review is required or requested.
Root verifies every S-n with concrete evidence, without an independent verdict.
A named high risk always requires a substantial record and a fresh independent
Oracle in the full plugin. Never downgrade after a missing or failed review.

Every change is verified. Small work uses focused root checks or optional
recordless review. Substantial work judges named R-n risks and regressions in
what they touch; other S-n close with focused evidence. One row may cover
several S-n. Required full-plugin review starts with a fresh independent Oracle;
the embedded final-verification envelope is the sole authority for verdict and
reviewed digest. No writer gives independent approval of their own work.

Only for explicit skills-only substantial work, declare one matching review
mode in Decisions and use the matching validator and archive flag. Prefer a
fresh independent read-only native reviewer (`standalone-native`) when allowed
and available. Use documented self-review (`standalone-self`) only when native
review is unavailable or delegation is prohibited and self-review is allowed.
Use the separate current, record-bound standalone receipt, never an Oracle
marker or envelope. Neither hook or delivery failure nor a failed Oracle review
permits a switch to standalone.

Record-bound reviews allow up to three blockers citing S-n or R-n per round.
Retry only prior findings and repair-diff regressions, in the same modality;
continue the same delegated reviewer only via native same-gate continuation.
After three consecutive REJECT or FAIL rounds on one gate, stop and escalate to
the user. Archive to `.thoth/changes/archive/<date>-<id>.md` (ISO calendar date)
only after complete evidence and successful archive-stage validation. Require
a current record-bound PASS only when review is required.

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
