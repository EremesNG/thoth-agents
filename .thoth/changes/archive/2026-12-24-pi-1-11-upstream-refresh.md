# Change: pi-1-11-upstream-refresh

**Classification**: substantial
**Scope**: cross-cutting
**Uncertainty**: medium
**Risk**: high

## Log

- 2026-12-23, verbatim request: "Debemos actualizar, hay varias cosas que debemos actualizar. Nuestros plugins de Pi, revisar los upstreams y ver qué podemos aprovechar. Pi actualizó a 1.11.0 ver que podemos aprovechar y que nos afecta."
- Review of Pi 1.9.0 to 1.11.0 and thirteen upstreams. In a detached worktree on 1.11.0 every typecheck and the extension bundles pass. pi-sticky-prompt fails 4 of 6 tests because pi-tui replaced the private `childLines` `{parts, lines}` shape with nested `entries`. Two Antigravity cost tests fail on a changed Gemini 3.6 Flash catalog price. The other failures are 1.9.0 version assertions.
- The user chose to implement all five units, to include the existing uncommitted Opus 5.6 edits in the Claude bridge unit, and to keep `agy__ask` approval behavior as it is.
- 2026-12-24: the fifth independent verification failed on S-8 (an empty header exposed the quoted password on the next line). The user chose "Arreglar y acotar S-8": fix it, state the guaranteed formats and known limits in S-8, and run a sixth round.
- 2026-12-24: the sixth verification failed on two repair regressions in S-8. The user chose "Rediseñar la censura": always hide the value, and what follows it after another separator, then run a seventh round.
- 2026-12-24: the seventh verification failed on two redesign regressions in S-8 (a doubled quote after backslashes, and Bearer before a credential name). The user chose "Arreglar, hasta dos rondas más": fix them and run an eighth round, and a ninth without asking if another isolated S-8 case fails.
- 2026-12-24: the eighth verification failed on one S-8 regression (a closing quote right before AND). Root repaired it under the same authorization and requested the ninth round.
- 2026-12-24: the ninth verification failed on two S-8 findings (quadratic cost on long backslash runs, and a value made of touching quoted parts). The user chose "Arreglar y precisar S-8": fix both, state values made of touching parts as a known limit, and run up to two more rounds.

## Specs

### Intent

Move the Pi packages to SDK 1.11.0, repair what it breaks, and adopt the upstream fixes and features selected in the review.

### Non-goals

- Changing `agy__ask` automatic approval in accept-edits mode (user decision).
- Raising published Pi peer floors.
- Inline prompt submission in the Claude bridge (upstream `ca1fbfc`, `215d6f1`), whole-prompt forwarding, or prompt-guard removal: they conflict with local append hooks and retry ownership.
- Upstream code published after the pi-better-harness license change (commit `11bef3fd`).
- Antigravity history sync, session import, steering delivery and home reuse; pi-atelier visuals; gentle-todo and pi-pretty ports.
- Version bumps, push, pull requests or publishing.

### Acceptance

- S-1: Development Pi dependencies, their assertions and docs use 1.11.0, peer floors stay unchanged, and all workspace typechecks and package suites pass.
- S-2: pi-sticky-prompt shows and jumps to the current prompt on Pi 1.11.0 and still reads the earlier `parts` layout.
- S-3: Claude Opus 5.6 and Sonnet 5.6 are requested with 1M context on every plan.
- S-4: The Claude bridge resolves per-block SDK UUIDs, drops stale `last-prompt` checkpoints from prefix rewrites, never cuts or resumes at a reply Claude Code hides on load, and rebuilds from Pi history when an anchor is missing instead of throwing.
- S-5: A final assistant turn whose thinking cannot be replayed and converts to nothing is dropped instead of leaving a placeholder that repeats a 400 error.
- S-6: A headless session start does not replace the interactive session's notification UI in the Claude bridge.
- S-7: Antigravity "always" permission answers apply only to requests with the same kind, title, input and locations.
- S-8: Antigravity redaction hides credentials in these formats: credential header lines with any horizontal space or padding around the separator; `key: value` and `key=value` pairs of known credential names, bare or quoted; valid JSON, also nested as text; and tokens known by shape (OAuth codes, client secrets, JWTs, URL credentials, API keys, Bearer values). An empty header or key never exposes the credential on the next line. It stays linear on hostile input and leaves ordinary prose intact. Known limits, not failures: malformed text with mispaired quotes, separators that are not spaces (U+0085, zero-width space), shell values made of several touching quoted or bare parts such as `'a'x"b"` (hidden on a best-effort basis), and JSON that stops being valid when a masked value is not a string.
- S-9: Antigravity hyphenated quota notices and login failures end the turn as errors with fixed guidance and without echoing upstream login text; ordinary answers that discuss them stay answers.
- S-10: Antigravity passes `xhigh` to models that list it, clamps it elsewhere, lists Gemini Helium and current models offline, and its cost tests follow the catalog price.
- S-11: pi-image-gen resolves `provider/model-id` through Pi's image registry when available, with explicit plugin configuration taking priority and unchanged behavior on hosts without that API.

