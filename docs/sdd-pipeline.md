# Proportional SDD pipeline

This guide describes the full plugin unless noted. If you only installed the
skills, see [Run with only the workflow skills](#run-with-only-the-workflow-skills).

**Explore ↔ resolve uncertainty → classify → plan → implement task by task →
verify → archive.** Every change explores current behavior and constraints, then
settles intent, non-goals, and observable acceptance using evidence or safe
bounded assumptions. Neither phase forces a document, specialist, or interview.
Ask only for material human-owned decisions that cannot safely be inferred;
unresolved material decisions block dependent classification, planning, and
implementation.

Use local evidence or current primary web sources as needed. In grill-me style
rounds, group independent decisions with settled prerequisites, recommend an
answer and explain the trade-off. Return to exploration when an answer raises
a new factual question. Hold dependent decisions until the evidence arrives.
A clear request can finish the loop in one pass without an interview.

When asking, state the recommendation if there is a safe option. If a question
is unanswered (empty response, unavailable tool, or timeout), don't repeat it
unless new information changes the decision. For technical, reversible,
in-scope choices, follow the recommendation and log the assumption in Decisions,
Log, or the small in-session plan. Human-owned decisions stay pending and are
reported while independent work continues. These include unsettled intent or
scope, destructive or irreversible actions, security, push/PR/merge/release,
spending, and substantial implementation authorization. Never invent an answer,
missing fact, or secret. Cancellation, denial, and `Stop` prevail.

## Run with only the workflow skills

Copy all six complete directories from [`skills/`](../skills/README.md) into one
skills root supported by your harness. Keep their sibling paths intact and use
Node.js >=22.19 for the bundled scripts. Use `thoth-init` if the project lacks
`.thoth/` governance, then start with `thoth-sdd`. Existing project rules still
apply; initialization does not amend them.

Use the same phases, direct authorization, task checks and single record.
Delegate through your harness when allowed and useful, or work directly. No
Thoth agents, progress tool, plugin hooks or external skills are required.
Optional plan review is advice, not Oracle `OKAY`: after direct authorization
record the formal gate as `NOT_REQUESTED`. Conditional Oracle consent still
requires the Oracle gate or a new direct authorization where allowed.

For substantial changes choose the mode explicitly in Decisions before plan
validation, following [thoth-sdd](../skills/thoth-sdd/SKILL.md#workflow-mode):

- `standalone-native`: Prefer a fresh, independent read-only native reviewer.
- `standalone-self`: If native review is unavailable or delegation is prohibited,
  perform a separate, documented self-review only where governing rules allow it.

Use the matching `--review-mode` flag when validating and archiving. Remove the
Oracle marker and fence from the template. On a current PASS, record the distinct
[standalone receipt](../skills/final-verifier/SKILL.md#skills-only-native-or-documented-self-review),
passing S-n evidence and current source baselines, then run `thoth-archive` with
the same flag. Never switch from the full-plugin gate to standalone because
Oracle or its delivery failed. Small changes need no receipt or archive.

## Classify after understanding

Use the resume test: **small** only if a new session could resume from the
original request and `git diff` alone and risk is contained. Otherwise the
change is **substantial**. Any named high risk forces substantial; file count
never classifies. Before the first implementation edit or writer dispatch, root
states its classification with the resume-test reason and the plan (scope,
owner, focused checks). Root is the default owner, regardless of task size or
domain. Small work keeps this brief plan in session, with no persistent record
or separate plan or archive phase. Read-only answers and quick lookups need no
checkpoint. Material changes in intent, scope, or risk reopen understanding,
classification, and any necessary planning.

## Plan in one substantial-change record

Root creates `.thoth/changes/<id>.md` with a safe lowercase kebab-case ID. Keep
these sections in order: **Log** (verbatim request first), **Specs** (intent,
non-goals, and numbered S-n acceptance outcomes), **Decisions**, **Risks**
(named high R-n risks citing S-n, or `- None.`), **Deltas**, **Plan**,
**Authorization**, and **Verification**. In Plan, state the approach and use one
checkbox row `- [ ] S-n: <one outcome>` per independently acceptable unit,
indenting only relevant details such as owner, writes, and focused checks.
No aliases, sidecar specs, plans, reports, evidence directories, or execution
wrappers, even temporarily.

Root alone authors and validates the record. Children may provide planning
context. Implementation starts only after authorization, and children never
write `.thoth/changes/`.

After `plan` validation, `ready` is a checkpoint, not a phase. Summarize the
plan. If the request or goal already authorizes implementation, ask no ready
question. Otherwise ask once: `Implement` / `Review plan, then implement if OKAY`
/ `Stop`. Recommend review when the plan names high risks; otherwise recommend
`Implement`. Choosing review gives conditional consent: a validated Oracle
`OKAY` permits implementation without another question. If no answer arrives,
root may run the read-only review while implementation waits, but its `OKAY`
never grants authorization. Repair `REJECT` under the bounded retry rules;
cancellation, denial, and `Stop` prevail even after authorization. Record the
plan-review disposition as `OKAY` or `NOT_REQUESTED`, and mark implementation
`AUTHORIZED` only once authorized.

## Resume work

On a request to continue, find the intended feature using project-scoped
memory and active records. A memory handoff points to the record without
copying it. If memory is missing or stale, recover from unambiguous local
evidence. Resolve conflicts and multiple plausible changes before writing.
Never let a handoff override a stop, change the scope or authorize a change.

The plan validator returns a read-only `resume` hint for a valid active plan.
Check the indicated one-based task position and S-n against current Git status,
committed work, authorization and tests. Resume the first unfinished authorized
unit, or the applicable verification step when all tasks are done. Do not
repeat work already supported by current evidence. See the
[resume rules](../skills/thoth-sdd/SKILL.md#resume-an-interrupted-change).

## Implement task by task

For a tracked Worker assignment, point to the active record, exact task row
and linked S-n. Worker reads those requirements before editing, preserves
literal examples and corrections, and returns evidence by ID. A gap or
conflict goes back to root. Without a record, quote the relevant user request
verbatim. Always redact secrets and exclude injected content.

Test first for behavior changes. Run focused checks and accept each result
before dependent work starts. Root makes one local commit per accepted verified
substantial task unit before final review; no commit SHA goes in the record.
Push, PR, and merge require separate explicit authorization.

## Verify and archive

Small work uses focused root verification or an optional recordless Oracle.
Substantial work requires final verification even when root wrote the change.
A change that spans sessions with contained low risk can use focused checks.
Before plan validation, put `**Final review mode**: root-focused` in Decisions,
use `**Risk**: low`, and put only `- None.` under Risks. Remove the Oracle marker
and fence. Run the usual validator and archive commands without a mode flag.
Root supplies evidence for every S-n, with no independent verdict.

If the risk is higher, a risk is named, or independent review is required or
requested, omit the mode field and retain the Oracle gate. Never switch to
focused checks because a review failed or was unavailable.
A fresh independent Oracle gives the first judgment on named R-n risks and
regressions in what they touch. Give the Oracle the absolute
[`final-verifier` skill](../skills/final-verifier/SKILL.md) path in `SKILLS`.
Root closes other S-n outcomes with focused-check evidence. No self-approval.

Use the installed `thoth-sdd` validator on the substantial record:

```text
node "<skill-dir>/scripts/validate.mjs" --change .thoth/changes/<id>.md --through <explore|plan|verify|archive> --json
```

- `explore`: record identity and Log.
- `plan`: settled scope and risks, deltas, and task coverage for every S-n.
- `verify`: completed tasks, plan-review disposition, implementation
  authorization, and current reviewed sources. Run before final Oracle review.
- `archive`: `archive.mjs` runs this validation itself; no separate pre-run is
  needed. It requires evidence for every S-n, current source baselines,
  and `Archive: READY`. The Oracle route also requires exactly one valid final
  Oracle PASS envelope bound to the record path and current prefix digest.

### What a Git Oracle PASS covers

Before implementation, put the original Git tree ID from
`git rev-parse "HEAD^{tree}"` in Decisions as `**Review base tree**: <tree-id>`.
Commit all intended work, including new files. Inspect the range and pending
changes. Run verify to get `candidateSha256`, put
`**Review candidate**: sha256:<candidateSha256>` in Decisions, then require
a successful verify before dispatch. Both lines are in the reviewed prefix.
Keep the same base through repairs and resumption.

The digest covers the net change from that base to HEAD, including Git paths,
modes and blob identities. Only the active record is excluded. A commit that
changes this result or a pending index or working-tree edit on a reviewed path
blocks acceptance and archive. Leave unrelated local changes untouched.
Oracle independently verifies the range. Root rechecks on receipt and resume,
and archive validates again before applying deltas. After drift, reconcile the
change and require a fresh judgment. The previous envelope cannot authorize
a new binding. Outside Git, reviewed sources remain the freshness check.
See the [candidate procedure](../skills/thoth-sdd/references/phases/verify.md#bind-the-committed-candidate).

### Record the result

For Oracle review, paste the validated envelope unchanged in Verification. It is the sole authority
for the verdict and reviewed digest; do not copy these or add reviewer or
independence fields. Record focused PASS evidence for every S-n, grouping them
when one check covers several (for example, `- S-1, S-2: PASS | check | evidence`).
Keep the `Source` baseline entries and set `Archive: READY` after recording PASS
and all evidence. The digest covers exact UTF-8 bytes before `## Authorization`;
edits within that prefix invalidate PASS. Authorization or Verification edits
alone do not if implementation, provenance, and reviewed sources remain current.

Run `thoth-archive`'s `archive.mjs` to validate, transactionally apply only declared
exact-title requirement deltas to `.thoth/specs/<capability>/spec.md`, and move
the unchanged record to `.thoth/changes/archive/YYYY-MM-DD-<id>.md`. Convert
legacy active record layouts before final verification; leave historical archives
unchanged. Unsafe IDs, collisions, and symlinked ancestors fail closed.

## Ownership and native execution

Root owns user intent, classification, material decisions, acceptance, and
synthesis. It handles research, design, implementation and repair directly by
default. Delegate when explicitly requested, when the benefit outweighs the
handoff or when independent judgment is required. Worker can design, implement
and verify one bounded outcome using relevant skills. A Worker assigned an
entire feature returns it to root for a narrower scope before editing. Oracle
provides non-writing advice or independent gate judgments, never repairs.

Keep a behavior, its tests and documentation together. The substantial plan
shows which parts can overlap and where one needs another's result. Root can
work alongside multiple Workers when independent parts have agreed interfaces,
disjoint edits and enough benefit to justify coordination. Root accepts each
result before dependent work starts and owns integration.

Even a discovery-only agent may have write access. If technical isolation is
required, confirm it before dispatch. Children do not delegate.

Keep one writer per mutable surface. Stay within native capacity and accept
only terminal native results. If concurrency is unavailable or uncertain,
report the limitation and work sequentially. Thoth supplies no scheduler or
lifecycle mirror. Root keeps reviewed commits and preserves operator-selected
model and effort, including max. Honor
explicit direct-work or no-delegation instructions. If the user prohibits
delegation or review, or no Oracle is available, report independent review as
unavailable and do not claim independent PASS or archive.

Each assignment needs one independently checkable outcome, exact known source and
skill paths, focused checks, and a return/stop condition. Root responds to native
attention or a missed agreed milestone by inspecting progress and steering,
narrowing, or stopping safely. Two consecutive attempts without new evidence or
progress require a partial result, not another loop. A timeout is not a progress
plan. Use native notifications/waits, not polling or custom timers.

Freeze relevant inputs before final validation, reuse fresh checks for unchanged
inputs, and reconcile background commands before returning. Late notifications
must preserve the substantive handoff. See the [implementation phase](../skills/thoth-sdd/references/phases/implement.md)
for the bounded execution procedure. These safeguards are instructions, not a
runtime guarantee of latency or model compliance.

Use the installed bundled skills and existing project commands. Routine work
reads `.thoth/constitution.md`; active durable specifications live under
`.thoth/specs/`. `thoth-init` preserves existing governance and creates only
missing minimum `.thoth/` paths. Historical `.thoth/history/openspec/` content is
not active workflow state. Missing installed contracts are reported as
installation drift; SDD execution does not install skills, invoke the product
CLI, or access the network.

## Oracle findings and retries

Plan review OKAY/REJECT judges the record; root repairs REJECT and reruns affected
checks. Final PASS/FAIL judges implementation. On FAIL, root logs remaining
acceptance-linked work in the record or small in-session plan, then repairs it
directly or delegates to the owning writer under the same criteria. No
writer self-approves.

Each record-bound gate round allows at most three blockers, each citing S-n or
R-n; uncited issues are nonblocking cautions. Recordless verification does not
require citations. The first judgment of each gate uses a fresh independent
Oracle. After a gate repair, the independent retry covers only the prior findings
ledger and repair-diff regressions. Continue the same Oracle only for a same-gate
retry when supported natively; otherwise give a fresh Oracle the ledger. Stop
for unresolved human-owned blockers. After three consecutive REJECT or FAIL
rounds on a gate, stop and ask the user to amend S-n/R-n, split, accept risk,
or continue. Risk acceptance does not replace a required PASS.
