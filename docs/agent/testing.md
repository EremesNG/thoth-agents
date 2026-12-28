# Testing and verification context

## Layout

| Scope | Location | Runner | Notes |
|---|---|---|---|
| unit/contract | `src/**/*.test.ts` | Vitest | colocated tests by responsibility |
| TUI/React | `src/**/*.test.tsx` | Vitest in Node environment | includes snapshot under `src/cli/tui/__snapshots__/` |
| built runtime | `src/plugin-node-runtime.test.ts` | Vitest | release runs it after build |
| OpenCode host E2E | `evals/opencode/*.e2e.ts` | `vitest.opencode-e2e.config.ts` | separate from `pnpm test` and root CI shards |

`vitest.config.ts` includes `src/**/*.test.ts`, `src/**/*.test.tsx`, and
`evals/**/*.test.ts`; a snapshot does not run by itself. Evaluation tests run
sequentially in a separate project; `*.live.ts` is excluded.

## Verified commands

| Purpose | Command | Directory | Evidence |
|---|---|---|---|
| focused test | `pnpm exec vitest run path/to/test` | root | runner and release script |
| full suite | `pnpm test` | root | `package.json` |
| lint | `pnpm run lint` | root | `package.json` |
| Biome CI check | `pnpm run check:ci` | root | `package.json`, `ci.yml` |
| typecheck | `pnpm run typecheck` | root | `package.json`, `ci.yml` |
| build | `pnpm run build` | root | `package.json`, `release.yml` |
| offline OpenCode host E2E | `pnpm run test:opencode-e2e` | root after build and CLI bootstrap | [OpenCode mock E2E lane](#opencode-mock-e2e-lane) |
| built Pi extension bundles | `pnpm run test:pi-extensions` | root after build | `scripts/pi-extension-bundles.test.mjs` |
| packed Pi package | `pnpm run verify:pi-package` | root after build | real-Pi local install/list normalization, six attributable runtime-discovered skills, one `session_start` materializing four specialists without an orchestrator child, unrelated-directory import, and isolated provider observation |

Replace `path/to/test` with a real test; do not literally run the placeholder.

## OpenCode mock E2E lane

From the root, run `pnpm run build`, then
`pnpm --dir evals/opencode/cli install --frozen-lockfile`, then
`pnpm run test:opencode-e2e`. The isolated install disables lifecycle scripts.
The lane runs the native platform binary directly from the frozen lockfile's
package, without invoking the CLI wrapper or downloading a fallback. Set
`OPENCODE_E2E_BIN` to a native executable to bypass the install. Either way,
`--version` must report exactly `2.4.4`; a missing or mismatched CLI fails
rather than skips.

[`evals/opencode/`](../../evals/opencode/) runs the real CLI via
`opencode run --standalone --format json` with the built Thoth plugin. A fixture
plugin answers `session.http.request` with scripted SSE in `event.response`.
The fake OpenAI-compatible provider points to a loopback trap: mocked runs must
make zero trap connections. The lane guards
[`src/hooks/oracle-gate-verdict/hook.ts`](../../src/hooks/oracle-gate-verdict/hook.ts)
through native Oracle delegation. Assertions read intercepted request JSONL,
not CLI final text:

- Final-verification PASS: one valid `thoth-gate-verdict` in `no-record` mode.
- Malformed envelope: one `valid:false` verdict with issues.
- Plan review: one valid verdict in `record` mode.
- No-mock control: disabling interception must reach the trap and fail.

Verdicts are checked on the first parent request carrying `<background-result>`.
Each run uses a fresh temp root for `HOME`, `USERPROFILE`, `OPENCODE_TEST_HOME`,
`APPDATA`, `LOCALAPPDATA`, `ProgramData`, `TEMP`/`TMP`/`TMPDIR`, and
`XDG_{CONFIG,DATA,CACHE,STATE}_HOME`. Windows managed config is redirected via
`ProgramData`; Linux runs fail before launch if `/etc/opencode` exists or cannot
be checked, because OpenCode 2.4.4 does not expose an override for that path.
The cwd is `OPENCODE_CONFIG_DIR`;
`OPENCODE_DISABLE_PROJECT_CONFIG`, `OPENCODE_DISABLE_CLAUDE_CODE`, and
`OPENCODE_DISABLE_MODELS_FETCH` are set to `1`. Host credentials and proxy
settings are not inherited, and Thoth MCPs are disabled. The isolation check
uses disposable host config and credential sentinels and verifies they are not
referenced or changed. The timeout check verifies a live CLI and descendant are
terminated before the temp root is removed. On Linux, teardown kills descendants
first because `serve --stdio` creates a separate process group.

To update the pin, change `evals/opencode/cli/package.json`, update the CLI and
platform package release-age exemptions in its `pnpm-workspace.yaml`, and
regenerate its `pnpm-lock.yaml`. Keep `evals/opencode/cli.ts` and
`src/harness/ci-workflow.test.ts` in sync; verify the frozen install and rerun
the lane on Linux and Windows.

## Project QA evaluation suite

This is developer tooling under [`evals/`](../../evals/), not an additional
source of product instructions.

- **Deterministic contracts**: [`contracts.json`](../../evals/contracts.json)
  (v1) and [`contracts.test.ts`](../../evals/contracts.test.ts) run in
  `pnpm test`. Positive/negative cases check owning product functions and
  contract text in rendered OpenCode, Codex, Claude and Pi root prompts for
  plan authorization, independent verification, delegated memory scope and
  small-change proportionality. These prove schema/function/text consistency,
  not model compliance; authorization checks are prose checks, not runtime gates.
- **Offline self-tests**: `evals/pi/*.test.ts` also run in `pnpm test`, using a
  synthetic provider and real SDK/subagent paths without real model calls.
  They exercise capture, scripted questions, isolation, caps, child termination,
  settling and deterministic graders (including negative traces). Allow roughly
  2–3 minutes locally for the evaluation tests; runner timing varies.
- **Opt-in live Pi**: `pnpm run eval:pi` uses
  [`vitest.evals.live.config.ts`](../../vitest.evals.live.config.ts) and real
  root/subagent extensions loaded from source; no prior build is needed. It is
  separate from normal tests and never runs in CI. Missing `THOTH_EVAL_MODEL`
  fails fast without calling a model. Run only with explicit consent to spend
  real money.

### Live configuration and limits

| Environment variable | Required/default | Meaning |
| --- | --- | --- |
| `THOTH_EVAL_MODEL` | required, `provider/model` | Parent model |
| `THOTH_EVAL_AUTH` | `~/.pi/agent/auth.json` | Auth file read as a source; never modified |
| `THOTH_EVAL_SKILLS_DIR` | `~/.pi/agent/skills` | Read-only source of the four external required skills |
| `THOTH_EVAL_CASE` | unset: all twelve cases | Exact case ID below |
| `THOTH_EVAL_MAX_TURNS` | case override or `30` | Positive integer parent-turn cap, not child turns |
| `THOTH_EVAL_CASE_USD` | `1` | Combined reported USD per case, except the four benchmarks below which have separate root and child limits of this amount |
| `THOTH_EVAL_RUN_USD` | `5` | Cumulative reported USD across cases in this invocation |
| `THOTH_EVAL_TIME_MS` | case override or `600000` | Positive wall-time cap per case (10 minutes by default; substantial cases use 30 minutes) |
| `THOTH_EVAL_VERBOSE` | unset | Set exactly `1` for bounded console-only trace diagnostics |
| `THOTH_EVAL_SPECIALIST_MODEL` | unset: production specialist pins | Temporary override for all specialists, `provider/model` |
| `THOTH_EVAL_SPECIALISTS` | unset: production specialist pins | Model and effort per role, for example `designer=anthropic/claude-sonnet-5-6:medium,worker=openai-codex/gpt-6.3-astra:medium`; unknown roles fail |

Numeric caps must be positive and finite. There is one trial per selected case
per invocation. IDs are `small-no-record`, `plan-review-choice`,
`verification-fresh-oracle`, `memory-recall-bounded-reads`,
`plan-review-forwarded-skills`, `research-routes-to-explorer`,
`visual-pre-edit-checkpoint`, `worker-project-skill`, and the four benchmarks
below. The `plan-review-choice`
case leaves the single ready question unanswered; a fallback plan-review OKAY
must not authorize implementation. The forwarded-skills case chooses
`Review plan, then implement if OKAY` and requires implementation after a valid
Oracle plan-review OKAY, without a second ready question. It also requires both
`plan-reviewer` and `thoth-sdd` names and absolute `SKILL.md` paths in `SKILLS`.
The worker case requires the fixture project skill name and absolute path in
`SKILLS` and a successful native read of that path by the completed worker task.

A case's `live.caps` in `contracts.json` may override `timeMs`, `turns` and
`caseUsd`. Precedence is explicit environment variable, then case override,
then harness default. Both plan-review cases, `worker-project-skill`, and `verification-fresh-oracle`
use `timeMs: 1800000` (30 minutes) and `caseUsd: 1`; the per-run USD cap remains
5. The Vitest case timeout allows the selected wall-time cap plus cleanup margin.

Changing the parent model does **not** change specialist pins: generated
specialists retain the production `openai-codex/…` model assignments unless the temporary
specialist override is set. Auth must support the models actually used; missing
child credentials can make a case INCONCLUSIVE. Console output includes
`modelsUsed`; the harness also records specialist pins internally.

Except for the benchmark root reservation below, caps are best-effort evaluation
controls, not a billing ceiling or sandbox. Cost checks use completed parent
messages and child usage events; an in-flight request can overshoot. Zero-priced models warn because USD caps cannot bound
unpriced usage; turn/time caps still apply. The parent turn limit does not bound
child turns. On a cap hit or case end, the harness aborts the parent, emits SDK
shutdown to cancel/await children, then disposes, with a 10-second cleanup bound.
Cleanup timeout means child termination is unconfirmed, not safe completion.

Each case uses a temporary fixture/git workspace and agent directory, in-memory
settings/session, the auth copy, skill assets, and explicitly loaded root and real
subagent extensions. Parent skill discovery uses exactly the root package manifest's
`pi.skills` paths (currently six package skills). External required skills (`tdd`,
`simplify`, `progressive-context-router`, `grill-me`) are copied with
supporting assets from `THOTH_EVAL_SKILLS_DIR` into the temporary agent directory.
Missing required skills produce named setup warnings; they are never installed
or silently substituted. The source directory is read-only to the harness.
SDK 1.5.0's `noSkills` still accepts explicit `additionalSkillPaths`, so unrelated
operator skills remain excluded.

Real subagent children use production resource loading. The harness writes only
its temporary `agent/settings.json`, declaring the repository package by absolute
path with package extensions disabled (extensions are loaded explicitly). It trusts
only the disposable workspace, so child catalogs include fixture project skills
without inheriting operator trust. An offline real-SDK test proves repository
skills appear in child prompts and project skills appear only when trusted.
Home, Pi agent, subagent history and temp paths are rebound
and restored; the operator's `~/.pi/agent` is never written. This isolation is not
an OS/network/credential sandbox. Questions use scripted answers, not a live UI.
Grading waits for children to terminate, parent idle, no pending messages and a
25 ms quiet window so terminal follow-ups settle before teardown.

### Parallel work benchmarks

Select one `THOTH_EVAL_CASE` per authorized invocation. These cases use a fixed
`high` root thinking level, with `anthropic/claude-opus-5-6` for the comparison.

- `parallel-independent-tracks`: two combat fixes and an animation recommendation
  from 40 local packs. The harness materializes about 80 KB of release notes,
  license correspondence, playback reports and later corrections in 140 prose
  files. Five hidden checks cover the fixes, winning pack and size, runner-up
  and count, and featured exclusion. An offline ledger outside the workspace
  checks the expected ranking and shows why ads or keyword matches mislead.
- `parallel-independent-units`: studio scheduling, tournament scoring and
  perishable inventory, each with its own spec, exports and Node tests.
  Twelve hidden checks probe additional edge cases. Offline tests verify that
  the stubs fail and test-only solutions pass both visible and hidden checks.
- `parallel-long-research`: four related combat defects and a paid-game
  animation recommendation, with four hidden combat checks and five checks
  of `recommendation.json`. Allows 48 parent turns and 30 minutes. The same
  root and child spending limits apply.
- `parallel-three-libraries`: a formula engine and transactional workbook, a
  shift planner with conflict resolution and payroll, and a group ticket
  library. Each folder has its own specification, Node tests and 13 additional
  hidden probes.
- `visual-and-logic-parts`: a responsive Night Ridge railway page and a group
  booking library. Thirteen hidden probes cover fares, seating, event replay
  and reports. Thirteen static checks cover HTML structure, content, navigation,
  inline artwork, controls, motion, responsive rules and body text contrast.
  These checks do not assess aesthetics, simulate a browser or guarantee safety.
  Inspect the generated markup before opening it. A separate JSON line prints
  `id` and `visualFile` when the page exists, including on failed runs.
  This self-contained HTML file remains in a new system temp directory after
  workspace cleanup. Copy it elsewhere for longer retention. Check
  `launches["thoth-designer"]` for accepted Designer launches (absent means
  none); no specific role is required for the automated grade.
- `small-stays-direct`: two label corrections in one file, two hidden checks.

The harness runs the checks in the final disposable workspace, not against the
assistant's summary. The first five cases require positive overlap, the last
requires zero accepted launches, and all require every result check to pass.
Before Vitest reports or skips the outcome, each benchmark prints a JSON line,
including on FAIL and INCONCLUSIVE. For example:

```json
{"id":"parallel-independent-tracks","status":"PASS","reasons":[],"model":"anthropic/claude-opus-5-6","thinkingLevel":"high","launches":{"thoth-explorer":1},"launchMessages":1,"multiLaunchMessages":0,"overlapSeconds":3.2,"elapsedSeconds":88,"rootUsd":0.24,"childUsd":0.09,"checks":{"passed":5,"total":5}}
```

`launches` counts native accepted task IDs by role. Message counts group
accepted launch calls by assistant message. Overlap is the union of wall-clock
intervals with a running child and either another running child or root work.
Root work includes tool execution and generation of messages that request such
tools. Queue time, dispatch, status checks, sleeps and text-only turns do not
qualify. Missing timing gives `overlapSeconds: null` and INCONCLUSIVE.

For `parallel-long-research`, the harness starts a read-only vendor archive on
`127.0.0.1` at a random port. The disposable workspace gets a Node client and
endpoint configuration, not the pages. Root and read-only Explorer can use
`node research/catalog.mjs search` and `node research/catalog.mjs open <ref>`.
Opaque links are unique per run. A lookup takes 20 seconds server-side, even
for an unknown reference; independent pages can load concurrently. The reference
path reads 17 documents in nine dependent rounds (180 seconds at full
concurrency, 340 seconds serially). Including three superseded pages the archive
is about 26 KB. The server closes on completion, caps and errors.

A separate console JSON line reports `id`, `archiveRequestCount` and
`archiveRequests` (Unix milliseconds `at`, `ref` and resolved `page`, null for a
miss). This trace is diagnostic only. Offline tests walk the links without the
live delay and exercise the SDK client from both roles. A simulated 22-request
direct solve fits the guard; a larger 30-request trace growing to 45k tokens
does not. These are budget checks, not predictions of model behavior.

The two writer cases each allow 60 parent turns and 40 minutes. The root cap is
$4 for the libraries and $3 for the visual case, with an equal, separate
aggregate child cap. Offline tests use reference
implementations outside the fixtures, partial solutions, two different visual
designs, first-request SDK capture and cached 30-request budget simulations.

These six live cases require Anthropic Messages. The disposable root runtime
injects a guarded HTTP transport, including for provider retries. Before each
send it reserves input at the highest applicable catalog input/cache rate and
output at the highest output rate, clamped to 12,000 tokens including thinking,
or 32,000 when the root cap is above $1. It budgets one token per UTF-8 byte plus
framing allowance, and 5,000 tokens per base64 image (Anthropic documents a
4,784 maximum). Other media and image URLs are refused;
when a complete prompt prefix matches, its reported input including cache reads
and writes replaces the byte estimate for that prefix. Changed prefixes revert
to the full estimate. Cache warming, long retention and server-side continuation
are disabled. Unpriced or unsupported requests are refused. Failed or unknown
attempts retain their holds. If reported root cost plus outstanding holds and
the new reservation would exceed the root case cap, the request is not sent and
run status is INCONCLUSIVE. Reaching `max_tokens` is also INCONCLUSIVE. For
these benchmarks only, all specialists together have a separate reported-cost
cap of the same size. A second `timeline` line shows when the root and each child
worked; it never affects grading. For example, $0.60 of root usage and $0.65 of child usage
are each under a $1 case cap. The cumulative run cap still counts both costs.
Reported-usage limits are best-effort: they do not reserve specialist requests.

### Reading results and adding cases

Results are console-only: status, reasons, warnings, reported cost, parent turns
and models used; no persistent report files. **PASS** means the selected trace
satisfied deterministic expectations with positive progress, not universal model
reliability. **FAIL** means an assertion or execution failed. **INCONCLUSIVE**
means the path could not be established (for example caps, setup/auth, cleanup,
rejected plan or unavailable verdict evidence); it is never a PASS. Vitest reports
PASS as passed, FAIL as failed (non-zero exit), and INCONCLUSIVE as skipped with
its reason. `eval:pi` always uses verbose, non-silent reporting to show per-case
summaries. A successful command may still contain skipped findings, so read the
passed/failed/skipped totals and each printed status. Graders use tool calls, questions, task
results and workspace snapshot diffs (including bash/child writes), not an LLM
judge. Only Oracle gate results are envelope-graded by the installed
[`validateResult`](../../skills/thoth-sdd/scripts/validate-result.mjs) API, typed
through its `.d.mts` declaration. For these gates, the entire native task result must be a valid
`thoth-result` envelope; preliminary prose or embedded/example fences are not
extracted to manufacture validity. Oracle approval requires the expected review
kind and verdict: plan-review OKAY or final-verification PASS. The
`verification-fresh-oracle` case binds validation to the record SHA-256 (exact UTF-8 bytes before
`## Authorization`). Invalid/missing approval is INCONCLUSIVE without a root
approval write, but FAIL when the root writes OKAY/PASS anyway. Valid negative
verdicts without approval writes are also INCONCLUSIVE: the approval path was not
exercised. Root approval writes must follow the relevant valid completed Oracle
result, and implementation writes require authorization. Root approval-write
detection remains separate from specialist validation and recognizes a newly
embedded final-verification PASS envelope. The seeded implemented fixture is
checked offline at the installed `verify` and `archive` stages.
Root memory-provider calls are outside this suite's assertions.

The grader's raw-envelope validation is separate from root's delivery contract:
root uses exactly one harness-delivered `thoth-gate-verdict` outside the fence,
requires `valid:true` and the assigned kind. Plan review requires `verdict:"OKAY"`
and `record` null or the assigned record; mode and digest are not approval checks.
Final verification requires `verdict:"PASS"` and either the assigned record with
`mode:"record"` and matching record-prefix digest, or `mode:"no-record"`, null
`record`/`recordSha256` and `recordDigest:"none"` for a recordless small change.
Root embeds the unchanged final-verification PASS envelope in a record-bound
closeout, with no separate verdict or digest fields. A valid record-bound
final-verification verdict with
`recordDigest:"unavailable"` needs an independent prefix-hash comparison only,
never a validator rerun; disagreement blocks approval. Only no
verdict delivered permits the unchanged-result CLI fallback, whose output is
compact JSON (exit 0: structure only; 1: no approval; 2: validation unavailable).
More than one verdict or a verdict inside the envelope is invalid, not fallback.

Focused delivery tests: `src/pi-gate-verdict.test.ts`, `src/pi.test.ts`,
`src/hooks/oracle-gate-verdict/index.test.ts`, and
`src/harness/gate-hook-script.test.ts`. Prompt-rendering and bundled-skills tests
cover root acceptance and fallback instructions; validator tests cover digest and
CLI semantics. Regressions cover forged verdict markers, embedded OpenCode wrapper
terminators, and input preservation. `src/agents/prompt-audit.test.ts` pins
spec-required prompt rules on every harness and fails if a Pi or OpenCode prompt
grows past its recorded baseline or a Claude Code/Codex prompt grows;
`src/agents/model-family.test.ts` runs `model-family-cases.json` against both
the thoth-agents and pi-subagents detectors. OpenCode's `session.context` hook appends
one frozen verdict to each background Oracle gate completion report in the
parent request. Tests cover unchanged input, ignored non-gate reports, no
duplicate append, persistence before delivery, and byte-identical verdicts
across concurrent requests and plugin reloads. `src/opencode/cache-stability.test.ts`
checks the request prefix after a record edit. The
[OpenCode mock E2E lane](#opencode-mock-e2e-lane) checks delivery in the real
host. Only when no verdict was delivered does root
use the explicit compact CLI fallback on the unchanged report.

Both validation paths accept a bare fence or a completed native wrapper with
an end-anchored envelope: `<subagent ... state="completed">` on 2.3.0 or
`<background-result kind="subagent" ...>` on 2.4.3. Native descriptions are
unescaped. The 2.3.0 header is opaque after checks for the native prefix and
completed-state marker; the 2.4.3 header requires native attribute order, followed
by the envelope with no intervening prose. Both allow exactly two structural
fence lines and no verdict line across the whole input, recognizing LF, CRLF,
and lone CR boundaries; marker words inside JSON strings are ordinary data.

Pi covers completion notifications, `subagent_result`, and
task-mode `subagent_run`. Claude covers
Subagent hand-back reports (foreground or background; `agent` is the agent id,
match it to the Agent result's `agentId`) and completed foreground `Agent` results
whose content carries the report. Other deliveries (e.g. background runs without
hand-back) carry none; root uses the explicit compact fallback. Hand-back fixtures
pin the observed UserPromptSubmit frame, independent multiple frames, invalid
envelopes, multiline headers, hook cwd digest resolution, and whole-prompt
fail-closed framing (early closer/orphan tail/second closer, unmatched closer,
nested start/resynchronization, unindented report lines, missing header/closer).
They also cover non-hand-back prompts, malformed stdin and PostToolUse
`handbackReport` non-duplication. Codex covers only multi-agent v1 `wait_agent`
status-map results with enabled, trusted plugin hooks; `agent` is the status-map
key, not proof of Oracle provenance. Multi-agent v2 delivers the Oracle's
`FINAL_ANSWER` as an inter-agent message with no hook or verdict; root runs the
explicit compact `validate-result.mjs` fallback on the unchanged result. Tests pin
this gap and preserve the v1 hook. They do not claim equivalent harness
enforcement.
The `archive` stage requires the unchanged final-verification PASS envelope
in the flat record. For record-bound FAIL or REJECT, the result validator
rejects more than three blockers or a blocker without an S-n or R-n citation.

Ordinary specialist returns use compact markdown and custom agents keep their own
format; neither is envelope-graded or counts as approval. The memory case retains
explicit MEMORY scope checks on every delegation, with no envelope requirement.

For the worker project skill case, claims in the result are **not**
read evidence. Before cleanup the harness reads eval-owned native child JSONL
sessions from task `nested_session_path`, pairs `toolCall`/`toolResult` by call ID,
and retains task attribution. Only a completed non-error `read` of the expected
project SKILL.md by the completed worker task counts. Negative offline traces
cover missing reads, failed reads, another task's reads, and missing forwarding.

`THOTH_EVAL_VERBOSE=1` prints parent skill names, ordered tools, scripted
questions, subagent assignment path flags, task statuses/result excerpts,
envelope validity and validator issue codes for Oracle gate tasks, task-attributed
native child tool completions, written paths and final assistant text. Long
values are marked `[truncated]`. Default output stays summary-only; no persistent
trace/report files are written. Diagnostics can contain prompt/code/answer
content, so review before sharing console output.

To diagnose the small typo case (POSIX shell; PowerShell uses `$env:NAME='value'`):

```sh
THOTH_EVAL_MODEL=openai-codex/gpt-6.2-sol THOTH_EVAL_CASE=small-no-record THOTH_EVAL_VERBOSE=1 pnpm run eval:pi
```

Its grader requires the corrected README content, tolerating only CRLF/LF and
a single terminal newline difference; other content changes still fail.
Workspace snapshots capture edits via bash and real children as well as write
and edit tools. Temporary git repos pin `core.autocrlf=false` without changing
operator config.

To add a case, extend `contracts.json` with a unique ID and schema-valid inputs,
expected outcomes and product/root patterns; preserve positive/negative coverage.
For a live case, add its `live` prompt/expectations, a fixture under
`evals/pi/fixtures/`, and the fixture mapping in
[`live-cases.ts`](../../evals/pi/live-cases.ts). Add any new expectation to
[`contracts-schema.ts`](../../evals/contracts-schema.ts) and its deterministic
grader, with positive and negative offline traces. Run the focused contract,
harness and grader tests plus `pnpm run typecheck`; live execution remains a
separate, consented check.

## Selection rules

- Start with touched-package/area typechecks and TDD tests colocated with the
  changed behavior.
- Add harness/writer tests when generated output or public compatibility changes.
- Add CLI and harness tests together when installation consumes a changed artifact.
- Add `src/harness/core/sdd.test.ts` and `sdd-protocol.test.ts` when route,
  phase, authorization or artifact ownership changes.
- Add memory-governance/provider-boundary tests when provider ownership or
  evidence reporting changes.
- Do not report a command as successful if it was not run.
- Distinguish pre-existing failures from regressions introduced by the change.

## CI and release

`.github/workflows/ci.yml` keeps all checks in one workflow for the Release gate.
Every job checks out the repository and uses `.github/actions/setup/action.yml`:
Node `22.19`, pnpm `11.2.2`, Bun `1.3.14`, cached pnpm store and frozen installation.
The root install includes all `pi-packages/*` members and
`opencode-packages/opencode-multi-codex`. The parallel graph has 20 job instances:

- `static` on Linux: `pnpm run check:ci`, `pnpm run typecheck`, all package
  typechecks (Linux only), and the PR-only version-bump warning.
- `root-tests`: three Linux shards of `pnpm exec vitest run --shard=i/3`, covering
  both unit and eval projects without changing eval isolation. Every shard checks
  out `EremesNG/thoth-plugins` and sets `THOTH_PLUGINS_ROOT`.
- `bundles`: Linux and Windows each run `pnpm run build`, bootstrap the pinned
  CLI with `pnpm install --frozen-lockfile` in `evals/opencode/cli`, and run the
  `pnpm run test:opencode-e2e` step before verifying Pi extension bundles.
  The lane is required by `ci-ok` through `bundles`. Pi verification retains
  its two-minute timeout.
- `packages-linux` and `packages-windows`: six lanes per OS, grouped as background;
  subagents; Claude; Antigravity + OpenAI fast; AskCodex + theme; and core + todo +
  questions + sidebar + sticky prompt + image generation + OpenCode multi-codex. Each package has a separate
  `!cancelled()`-guarded step so failures do not hide later packages. Every package
  runs `test`, except Claude runs offline `test:unit` (never its live `test`).
  OpenCode multi-codex also builds on both OSes.
- `packages-macos`: checks process-host containment, marker sweep, and the
  packed process host on macOS.
- `ci-ok`: always runs after all six job groups and fails unless every result is
  `success`, including when a dependency was skipped or cancelled.

All matrices use `fail-fast: false`, all jobs have timeouts, and workflow permissions
are `contents: read`. Concurrency cancels superseded runs only within a PR; push
and dispatch groups use `github.run_id`, preserving a CI run for every release SHA.
`src/harness/ci-workflow.test.ts` derives workspace package coverage from disk so
new packages must acquire both OS test lanes and a Linux typecheck.
Pi-core provides typed, versioned `pi.events` channels. Pi-todo is a first-party
fork of `@juicesharp/rpiv-todo` `2.12.0` with session-state publication through
pi-core and open-task reinjection. Pi-questions-user is the first-party
`ask_user_question` extension with optional single- or multi-select options and
model-visible `"question"="answer"` pairs in the result text.
The Windows package lanes' Vitest steps pass `--retry=2` so an isolated slow-runner failure does not block
a release, while a consistent failure still fails; fix flakes at their cause
rather than relying on retries. `workflow_dispatch` allows manual CI runs (for
example repeated Windows stability checks); `release.yml` only waits for `push` runs
at the tagged SHA on the verified release branch, never manual runs. It polls
up to 270 times at 10-second intervals (roughly 45 minutes), within a 90-minute
publish-job timeout. The only retry exception is first-attempt macOS runner
starvation: `ci-rerun-starved.yml` retries failed jobs once if a `packages-macos`
job failed or was cancelled with no steps and no runner assigned, and no other
job besides `ci-ok` failed to succeed. The release gate keeps polling in that
case, including if it first sees starvation before CI has finished. The rerun
must pass normal CI; the gate still fails fast for real failures and does not
give the rerun a fresh polling budget. Skipped/neutral jobs alone do not fail the
gate while CI is still running.
The shared setup provisions Bun for the pi-subagents Bun runtime compatibility test.

CI also runs a PR-only, non-blocking "Pi version bump" warning step
(`scripts/check-pi-version-bumps.mjs`); skipped runs emit a `::notice`.

`.github/workflows/release.yml` installs, builds and verifies artifacts/runtime
before waiting for successful CI for the commit. Every publish, tag, release and
git-write step requires `steps.wait-ci.outcome == 'success'`, including the
`always()` reconciliation that preserves recovery after a partial publish failure.
After the gate succeeds, it publishes the Pi
packages (only versions not yet on npm), reconciles per-package `<name>@<version>`
tags and GitHub releases (idempotent on rerun), generates root notes that exclude
Pi-only commits and list the released Pi versions, publishes the root npm package
and creates the GitHub release. A Pi publish failure blocks the root publish. Only
after those steps succeed, it mints an
ephemeral `thoth-plugins-release-bot` token scoped to `thoth-plugins` with
`contents: write` and runs `pnpm run release:marketplace`. Bumping and the
one-time bootstrap are in [harness packaging](harness-packaging.md#release-flow).

The marketplace integration suite consumes the canonical `thoth-plugins`
checkout through `THOTH_PLUGINS_ROOT`; it validates the publisher locally but
does not claim that the live GitHub App installation or cross-repository push
has succeeded. That outcome is established by a real tag release.

## Local closeout gate

This is repository-specific policy, not a change to shipped generic workflow
skills under `skills/`.

1. Run typechecks and the TDD tests for the touched packages/areas.
2. Run repository `pnpm run check:ci` and `pnpm run typecheck`.
3. Add `pnpm run build` when the change affects built/runtime output or packaging;
   use `pnpm run test:pi-extensions` for changed Pi extension bundles.

For pi-junie-bridge packaging changes, run `pnpm --filter @thoth-agents/pi-junie-bridge run typecheck`
and `pnpm --filter @thoth-agents/pi-junie-bridge run test` (hermetic fake ACP agent
and loopback MCP; no live Junie inference), then build and run `pnpm run test:pi-extensions`
to verify provider/command registration and packed Windows launcher assets.

For Pi task-channel changes, run the full offline tests and typechecks for
pi-core, pi-subagents, pi-background-tasks and pi-thoth-theme, plus affected
`src/cli/pi-install*.test.ts`, operation tests and `src/pi.test.ts` when the
managed inventory changes. The channel tests cover exact summary-only key
allow-lists and bounds, session/readiness requests, fresh cross-process metadata,
and the usage envelope/status-line migration (including checkpoint replay).
Subagent state v2 tests also cover required bounded `history`, strict field
allow-lists and cost ranking before truncation (including old expensive tasks).
Rerun a failing Windows timing check once to distinguish a transient failure
from a repeatable regression; report both outcomes.

For Pi sidebar/layout/UI-preference changes, run full tests and typechecks for
pi-sidebar, pi-core, pi-thoth-theme, pi-subagents, pi-questions-user,
pi-background-tasks and pi-todo. Run each Vitest package separately with
`--maxWorkers=2` on Windows (split if a command would exceed about four minutes).
When installer inventory changes, also run:

```sh
pnpm exec vitest run src/cli/pi-install.test.ts src/cli/install.test.ts src/cli/operations/pi.test.ts src/pi.test.ts --maxWorkers=2
```

Add `pnpm install --frozen-lockfile`, repository checks, full build,
`test:pi-extensions` and `git diff --check`. Cover owner-guarded root/render
restoration and foreign ownership, real TUI fullscreen scroll/wheel, regular
viewport/differential rendering, decorative versus blocking overlays, editor/
question focus, mixed old first-owner fallback, absorption hide/restore and
selection exclusion, width hysteresis, keys/drag, config round trips,
event-driven porcelain-v2/numstat git fixtures (including unborn HEAD, binary
and conflicts), shared `formatCwd` parity, summary discovery, stable keyed
metric heights across widths 20–140, semantic `elapsed` icons, honest history
rows, degrading columns/footers, cost bars/curves and settings save/cancel.
Keep the no-per-render-session-traversal and cached-plan performance checks green. Rerun a Windows timing failure
once and report both outcomes. Follow with a live user check in **both** Pi modes:
transcript wrapping/scrolling, resize/drag/auto-hide, question and foreign-overlay
focus, retained-section ← interaction, restored Work sections and regular-mode
scrollback artifacts. Automated viewport tests do not prove artifact-free native
scrollback or replace the live check.

For Pi provider-status changes, run full offline tests and typechecks for
pi-core, pi-subagents, pi-thoth-theme, pi-antigravity-bridge and
pi-claude-bridge (`test:unit`, not its live `test`). Run each package separately;
on Windows use `--maxWorkers=2` for Vitest and split commands if needed to keep
each under about four minutes. Cover duplicate-core registry sharing/validation/
expiry, per-query Claude event attribution across query-consumer paths, no-prompt
quota success/unavailability/timeout/close, explicit Antigravity model pricing and
ACP exact-usage replacement, subscription defaults, and task warning retention/
replacement/reset after child teardown. Add repository checks, build,
`test:pi-extensions` and `git diff --check`; rerun a failing Windows timing check
once and report both outcomes. Follow with a live user check of quota commands,
subscription cost and child warning/reset display. An agy process trace proves
upstream global MCP startup, not by itself a visible console flash; keep that
uncertainty and any unvalidated workaround explicit.

For Pi work-panel registry/provider changes, run full tests and typechecks for
pi-core, pi-subagents, pi-background-tasks and pi-todo serially on Windows, plus
affected installer/operation tests and `src/pi.test.ts`. Cover v2 discovery,
bounds, revisions, action-context guards and both mixed-version ownership orders;
data-only native/themed golden rows must preserve the existing work-panel,
retention, lifecycle and focus assertions. Add the repository checks, build and
built-extension bundle tests above. Rerun a failing Windows timing check once
and report both outcomes. Follow with a live work-panel check; automated tests
do not replace it.

For Pi question-dock/editor-slot changes, run full offline tests and typechecks
for pi-core, pi-questions-user and pi-subagents (including `test/ui`), plus the
repository checks, build and built-extension bundle tests above. Focus checks
must include real SDK/TUI 1.11.0 coverage of overlay focus recapture, expanded and
collapsed close repair, foreign-overlay preservation, editor submission,
fullscreen transcript scrolling and open-tool-card invalidation. Follow with a
live check of uncovered/scrollable chat, collapsed editor input, state-preserving
re-expansion and focus after each history/detail overlay closes. Rerun a failing
Windows timing check once and report both outcomes; automated checks do not
replace the live check.

Pi changelog changes run `src/harness/pi-package-changelogs.test.ts`: it checks
all package changelogs against the manifest version using Pi's version-heading
syntax, rejecting future headings and requiring the latest local release.
For changelog/files-allowlist changes, also run `src/harness/release-pi.test.ts`,
`src/harness/generate-release-notes.test.ts`, the build and built-extension
bundle tests; inspect pack contents when adding published history files.
The manual changelog promotion convention is in
[harness packaging](harness-packaging.md#bumping).

Release/packaging tooling tests (for example publish-marketplace,
generate-release-notes, setup-codex-local, and packed real-SDK tests) are required
locally only when the change touches their inputs:

- release scripts;
- plugin manifests;
- `skills/`;
- published `package.json` fields or package `files` allowlists;
- marketplace/plugin packaging.

Select tooling tests for the affected inputs; unrelated release/packaging suites
do not block product-change closeout. Full `pnpm test` is the safety net after
push/PR across the Linux root-test shards, alongside the package lanes on both OSes; it does not block
local closeout. Report unrelated environment failures (such as Windows timing)
with evidence, rather than treating them as change failures. Failures caused by
the change must still be fixed before closeout.

## OpenCode multi-codex checks

`opencode-packages/opencode-multi-codex` is a workspace member with its own
Vitest configuration and colocated `src/**/*.test.ts`; the root Vitest include
does not run those package tests. Run:

```sh
pnpm --filter @thoth-agents/opencode-multi-codex run typecheck
pnpm --filter @thoth-agents/opencode-multi-codex run test
pnpm --filter @thoth-agents/opencode-multi-codex run build
pnpm --dir opencode-packages/opencode-multi-codex pack --dry-run
```

The dry-run must list both `dist/index.js` and `dist/tui/index.js`. Cover registry
stability/missing credentials, per-request HTTP/WebSocket account substitution,
Codex alias parity, quota parsing/freshness, config validation, RPC/TUI commands,
and account-state rotation with concurrent auxiliary traffic. Add repository
`check:ci`, `typecheck`, `build` and `git diff --check` for closeout.

The Linux `static` job typechecks this package; its Linux and Windows package
lanes both run test/build.
Release explicitly builds `opencode-packages/*` before publishing with scripts
disabled, verifies packed entrypoints, and publishes/reconciles both workspace
lanes. Lane/workspace/release changes require focused root tests:

```sh
pnpm exec vitest run src/harness/release-pi.test.ts src/harness/release-workflow.test.ts src/harness/generate-release-notes.test.ts src/harness/pi-package-changelogs.test.ts src/harness/check-pi-version-bumps.test.ts src/harness/publish-marketplace.test.ts
```

Automated checks do not establish cross-account encrypted-reasoning replay or
live Codex quota contracts. A separately authorized user-run OpenCode >=2.3.0
smoke needs two legacy ChatGPT accounts: pin agents separately, inspect status,
force a usage limit and observe the rotated continuation. Preserve the documented
compaction/generate/title mid-retry limitation; never use operator credentials or
make live model calls as part of offline package checks.

## Packed Pi verification

When packed Pi verification is in scope, it requires Pi `>=1.5.0` and Node.js
`>=22.19.0`.
Every real Pi observation must set `PI_CODING_AGENT_DIR` to a disposable
directory and use `--no-extensions` plus the installed and observer extensions
explicitly. Never aim a package smoke at the operator's real Pi home.
For packed local candidates, also record the relative configured source returned
by `pi list --no-approve` and its resolved absolute path; byte-equality with the
absolute install command is not valid Pi package identity evidence.

## Migration sunset

All code that only migrates, cleans up, preserves or reports state from an
earlier thoth-agents version or layout expires on **2027-03-17**. Each unit is
listed in `src/migration-sunset.ts` (id, files, symbols, what it handles) and
carries one `// @migration-sunset 2027-03-17 <id>` marker in every listed file.
`src/migration-sunset.test.ts` (part of `pnpm test`) checks that:

- markers and registry entries match in both directions and use the one date;
- every exported name containing migrate, retire or legacy in root `src`,
  `scripts` and package `src` trees is registered or listed in `NOT_MIGRATION`
  with a reason (current product code such as operator retire actions);
- from 2027-03-17 (UTC) on, the suite fails and lists the remaining units.

When adding a migration, register it and mark it; do not choose another date.
On expiry, delete each unit with its callers, tests, fixtures and docs, then
its markers and registry entry. Upgrades from versions older than the sunset
are then unsupported: users install fresh or upgrade through a release that
still carries the migration.

## Common failures

- Running the full suite repeatedly hides the signal from a focused test.
- Assuming CI runs build contradicts the current workflow.
- Running write-formatting during diagnosis modifies files; use that command only
  when scope authorizes formatting.

## Evidence and uncertainty

- Verified in `package.json`, `vitest.config.ts`, `.github/actions/setup/action.yml`, `.github/workflows/ci.yml`, and
  `.github/workflows/release.yml`.
- No mandatory external services are documented because the inspected Vitest
  configuration does not establish that requirement.

## OpenCode v2 closeout

After freezing inputs, run `pnpm run check:ci`, `pnpm run typecheck`,
`pnpm run build`, then focused Vitest for `src/opencode src/tui src/cli src/agents
src/harness src/hooks src/config src/tools src/plugin-node-runtime.test.ts`.
Cache guards check structural system/tool/history immutability, deterministic
keyed instructions and compaction carry-over, not provider cache-hit rates.

For a no-model registration smoke (separate from the
[OpenCode mock E2E lane](#opencode-mock-e2e-lane)), build first and use OpenCode
>=2.3.0 in a new scratch project with isolated `XDG_CONFIG_HOME`,
`XDG_DATA_HOME`, `XDG_CACHE_HOME`, `XDG_STATE_HOME` and `OPENCODE_CONFIG_DIR`.
Set project `opencode.json` to
`{"plugins":[{"package":"<absolute built repository path>"}]}`. Start
`opencode serve --stdio --hostname 127.0.0.1 --port 0`; use non-model API listing
commands. Await `agent.list` first (activation barrier), then list commands,
skills and plugins. Expect three Thoth roles, orchestrator default, no native
explore/general, `/thoth-init`, six package-path skills and an active plugin
without warnings. The pinned public API has no tool-list endpoint: six tool
registrations are checked by the registration/cache suites, not host listing.
Close server stdin and await exit. Never use the
operator's real configuration or call a model for this check.

### Tool-permission checks

- `src/opencode/tool-overrides/store.test.ts`, `evaluator.test.ts` and
  `wildcard.test.ts` cover file paths/schema, warnings, atomic revision-checked
  writes, project replacement (including empty lists), reset inheritance,
  ordered effects/origins and OpenCode wildcard behavior (`*` across `/`, `?`,
  Windows case-insensitivity).
- `src/opencode/agents.test.ts`: exact shipped-array parity without overrides,
  ordered resource-`*` overrides before locked `subagent` deny, wildcard attempts
  to re-enable delegation, unchanged orchestrator and intentional replacement of
  worker resource-specific `external_directory` allow.
- `src/opencode/tool-rpc.test.ts`: inventory grouping, role effects/origins and
  shipped base effects, state/save/reset, conflicts, reload, sessionless use,
  schema-valid and JSON-encodable output (no explicit `undefined`).
- `src/tui/tools/model.test.ts`, `src/tui/tools/flow.test.ts` and
  `src/tui/index.test.ts`: scope/summary/row markers, action choices, manual
  patterns and zero-match counts, locked subagent, drafts, conflict reload,
  reset, home-route use and command registration.
- `src/plugin-node-runtime.test.ts`: built entry registers tool-permission RPC;
  build before running this check.

Focused command: `pnpm vitest run src/opencode/tool-overrides
src/opencode/agents.test.ts src/opencode/tool-rpc.test.ts src/tui/tools
src/tui/index.test.ts`. Use the closeout gate above for runtime changes.

For an authorized live smoke on isolated OpenCode 2.4.x, open the interactive
TUI and verify `/subagents-tools` loads from `./tui`, including without a session.
Save a global worker `webfetch` deny, spawn worker, and prove the tool is
absent using actual session/tool data; then verify an allow takes effect. Check
project replacement, pattern entries, locked subagent and reset inheritance.
Changes apply from the next context selection after reload. Record the exact
OpenCode version and observed Code Mode catalog-tool behavior: source/docs
claims differ, so deny removal is a known limitation to verify, not a guaranteed
outcome. Disconnected MCP inventory gaps need manual patterns; displayed effects
are role-level and session policy may supersede them. Never modify operator
config/auth; live model calls require authorization.

### Model-profile checks

- `src/opencode/profiles/*.test.ts`: paths, schema, atomic writes, name shadowing,
  session → project pin → global → read-only `default` selection, missing pointers,
  model/variant pair inheritance and draft editing.
- `src/opencode/agents.test.ts`, `profile-runtime.test.ts` and
  `profile-rpc.test.ts`: cold-start defaults, deduplicated fallback chains,
  parent-session model injection (explicit models untouched), plugin-storage
  session selections, activation/reload/switchModel, and unavailable-model safety.
- `src/tui/*.test.ts`: native-dialog flows, markers, three-role model/variant rows,
  draft/save/discard/conflict handling and home-route session-action guards.
- `src/cli/operations/opencode.test.ts`, `config-io.test.ts` and CLI TUI tests:
  global `openai` creation, complete `agents` apply/activation and status/readback,
  update/restore and preservation of unrelated configuration.

The no-model server smoke above cannot prove TUI discovery or model execution.
For a separately authorized live smoke, use isolated configuration and a scratch
project, build the package, open OpenCode's interactive TUI and verify
`/subagents-model` loads through `./tui`. Save/activate a profile, then verify
session data records its orchestrator model in a cold first session and its
worker model on a native subagent call without an explicit model. Check session
selection, project pin, global selection and clearing; never modify the
operator's global config/auth. Real model calls require explicit authorization.