## Decisions

- Root implements every unit directly and commits each locally. The units share a lockfile and release context, and most edits are small.
- Port behavior, not files. Keep local names, prompt epochs, private bridge discovery and per-instance runtimes.
- The five uncommitted Claude bridge files belong to the user. Keep their content, add Sonnet 5.6 and commit them with S-3.
- Sonnet 5.6 relies on upstream's recorded measurement (`40da06c`, SDK 0.3.321, Max and Pro without Extra Usage), not a local one.
- Claude Code drops narration-only records on load (contract test in `int-cc-contracts.mjs`), so narration counts as hidden here, unlike upstream.
- S-10 also repairs `agy__ask`: agy 1.6.3 lists no Flash or Pro, so the default `flash` alias failed. `flash` and `gemini` now use Gemini Helium and `pro` uses Gemini Carbon when their family is absent. An explicit version is never replaced.
- S-11 counts a built-in provider key in settings or the environment as explicit plugin configuration, so working setups keep their route.
- S-9 keeps the existing rule that only turns without tool or thinking activity are reclassified.
- S-8 hides the value of every credential name without exceptions for values that look like the next key. A wrong guess hides too much, such as the name of the key after an empty one, instead of showing a secret.
- Each credential name is read on its own, wherever earlier values ended, and an ambiguous quote hides both readings. One left-to-right pass let a misread quote expose every later value.
- Upstream clones are untrusted: read them with Git only and never run their code.

**Review base tree**: 4652fbc3c6bfa0a01404c3eab57164f2cb33a42f

**Review candidate**: sha256:e1d4c4399807c5a54d49ea5045ee567839f2369142427ff861993962e4caa903

## Risks

- R-1: A wrong session boundary could lose, repeat or hide conversation history on resume (S-4, S-5).
- R-2: An approval could be reused for a different action (S-7).
- R-3: Secrets could reach logs or errors, or a hostile string could stall redaction (S-8, S-9).

## Deltas

- `ADDED pi-ecosystem` **Claude bridge rebuilds instead of resuming at hidden replies** — The Claude bridge MUST NOT cut or resume a Claude Code session at an assistant record without visible content, and MUST rebuild from Pi history when a recorded anchor is absent.
  - GIVEN a recorded session whose last reply holds only thinking; WHEN the next turn starts; THEN the bridge writes a fresh session from Pi history rather than resuming at that reply or failing.
- `ADDED pi-ecosystem` **Antigravity permission memory is input-bound** — A remembered Antigravity permission answer MUST apply only to a request with the same tool kind, title, raw input and locations.
  - GIVEN an "always allow" answer for one command; WHEN a request with the same title but other arguments arrives; THEN the user is asked again.
- `ADDED pi-ecosystem` **Image generation can use Pi registry models** — pi-image-gen MUST resolve a `provider/model-id` default through the host image registry when the host offers it, after explicit plugin configuration, and MUST never switch providers after a failed request.
  - GIVEN an image model declared in `models.json` and no plugin provider of that name; WHEN `image_generate` runs; THEN Pi's registry serves the request and the plugin saves the output.

## Plan

Test first in each package, then port. S-1 lands first because every later check runs on 1.11.0. S-3 to S-6, S-7 to S-9 and S-11 are then independent; S-10 follows S-9 in the same package.

- [x] S-1: Move development Pi dependencies, version assertions and docs to 1.11.0
  - Owner: root
  - Writes: `package.json`, `pnpm-lock.yaml`, `pi-packages/*/package.json`, version assertions in package tests, `docs/agent/harness-packaging.md`, package READMEs
  - Check: root and package typechecks and package suites pass; manifests differ only in version strings
- [x] S-2: Read both child-line layouts in the sticky prompt
  - Owner: root
  - Writes: `pi-packages/pi-sticky-prompt/`
  - Check: package suite passes on 1.11.0, plus a case for the earlier layout
