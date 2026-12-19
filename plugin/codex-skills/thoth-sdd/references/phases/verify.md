# Verify

Every change needs final verification of the actual diff and focused checks
against accepted outcomes. Load [final-verifier](../../../final-verifier/SKILL.md)
for the review procedure and supply its absolute `SKILL.md` path in `SKILLS`
when assigning a reviewer. For small work use focused root verification, or an
optional independent recordless review. In the full plugin use Oracle for that
optional review. For substantial work requiring Oracle review the first final judgment
uses a fresh independent read-only Oracle, even if root wrote the change. Judge
only the named R-n risks and regressions in what they touch; root closes other
S-n outcomes with focused-check evidence.

The Oracle treats evidence reported by root or the writer as claims. It inspects
frozen inputs, reruns or inspects the decisive checks itself, and looks for
counterevidence. Prefer focused checks over full suites unless a risk requires a
full suite.

Record-bound reviews return at most three blocking findings per round, each
citing S-n or R-n. Uncited issues and issues outside the scope of cited S-n/R-n
are nonblocking cautions. Recordless findings need no citations. In the full
plugin, no writer approves their own work. Report independent review as
unavailable only if the user prohibits delegation or review,
or no Oracle is available. Do not claim independent PASS or archive without
required independent review.

## Full plugin with focused root checks

For a planned `root-focused` record, confirm risk remains low and no independent
review is requested or required. Reclassify if that changes. Run `verify` as
below, then record concrete PASS checks and evidence for every S-n and current
Source baselines. Set `**Archive**: READY` only with complete evidence. Run
`archive.mjs` without a mode flag. Skip the Oracle procedure below. This is
verification by root, never independent approval or a fallback for a gate.

## Skills-only workflow

