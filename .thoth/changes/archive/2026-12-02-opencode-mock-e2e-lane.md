# Change: opencode-mock-e2e-lane

**Classification**: substantial
**Scope**: coordinated
**Uncertainty**: medium
**Risk**: medium

## Log

Verbatim request chain:

> Acabo de actualizar opencode v2, hay algo que podamos aprovechar? (screenshot: OpenCode 2.4.4 "Custom Model Responses in HTTP Hooks — Plugins using the session.http.request hook can now set event.response to answer model HTTP requests directly")
>
> Si hay que analizar el punto 1
>
> Si dale
>
> (question answer) Sí, planificar como cambio SDD

User decisions (question answers): OS = Linux + Windows; gate = required in `ci-ok`; scenarios = Oracle final-verification PASS → one valid verdict, invalid envelope → valid:false verdict, plan review (mode:record), no-mock control fails at the trap.

Exploration (accepted):
- OpenCode 2.4.4 plugin API: `await ctx.session.hook('http.request', cb, { providerID? })`; setting `event.response` (Web Response, SSE allowed) skips the network send while parser, tool execution and subagent delivery still run; fires for child sessions; runs after the authenticated request is built; not for WebSocket transports (upstream `anomalyco/opencode` v2.4.4).
- Throwaway spike (`%TEMP%/thoth-opencode-mock-spike`, uncommitted) PASSED 4x on Windows 11 with OpenCode 2.4.4: built thoth plugin + `.mjs` fixture plugin; root → native `subagent` (oracle) → `thoth-result` → exactly one `thoth-gate-verdict` valid:true on the first parent request carrying `<background-result>`; 1.85–2.39 s per run; zero network; no-mock control hit the loopback trap and exited 1. Isolation: fresh `XDG_{CONFIG,DATA,CACHE,STATE}_HOME`, `HOME`, `USERPROFILE`, `APPDATA`, `LOCALAPPDATA`, `PROGRAMDATA`, `TEMP`/`TMP`/`TMPDIR`, `OPENCODE_TEST_HOME`, cwd == `OPENCODE_CONFIG_DIR`, `OPENCODE_DISABLE_PROJECT_CONFIG`/`OPENCODE_DISABLE_CLAUDE_CODE`/`OPENCODE_DISABLE_MODELS_FETCH`=1, built-in thoth MCPs disabled. A nested cwd leaked watches into real `~/.opencode`. Wire: fake `@ai-sdk/openai-compatible` provider, SSE `delta.tool_calls` + `finish_reason:"tool_calls"` + `[DONE]`, text via `delta.content` + `"stop"`. Background delegation yields an immediate parent continuation before child completion; CLI JSON may omit final text, so gate on the intercepted request log.
- Repo: CI job-instance cap of 20 with `ci-ok` depending on every job (`src/harness/ci-workflow.test.ts:60-79`); a standalone 2-OS job would make 21. `bundles` already runs on Linux and Windows (`.github/workflows/ci.yml:92-106`). `evals/**/*.test.ts` is collected by `pnpm test` and the root shards (`vitest.config.ts:3-22`). Root pins `@opencode/plugin` 2.3.0 types-only; `@opencode/cli@2.4.4` uses a postinstall + optional platform binaries and pnpm v11 `allowBuilds` rejects unreviewed build scripts. Production verdict delivery: `src/hooks/oracle-gate-verdict/hook.ts:26-88` via `src/opencode/session-hooks.ts:45-51`. Governing spec: `.thoth/specs/project-tooling/spec.md` (no existing offline host E2E requirement); product behavior spec `.thoth/specs/multi-harness-agent-pack/spec.md:421-429` unchanged.

