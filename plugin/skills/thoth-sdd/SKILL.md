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

Codex plugin root sessions: if SessionStart instructions are unavailable,
report the gap. For a trusted plugin read `codex-hooks/payloads/root.md`
relative to the plugin root (two levels above this skill directory). Never
assume a child received role instructions. If required resources or native
tools are missing, block dispatch and report why; no exec substitute.

The seven phases are **explore → resolve uncertainty → classify → plan → implement task by task → verify → archive**. Plan and archive apply only to substantial work; authorization and final verification apply to every change.

1. **Explore** proportionally to understand current behavior, constraints, and uncertainty.
   Follow the [explore phase](references/phases/explore.md) for direct discovery
   and when to delegate. Explore and resolve form a loop. Investigate local
   facts or current primary web sources as needed, respecting access limits.
2. **Resolve uncertainty**: settle the intended outcome, non-goals, and observable
   acceptance. Use evidence or safe bounded assumptions that preserve intent. Ask
   only for material human-owned decisions that cannot safely be inferred.
   Use [grill-me style rounds](references/phases/resolve.md) for those decisions.
   Revisit exploration when answers expose gaps. Classify only once settled.
3. **Classify** using the resume test. **Small** only if a new session could
   resume from the original request and `git diff` alone and risk is contained.
   Otherwise the work is **substantial**. Any named high risk forces substantial;
   file count never classifies. Before the first implementation edit or writer
   dispatch, root states classification with its resume-test reason and the plan
   (scope, owner, focused verification). Small
   work keeps a brief in-session plan, with no persistent record or separate plan
   or archive phase. Substantial work continues through its record and ready
   decision. Read-only answers and quick lookups need no checkpoint.
4. **Plan** substantial work in one record. Validate the full plan at its
   single `ready` checkpoint and follow the ready decision below.
5. **Implement task by task** after authorization. Test first; use focused checks
   and accept each result before dependent work.
   For substantial work, root makes one local commit per verified unit.
6. **Verify** every change with focused evidence. For substantial work, use the
   reviewer required by the workflow mode, even if root wrote the change. The
   reviewer judges only named R-n risks and regressions in what they touch; root
   closes other S-n outcomes with focused-check evidence.
7. **Archive** substantial work after passing checks, any required review and
   successful archive validation, applying only declared durable deltas.

Explore and resolve themselves force no document, agent, or interview, but both
must precede classification. An unresolved material decision blocks classification
and implementation; a user request cannot bypass understanding. Material changes
in intent, scope, or risk reopen understanding, classification, and any necessary
planning before more work. Never silently settle
material product, architecture, security, or destructive choices. Do not
auto-increment package versions. Use native harness lifecycle and status; never
build a scheduler, state mirror, or process tooling.

## Resume an interrupted change

On a continuation request or after compaction, identify the project and feature
from the current request. Use scoped memory when available to locate the record.
A handoff may point to the active path and next unit. Never mirror the record,
infer the active change from the newest memory, or treat memory as permission.
Read the actual file. If the pointer is missing or stale, check the active
records for that feature. An archive is history. Never select another change
by recency. Ask only if the intended work or a material decision remains unclear.

Reconcile current instructions, stop or denial, original authorization, the
record, Git status and committed units, pending edits and test evidence. Preserve
conflicts and unrelated work. Use the matching mode and run `--through plan --json`
on the selected active record. Its `resume` field is a hint, never authorization.

- `resolve-authorization` or `reconcile-plan`: resolve that gap before writing.
  A later stop or changed scope overrides any recorded grant. Reopen understanding
  for changed requirements or risks. Respect outstanding decisions and retry limits.
- `check-unit`: verify the one-based task position and acceptance ID against
  current work. A repeated ID can have multiple tasks. Check dependencies,
  interrupted writes and existing proof. Reuse valid work and continue the
  first unfinished authorized unit without asking for routine confirmation.
- `verify`: recheck evidence and candidate freshness, then resume the applicable
  review or archive step. Never replay completed tasks or trust a stale PASS.

With no record for small work, recover from the original request and Git diff.
Report missing memory if relevant. Continue from reliable local evidence when
the authorized work is unambiguous. Never recreate a completed change from memory.

