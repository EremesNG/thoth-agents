---
name: thoth-sdd
description: Governs SDD changes, including the single ID-named record for substantial work. Use for any change requiring proportional understanding and risk-aware classification, whether small or substantial.
license: MIT
compatibility: Requires Node.js >=22.19 for bundled product validation.
metadata:
  author: thoth-agents
  version: "2.0"
---

# Thoth SDD

The seven phases are **explore → resolve uncertainty → classify → plan → implement task by task → verify → archive**. Plan and archive apply only to substantial work; authorization and final verification apply to every change.

1. **Explore** proportionally to understand current behavior, constraints, and uncertainty.
2. **Resolve uncertainty**: settle the intended outcome, non-goals, and observable
   acceptance. Use evidence or safe bounded assumptions that preserve intent. Ask
   only for material human-owned decisions that cannot safely be inferred.
3. **Classify** using the resume test. **Small** only if a new session could
   resume from the original request and `git diff` alone and risk is contained.
   Otherwise the work is **substantial**. Any named high risk forces substantial;
   file count never classifies. For small work state a brief in-session plan
   (scope, owner, focused verification) before delegation or implementation;
   no persistent record or separate plan or archive phase.
4. **Plan** substantial work in one record. Validate the full plan at its
   `ready` checkpoint, offer optional Oracle plan review, and keep
   `Implement (Recommended)` / `Stop` separate from review.
5. **Implement task by task** after authorization. Test first; use focused checks
   and accept each result before dependent work.
   For substantial work, root commits each verified unit locally and records its `Commit:` SHA before final review.
6. **Verify** every change. Use focused root verification for small work (optional
   recordless Oracle). For substantial work, the first final judgment uses a
   fresh independent Oracle: judge only named R-n risks and regressions in what
   they touch; close other S-n outcomes with focused-check evidence.
7. **Archive** substantial work after independent PASS and successful archive
   validation, applying only declared durable deltas.

Explore and resolve force no document, agent, or interview, but both must precede
classification. An unresolved material decision blocks classification and
implementation; a user request cannot bypass understanding. Material changes
in intent, scope, or risk reopen understanding, classification, and any necessary
planning before more work. Never silently settle
material product, architecture, security, or destructive choices. Do not
auto-increment package versions. Use native harness lifecycle and status; never
build a scheduler, state mirror, or process tooling.

## Ownership and decisions

Root is the sole record author at every stage: it creates, edits, validates and
corrects the record. During planning, specialists supply context within their
full role scope; root never assigns them to create, modify or correct SDD files.
Record authorship is coordination, not a direct-work allowance for discovery or
implementation. Implementation writers start only after authorization and never
write `.thoth/changes/`.

Root owns user intent, scope, material decisions, classification, and final
acceptance. Root also owns completing understanding, while the specific discovery
ownership policy determines who gathers evidence; that policy takes precedence
over generic permission for root to inspect directly. Choose an implementation
owner from the actual task shape after classification, following
specialist-default ownership and bounded direct-work exceptions.
Root retains known low-risk mechanical work, including reviewed commits, without
rediscovery.
Explicit direct-work or no-delegation instructions win. Preserve operator-selected
model and effort, including max. Keep one writer per mutable surface.

Every orchestrator choice with a meaningful recommended action states that
recommendation. Track confirmed answerless native returns separately per
question: after the first and second, repeat the same question without starting
dependent work; after the third, select the recommendation. Explicit answers win
and explicit `Stop` always wins. Pending, unavailable, failed, interrupted, or
host-prohibited attempts do not count. Report higher-priority host limits
accurately; do not claim three returns or an explicit user choice when they did
not occur. Never invent missing facts or secrets. When a human-owned choice
remains unresolved, a safe deferral can be the recommendation and leaves the
decision open.

At substantial `ready`, show a concise plan summary (goal, acceptance, decisions,
units, risks, record path), then always offer `Review plan with Oracle (Recommended)`
or `Proceed without review`, even if implementation was already authorized.
Silence never skips review. Run a read-only review only when selected; record
`EXPLICIT_REVIEW`, `EXPLICIT_SKIP`, or `DEFAULT_REVIEW_AFTER_3` separately from
implementation authorization. `SKIPPED` requires `EXPLICIT_SKIP`; `OKAY` requires
explicit review or the third-return default. Offer `Implement (Recommended)` /
`Stop` separately after validated `OKAY`, or after an explicit skip if authorization
is still needed. Honor prior explicit authorization and any later explicit `Stop`.
Review is not authorization or final verification. No writer approves their own
work. If delegation is forbidden, perform authorized work directly, report
unavailable independent review, and never claim independent PASS or archive.