Progress:
- S-1/S-5 Worker found root `.gitignore:45` bare `opencode` rule hides `evals/opencode/`; root approved one scoped `!evals/opencode/` exception line (S-1 owned write), keeping `evals/opencode/cli/node_modules/` and temp/log outputs ignored.
- S-1/S-5 accepted (commit e2b5b59e): Windows `pnpm run test:opencode-e2e` 6/6 (root rerun 15.35s); missing/wrong CLI fail explicitly; evals project excludes lane; frozen installs clean; typecheck + check:ci pass. Worker noted full `pnpm test` timed out at 150s locally with failure markers (unattributed; CI is the full-suite net). WSL2 Ubuntu with Node 22.22.1/pnpm 11.2.2 available for Linux evidence in S-6.
- S-2/S-3/S-4 accepted (commit 7cec0405): Windows lane 9/9 (root rerun 22.62s); shared zero-trap assertion in all mocked runs; mutation checks failed as expected for S-1..S-4 and were reverted; plan-review verdict valid:true mode record record:null without a `.thoth` fixture; no-mock control hit the trap and exited 1; typecheck + check:ci pass.
- S-6 accepted (commit 700dd938): `bundles` legs run `pnpm run build`, frozen CLI bootstrap in `evals/opencode/cli`, required `test:opencode-e2e`; 19 job instances, `ci-ok` needs unchanged. `ci-workflow.test.ts` 19/19; five mutations (build, pin, frozen flag, lane removal, continue-on-error) each failed then restored. Lane 9/9 on WSL2 Ubuntu (Node 22.22.1, pnpm 11.2.2; 18.67s, temp clone removed) and Windows (root rerun 22.07s). Linux fix: descendant-first teardown because OpenCode's `serve --stdio` runs in a separate process group. Worker noted local Windows `test:pi-extensions` needed cleared `NODE_PATH` (environmental). Hosted Actions not run.
- S-7 accepted (commit 1d587c81): testing.md, runtime-integrations.md, index.md document the lane; `pnpm run check:ci` and `git diff --check` pass.
- Final verification round 1: FAIL (task subtask_thoth-oracle_1796273378787_ef158bb2, valid verdict, recordDigest match). Findings ledger: F1 R-1/S-5 — the Linux CLI discovers system config at `/etc/opencode` with no env override, outside the isolated roots and not covered by sentinels; F2 R-4/S-6 — the allowed `@opencode/cli` postinstall can fall back to a separate `npm install` and execute a binary not verified against the committed lockfile. Repair routed to thoth-worker.
- Repair accepted (commit d3997fbd): managed-config fail-closed guard + regression check; `ignoreScripts: true`, resolver runs the lockfile-installed platform binary directly; CI contract asserts no build allowance (mutation re-adding `allowBuilds` failed, reverted). Lane 11/11 on Windows (root rerun after fresh frozen install, 23.78s) and WSL2 Ubuntu; WSL managed-path stand-in tripped the refusal; ci-workflow 19/19; typecheck/check:ci pass. S-5, S-6 and Decisions amended to match.

## Specs

### Intent

Add a deterministic, tokenless, required CI lane that runs the real OpenCode 2.4.4 CLI headless with the built thoth-agents plugin and a test-only fixture plugin that scripts model replies through `session.http.request`/`event.response`, guarding OpenCode Oracle gate-verdict delivery end to end on Linux and Windows.

### Non-goals

- No change to production plugin behavior, verdict hook semantics, or the `@opencode/plugin` runtime floor (stays 2.3.0 types).
- No real model calls, credentials, or live/opt-in evals; no change to `eval:pi`.
- No coverage of reload/transcript persistence, storage failures, Claude/Codex/Pi hosts, or WebSocket transports.
- No new CI job (job-instance count stays unchanged); no `@opencode/cli` in root dependencies.
- No package version bumps.

### Acceptance