## Workflow mode

**Full plugin (default):** Keep Thoth specialist routing. When the only reason
for a record is resumption and risk is low, declare
`**Final review mode**: root-focused` in Decisions before plan validation.
Use `**Risk**: low` and exactly `- None.` under Risks. Remove the Oracle marker
and fence. Root verifies every S-n with focused evidence. No mode flag or
independent verdict applies. Never use this route for named risks, uncontained
risk, an explicit independent review or stricter governance.

For all other substantial work, omit the mode field and use the Oracle gate.
The first final judgment uses a fresh independent Oracle, even if root wrote the
change. No writer approves their own work. Missing or failed Oracle delivery,
tools, or hooks never imply a mode change. If the Oracle is unavailable, report the gate
blocked; use the compact fallback only to validate an actual unchanged Oracle
result delivered without a hook verdict.

**Skills-only (explicit):** Use these sibling skills together, without relying on
Thoth agents, hooks, progress tools, or other plugin resources. Root means the
session coordinating the work. Where allowed, use the harness's own subagents
for a bounded assignment when helpful, including a fresh read-only reviewer;
otherwise work directly within the same ownership and authorization boundaries.
Use the native question mechanism if available; otherwise ask in the conversation.
Existing stricter project governance always prevails.

For substantial skills-only work, choose and document exactly one mode in
`## Decisions` before the first record validation: `**Final review mode**: standalone-native`
for a fresh independent native reviewer, or `**Final review mode**: standalone-self`
for documented self-review only if native review is unavailable or delegation is
prohibited and self-review is allowed. Report the basis for the choice. Supply the
matching `--review-mode` to record validation and archive. In a standalone record
remove the template's Oracle marker and `thoth-result` fence entirely before
validation; do not record an Oracle verdict. A mode change requires an explicit
new decision, clean revalidation and fresh review when allowed; never switch to
bypass a failed gate or conditional authorization.

## Ownership and decisions

Root is the sole record author at every stage: it creates, edits, validates and
corrects the record. Oracle may repeat verify read-only to inspect evidence.
Root retains the validation decision and acceptance. During planning, specialists supply context within their
role scope; root never assigns them to create, modify or correct SDD files.
Implementation writers start only after authorization and never write
`.thoth/changes/`.

Root owns user intent, scope, material decisions, understanding, classification,
integration and final acceptance. Root works directly by default on
small, sequential or coupled work, in any phase. When a request or plan holds
two or more independent parts worth several minutes each, run them at the same
time when that finishes sooner; a child adds 1-2 minutes. Delegate the parts you
are not doing and keep working on yours. Parts are independent when
none needs another's output and none writes the same file, generated artifact or
shared state. There is no minimum count; similar small edits go together in one
assignment. Size, domain, price or phase alone never decide.
Honor explicit delegation requests within available permissions and capabilities.
Explicit direct-work or no-delegation instructions win. In skills-only work,
use available native agents under the same criteria.
Keep behavior, tests and docs together. Verify visual quality when applicable.
Keep cohesive work with one owner. Concurrent writers require
agreed interfaces and disjoint edits.

Also delegate for independent judgment or a unique capability, including Designer
(Pi and OpenCode) when a visual or creative result decides success, even if that
is not faster. Never delegate just to
double-check your work; required Oracle gates apply. Root keeps reviewed commits.
Preserve operator-selected model and effort, including max. Keep one writer per
mutable surface.

For implementation, locate unknown causes first. When delegating, assign
one independently testable part per Worker, never a whole feature. Supply the
relevant skills. Worker can produce and
check visual quality (UI/UX, motion, game feel, 3D scenes/assets and other
creative work), and handle logic or correctness, including authoritative rules
in UI code. Delegated read-only discovery goes to the read-only explorer: Pi
ships Explorer; Claude Code, Codex and OpenCode provide a native one (Codex's
inherits write access, so it is not a sandbox). Pi and OpenCode also ship
Designer: give it the part whose visual or creative result decides success, and
keep a cohesive mixed part with one owner. The user/root specification owns
system rules and balance. Oracle never substitutes for a writer.