## Oracle gates and bounded retries

Plan review OKAY/REJECT judges the record; root repairs REJECT in the same
record and reruns affected checks. Final verification PASS/FAIL judges the
implementation; the owning Worker or Designer repairs FAIL unless the user
explicitly directs root. Root tracks remaining acceptance-linked work in the
record or small in-session plan; see the [verify phase](references/phases/verify.md).

Record-bound gates allow at most three blocking findings per round, each citing
S-n or R-n in its description; uncited issues are nonblocking cautions. Recordless final verification
does not require citations. The first judgment of each gate uses a fresh independent
Oracle. Scope retries to the prior findings ledger and repair-diff regressions.
Only a same-gate retry may continue that Oracle when the harness supports native
continuation; otherwise give a fresh Oracle the ledger. Stop for an unresolved
human-owned blocker. After three consecutive REJECT or FAIL rounds on one gate,
stop and ask the user to amend S-n/R-n, split, accept risk, or continue. Accepting
risk does not substitute for a required independent PASS.

## Bounded execution

Root uses the harness progress tool (Pi `todo`, Claude `TodoWrite`, OpenCode
`todowrite`, Codex `update_plan`) to show SDD progress. Before implementation,
create one item per remaining applicable stage:
explore/resolve/classify/plan (where applicable). Track ready, optional plan
review, and authorization as checkpoints, not phases.
Pi `todo` may hold several in_progress items for concurrently active stages or
tasks (e.g. parallel delegated units); Claude `TodoWrite`, OpenCode `todowrite`
and Codex `update_plan` keep one in_progress item; complete each stage/task
immediately. At implementation, replace stage items with the record's task rows
plus final verification and archive (for small changes, use the settled work
steps plus verification). Keep one list per change; prefix items with the change
ID when several changes are active. This native progress view is not a sidecar
record and never replaces SDD gates or authorization.

Apply these rules across all workflow stages. Before every dispatch, list each
required skill by name and absolute `SKILL.md` path (global or project) in
`SKILLS`, or use `none`. Never assume child skill access. Resolve unknown paths
from visible catalog/context or known install roots; if unresolved, report a
blocker without dispatching. Children read supplied paths and report missing or
unreadable required paths without searching the user home or installing.

Each assignment names one independently acceptable outcome, exact known entrypoints,
concrete accepted inputs and dependencies, its produced result, owned writes and
interface boundaries, focused checks with pass evidence, and a meaningful return
milestone and stop condition. A task row names one outcome and may repeat an
`S-n` when useful; split phases with separately acceptable outcomes and keep
tiny cohesive mechanical edits together. Independent, precise Explorer questions
may run in parallel within native capacity; dependent questions wait until root
accepts the named upstream output. Do not duplicate discovery. Missing inputs or
interfaces, conflicting ownership, a new independent outcome, or material scope
growth returns bounded progress to root for reassessment before expansion. Root reacts to
native attention or a missed agreed milestone; a timeout is not a progress plan.
After two consecutive attempts without new evidence or progress, return the
smallest blocker rather than looping. Use native notifications/waits without
polling or custom timers. Freeze relevant inputs before final validation, reuse fresh checks,
and preserve substantive handoffs across late notifications. Load the
[implementation phase](references/phases/implement.md) for the concrete procedure.

## The sole substantial-change record

After substantial classification, root creates only `.thoth/changes/<id>.md`
from `<skill-dir>/templates/change.md`. Use a safe lowercase kebab-case ID; reject
Windows-reserved names and unsafe path components. Keep the template's sections
in order: Log (start with the verbatim request), Specs (intent, non-goals, and
numbered S-n acceptance outcomes), Decisions, Risks (named R-n high risks citing
S-n, or `- None.`), Deltas, Plan (approach and S-n task rows), Authorization,
and Verification. Do not create sidecar specs, plans, task lists, audits, review
or verification reports, evidence directories, worker reports, scripts, execution
wrappers, or evidence generators, including temporary ones.