- S-1: With the OpenCode CLI 2.4.4 and a built plugin, the final-verification scenario runs `opencode run --standalone --format json` with scripted replies (root → native `subagent` to oracle → `thoth-result` PASS) and asserts, from the intercepted request log, that the first parent request carrying `<background-result>` contains exactly one `thoth-gate-verdict` with `valid:true`, `kind:"final-verification"`, `mode:"no-record"`, `verdict:"PASS"`.
- S-2: An invalid-envelope scenario (malformed Oracle `thoth-result`) asserts the first parent request carrying `<background-result>` contains exactly one `thoth-gate-verdict` with `valid:false` and non-empty issues, matching the production hook's invalid-verdict contract.
- S-3: A plan-review scenario asserts exactly one `thoth-gate-verdict` with `valid:true`, `kind:"plan-review"`, `mode:"record"` on the first parent request carrying `<background-result>`.
- S-4: Every mocked scenario records zero connections to the loopback provider trap, and a no-mock control scenario (fixture interception disabled) is asserted to reach the trap and fail, proving the trap detects network fallthrough.
- S-5: Each run uses a fresh temporary isolated environment (all variables listed in Log, cwd equal to `OPENCODE_CONFIG_DIR`), neither reads nor writes host OpenCode config, data or credentials (refusing to launch when a system/managed config path the pinned CLI consults without an override, such as Linux `/etc/opencode`, exists or cannot be inspected), and removes it afterwards, including after a timeout (the whole spawned process tree is terminated first); a missing CLI or a version other than 2.4.4 fails the lane with an explicit message instead of skipping; the lane runs via a dedicated pnpm script and config and is not collected by `pnpm test` or the root shards.
- S-6: In both legs of CI's existing Linux+Windows `bundles` matrix, the job builds the OpenCode plugin (`pnpm run build`), bootstraps `@opencode/cli` at exactly 2.4.4 through pnpm with lockfile integrity, outside root dependencies, with lifecycle scripts disabled and the native binary executed directly from the lockfile-verified platform package (no postinstall, no download fallback), and runs `pnpm run test:opencode-e2e` without `continue-on-error`; the job-instance count is unchanged so `ci-ok` gates it; `src/harness/ci-workflow.test.ts` asserts the build, exact pin, disabled lifecycle scripts and non-optional lane invocation in both legs and fails if any is removed; and the lane passes on both Linux and Windows.
- S-7: `docs/agent/testing.md`, `docs/agent/runtime-integrations.md` and `docs/agent/index.md` document the lane (command, prerequisites, isolation, what it guards, CI placement), and the declared project-tooling delta describes the durable obligation.

## Decisions

- Run on Linux and Windows; required through `ci-ok` (user).
- First version covers four scenarios: final-verification PASS, invalid envelope, plan review, no-mock control (user).
- Host the lane as a step in the existing `bundles` matrix to respect the 20 job-instance cap (root, from CI contract evidence).
- Bootstrap the CLI with pnpm (project-tooling pnpm semantics) from a dedicated, non-root manifest `evals/opencode/cli/` with an exact `@opencode/cli` 2.4.4 pin, its own committed lockfile, and lifecycle scripts disabled (`ignoreScripts: true`, no build allowance), installed with `--frozen-lockfile` isolated from the root workspace; the resolver runs the native binary from the lockfile-verified `@opencode/cli-<platform>-<arch>` package and fails explicitly if it is missing (amended after final-verification FAIL round 1, F2); not a root devDependency, so the postinstall lifecycle stays out of shared setup and root `allowBuilds` (root, after plan-review REJECT round 1).
- Lane files live in `evals/opencode/`; test files use a suffix not matched by `evals/**/*.test.ts` (e.g. `*.e2e.ts`) with a dedicated Vitest config and a `test:opencode-e2e` script (root).
- Fixture plugin is plain `.mjs` and does not require `@opencode/plugin` 2.4.4 types (root).
- Managed config: the pinned Linux CLI consults `/etc/opencode` with no launch-time override, so the runner refuses to launch when it exists or cannot be inspected (injectable path list for regression tests); on Windows the artifact reads `ProgramData`, which the isolated env redirects (amended after final-verification FAIL round 1, F1).
- CLI resolution: `OPENCODE_E2E_BIN` env override, else the platform binary from the `evals/opencode/cli/` install; verify `--version` equals 2.4.4 (root).
- Isolation proof: the fixture plugin (running inside the CLI process) logs its `process.env` path variables and `process.cwd()`; the harness runs with disposable host sentinels (parent `HOME`/`USERPROFILE`/`APPDATA`/`XDG_*` pointing at sentinel dirs holding a marker OpenCode config and credential) and asserts no logged path, request or output references a sentinel, and sentinel contents/mtimes are unchanged (root, after plan-review REJECT round 1).
- Timeout proof: in a forced-timeout check the fixture plugin, while holding its reply, spawns a known long-lived descendant process and writes a readiness file with the CLI process PID and that descendant PID; the harness waits for readiness, asserts both PIDs are alive, then lets the harness timeout fire and asserts the run is reported as timed out, both the CLI/launcher PID and the descendant PID have exited before temp removal, and the temp root is removed, on Linux and Windows (pattern reference: `pi-packages/pi-antigravity-bridge/tests/helpers/process-tree.ts`) (root, after plan-review REJECT rounds 1-2).
- Assertions read the fixture's intercepted request JSONL, not the CLI's final text event (spike evidence).

