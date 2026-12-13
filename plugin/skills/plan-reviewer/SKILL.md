---
name: plan-reviewer
description: Provides independent, blocker-only Oracle review of a substantial SDD plan. Use only for optional plan review at substantial ready; review alone does not authorize implementation.
license: MIT
compatibility: Requires the installed sibling thoth-sdd skill.
metadata:
  author: thoth-agents
  version: "2.0"
---

# Plan Reviewer

At substantial `ready`, show a concise plan summary (goal, acceptance, units,
risks, record path). Unless the request or goal already authorizes implementation,
ask one ready question: `Implement` / `Review plan, then implement if OKAY` /
`Stop`. Recommend review when named high risks exist, otherwise Implement.
Explicitly choosing review is conditional consent: a validated `OKAY` proceeds
without another question. With an unanswered ready question, root may run a
read-only review, but its `OKAY` leaves implementation authorization pending.
Cancellation, denial, and `Stop` prevail, including after authorization.
Follow the sibling `thoth-sdd` autonomy rule; do not mechanically repeat an
unanswered question. Root owns choices, budgets, recovery, and authorization.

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
Keep the shared one-request format-only repair budget. Root records plan-review `OKAY` only after these checks and judging content and provenance;
a malformed or missing envelope is not approval.
On validated plan-review `REJECT`, root repairs the same record and reruns affected checks.
A retry judges only the prior findings ledger and repair-diff regressions. Use
native continuation of the same Oracle for that gate only, or give a fresh Oracle
the ledger. Stop at `OKAY` or an unresolved human-owned blocker. After three
consecutive REJECT rounds on this gate, stop and ask the user to amend S-n/R-n,
split, accept risk, or continue. In Authorization use `Plan review: OKAY` or
`Plan review: NOT_REQUESTED` and `Implementation: AUTHORIZED` only once authorized.
Plan review never substitutes for independent final verification; Oracle never
writes change artifacts.
