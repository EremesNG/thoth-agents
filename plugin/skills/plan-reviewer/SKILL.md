---
name: plan-reviewer
description: Provides independent, blocker-only Oracle review of a substantial SDD plan. Use only when plan review was selected at substantial ready; it does not authorize implementation.
license: MIT
compatibility: Requires the installed sibling thoth-sdd skill.
metadata:
  author: thoth-agents
  version: "2.0"
---

# Plan Reviewer

After `plan` validation and the substantial plan reaches its ready checkpoint,
root shows a concise plan summary, then always offers
`Review plan with Oracle (Recommended)` or `Proceed without review`, even if
implementation was already authorized. Silence never skips review; review runs
only when selected. Root, not Oracle, owns choices, budgets, recovery, and
implementation authorization. Every orchestrator choice with a meaningful
recommendation follows the per-question rule: repeat the same question after its
first and second confirmed answerless native returns without dependent work,
then select the recommendation after the third. Explicit answers and `Stop` win.
Pending, unavailable, failed, interrupted, or host-prohibited attempts do not
count. Report higher-priority host limits accurately; do not claim unmade returns
or an explicit user choice. Never invent facts or secrets; when a human-owned
decision is still unresolved, recommend safe deferral.

For the first judgment use a fresh read-only Oracle. Review `.thoth/changes/<id>.md`,
`.thoth/constitution.md`, affected canonical `.thoth/specs/`, and focused source
evidence. Can this exact plan satisfy its stated acceptance within its
ownership/dependency/check boundaries? Return actual execution blockers and
smallest repairs; do not redesign a feasible plan. Check blockers against S-n
outcomes and challenge the R-n list if material risks are missing or mis-scoped.
Check grounded exploration, observable acceptance, settled decisions, feasibility,
dependencies, verification seams, autonomy bounds, and native capacity. Concurrent
tasks need semantic independence and non-overlapping mutable ownership; unknown liveness blocks only
conflicting work. Do not require multiple reports, universal requirement IDs,
workflow manifests, evidence directories, or a scheduler. Structural `plan` validation is
necessary but not sufficient for semantic readiness.

Return exactly one fenced `thoth-result` JSON envelope as the entire final
message, following the Oracle gate contract: `role: "oracle"`,
`review.kind: "plan-review"`, and `review.verdict: "OKAY" | "REJECT"`.
Include concise evidence and at most three blocking findings per round, each
citing S-n or R-n in its description. Uncited issues are nonblocking cautions.
OKAY requires `status: "complete"` and no blocking risks. Root uses the harness-delivered
`thoth-gate-verdict` under the sibling thoth-sdd skill's **Specialist result
validation** procedure: exactly one outside the envelope fence, `valid:true`,
assigned `kind:"plan-review"`, `verdict:"OKAY"`, and `record` null or the assigned
record; ignore `mode` and `recordDigest` (final-verification checks only).
Never re-emit the envelope to validate it. Use the explicit
compact CLI fallback with `--review-kind plan-review` only when no verdict was delivered;
keep the native result unchanged. Claude Code verdicts arrive with Subagent hand-back
reports (foreground or background; `agent` is the agent id, match it to the Agent
result's `agentId`) and completed foreground `Agent` results whose content carries
the report. Other deliveries (e.g. background runs without hand-back) carry none;
use the explicit compact CLI fallback.
Root copies the verdict and `recordSha256` into the record (accepted summary/digest
in fallback). Keep the shared one-request format-only repair budget. Root records
plan-review `OKAY` only after these checks and judging content and provenance;
a malformed or missing envelope is not approval.
On selected plan-review `REJECT`, root repairs the same record and reruns affected checks.
A retry judges only the prior findings ledger and repair-diff regressions. Use
native continuation of the same Oracle for that gate only, or give a fresh Oracle
the ledger. Stop at `OKAY` or an unresolved human-owned blocker. After three
consecutive REJECT rounds on this gate, stop and ask the user to amend S-n/R-n,
split, accept risk, or continue. Root records both review disposition and selection
provenance without inventing approval. Accepted provenance is `EXPLICIT_REVIEW`, `EXPLICIT_SKIP`, or
`DEFAULT_REVIEW_AFTER_3`; `SKIPPED` requires explicit skip, while `OKAY` requires
explicit review or the third-return review default. After validated `OKAY`, root preserves
the separate Implement (Recommended) / Stop choice and separately offers it,
honoring prior explicit implementation authorization; an explicit later Stop
supersedes it. That choice has its own per-question budget. Review never
substitutes for independent final Oracle verification, and Oracle never
writes change artifacts.