## Risks

- R-1: Isolation leak — the harness reads or writes the developer's or runner's real OpenCode config, data, watches or credentials (S-5).
- R-2: False pass — assertions match the wrong request, count verdicts incorrectly, or the mock is bypassed so a real/network path or production regression goes undetected (S-1, S-2, S-3, S-4).
- R-3: Required-gate instability — hangs, orphaned processes or timing flakiness on Windows/Linux blocking merges, or the CI step not actually gating (S-5, S-6).
- R-4: Supply chain — the CI CLI install is unpinned or runs unreviewed lifecycle scripts through root dependencies (S-6).

## Deltas

- `ADDED project-tooling` **Offline OpenCode host E2E lane** — The repository MUST provide a dedicated pnpm script that runs the real OpenCode CLI at an exact pinned version bootstrapped through pnpm outside root dependencies, headless and isolated from host configuration and credentials, with the built plugin and a test-only fixture plugin; in mocked scenarios the fixture answers every model request through the `session.http.request` hook and the lane asserts Oracle gate-verdict delivery from intercepted requests with zero provider connections, while a no-mock control scenario MUST reach the provider trap and fail; CI MUST run the lane non-optionally on Linux and Windows as part of the `ci-ok` gate.
  - GIVEN a built plugin and the pinned OpenCode CLI in CI on Linux or Windows; WHEN the lane runs its mocked scenarios and its no-mock control; THEN each mocked scenario asserts exactly one expected `thoth-gate-verdict` on the first parent request carrying the Oracle result with zero provider-trap connections, the control must reach the provider trap and fail, and any other outcome fails `ci-ok` .

## Plan

Approach: port the spike into `evals/opencode/` as TypeScript Vitest e2e tests driving a reusable runner (isolated env builder, CLI resolver/version check, process spawn with timeout and tree kill, loopback trap server, JSONL reader) and a `.mjs` fixture plugin whose scripted replies are selected per scenario through an env-provided script file. A dedicated `vitest.opencode-e2e.config.ts` and `test:opencode-e2e` script keep it out of `pnpm test`. CI adds an install-and-run step to the `bundles` matrix. Verification seams: the lane itself locally on Windows; Linux via WSL if available, otherwise a CI run on a pushed branch (push requires user approval); `src/harness/ci-workflow.test.ts`; `pnpm run check:ci`; `pnpm run typecheck`.