A durable delta uses `- \`ADDED capability\` **Exact title** — Normative statement.`
(or `MODIFIED`, `REMOVED`, `RENAMED capability FROM Previous title`). Every
non-removal includes `  - GIVEN ...; WHEN ...; THEN ... .` Before review, verify
the exact canonical baseline under `.thoth/specs/<capability>/spec.md`. In the
same change record's Verification section, include exactly one reviewed source
entry for every affected capability: the existing file's `sha256:<digest>` or
`absent` if no canonical spec exists. `ADDED` may target either an existing or
absent capability; other operations require an existing matching baseline. The
validator checks each digest or reviewed absence at `verify` and `archive`,
not semantic quality.

Archiving moves the same record to `.thoth/changes/archive/YYYY-MM-DD-<id>.md`.
Preserve historical changes; collisions and symlinked ancestors fail closed.
Convert a legacy active record to the flat layout before final verification.

## Progressive phase loading

Resolve `<skill-dir>` as this SKILL.md's directory and `<skills-root>` as its
parent. Read only the current phase reference:
[explore](references/phases/explore.md), [resolve](references/phases/resolve.md),
[plan](references/phases/plan.md), [implement](references/phases/implement.md),
or [verify](references/phases/verify.md). Use this entrypoint for classification,
and sibling skills for plan review and archive. Use installed local assets only;
do not provision skills or run a network installer mid-workflow.

## Specialist result validation

Only Oracle gate assignments (plan-review and final-verification) return a
structured envelope. Before recording plan-review `OKAY` or final-verification
`PASS`, use the harness-delivered `thoth-gate-verdict` line for that result:
exactly one per delivered result; more than one, or one inside the envelope
fence, is invalid. No delivered verdict means the explicit fallback below,
not approval. Never re-emit the envelope to validate it when a verdict exists.

Require `valid:true` and `kind` matches the assignment. Plan review requires
`verdict:"OKAY"` and `record` null or the assigned record; ignore `mode` and
`recordDigest`. Final verification requires `verdict:"PASS"` plus:

- Record-bound final verification requires `record` = assigned record and
  `mode:"record"`, with `recordDigest:"match"`: the bundled validator hashed exact
  UTF-8 record bytes before `## Authorization`. A mismatch is no approval. If a
  valid verdict has `recordDigest:"unavailable"`, independently calculate the
  record-prefix SHA-256 and compare it with `recordSha256`; mismatch or inability
  to calculate means no approval. This checks digest agreement only: do not rerun
  the validator or re-emit the envelope.
- Recordless small-change final verification requires `mode:"no-record"`, null
  `record` and `recordSha256`, and `recordDigest:"none"`.

Record equality, `mode` and `recordDigest` checks apply only to final verification.
See the [verify phase](references/phases/verify.md).
Root copies the verdict and `recordSha256` into the record when there is one; final
verification uses that digest for `**Reviewed record SHA-256**`. Still judge
scope, evidence, checks, freshness, provenance, independence, and content.
Validation is not authorization.

