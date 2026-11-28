# Plan

For substantial work, root translates settled intent into a compact technical
approach in `.thoth/changes/<id>.md`. Root alone creates, edits, validates and
corrects the record; specialists provide context, not record authorship. Capture
interfaces, mutable surfaces, decisions, dependencies, focused verification
seams, and declared durable deltas checked against the canonical baselines.
Name high risks as `- R-n: description (S-n)` citing accepted outcomes, or use
`- None.` if there are none.

Use one checkbox row `- [ ] S-n: ...` per independently acceptable task in Plan.
Cover every accepted outcome; repeat an S number when separate units contribute.
Indent the template details: exact known entrypoints; `SKILLS` (required names
and absolute `SKILL.md` paths or `none`); concrete accepted inputs and upstream
dependencies; produced output; owner, owned writes, and interface boundaries;
focused checks with observable PASS evidence; meaningful return milestone and
stop condition. Use `none` for read-only writes. Split separately acceptable
outcomes, not files; keep tiny cohesive work together. Root accepts producer
outputs before consumers start. Avoid duplicate discovery and auxiliary artifacts.

## Ready checkpoint

Audit the one record for measurable acceptance, consistency, and risk coverage.
Root repairs gaps and reruns affected checks; unresolved material gaps block
implementation. Run `node "<skill-dir>/scripts/validate.mjs" --change .thoth/changes/<id>.md --through plan --json`
on the complete plan including task rows. Passing is necessary, not sufficient:
review the approach and scope before declaring ready. Material changes reopen
understanding and classification.

At ready, summarize goal, acceptance, decisions, units, risks, and record path.
Always offer `Review plan with Oracle (Recommended)` / `Proceed without review`.
If selected, use the sibling `plan-reviewer` skill. Review is an optional gate
inside plan, not a phase. Preserve selection provenance and the separate
`Implement (Recommended)` / `Stop` decision according to the
[entrypoint](../../SKILL.md#ownership-and-decisions); do not start without authorization.