- [x] S-1: Lane infrastructure and final-verification PASS scenario
  - Outcome: runner, fixture plugin, dedicated config/script, and a passing final-verification scenario with isolation and no-network assertions
  - Known entrypoints: `%TEMP%/thoth-opencode-mock-spike/` (run.ps1, fixture .mjs, configs — reference only), `src/hooks/oracle-gate-verdict/hook.ts`, `skills/thoth-sdd/scripts/validate-result.mjs`, `vitest.config.ts`, `vitest.evals.live.config.ts`, `package.json`, `evals/pi/`
  - SKILLS: tdd `C:\Users\EremesNG\.pi\agent\skills\tdd\SKILL.md`; vitest `C:\DEV\Proyectos\Webstorm\thoth-agents\.agents\skills\vitest\SKILL.md`
  - Inputs: Log spike facts and isolation/wire format; Decisions
  - Dependencies: none
  - Output: `evals/opencode/` runner + fixture + `final-verification.e2e.ts`; `vitest.opencode-e2e.config.ts`; `test:opencode-e2e` script
  - Owner: thoth-worker
  - Writes: `evals/opencode/**` (including the `evals/opencode/cli/` pnpm manifest and lockfile), `vitest.opencode-e2e.config.ts`, `package.json` (scripts only), `pnpm-workspace.yaml` (exclusion of `evals/opencode/cli` only if required), Biome/tsconfig include lists only if required
  - Interface boundaries: no `src/**` production changes; root `pnpm test` collection unchanged
  - Focused check and PASS evidence: `pnpm run build && pnpm run test:opencode-e2e` passes on Windows; missing-CLI/wrong-version check fails explicitly; `pnpm test --project evals` does not list the e2e file; isolation check shows no writes to real user dirs; `pnpm run typecheck` and `pnpm run check:ci` pass
  - Return milestone: final-verification scenario green with evidence
  - Stop / reassessment: OpenCode behavior differs from spike, isolation cannot be proven, or production code change appears necessary
  - Commit: e2b5b59e
- [x] S-5: Isolation, cleanup, CLI guard and collection boundary
  - Outcome: proven isolated fresh env per run with cleanup, explicit failure on missing/wrong-version CLI, bounded timeout with process-tree kill, and exclusion from `pnpm test`
  - Known entrypoints: `evals/opencode/**` runner from S-1, `vitest.config.ts`, `vitest.opencode-e2e.config.ts`
  - SKILLS: tdd `C:\Users\EremesNG\.pi\agent\skills\tdd\SKILL.md`; vitest `C:\DEV\Proyectos\Webstorm\thoth-agents\.agents\skills\vitest\SKILL.md`
  - Inputs: Log isolation facts (nested-cwd leak)
  - Dependencies: delivered in the same Worker dispatch as S-1
  - Output: runner guards; fast checks of env building and CLI resolution; a host-sentinel isolation e2e check; a forced-timeout e2e check
  - Owner: thoth-worker
  - Writes: `evals/opencode/**`, `vitest.opencode-e2e.config.ts`
  - Interface boundaries: runner API shared by S-2..S-4
  - Focused check and PASS evidence: guard checks pass; sentinel check passes (fixture-logged `process.env` path variables and `process.cwd()` all under the temp root; no sentinel path or marker in requests/output; sentinel contents and mtimes unchanged); forced-timeout check passes (readiness observed with CLI and known descendant PIDs both alive before the timeout; timeout reported; both PIDs exited before temp removal; temp root removed); missing/wrong-version CLI fails with explicit message; `pnpm exec vitest list --project evals` excludes `evals/opencode/`; Linux evidence for sentinel and timeout checks is collected under S-6
  - Return milestone: with S-1
  - Stop / reassessment: OpenCode writes outside the isolated roots despite the listed variables
  - Commit: e2b5b59e
- [x] S-2: Invalid-envelope scenario
  - Outcome: scenario asserting exactly one valid:false verdict with issues
  - Known entrypoints: `evals/opencode/**` from S-1, `src/hooks/oracle-gate-verdict/hook.ts`
  - SKILLS: tdd `C:\Users\EremesNG\.pi\agent\skills\tdd\SKILL.md`; vitest `C:\DEV\Proyectos\Webstorm\thoth-agents\.agents\skills\vitest\SKILL.md`
  - Inputs: accepted S-1 runner
  - Dependencies: S-1 accepted
  - Output: `evals/opencode/invalid-envelope.e2e.ts` (+ scripted reply data)
  - Owner: thoth-worker
  - Writes: `evals/opencode/**`
  - Interface boundaries: runner API from S-1; no production changes
  - Focused check and PASS evidence: `pnpm run test:opencode-e2e` passes with the new scenario on Windows
  - Return milestone: scenario green
  - Stop / reassessment: hook does not emit a verdict for invalid envelopes (product question, not a test fix)
  - Commit: 7cec0405