For a substantial record explicitly declared `standalone-native` or
`standalone-self`, run the same `verify` command below with the matching
`--review-mode` flag. Freeze the scope, diff and record; use the selected review
procedure and distinct receipt in [final-verifier](../../../final-verifier/SKILL.md#skills-only-native-or-documented-self-review).
Root records evidence for every S-n, keeps current reviewed `Source` baselines
and sets `**Archive**: READY` only after a current PASS. Retry only prior findings
and repair-diff regressions in the same modality; stop after three consecutive
FAIL rounds as below. Then use the matching standalone flag in `thoth-archive`.
Skip the Oracle-only handling below; no hook or envelope is involved.

## Bind the committed candidate

For an active Git record requiring Oracle, keep the [original base tree](plan.md#freeze-the-base-for-a-git-oracle-review).
Commit every intended change, including new files, before review. Inspect
`git diff <base-tree> HEAD` and local status. Separate unrelated work and
resolve unexpected commits. The review covers the net committed project
change, including names, modes and object IDs, excluding just the active
record. The record prefix covers that file separately.

1. Run the verify command below. With the base but no binding yet, expect
   `SDD-CANDIDATE` and a computed `candidateSha256`. Resolve any other errors.
   Put one visible `**Review candidate**: sha256:<candidateSha256>` in
   Decisions. Rerun verify and require success before requesting review.
2. Give Oracle the base and candidate. Oracle independently runs verify and
   inspects this diff. Root reruns verify when accepting the result, including
   on resume. A matching envelope alone cannot establish current code.
3. Archive recomputes the range. A changed result or pending index/worktree
   edit on a reviewed path blocks closure. Preserve unrelated local edits.
   After drift, reconcile scope and checks, refresh the binding and require a
   new independent judgment. Never attach an old PASS to a refreshed prefix.
   A repair retry still covers the prior findings and repair regressions.

A missing Git object or inaccessible repository blocks verification. Outside
Git use the existing reviewed Source baselines. Historical archives are not
compared with today's checkout. Recordless, root-focused and standalone
checks keep their own procedures.

## Request and validate the gate

The following Oracle steps apply only when a final Oracle review is required.

For substantial work, first run `node "<skill-dir>/scripts/validate.mjs" --change .thoth/changes/<id>.md --through verify --json`.
It checks the complete plan, completed tasks, plan-review disposition and authorization,
and current reviewed sources. Include at least one reviewed `Source` entry, and
exactly one for each canonical spec affected by a delta: its SHA-256 or `absent`
if no canonical spec exists. Final evidence and Archive may remain placeholders.
Root-owned bookkeeping is not part of the Oracle judgment.

Oracle returns exactly one fenced `thoth-result` JSON envelope as its entire
final message, with `role: "oracle"`, `review.kind: "final-verification"`, and
`review.verdict: "PASS" | "FAIL" | "BLOCKED"`. PASS needs `status: "complete"`
and no blocking risks. FAIL reports findings; BLOCKED means an actual inability
to finish, not an invalid result or exhausted format repair. Record-bound review
includes `reviewedRecord` and `reviewedRecordSha256` (64 lowercase hex characters
hashing exact UTF-8 record bytes before the case-sensitive `## Authorization`).

Use the harness-delivered `thoth-gate-verdict` per the entrypoint's
**Specialist result validation**. Check assigned mode and binding on every verdict
before approving, routing repairs, or counting a retry round. For record-bound
final verification require the assigned record, `mode:"record"`, and
`recordDigest:"match"`; if digest agreement is unavailable, independently hash the
record prefix and compare, without rerunning the validator. Use the compact CLI
fallback only when no verdict was delivered: validate the unchanged result with
`--review-kind final-verification --record-sha256 <hex>`
using the independently calculated digest. Claude Code verdicts arrive with
Subagent hand-back reports (foreground or background; match `agent` to the
result's `agentId`) and completed foreground `Agent` results whose content carries the report.
For deliveries without a verdict, use the compact CLI fallback above.

For recordless final verification require `mode:"no-record"`, null `record` and
`recordSha256`, and `recordDigest:"none"`. Oracle omits both `reviewedRecord` and `reviewedRecordSha256`.
In fallback only, root passes `--no-record`. Do not combine `--no-record` with
`--record-sha256` or plan-review.

## Record PASS and archive

Order: `verify` → fresh first final Oracle → root validates and embeds PASS → `archive.mjs` validates and archives.
Confirm independence, provenance, scope, checks, and a validated PASS whose digest matches
the current record. Root pastes the unchanged final-verification envelope under `**Oracle envelope**:`
(post-PASS bookkeeping in Verification; no new review). Plan-review envelopes are not embedded.
No other envelope marker or `thoth-result` fence belongs in the record.

In Verification, root records evidence for every S-n as `- S-n: PASS | check | evidence`.
Group several outcomes in one row when the evidence covers each. Keep the current
`Source` entries and set `**Archive**: READY`. Archive validation requires exactly
one valid PASS envelope matching the record path and prefix digest. The envelope
is the sole authority for the verdict and reviewed digest. Keep it unchanged when
archiving. Changes before `## Authorization` invalidate the digest; edits to
Authorization or Verification alone do not require re-review if implementation,
provenance, and source baselines remain current. Keep all post-PASS bookkeeping
in Verification, not in task rows or a separate report.

## Repair and retry

Plan review OKAY/REJECT judges the record; root repairs a validated REJECT.
Final verification PASS/FAIL judges the implementation. A mode or binding mismatch
is invalid: use the format-only repair path, never route it as findings or count
it as a FAIL/REJECT round. Invalid results, FAIL, BLOCKED, and diagnosis/advice
reviews do not authorize archive. On a validated FAIL, root records remaining
acceptance-linked work in the substantial record when one exists, otherwise in
the brief in-session small plan. Root repairs directly by default. Delegate only under the same ownership criteria. The writer
cannot approve the repair.

Retry independent verification, scoped to the prior findings ledger and repair-diff
regressions. A same-gate retry may continue the same Oracle only with native
continuation; otherwise give a fresh Oracle the ledger.
Stop after three consecutive REJECT or FAIL rounds on one gate; ask the user to
amend S-n/R-n, split, accept risk, or continue. Material changes in intent, scope or risk
reopen understanding, classification and planning before further implementation.
