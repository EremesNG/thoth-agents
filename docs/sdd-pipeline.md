# Proportional SDD pipeline

**Explore → resolve uncertainty → classify → plan → implement task by task →
verify → archive.** Every change explores current behavior and constraints, then
settles intent, non-goals, and observable acceptance using evidence or safe
bounded assumptions. Neither phase forces a document, specialist, or interview.
Ask only for material human-owned decisions that cannot safely be inferred;
unresolved material decisions block classification and implementation.

Whenever the orchestrator asks a choice question with a meaningful recommended
action, it states that recommendation. Track confirmed answerless native returns
per question: after the first and second, repeat the same question without
starting dependent work; after the third, select the recommendation. Explicit
answers and `Stop` win. Pending, unavailable, failed, interrupted, or
host-prohibited attempts do not count; report higher-priority host limits without
claiming unmade attempts or an explicit user choice. Never fabricate requested
facts or secrets. For unresolved human-owned intent, recommend safe deferral so
the decision remains open.

## Classify after understanding

Use the resume test: **small** only if a new session could resume from the
original request and `git diff` alone and risk is contained. Otherwise the
change is **substantial**. Any named high risk forces substantial; file count
never classifies. Before delegating or implementing small work, root states a
brief in-session plan (scope, owner, focused checks); there is no persistent
record or separate plan or archive phase. Material changes in intent, scope, or
risk reopen understanding, classification, and any necessary planning.

## Plan in one substantial-change record

Root creates `.thoth/changes/<id>.md` with a safe lowercase kebab-case ID. Keep
these sections in order: **Log** (verbatim request first), **Specs** (intent,
non-goals, and numbered S-n acceptance outcomes), **Decisions**, **Risks**
(named high R-n risks citing S-n, or `- None.`), **Deltas**, **Plan** (approach
and one task row per independently acceptable unit, citing S-n),
**Authorization**, and **Verification**. No aliases, sidecar specs, plans,
reports, evidence directories, or execution wrappers, even temporarily.

Root alone authors and validates the record. Specialists may provide planning
context. Implementation starts only after authorization, and specialists never
write `.thoth/changes/`.

After `plan` validation, `ready` is a checkpoint, not a phase. Summarize the
plan and always offer `Review plan with Oracle (Recommended)` or
`Proceed without review`, even with prior implementation authorization.
`SKIPPED` requires `EXPLICIT_SKIP`; `OKAY` requires `EXPLICIT_REVIEW` or
`DEFAULT_REVIEW_AFTER_3`. Review never authorizes implementation. Keep the
`Implement (Recommended)` / `Stop` decision separate, honoring prior explicit
authorization and any later explicit `Stop`.

## Implement task by task

Test first for behavior changes. Run focused checks and accept each result
before dependent work starts. Root makes one local commit per accepted verified
substantial task unit and records the SHA in its task row before final review.
Push, PR, and merge require separate explicit authorization.

## Verify and archive

Small work uses focused root verification or an optional recordless Oracle.
Substantial work requires final verification even when root wrote the change.
A fresh independent Oracle gives the first judgment on named R-n risks and
regressions in what they touch. Root closes other S-n outcomes with
focused-check evidence. No self-approval.

Use the installed `thoth-sdd` validator on the substantial record:

```text
node "<skill-dir>/scripts/validate.mjs" --change .thoth/changes/<id>.md --through <explore|plan|verify|archive> --json
```

- `explore`: record identity and Log.
- `plan`: settled scope and risks, deltas, and task coverage for every S-n.
- `verify`: completed tasks, review selection, implementation authorization,
  and current reviewed sources. Run before final Oracle review.
- `archive`: per-S-n PASS check/evidence, `Archive: READY`, and exactly one
  unchanged valid final Oracle PASS envelope matching the record path and
  reviewed SHA-256. Run after root records PASS, before moving the record.

The digest covers exact UTF-8 bytes before `## Authorization`; edits within
that prefix invalidate PASS. Authorization or Verification edits alone do not
if implementation, provenance, and reviewed sources remain current. Keep final
evidence and archive readiness only in Verification.

After archive validation, transactionally apply only declared exact-title
requirement deltas to `.thoth/specs/<capability>/spec.md` and move the same
record to `.thoth/changes/archive/YYYY-MM-DD-<id>.md`. Convert legacy active
records before final verification; leave historical archives unchanged. Unsafe
IDs, collisions, and symlinked ancestors fail closed.

## Ownership and native execution

Root owns user intent, classification, material decisions, acceptance, and
synthesis. It may investigate, implement, or repair directly. Delegate when it
helps: parallel independent work, isolating noisy discovery or research
(Explorer), independent judgment such as gates or difficult diagnosis (Oracle),
or a separate writer for a distinct surface (Designer for presentation and
creative work, Worker for engineering).

Keep one writer per mutable surface. For parallel delegation, dispatch independent
ready units within native capacity before waiting and accept only terminal native
results. Thoth supplies no scheduler or lifecycle mirror. Root keeps reviewed
commits and preserves operator-selected model and effort, including max. Honor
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
directly or delegates to the owning Worker or Designer when worthwhile. No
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