- [x] S-3: Plan-review scenario
  - Outcome: scenario asserting exactly one valid:true plan-review verdict with mode:record
  - Known entrypoints: `evals/opencode/**`, `skills/thoth-sdd/scripts/validate-result.mjs`, `skills/plan-reviewer/SKILL.md`
  - SKILLS: tdd `C:\Users\EremesNG\.pi\agent\skills\tdd\SKILL.md`; vitest `C:\DEV\Proyectos\Webstorm\thoth-agents\.agents\skills\vitest\SKILL.md`
  - Inputs: accepted S-1 runner
  - Dependencies: S-1 accepted
  - Output: `evals/opencode/plan-review.e2e.ts` (+ fixture record if required)
  - Owner: thoth-worker
  - Writes: `evals/opencode/**`
  - Interface boundaries: runner API from S-1; no production changes
  - Focused check and PASS evidence: `pnpm run test:opencode-e2e` passes on Windows
  - Return milestone: scenario green
  - Stop / reassessment: plan-review delivery needs a real `.thoth` record path the harness cannot isolate
  - Commit: 7cec0405
- [x] S-4: No-mock control scenario
  - Outcome: control asserting the trap is reached and the run fails when interception is disabled; zero-trap assertion shared by mocked scenarios
  - Known entrypoints: `evals/opencode/**`
  - SKILLS: tdd `C:\Users\EremesNG\.pi\agent\skills\tdd\SKILL.md`; vitest `C:\DEV\Proyectos\Webstorm\thoth-agents\.agents\skills\vitest\SKILL.md`
  - Inputs: accepted S-1 runner
  - Dependencies: S-1 accepted
  - Output: `evals/opencode/no-mock-control.e2e.ts`
  - Owner: thoth-worker
  - Writes: `evals/opencode/**`
  - Interface boundaries: runner API from S-1
  - Focused check and PASS evidence: `pnpm run test:opencode-e2e` passes on Windows; control shows ≥1 trap hit
  - Return milestone: control green
  - Stop / reassessment: OpenCode retries/hangs on trap failure beyond a bounded timeout
  - Commit: 7cec0405
- [x] S-6: CI wiring on Linux and Windows
  - Outcome: both `bundles` legs build the plugin, bootstrap the pinned CLI from `evals/opencode/cli/` via pnpm `--frozen-lockfile`, and run the lane non-optionally; the CI contract test enforces all three
  - Known entrypoints: `.github/workflows/ci.yml:92-106`, `.github/actions/setup/action.yml`, `src/harness/ci-workflow.test.ts:60-79`
  - SKILLS: none
  - Inputs: accepted S-1..S-4 lane
  - Dependencies: S-1, S-2, S-3, S-4 accepted
  - Output: CI step(s) and contract-test updates
  - Owner: thoth-worker
  - Writes: `.github/workflows/ci.yml`, `src/harness/ci-workflow.test.ts`
  - Interface boundaries: job-instance count unchanged; `ci-ok` needs unchanged
  - Focused check and PASS evidence: `pnpm exec vitest run src/harness/ci-workflow.test.ts` passes and fails when the build step, the exact 2.4.4 pin, or the lane step is removed or made `continue-on-error` (demonstrated by temporary local mutation, not committed); job-instance count unchanged; the full lane including sentinel and timeout checks passes on Linux (WSL run or CI run on a pushed branch after user approval) and Windows
  - Return milestone: CI config green locally and Linux evidence available
  - Stop / reassessment: Linux behavior differs (paths/process kill), or CLI install needs network policy changes
  - Commit: 700dd938