- [x] S-3: Serve Opus 5.6 and Sonnet 5.6 with 1M context
  - Owner: root
  - Writes: `pi-packages/pi-claude-bridge/{src/models.ts,diag,tests/unit-models.mjs,CHANGELOG.md}`
  - Check: `unit-models.mjs` passes
- [x] S-4: Resolve, cut and rebuild sessions only at records Claude Code keeps
  - Owner: root
  - Writes: `pi-packages/pi-claude-bridge/src/{session-transcript,session-sync,index}.ts` and unit tests
  - Check: focused session tests and the full unit suite pass
- [x] S-5: Drop an unreplayable final thinking turn
  - Owner: root
  - Writes: `pi-packages/pi-claude-bridge/src/convert.ts` and unit tests
  - Check: import and convert unit tests pass
- [x] S-6: Keep the interactive UI after a headless session start
  - Owner: root
  - Writes: `pi-packages/pi-claude-bridge/src/index.ts` and unit tests
  - Check: instance lifecycle tests pass
- [x] S-7: Bind permission memory to the request input
  - Owner: root
  - Writes: `pi-packages/pi-antigravity-bridge/src/acp/connection.ts` and tests
  - Check: `acp-connection.test.ts` passes
- [x] S-8: Widen redaction with a bounded JWT scan
  - Owner: root
  - Writes: `pi-packages/pi-antigravity-bridge/src/redact.ts` and tests
  - Check: `redact.test.ts` passes, including a 200 KB hostile input
- [x] S-9: End quota and login notices as errors
  - Owner: root
  - Writes: `pi-packages/pi-antigravity-bridge/src/{quota-notice,auth-state,provider}.ts` and tests
  - Check: provider quota and new auth tests pass
- [x] S-10: Support xhigh, Helium and the current offline catalog
  - Owner: root
  - Writes: `pi-packages/pi-antigravity-bridge/src/{models,config,ask-tool}.ts`, tests and README
  - Check: models, config, ask-tool and message-cost tests pass
- [x] S-11: Resolve Pi registry image models
  - Owner: root
  - Writes: `pi-packages/pi-image-gen/` source, tests and README
  - Check: package suite passes with registry and legacy-host cases

## Authorization

**Plan review**: NOT_REQUESTED
**Implementation**: AUTHORIZED

The user chose "Implementar todo (1-5)" on 2026-12-23: local commits, no push.

## Verification

**Oracle envelope**:

```thoth-result
{
  "schemaVersion": 1,
  "role": "oracle",
  "status": "complete",
  "conclusion": "Both round 9 blockers are closed. Independent checks found no blocking regression in the amended S-8 scope.",
  "evidence": [
    {
      "id": "E1",
      "kind": "binding",
      "locator": ".thoth/changes/pi-1-11-upstream-refresh.md",
      "claim": "Verify returned valid:true with candidate e1d4c4399807c5a54d49ea5045ee567839f2369142427ff861993962e4caa903. HEAD 5f295ce1 is clean. Independent record-prefix hashes agree. The repair diff contains only the assigned package files and record updates.",
      "basis": "observed",
      "uncertainty": ""
    },
    {
      "id": "E2",
      "kind": "timing",
      "locator": "pi-packages/pi-antigravity-bridge/src/redact.ts:33,84",
      "claim": "The original 32768-backslash reproduction fell from 1958.22 ms at 865ee96f to 3.34 ms at HEAD. At 204800/409600/819200 characters, the proportional reproduction measured 3.14/6.17/12.23 ms; uninterrupted backslash runs followed by z measured 4.28/8.55/17.71 ms.",
      "basis": "observed",
      "uncertainty": "Empirical Node 24.22.2 timings, not a formal complexity proof."
    },
    {
      "id": "E3",
      "kind": "tests",
      "locator": "pi-packages/pi-antigravity-bridge/tests/{redact,daily-log}.test.ts",
      "claim": "Focused Vitest suites passed 43/43. The exact password='a'x\"@OnlyTheProbe\" reproduction leaked at 865ee96f and was masked at HEAD in plain text, JSON strings, nested JSON and daily-log data, message and stack. All 252 independent logger fixtures passed, including 240 SQLite-validated adjacent credential cases.",
      "basis": "observed",
      "uncertainty": "Additional logger probes intercepted appendFile in memory; focused tests exercised actual temporary files."
    },
    {
      "id": "E4",
      "kind": "differential",
      "locator": "pi-packages/pi-antigravity-bridge/src/redact.ts:33,46,81-135",
      "claim": "Compared 20736 unique credential combinations against all six assigned historical Git blobs. HEAD exposed zero sentinels and introduced zero regressions. Separately, 21285 unique string-valued JSON inputs had no parse failures or exposed sentinels, and all 50 ordinary-prose checks passed.",
      "basis": "observed",
      "uncertainty": "Finite structured probes; no guarantee beyond the amended S-8 formats."
    },
    {
      "id": "E5",
      "kind": "timing",
      "locator": "pi-packages/pi-antigravity-bridge/src/redact.ts:46,81-147",
      "claim": "Twenty additional hostile families exercised closing and unterminated touching quotes, overlapping names, escaped runs and linked values at 204800–819200 characters. No quadratic growth was observed; the largest median was 281.36 ms at 819200 characters.",
      "basis": "observed",
      "uncertainty": "The unchanged binary search and span sorting mean these measurements do not establish a strict whole-function O(n) bound."
    }
  ],
  "verification": [
    {
      "check": "Frozen record and committed candidate",
      "method": "Verify validator, Git diff/status and independent prefix hashing",
      "outcome": "pass",
      "evidenceIds": ["E1"],
      "reason": "Candidate, record digest and reviewed scope match."
    },
    {
      "check": "Round 9 quadratic backslash blocker",
      "method": "Replayed the original input against 865ee96f and HEAD, then measured proportional and uninterrupted runs",
      "outcome": "pass",
      "evidenceIds": ["E2", "E5"],
      "reason": "The repaired expression avoids repeated suffix scans and the tested hostile families show no comparable regression."
    },
    {
      "check": "Round 9 mixed-quote blocker and daily-log coverage",
      "method": "Focused Vitest and independent differential wrapper/logger probes",
      "outcome": "pass",
      "evidenceIds": ["E3"],
      "reason": "The exact prior leak is closed on every assigned representation."
    },
    {
      "check": "S-8/R-3 repair regressions",
      "method": "Six-baseline differential matrix, nested JSON parsing, prose comparisons and hostile-input timings",
      "outcome": "pass",
      "evidenceIds": ["E3", "E4", "E5"],
      "reason": "No blocking leakage, prose, parsing or performance regression attributable to this repair was found."
    }
  ],
  "risks": [
    {
      "description": "The unchanged firstFrom binary search and spans.sort operations at src/redact.ts:105,130,138-147 preclude inferring a strict whole-function linear bound from timing alone. This is not a regression of the two-regex repair.",
      "severity": "low",
      "blocking": false,
      "evidenceIds": ["E5"]
    }
  ],
  "openQuestions": [],
  "nextAction": "Root: validate the envelope and complete record verification and archive checks.",
  "review": {
    "kind": "final-verification",
    "verdict": "PASS",
    "reviewedRecord": ".thoth/changes/pi-1-11-upstream-refresh.md",
    "reviewedRecordSha256": "5e83706093f00f15d3d906204f26d756f3b58aa80243aa7fa3389ac291a5297f"
  }
}
```

- S-1: PASS | Root and package typechecks, check:ci, build and package suites at 5f295ce1 | Development Pi dependencies are 1.11.0 and peer floors are unchanged. Vitest passed in 14 packages and the Claude bridge unit suite passed 1028 tests. pi-subagents failed 2 tests in one run under load, one on the 5 s test timeout and one on MCP discovery timing; both files then passed 3 of 3 focused runs and the full suite passed twice (2961 tests). The paid Claude live tests and the full root suite were not run.
- S-2: PASS | pi-sticky-prompt suite | 7 tests passed on Pi 1.11.0, including the earlier layout.
- S-3, S-4, S-5, S-6: PASS | Claude bridge unit suite | 1028 tests passed. Earlier Oracle rounds closed R-1 for S-4 and S-5. The 1M context for Sonnet 5.6 relies on upstream's measurement.
- S-7, S-9, S-10: PASS | Antigravity package suite | 2187 tests passed at 5f295ce1. Earlier Oracle rounds closed R-2 for S-7 and the S-9 part of R-3. One run_command guard test fails intermittently; it failed in 1 of 3 earlier runs of this code.
- S-8: PASS | Independent Oracle PASS, focused suites and differential searches | 43 focused tests passed. Root's searches against six earlier versions found regressions only with mispaired quotes, or where 08613ee7 hid text after a closed value.
- S-11: PASS | pi-image-gen suite | 70 tests passed, with registry and legacy-host cases.
- Source: .thoth/specs/pi-ecosystem/spec.md | sha256:0d6ae30f10ed51738a8deb2807664befb5122b841b2c0d8d916738f5247d15c4

**Archive**: READY