Every orchestrator choice with a meaningful recommended action states that
recommendation. When a question is unanswered (empty, unavailable, or timed out),
do not repeat it mechanically; re-ask only with new information. For technical,
reversible, in-scope choices, follow the recommendation and log the assumption
in Decisions/Log or the small in-session plan. Never choose human-owned decisions
(unsettled intent or scope, destructive or irreversible actions, security,
push/PR/merge/release, spending, substantial implementation authorization).
They stay pending and reported while independent work continues.
Cancellation, denial, and `Stop` prevail. Report host limits truthfully; never
claim a user choice that did not occur or invent missing facts or secrets.

At substantial `ready`, show a concise plan summary (goal, acceptance, units,
risks, record path). For skills-only authorization use the sibling
[plan-reviewer](../plan-reviewer/SKILL.md#skills-only-plan-advice), not the formal
Oracle gate. In the full plugin, unless the request or goal already authorizes
implementation, ask one ready question: `Implement` / `Review plan, then implement if OKAY` /
`Stop`. Recommend review when named high risks exist, otherwise Implement.
Explicitly choosing review is conditional consent: a validated `OKAY` proceeds
without another question. With an unanswered ready question, root may run a
read-only review, but its `OKAY` leaves implementation authorization pending.
Cancellation, denial, and `Stop` prevail, including after authorization.
Record `Plan review: OKAY` after validated review or `Plan review: NOT_REQUESTED`
when no review was requested, and `Implementation: AUTHORIZED` only once authorized.
Plan review never replaces final verification. In the full plugin report
independent review as unavailable only if the user prohibits delegation or review,
or no Oracle is available. Do not claim independent PASS or archive without required independent
review.

## Oracle gates and bounded retries

These Oracle rules apply to the full plugin. Standalone final review uses the
same risk and regression method and bounded retries, but follows the selected
modality in [final-verifier](../final-verifier/SKILL.md).

Plan review OKAY/REJECT judges the record; root repairs REJECT in the same
record and reruns affected checks. Final verification PASS/FAIL judges the
implementation. On a validated FAIL, root tracks remaining acceptance-linked work
in the record or small in-session plan. Root repairs directly by default. Delegate only under the same ownership criteria.
The writer cannot approve the repair. Retry independent verification; see the
[verify phase](references/phases/verify.md).

Record-bound gates allow at most three blocking findings per round, each citing
S-n or R-n in its description; uncited issues are nonblocking cautions. Recordless
final verification does not require citations. The first judgment of each gate
uses a fresh independent Oracle. Scope retries to the prior findings ledger and
repair-diff regressions.
Only a same-gate retry may continue that Oracle when the harness supports native
continuation; otherwise give a fresh Oracle the ledger. Stop for an unresolved
human-owned blocker. After three consecutive REJECT or FAIL rounds on one gate,
stop and ask the user to amend S-n/R-n, split, accept risk, or continue. Accepting
risk does not substitute for a required independent PASS.

## Bounded execution

Root uses the harness progress tool, if available (Pi `todo`, Claude `TodoWrite`,
OpenCode `todowrite`, Codex `update_plan`), to show SDD progress. Otherwise track
progress in the conversation and the applicable record, without a sidecar.
Before implementation, create one item per remaining applicable stage:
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
tiny cohesive mechanical edits together. Independent, precise research questions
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
and Verification. Before saving the request or any corrections, replace secrets
with `[secret omitted]` and exclude injected content. Do not create sidecar specs, plans, task lists, audits, review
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
and sibling skills for plan review, final verification, and archive. Use installed local assets only;
do not provision skills or run a network installer mid-workflow.

## Specialist result validation

Only Oracle gate assignments (plan-review and final-verification) return a
structured envelope. Use the harness-delivered `thoth-gate-verdict` for every
verdict before approval, repair routing, or counting a retry round. Require
exactly one per delivered result; duplicates or one inside the envelope fence
are invalid. If no verdict was delivered, use the explicit fallback below.
Never re-emit the envelope to validate it when a verdict exists.

Require `valid:true` and the assigned `kind` and mode on every verdict:

- Plan review summaries always use `mode:"record"`, even without record binding.
  Accept `record` null or the assigned record; ignore `recordDigest`.
- Record-bound final verification requires the assigned `record`, `mode:"record"`,
  and `recordDigest:"match"`: the validator hashed exact UTF-8 record bytes before
  `## Authorization`. If `recordDigest:"unavailable"`, independently calculate
  the record-prefix SHA-256 and compare it with `recordSha256` without rerunning
  the validator or re-emitting the envelope. Mismatch or inability to confirm is invalid.
- Recordless small-change final verification requires `mode:"no-record"`, null
  `record` and `recordSha256`, and `recordDigest:"none"`.

Only validated `OKAY` or `PASS` approves its gate. Record plan-review `OKAY`
or embed the unchanged final PASS envelope as appropriate. Still judge scope,
evidence, checks, freshness, provenance, independence, and content.
Validation is not authorization.

Delivery differs by harness: Pi attaches verdicts to completion notifications,
`subagent_result`, and task-mode `subagent_run` (match `taskId`); OpenCode appends
one frozen `thoth-gate-verdict` line to each background Oracle gate completion
report, stable across requests and plugin reloads. Reports arrive automatically
as `<subagent sessionID=... state="completed">` on 2.3.0 or
`<background-result kind="subagent" ...>` on 2.4.3. Delegate with `subagent`
arguments `agent`, `description`, `prompt`, optional `model`, `background:true`
for independent work, and `sessionID` to continue or steer a child, including
while running. No status polling tool exists; default nesting depth is 1.
Claude Code verdicts arrive with Subagent hand-back
reports (foreground or background; `agent` is the agent id, match it to the Agent
result's `agentId`) and completed foreground `Agent` results whose content carries
the report. Other deliveries (e.g. background runs without hand-back) carry none;
use the explicit compact fallback below. Codex verdicts arrive only with
multi-agent v1 `wait_agent` results when plugin hooks are enabled and trusted;
`agent` is the status-map key, not proof of Oracle provenance. Multi-agent v2
delivers the Oracle's `FINAL_ANSWER` as an inter-agent message with no hook, so no
verdict arrives and root uses the explicit compact fallback below on the unchanged
result.

### Codex review

For each initial gate judgment spawn a fresh native reviewer distinct from every
author, never a resumed worker. For gates these instructions override generic
role and lifecycle defaults: use a fresh listed `thoth-oracle` when the native
spawn tool can select it, else the native default child, with the packaged
`codex-hooks/payloads/oracle.md` instructions in the message either way. Give the child
the absolute `SKILL.md` path for plan-reviewer or final-verifier, scope, current evidence,
record binding and expected result contract. Include in the assignment message:
“You are the independent Oracle. Do not edit files, run mutating commands,
delegate, or approve your own work. Report conflicts and any mutation to root.”
Disclose that inherited write access is allowed: this is a behavioral limit,
not a sandbox. Preserve stronger controls. Block on known mutation, self-review,
or unsupported explicitly required technical isolation.

Root must bind the assignment to native spawn and delivery metadata:

- V1: spawn with `fork_context: false`; retain the returned thread ID. Target
  that ID in `wait_agent`. Require its `completed` result and, when delivered,
  the verdict keyed to that same status entry. Accept a path instead of the ID
  only with a native one-to-one mapping to that thread. Block ambiguous matches.
- V2: spawn with `fork_turns: "none"`; retain the returned task path. The
  native `FINAL_ANSWER` sender must match that path exactly. Neither mailbox
  activity nor quoted text, role claims or a validation summary proves origin.

Stop if identity, independence or terminal delivery cannot be confirmed. Reject
stale, duplicate, mismatched or invalid evidence; never fall back to override a
delivered verdict. Only for an absent verdict validate the unchanged attributed
result below. Recheck current scope, kind, mode, record and digest as applicable
before acting; a valid envelope from the writer cannot approve anything.

### Explicit compact fallback

Only when no verdict was delivered (hook unavailable/untrusted, a Codex multi-agent
v2 delivery, or a Claude background run without hand-back), resolve `<skill-dir>`
from the installed thoth-sdd SKILL.md directory, exactly as for
`scripts/validate.mjs`, and run:

```text
node "<skill-dir>/scripts/validate-result.mjs" --review-kind <kind> [--record-sha256 <hex>] [--no-record] [--opencode-report] [--input <path>]
```

Add `--opencode-report` only for an unchanged native OpenCode background report.
Supply the unchanged native result through stdin or an existing `--input <path>`;
never extract, rewrite, or wrap the envelope or create persisted evidence files.
The CLI prints only the compact summary, not the envelope. Set `--review-kind`
to the assigned `plan-review` or `final-verification`. For record-bound final
verification, independently calculate the expected record-prefix SHA-256 and
pass `--record-sha256 <hex>`. Apply the same assignment checks above to every verdict;
the explicit expected digest supplies agreement if the CLI cannot read the
record itself. For plan review, record only the accepted disposition
(`Plan review: OKAY`). For record-bound final verification, embed the unchanged
PASS envelope in Verification. Do not copy summary or digest fields into the record.
For Oracle final verification of a small change without a record, root passes
`--no-record`; Oracle omits both `reviewedRecord` and `reviewedRecordSha256`.
Do not combine `--no-record` with `--record-sha256` or
plan-review. Without `--no-record`, final verification requires both fields.

- Exit **0** means structurally valid only: apply the assignment, digest, content,
  and provenance checks above before acting on the verdict.
- Exit **1** or an invalid delivered verdict (including mode or binding mismatch)
  cannot approve the gate, route implementation/plan repairs, or count as a FAIL/REJECT round.
  Allow at most one format-only repair request per assignment, shared with any
  runtime enforcement; it must not change findings or verdict. Exhaustion is a
  contract failure, not an Oracle `BLOCKED` judgment.
- Exit **2** or an unavailable skill/validator leaves the gate unresolved. Report
  the error (missing assets are installation drift); ordinary delegations proceed.
  Do not provision replacements mid-workflow.

Other Thoth specialist returns use compact markdown fields and are judged on content,
not validated for format. A gate root assigns to a Thoth role agent, including a
user-created Codex `thoth-oracle`, is an Oracle gate result. Other user-defined
custom agents retain their own free format; neither ordinary specialist results
nor those custom agents are rejected for format or count as approvals. Oracle `diagnosis` and `advice` never authorize implementation
or archiving and return compact markdown, not envelopes. Approval comes only from
the validated gate review field, never free text; validation itself is not user authorization.

## Gates and CLI

```text
node "<skill-dir>/scripts/validate.mjs" --change .thoth/changes/<id>.md --through <explore|plan|verify|archive> --json
```

- `explore` checks record identity and Log.
- `plan` checks the settled record, risk citations, deltas, and concrete task
  coverage for every S-n. Pass it before `ready`; ready is not a validator stage.
- `verify` adds completed tasks, plan-review disposition, implementation
  authorization, and current reviewed sources (at least one `Source` entry).
  Run it before the final review. Root-owned final evidence and
  archive readiness may still be placeholders.

For standalone substantial work, append `--review-mode standalone-native` or
`--review-mode standalone-self` (matching the Decisions field) whenever validating
that record. Follow [final-verifier](../final-verifier/SKILL.md#skills-only-native-or-documented-self-review)
for the distinct receipt needed at archive.

### Full-plugin closeout

- In Verification, record PASS checks and evidence for every S-n (a row may
  cover several), keep the current `Source` baselines, and set `**Archive**: READY`.
  With `root-focused`, run `verify`, confirm all checks still pass and run
  `archive.mjs` directly. Reopen planning if risk changes. Never switch routes
  to recover from a failed or unavailable review.

### Oracle route

In Git, freeze the [base tree before implementation](references/phases/plan.md#freeze-the-base-for-a-git-oracle-review).
[Bind the committed candidate](references/phases/verify.md#bind-the-committed-candidate)
in Decisions before final review. Recheck it when accepting the verdict and
on resume. A matching prefix alone cannot establish current code.

Archive validation requires exactly one valid PASS envelope matching the
record path and prefix digest. The envelope is the sole authority for the
verdict and reviewed digest. `archive.mjs` validates before moving the record.

Order: `verify` → fresh first final Oracle → root validates and embeds PASS → `archive.mjs` validates and archives.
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
`thoth-archive` to validate and archive.