Delivery differs by harness: Pi attaches verdicts to completion notifications,
`subagent_result`, and task-mode `subagent_run` (match `taskId`); OpenCode appends
them to completed foreground Oracle `subagent` tool output. OpenCode background
completions arrive automatically as `<subagent sessionID=... state="completed">`
messages without a `thoth-gate-verdict` line; root must use the explicit compact
validator fallback below. Delegate with `subagent` arguments `agent`,
`description`, `prompt`, optional `model`, `background:true` for independent work,
and `sessionID` to continue or steer a child, including while running. No
status polling tool exists; default nesting depth is 1. Claude Code verdicts arrive with Subagent hand-back
reports (foreground or background; `agent` is the agent id, match it to the Agent
result's `agentId`) and completed foreground `Agent` results whose content carries
the report. Other deliveries (e.g. background runs without hand-back) carry none;
use the explicit compact fallback below. Codex verdicts arrive only with
multi-agent v1 `wait_agent` results when plugin hooks are enabled and trusted;
`agent` is the status-map key, not proof of Oracle provenance. Multi-agent v2
delivers the Oracle's `FINAL_ANSWER` as an inter-agent message with no hook, so no
verdict arrives and root uses the explicit compact fallback below on the unchanged
result.

### Explicit compact fallback

Only when no verdict was delivered (hook unavailable/untrusted, a Codex multi-agent
v2 delivery, an OpenCode background completion, or a Claude background run without hand-back), resolve `<skill-dir>` from the installed
thoth-sdd SKILL.md directory, exactly as for `scripts/validate.mjs`, and run:

```text
node "<skill-dir>/scripts/validate-result.mjs" --review-kind <kind> [--record-sha256 <hex>] [--no-record] [--input <path>]
```

Supply the unchanged native result through stdin or an existing `--input <path>`;
never extract, rewrite, or wrap the envelope or create persisted evidence files.
The CLI prints only the compact summary, not the envelope. Set `--review-kind`
to the assigned `plan-review` or `final-verification`. For record-bound final
verification, independently calculate the expected record-prefix SHA-256 and
pass `--record-sha256 <hex>`. Apply the same kind-specific approval checks above;
the explicit expected digest supplies agreement if the CLI cannot read the
record itself. Root copies the accepted summary and digest into
the record. For Oracle final verification of a small change without a record,
root passes `--no-record`; Oracle omits both `reviewedRecord` and
`reviewedRecordSha256`. Do not combine `--no-record` with `--record-sha256` or
plan-review. Without `--no-record`, final verification requires both fields.

- Exit **0** means structurally valid only, not approval: apply the assignment,
  digest, content and provenance checks above.
- Exit **1** means no approval. Invalid delivered verdicts have the same rule.
  Allow at most one format-only repair request per assignment, shared with any
  runtime enforcement; it must not change findings or verdict. Exhaustion is a
  contract failure, never converted into an Oracle `BLOCKED` judgment.
- Exit **2** or an unavailable skill/validator means validation cannot be completed:
  report the error (missing assets are installation drift). This blocks only gate approvals;
  ordinary delegations proceed. Do not provision replacements mid-workflow.

Other Thoth specialist returns use compact markdown fields and are judged on content,
not validated for format. User-defined custom agents retain their own free format;
neither ordinary specialist results nor custom agents are rejected for format or
count as approvals. Oracle `diagnosis` and `advice` never authorize implementation
or archiving and return compact markdown, not envelopes. Approval comes only from
the validated gate review field, never free text; validation itself is not user authorization.

## Gates and CLI

```text
node "<skill-dir>/scripts/validate.mjs" --change .thoth/changes/<id>.md --through <explore|plan|verify|archive> --json
```

- `explore` checks record identity and Log.
- `plan` checks the settled record, risk citations, deltas, and concrete task
  coverage for every S-n. Pass it before `ready`; ready is not a validator stage.
- `verify` adds completed tasks, review disposition and selection provenance,
  implementation authorization, and current reviewed sources (at least one
   `Source` entry).
  Run it before asking for final Oracle review. Root-owned final evidence and
  archive readiness may still be placeholders.
- `archive` adds root-owned Verification bookkeeping: concrete PASS check and
  evidence for every S-n, current independent PASS, and `**Archive**: READY`.
  Archive validation requires exactly one valid PASS envelope matching the record
  path and prefix digest, consistent with `**Verdict**` and `**Reviewed record SHA-256**`.

Order: `verify` → fresh first final Oracle → root validates and records PASS → `archive` validation → archive.
After accepting PASS, root pastes the unchanged final-verification envelope under
`**Oracle envelope**:` (post-PASS bookkeeping in Verification; no new review).
Plan-review envelopes are not embedded. No other `thoth-result` fences or
`**Oracle envelope**:` marker lines belong in the record; write examples inline.
Preserve the envelope unchanged when archiving; archived validation accepts its
original active record path. Do not retrofit or revalidate historical archives.

Record-bound PASS hashes exact UTF-8 bytes before the case-sensitive
`## Authorization` heading. Edits before that heading invalidate PASS and require
fresh review; edits limited to Authorization or Verification do not, as long as
provenance, implementation, and reviewed sources remain current. Keep post-PASS
bookkeeping only in Verification, not Plan task rows; it is checked at archive
and is not part of the Oracle's judgment. Structural validation is neither
human authorization nor independent approval. Use the installed sibling
`thoth-archive` after the `archive` gate passes.
