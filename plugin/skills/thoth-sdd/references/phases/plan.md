# Plan

When [resuming](../../SKILL.md#resume-an-interrupted-change), reconcile the
selected record and inspect the plan validator's read-only `resume` hint.
Preserve existing decisions, grants, and completed units still supported by evidence.

For substantial work, root translates settled intent into a compact technical
approach in `.thoth/changes/<id>.md`. Root alone creates, edits, validates and
corrects the record; specialists provide context, not record authorship. Capture
interfaces, mutable surfaces, decisions, dependencies, focused verification
seams, and declared durable deltas checked against the canonical baselines.
Name high risks as `- R-n: description (S-n)` citing accepted outcomes, or use
`- None.` if there are none.

Use one checkbox row `- [ ] S-n: ...` per independently acceptable task in Plan.
Preserve exact user literals, examples and corrections in the affected S-n,
redacting secrets. Reopen the affected rows when a requirement changes.
Cover every accepted outcome; repeat an S number when separate units contribute.
Indent only relevant details. For a delegated work unit, specify exact known
entrypoints; `SKILLS` (names and absolute `SKILL.md` paths or `none`); accepted
inputs and dependencies; output; owner, owned writes and interface boundaries;
focused checks with PASS evidence; and return milestone and stop condition. Use
`none` for read-only writes. Split separately acceptable outcomes, not files;
keep tiny cohesive work together. Use the existing rows to show which tasks
can overlap and which must wait for root to accept a producer's output: where it
matters, add `Needs` (none, or the output it waits for and why), `Produces` (what
others rely on) and `Writes`. Rows without a mutual need or a shared write can
run together. When a change crosses several layers, make the first task connect
the whole path end to end, then widen it.
Avoid duplicate discovery and auxiliary artifacts.

Choose the verification route now. In the full plugin, for low-risk work
tracked only for resumption, declare `**Final review mode**: root-focused`
in Decisions unless independent review is required or requested. Set
`**Risk**: low`, keep only `- None.` under Risks and remove the Oracle marker
and fence. Otherwise omit the mode and retain the Oracle gate. A new risk
reopens planning. Explicit skills-only modes retain their own requirements.

## Freeze the base for a Git Oracle review

Before the first implementation commit, record `git rev-parse "HEAD^{tree}"`
as a single visible `**Review base tree**: <tree-id>` line in Decisions. On
an unborn branch use the empty tree ID from `git hash-object -t tree --stdin`
with empty input. Keep the original base through resume and repairs. If work
already started, recover the tree preceding the first unit from Git history.
Resolve an uncertain boundary before review. Never advance it to hide changes.
This applies only to the full plugin's record-bound Oracle route in Git.

## Ready checkpoint

Audit the one record for measurable acceptance, consistency, and risk coverage.
Root repairs gaps and reruns affected checks; unresolved material gaps block
implementation. Run `node "<skill-dir>/scripts/validate.mjs" --change .thoth/changes/<id>.md --through plan --json`
on the complete plan including task rows. For skills-only work prepare the record
and add its matching `--review-mode` per [workflow mode](../../SKILL.md#workflow-mode).
Passing is necessary, not sufficient: review the approach and scope before
ready. Material changes reopen understanding and classification.

At substantial `ready`, show a concise plan summary (goal, acceptance, units and dependencies,
risks, record path). In skills-only work follow the
[plan advice and direct authorization procedure](../../../plan-reviewer/SKILL.md#skills-only-plan-advice).
In the full plugin, unless the request or goal already authorizes implementation,
ask one ready question: `Implement` / `Review plan, then implement if OKAY` /
`Stop`. Recommend review when named high risks exist, otherwise Implement.
Explicitly choosing review is conditional consent: a validated `OKAY` proceeds
without another question. With an unanswered ready question, root may run a
read-only review, but its `OKAY` leaves implementation authorization pending.
Cancellation, denial, and `Stop` prevail, including after authorization.
Use `plan-reviewer` for the optional read-only gate inside plan. Repair `REJECT`
under bounded gate retries. Record `Plan review: OKAY` or
`Plan review: NOT_REQUESTED`, and `Implementation: AUTHORIZED` only once authorized.
See the [autonomy rule](../../SKILL.md#ownership-and-decisions) for unanswered choices.