- [x] S-7: Documentation
  - Outcome: routed docs describe the lane
  - Known entrypoints: `docs/agent/testing.md` (:3-25, :30-50, :166-180, :264-292, :506-525), `docs/agent/runtime-integrations.md` (:11-38, :164-168), `docs/agent/index.md` (:25, :37)
  - SKILLS: none
  - Inputs: accepted S-1..S-6
  - Dependencies: S-6 accepted
  - Output: doc updates
  - Owner: thoth-worker
  - Writes: `docs/agent/testing.md`, `docs/agent/runtime-integrations.md`, `docs/agent/index.md`
  - Interface boundaries: none
  - Focused check and PASS evidence: `pnpm run check:ci` passes; docs name command, prerequisites, isolation, guarded behavior, CI placement
  - Return milestone: docs updated
  - Stop / reassessment: none
  - Commit: 1d587c81

## Authorization

Accepted values: Plan review: `OKAY | SKIPPED`; Plan review selection:
`EXPLICIT_REVIEW | EXPLICIT_SKIP | DEFAULT_REVIEW_AFTER_3`; Implementation:
`AUTHORIZED`. Put notes on separate lines below the fields, never on field lines.

**Plan review**: OKAY
**Plan review selection**: EXPLICIT_REVIEW
**Implementation**: AUTHORIZED

Plan review: REJECT (round 1: S-5/R-1/R-3 isolation+timeout proof, S-6/R-3/R-4 pnpm bootstrap + CI contract, S-4/S-7/R-2 delta scope) → repaired; REJECT (round 2: S-5/R-3 known-live descendant) → repaired; OKAY (round 3), task subtask_thoth-oracle_1796270759375_bee96e49, verdict valid:true kind plan-review mode record.

## Verification

Accepted values: Reviewer: `oracle`; Independent from implementer: `Yes`;
Verdict: `PASS`; Reviewed record SHA-256: 64 lowercase hex characters hashing
exact UTF-8 bytes before the case-sensitive `## Authorization` heading. Use
exactly one SHA field line; put notes on separate lines below the fields.

**Reviewer**: oracle
**Independent from implementer**: Yes
**Verdict**: PASS
**Reviewed record SHA-256**: 1ab27e1b4a818cc9d25bf6d3cbc11abec7d31d98143fdc7c4c3990a68bda6d4c

Final verification: round 1 FAIL (F1 R-1, F2 R-4) → repaired in d3997fbd; round 2 PASS, task subtask_thoth-oracle_1796273378787_ef158bb2, verdict valid:true kind final-verification mode record recordDigest match.

**Oracle envelope**:

```thoth-result
{
  "schemaVersion": 1,
  "role": "oracle",
  "status": "complete",
  "conclusion": "PASS: both round-1 findings are resolved. The repair fails closed on Linux managed config and no longer uses postinstall to select or download the executable. No blocking regression found in the repair diff.",
  "evidence": [
    {
      "id": "E1",
      "kind": "record",
      "locator": ".thoth/changes/opencode-mock-e2e-lane.md",
      "claim": "The exact record-prefix digest matched, verify-stage validation passed, and the tree was clean at ac7c7455.",
      "basis": "observed",
      "uncertainty": ""
    },
    {
      "id": "E2",
      "kind": "code and test",
      "locator": "evals/opencode/environment.ts:33-64; evals/opencode/runner.ts:153-177; evals/opencode/guards.e2e.ts:52-69",
      "claim": "Linux checks /etc/opencode before either CLI launch and refuses existing paths, including dangling symlinks, or inspection errors. Windows redirects the exact ProgramData key. The Windows lane passed 11/11, including managed-path refusal, missing-native-package refusal, sentinel isolation, and timeout teardown.",
      "basis": "observed",
      "uncertainty": "The record supplies WSL2 11/11 and managed-path stand-in evidence; WSL2 was not independently rerun."
    },
    {
      "id": "E3",
      "kind": "bootstrap and test",
      "locator": "evals/opencode/cli.ts:11-39; evals/opencode/cli/pnpm-workspace.yaml:1; src/harness/ci-workflow.test.ts:177-203",
      "claim": "An empty-store Windows frozen install left the wrapper's unbuilt stub in place. The native executable matched the SHA-256 of the binary used by the lane rerun without an override. The resolver has no download fallback, the CI contract passed 19/19, and the workflow and lockfiles are unchanged by the repair.",
      "basis": "observed",
      "uncertainty": "Hosted GitHub Actions was not run."
    }
  ],
  "verification": [
    {
      "check": "Record binding",
      "method": "Hash exact bytes before Authorization and run the verify-stage validator",
      "outcome": "pass",
      "evidenceIds": ["E1"],
      "reason": "Expected digest matched and the validator returned valid:true."
    },
    {
      "check": "F1: R-1/S-5 managed config isolation",
      "method": "Trace the prelaunch guard and rerun the Windows lane",
      "outcome": "pass",
      "evidenceIds": ["E2"],
      "reason": "Linux refuses unsafe managed paths before spawn; Windows uses redirected ProgramData."
    },
    {
      "check": "F2: R-4/S-6 lockfile-backed executable",
      "method": "Inspect resolver and pnpm settings, perform an empty-store frozen install, and rerun the CI contract",
      "outcome": "pass",
      "evidenceIds": ["E2", "E3"],
      "reason": "The pinned platform executable is used directly; missing binaries fail explicitly and postinstall is not needed."
    }
  ],
  "risks": [],
  "openQuestions": [],
  "nextAction": "Root → archive validation",
  "review": {
    "kind": "final-verification",
    "verdict": "PASS",
    "reviewedRecord": ".thoth/changes/opencode-mock-e2e-lane.md",
    "reviewedRecordSha256": "1ab27e1b4a818cc9d25bf6d3cbc11abec7d31d98143fdc7c4c3990a68bda6d4c"
  }
}
```

After PASS, root pastes the Oracle's unchanged final-verification envelope here.

- S-1: PASS | `pnpm run test:opencode-e2e` final-verification.e2e.ts | exactly one valid:true final-verification/no-record PASS verdict on first parent `<background-result>` request, zero trap connections; Windows + WSL2 green (e2b5b59e, d3997fbd)
- S-2: PASS | invalid-envelope.e2e.ts | exactly one valid:false verdict with non-empty issues; mutation demo failed as expected (7cec0405)
- S-3: PASS | plan-review.e2e.ts | exactly one valid:true plan-review/record verdict, record null (7cec0405)
- S-4: PASS | no-mock-control.e2e.ts + shared expectNoTrapConnections | control hits provider trap and exits 1; mocked runs zero provider/proxy connections (7cec0405)
- S-5: PASS | isolation.e2e.ts + guards.e2e.ts | host sentinels unchanged, env/cwd under temp root, forced timeout kills live CLI + descendant before temp removal, managed-config refusal, missing/wrong CLI fail explicitly, lane excluded from `pnpm test`; 11/11 Windows + WSL2 (d3997fbd)
- S-6: PASS | `pnpm exec vitest run src/harness/ci-workflow.test.ts` | 19/19; bundles legs build, frozen `ignoreScripts` CLI install, required lane; 19 job instances; mutations fail as expected; hosted Actions not run (700dd938, d3997fbd)
- S-7: PASS | `pnpm run check:ci` + doc review | testing.md, runtime-integrations.md, index.md document the lane (1d587c81, d3997fbd)
- Source: .thoth/specs/project-tooling/spec.md | sha256:922b10cf2710e1aa337a27fa14477a4c9508cb837d6c9a3216ab9c7bd539021e

Set Archive to `READY` after recording the final PASS and evidence for every S-n.

**Archive**: READY
