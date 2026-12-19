---
name: final-verifier
description: Guides final verification of implemented Thoth SDD changes. Use for independent Oracle judgments in the full plugin or explicit standalone final review in a skills-only workflow.
license: MIT
compatibility: Requires the sibling thoth-sdd skill and Node.js >=22.19 for record validation and hashing.
metadata:
  author: thoth-agents
  version: "2.0"
---

# Final Verifier

Review the implemented change, not the plan in isolation. The review is read-only:
do not change source, repair findings, or write coordination artifacts. Root owns
acceptance, record edits, and archive. Read [Verify](../thoth-sdd/references/phases/verify.md)
for the root procedure and the [workflow mode](../thoth-sdd/SKILL.md#workflow-mode)
before choosing a review path. The full plugin uses the Oracle gate for
substantial work except declared low-risk `root-focused` checks, which root
handles directly. A missing tool, invalid verdict, or failed review never permits
a downgrade to standalone.

## Review the frozen inputs

1. Identify the actual reviewed diff and base, current applicable governance,
   accepted outcomes, and named risks. For a record-bound review, read the assigned
   flat record and bind the result to its current path and digest. Root first runs
   its `verify` validator, with the selected mode flag only for standalone.
   Root alone owns record validation and acceptance. The reviewer may repeat
   checks read-only. For an active Git Oracle record, rerun verify as an
   independent evidence check
   and check the [committed candidate](../thoth-sdd/references/phases/verify.md#bind-the-committed-candidate)
   against the actual base, diff and current HEAD before PASS. Confirm the
   base includes every intended unit and flag any omitted pending work.
2. Judge only the named R-n risks and regressions in what they touch; root closes
   other S-n outcomes with focused-check evidence. For a recordless small change,
   judge the assigned outcomes. Treat writer and root summaries as claims. Inspect
   the actual diff and affected boundaries, look for counterevidence, and rerun
   or inspect decisive checks yourself. Prefer focused checks; report the method,
   result, evidence anchors, and any gap. No blanket approval based on test count.
3. Return PASS only when the review is complete with no blocking findings. FAIL
   identifies blockers; BLOCKED explains what prevents judgment. For a record-bound
   review return at most three blocking findings, each citing S-n or R-n and giving
   the location, consequence, and smallest repair; uncited or out-of-scope issues
   are cautions. Recordless blockers need no IDs. Retry only the prior findings
   ledger and repair-diff regressions; do not lower the standard after a failure.

For a bound review, hash exact UTF-8 record bytes before the case-sensitive
`## Authorization` heading (do not normalize BOM or line endings). This one-line
command uses the same helper as the sibling validator; replace both paths:

```text
node --input-type=module -e "import { readFileSync } from 'node:fs'; import { resolve } from 'node:path'; import { pathToFileURL } from 'node:url'; const { recordPrefixSha256 } = await import(pathToFileURL(resolve(process.argv[1])).href); console.log(recordPrefixSha256(readFileSync(process.argv[2], 'utf8')));" "<skills-root>/thoth-sdd/scripts/record-digest.mjs" ".thoth/changes/<id>.md"
```

## Full plugin: Oracle result

Root assigns a fresh independent read-only Oracle and supplies this skill's
absolute `SKILL.md` path, the reviewed scope, evidence inputs and record path (or
explicitly no record). The writer, a prior consultant, or a generic native
reviewer cannot substitute. Oracle returns exactly one `thoth-result` JSON
fence, using the assigned Oracle return contract (`role: "oracle"`,
`review.kind: "final-verification"`, `review.verdict: "PASS" | "FAIL" | "BLOCKED"`).
PASS requires `status: "complete"` and no blocking risks. Supply
`reviewedRecord` and `reviewedRecordSha256` for a record-bound assignment; omit
both for recordless. Root validates the unchanged result per
[Verify](../thoth-sdd/references/phases/verify.md#request-and-validate-the-gate);
archive requires a validated independent PASS in this mode.

## Skills-only: native or documented self-review

For substantial work, prefer a fresh, independent read-only native reviewer
when available and permitted. Give it this skill's absolute `SKILL.md` path, the
record, assigned mode, frozen diff, named risks and evidence. Use native
read-only permissions if the harness offers them. Do not assume a named plugin
role, hook, or Oracle envelope. Where governing rules allow self-review and a
native reviewer is unavailable or delegation is prohibited, root performs the
same review as a separate pass over the frozen diff. Label it self-review and
explain why native independent review was not used. If review is prohibited or
stricter governance requires independence, do not self-review around that block.
For small work, report direct focused verification in session; optional native
review needs no record or receipt.

A standalone reviewer returns the verdict, record path and digest, actual
reviewer, basis for native independence or permitted self-review, and concrete
check evidence. Root confirms scope, provenance, current binding and evidence;
a claim in the receipt is not proof of independence. FAIL or BLOCKED cannot be
archived. Repair and re-review in the same modality and under the same three-round
stop rule as the full plugin. A failed, unavailable (after selection), or
malformed result is not a reason to switch modes to obtain PASS.

After accepting a current PASS, root puts exactly this marker and one receipt
in the record's `## Verification`, replacing the examples with actual values.
Use the declared mode, seven nonempty single-line fields in this order, and the
original project-relative active record path with `/` separators. There must be
no Oracle marker, `thoth-result` fence, or legacy Oracle verdict fields anywhere
in the standalone record.

**Standalone review**:

```thoth-standalone-review
Mode: standalone-native
Reviewed record: .thoth/changes/<id>.md
Reviewed record SHA-256: <64 lowercase hex>
Verdict: PASS
Reviewer: <actual reviewer identity or native session reference>
Basis: <how independence was established or why self-review was permitted and needed>
Evidence: <decisive check outcomes and evidence anchors>
```

Root records passing coverage of every S-n, retains current `Source` baselines,
and sets `**Archive**: READY`. Any edit before `## Authorization` invalidates the
receipt; source or implementation drift also requires fresh review. See
[thoth-archive](../thoth-archive/SKILL.md) for the matching explicit archive flag.
