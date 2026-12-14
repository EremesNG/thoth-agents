# Agents and delegation

## Canonical roster

The contract has five roles:

- root coordinator: `orchestrator`;
- read-only specialists: `explorer`, `oracle`; and
- implementation writers: `designer`, `worker`.

`src/harness/core/agent-pack.ts` is canonical. `src/agents/index.ts` builds role
definitions and applies overrides; harness adapters translate the same intent.

Explorer uses repository sources for project-owned questions and external
sources for assigned external research. It cites links, quotes
relevant code, distinguishes official sources from community patterns, and
returns evidence rather than recommendations.

Librarian was merged into Explorer. Pi merges every missing global Librarian
tool, shipped or custom, including from unedited Thoth-owned definitions.
Retirement waits if another global Explorer shadows the canonical owned definition; a project-local Explorer does not defer it.
OpenCode also migrates eligible Librarian grants. Neither transfers Librarian
restrictions, models, effort or prompts. Migration warnings list the affected
file, added grants, grants blocked by Explorer's restrictions and unmigrated
restrictions.
Only the current project is processed; other projects migrate when next opened.
See [Pi migration](../installation.md#retired-librarian-tool-grants) and
[OpenCode migration](../provider-configurations.md#retired-librarian-tool-grants).

## Product contract ownership

Root owns intent, decisions, acceptance, and synthesis. It can read, search,
implement, and repair directly, or delegate for parallel independent work,
isolating noisy discovery or research, independent judgment (Oracle gates and
hard diagnosis), or a separate writer for a distinct surface or specialty.
Delegation multiplies cost and time, so root does work it can finish in a
handful of tool calls itself, prefers one subagent over several, and never
delegates merely to double-check its own work; required Oracle gates are not
affected. Two categories go to Explorer at any size, because root otherwise
underestimates them: web or external research (web search, fetching pages or
docs, querying remote repositories or issue trackers) and discovery in
dependency or vendor code (such as node_modules or package stores). Quick
lookups in the local repository, including files the user attached, stay
direct; an explicit user direct-work instruction wins; if Explorer is
unavailable, root reports it and proceeds directly. For unfamiliar in-repo code
beyond a handful of reads root prefers Explorer. Before the first implementation edit or writer dispatch, root states
its classification and plan, with the decisive-difficulty specialist as default
owner unless a handful of tool calls suffices or the user directs direct work. Codex instructions explicitly tell it to spawn subagents when these
criteria hold. Role selection, concurrency, supervision, and session boundaries are
prompt contracts, not OS isolation or latency guarantees.

Owners: `src/harness/core/agent-pack.ts` (`AGENT_ROLES`,
`ORCHESTRATION_POLICY`, ownership/task-shaping policies,
`SPECIALIST_RESULT_CONTRACT`, `VERIFICATION_PROTOCOL`);
`src/agents/prompt-sections.ts` and
`src/agents/prompt-dialects.ts` render harness-specific guidance.

Root alone creates, edits, validates, and corrects `.thoth/changes/<id>.md`
at every stage. During planning, specialists supply context within their role
scope and never write SDD files. Implementation starts only after authorization.
Root commits each accepted verified substantial unit locally without adding its
commit SHA to the record. Push, PR, and merge require separate explicit
authorization.

Tests: `src/harness/core/agent-pack.test.ts`,
`src/harness/core/agent-routing.test.ts`, and `src/agents/prompt-rendering.test.ts`.
The rendering tests cap each root at 9,600 characters, including the Codex hook
payload.

## Oracle gate results and ordinary returns

The first judgment for each gate uses a fresh independent Oracle. Plan review is
optional. Substantial final verification is mandatory even when root wrote the
change and covers only named R-n risks and regressions in what they touch; root
closes other S-n with focused checks. Record-bound gates allow at most three
blockers per round, each citing S-n or R-n; uncited issues are cautions.
Recordless verification does not require citations. The Oracle treats evidence
reported by root or the writer as claims and reruns or inspects the decisive
checks itself, preferring focused checks over full suites.

Besides gates, root may ask the Oracle for an advisory consult: on hard or
high-risk work after orientation and before the first substantive write, and
when stuck or changing approach; not for small or trivial work, and about three
consults per task at most. The consult carries the goal, current approach,
anchored evidence, failed attempts, and one decision question, because the
Oracle does not see root's transcript. The Oracle answers with a recommendation,
the decisive risks, and what evidence would change it, without an envelope.
Consult advice never approves, never satisfies or replaces a gate, and a
consulted Oracle is not a gate's fresh first judge. Root departs from advice
only with a cited empirical failure or primary-source contradiction; when
existing evidence and advice conflict, it runs one reconciliation round on the
same consult instead of switching silently. An unavailable Oracle leaves root to
proceed and report it; gates stay fail-closed. Owners: root rules in
`src/harness/core/agent-pack.ts`, Oracle rules in `src/agents/prompt-sections.ts`,
and the fuller protocol in `skills/thoth-sdd/references/phases/implement.md`.

Model independence is a configuration choice, not enforced: assign the Oracle a
model from a different family than root, because agents grading their own or
similar output tend to be lenient, and at least as capable as the models it
judges or advises; no runtime check compares model strength. Designer benefits from a vision-capable model
strong at visual output; Worker can use a cost-effective model without vision.

Only Oracle plan-review and final-verification assignments return schema-versioned
JSON in exactly one `thoth-result` fence as the entire final message. Delivery adds
one `thoth-gate-verdict` line without altering that envelope. Before recording
plan-review OKAY or final-verification PASS, root requires exactly one delivered
verdict outside the fence with `valid:true` and the assigned kind. Plan review
requires `verdict:"OKAY"`, `mode:"record"`, and `record` null or the assigned
record; ignore only `recordDigest`. Final verification checks mode and digest: require
`verdict:"PASS"` plus either the assigned `record`, `mode:"record"` and
`recordDigest:"match"`, or, for a recordless small change, `mode:"no-record"`,
null `record` and `recordSha256`, and `recordDigest:"none"`. Multiple verdicts
or one inside the fence are invalid, not grounds for CLI fallback. Root still
judges content, freshness, independence and provenance. At record-bound closeout,
root embeds the unchanged final-verification PASS envelope as the sole authority
for verdict and digest. Validation is not authorization.

Never re-emit an envelope to validate it when a verdict exists. If a valid
record-bound final-verification verdict reports `recordDigest:"unavailable"`,
independently calculate the exact UTF-8 record-prefix hash before
`## Authorization` and compare with `recordSha256`;
mismatch or inability to calculate means no approval, without a validator rerun.
Only when no verdict was delivered does root use the compact CLI fallback on the
unchanged native result. Invalid results are not approval; at most one format-only
repair, shared with runtime enforcement, may preserve findings and verdict. A
missing validator blocks only gate approvals, not ordinary delegation.

Other Thoth specialists, including Oracle diagnosis/advice, return compact
markdown: conclusion, evidence, verification, risks, and openQuestions. Worker,
Designer, and Oracle add nextAction; Worker and Designer list changed files.
These returns are judged on content, not rejected for format, and never count as
approvals. User-defined agents retain their own free format and never approve gates.
Root presents accepted results to the user as readable prose.

- **Contract owner:** [`src/harness/core/agent-pack.ts`](../../src/harness/core/agent-pack.ts)
  exports `SPECIALIST_RESULT_CONTRACT` and types from
  [`result-contract.ts`](../../src/harness/core/result-contract.ts). The contract
  supports only role `oracle`, plan-review (OKAY|REJECT), and final-verification
  (PASS|FAIL|BLOCKED). Record-bound final verification requires `reviewedRecord`
  and `reviewedRecordSha256`; recordless small-change verification omits both.
  Unknown fields, duplicate keys, evidence references,
  verdict/status consistency, and record digest binding are checked.
- **Generation and shipping:** `pnpm run generate:result-contract` writes
  [`skills/thoth-sdd/scripts/result-contract.json`](../../skills/thoth-sdd/scripts/result-contract.json).
  The build generates it before `integration:sync` copies skill assets into the
  plugin. The dependency-free installed validator reads this adjacent data.
- **Validator and diagnostics:**
  [`validate-result.mjs`](../../skills/thoth-sdd/scripts/validate-result.mjs)
  exports `validateResult`, `summarizeGateResult`, `formatGateVerdict`, and
  `RESULT_VALIDATOR_USAGE`. The explicit fallback CLI is
  `node "<skill-dir>/scripts/validate-result.mjs" --review-kind <kind> [--record-sha256 <hex>] [--no-record] [--input <path>]`.
  Input is the full unchanged native result from stdin or an existing `--input`;
  output is only compact summary JSON: `valid`, `role`, `kind`, `verdict`, `mode`,
  `record`, `recordSha256`, `recordDigest`, and `issues` (code/path).
  `recordDigest` is `none`, `match`, `mismatch`, or `unavailable`. Delivery lines
  may also identify `agent` and `taskId`. Exit codes are 0 for structurally valid
  (still check assignment/content), 1 for invalid, and 2 for invocation/input errors. Issue codes
  include `ENVELOPE_FORMAT`, `JSON_DUPLICATE_KEY`, `ROLE_MISMATCH`, and
  `RECORD_DIGEST_MISMATCH`. The approval/repair procedure belongs to
  [`skills/thoth-sdd/SKILL.md`](../../skills/thoth-sdd/SKILL.md).
- **Prompt rendering:** `renderSpecialistResultContract` in `agent-pack.ts`
  provides compact role fields with an Oracle-only gate exception.
  [`prompt-sections.ts`](../../src/agents/prompt-sections.ts) embeds these in
  specialist return contracts and gives root a gate-only validation pointer
  across harnesses. Runtime delivery validates structure and available record
  binding; approval, provenance and authorization remain root judgments.
- **Delivery surfaces:** Pi (`src/pi.ts`, `src/pi-gate-verdict.ts`) attaches verdicts
  on completion notifications, `subagent_result`, and task-mode `subagent_run`;
  match the delivered `taskId` to the assignment. OpenCode's
  `src/hooks/oracle-gate-verdict/` appends one frozen verdict to each background
  Oracle gate completion report via `session.context`, without changing the
  envelope or stored transcript. The same bytes are delivered across requests
  and plugin reloads. Running placeholders are unchanged. Only when no verdict
  was delivered does root use the explicit compact validator fallback on the
  unchanged result. Both validation paths accept a bare fence or a native
  report with an end-anchored fence: `<subagent ... state="completed">` on 2.3.0
  or `<background-result kind="subagent" ...>` on 2.4.3. Native descriptions are
  unescaped. The 2.3.0 parser treats the header as opaque after checking the
  native prefix and completed-state marker; the 2.4.3 parser requires the
  native attribute order and the envelope directly after the header. Both require
  exactly two structural fence lines and no verdict line. This is the same fallback
  used for Codex multi-agent v2 and Claude background
  runs without hand-back. Claude Code's UserPromptSubmit hook validates
  Subagent hand-back reports (foreground or
  background; `agent` is the agent id, match it to the Agent result's `agentId`). Its
  PostToolUse `Agent` hook covers completed foreground `thoth-agents:oracle`
  results whose content carries the report; it never reads `handbackReport`, so
  hand-back delivery does not produce a second verdict. Other deliveries (e.g.
  background runs without hand-back) carry none; use the explicit compact fallback.
  Codex's PostToolUse hook covers only
  multi-agent v1 `wait_agent` status-map results with enabled, trusted plugin hooks;
  `agent` is the status-map key, not proof of Oracle provenance. Multi-agent v2
  delivers the Oracle's `FINAL_ANSWER` as an inter-agent message with no hook or
  verdict; root runs the explicit compact `validate-result.mjs` fallback on the
  unchanged result. Claude and Codex use `plugin/thoth-hooks/gate-verdict.mjs`.
- **Regression coverage:** contract/validator tests pin gate schema, generated-data
  equality, malformed JSON, evidence references, review verdicts/digests, CLI
  exits, plugin asset parity and standalone installed execution. Prompt-rendering
  and bundled-skills tests protect gate-only guidance, ordinary returns and custom
  agents; agent-pack/routing tests protect surrounding delegation contracts.


## Behavioral evaluation cases

Use these cases to check prompt behavior. They state expected decisions, not
observed model results:

| Case | Expected behavior |
| --- | --- |
| Source origin is unknown | Root may investigate directly or ask Explorer when discovery is read-heavy or can run in parallel. |
| A question spans local behavior and a current third-party API | Root may read local repository facts directly; the external API research goes to Explorer. |
| Web research or dependency/vendor code discovery | Explorer at any size; root does it directly only if the user asks or Explorer is unavailable (reported). |
| Specialist report has sufficient localized evidence | Accept it without repeating discovery. If a claim lacks support, request that specific evidence from the specialist. |
| Quick lookup or cohesive edit | Root may handle it directly, with authorization before implementation. |
| Implementation benefits from a separate writer | After authorization, route by where the difficulty lies: logic or correctness to Worker, producing or judging visual quality to Designer. A mixed unit gets one owner by its decisive difficulty and is split only when both parts are sizeable and independent. Discover the cause first if it is unknown. |
| A substantial record needs creation or correction | Root writes it at every stage; specialists supply planning context within their role scope only. |
| Selected plan review returns REJECT | Root repairs the same record, reruns affected checks, and requests a scoped retry. |
| Worker or Designer is assigned `.thoth/changes/` writes | Refuse the record writes and return them to root. |
| Small work is ready to delegate or implement | Root first states a brief in-session plan: scope, owner, focused verification; create no record. |
| Two Explorer questions have separate outcomes and no shared evidence | They may run in parallel within native capacity; do not split one cohesive inquiry mechanically. |
| One Explorer question depends on another's finding | Hold it until the upstream result is terminal, fresh and accepted. |
| Writer assignment contains several independently acceptable outcomes | Split along outcome/interface boundaries; keep coupled writes with one writer and ordered handoffs. |
| Edit is tiny and cohesive | Keep it as one bounded unit rather than fragmenting by file or check. |

For comparative evaluation, use the same cases and outcome rubric where
practical, and record root source fragments/lines consulted, duplicated evidence,
outcome quality, elapsed latency and cost; mark unavailable measures as such.
This documentation change reports no measurements and claims no gains or model
compliance.

## Pi runtime integration

Pi delegation runs through `@thoth-agents/pi-subagents`, with native task
notifications, results, cancellation, and root/child messaging. Its registry
filters child tools. Each attempt runs in a separate OS process by default
so synchronous child work does not block Pi's event loop. Set `isolation` to
`inline` in global `subagents.json` or project `.pi/subagents.json` (project
wins) to run child sessions in the parent. If the process host fails to
start, the attempt runs inline and records a diagnostic. Neither process
isolation nor lean resources provide an OS sandbox. The tools panel and
user-question UI are separate runtime surfaces, described in
[harness packaging](harness-packaging.md).

Owners: `pi-packages/pi-subagents/src/`, `src/agents/prompt-dialects.ts`,
`src/cli/pi-tool-config.ts`, and `pi-packages/pi-questions-user/`.
Tests: `src/harness/adapters/pi.test.ts` and the corresponding Pi package tests.

## Entrypoints and tests

- `src/harness/core/agent-pack.ts` and `.test.ts`
- `src/agents/index.ts` and `src/agents/index.test.ts`
- `src/agents/prompt-sections.ts` and prompt-rendering tests
- `src/harness/core/memory-governance.ts` and `sdd-protocol.test.ts`
- `src/config/constants.ts`, `schema.ts`, and config tests
- adapter tests for serialized harness output

## REJECT and FAIL repair ownership

Plan review OKAY/REJECT judges the record; root repairs REJECT. Final
verification PASS/FAIL judges the implementation. On FAIL, root logs remaining
acceptance-linked work in the record or small in-session plan and repairs it
directly or delegates to the owning Worker or Designer when worthwhile. No
writer self-approves.

Get an independent retry limited to the prior findings ledger and repair-diff
regressions. Continue the same Oracle only for a same-gate retry when supported;
otherwise give a fresh Oracle the ledger. Stop for unresolved human-owned
blockers. After three consecutive REJECT or FAIL rounds on a gate, ask the user
to amend S-n/R-n, split, accept risk, or continue. Material changes to intent,
scope, or risk reopen understanding, classification, and planning.
See [SDD](../sdd-pipeline.md#oracle-findings-and-retries).
