# Change: pi-codemode-namespaced-tool-names

**Classification**: substantial
**Scope**: coordinated
**Uncertainty**: low
**Risk**: medium

## Log

Verbatim request:

> Tenemos un problema con nuestras tools en Pi, de la misma forma como las tiene thoth-mem, ya hay un agente en thoth-mem solucionando las de ese repo, pero nosotros debemos ver las de este repo.
> "C:\Users\EremesNG\Downloads\codemode_errors.txt"
> (two screenshots: thoth-mem session question "Los paquetes Pi de thoth-agents usan el mismo patrón: el namespace `bg_tasks` agrupa `bg_task_list`, `antigravity` agrupa `agy_web_search` y `askcodex` agrupa `AskCodex`. Por eso `tools.bg_tasks.bg_task_list` fallaría igual. ¿Los incluimos?" answered "Solo thoth-mem ahora")

Exploration (2026-12-12):

- Session log: three codemode failures `TypeError: tools.thoth_mem does not exist` when scripts call `tools.thoth_mem.mem_recall`.
- Pi 1.10.0 `dist/bundle/chunks/execute-RDWDER3T.js` (`guard`, `segmentsOf`, `namespaceOf`): `tools.a.b` resolves only to a tool whose registered name is `a__b` (segments split on `__`, case/punctuation-insensitive). The declared `ToolDefinition.namespace` only feeds listings and `api()`; it is not used for member resolution. Upstream convention (memory 4511b2d1, Pi decision 226): namespaced tools are named `<ns>__<verb>`.
- Reproduced live in this session: `tools.bg_tasks.bg_task_list({})` throws `tools.bg_tasks does not exist`; `tools.bg_task_list({})` works.
- Affected packages here: pi-background-tasks (namespace `bg_tasks`, tools `bg_task_spawn|watch|list|status|log|stop|clear`), pi-antigravity-bridge (namespace `antigravity`, tools `AskAntigravity`, `agy_web_search`, `agy_read_url`), pi-askcodex (namespace `askcodex`, tool `AskCodex`).
- Collision: pi-antigravity-bridge also registers the hidden replay wrapper tool literally named `antigravity` (`extensions/index.ts`), which appears in codemode `tools`; `tools.antigravity` resolves to that function, so an `antigravity__*` family would still fail.
- thoth-mem (other repo, in progress) renames its Pi tools to `thoth_mem__mem_*`. This repo's generated Pi specialist definitions (`src/harness/writers/pi-agent.ts`) grant exact names `mem_recall, mem_get`; pi-subagents tool selection is exact-name (`tool-patterns.ts`), unknown names are tolerated (0 matches). Installed managed definitions keep their `tools`/`disallowed_tools` fields across sync (`preserveOverrides`), so new names only reach existing installs through a sync migration (precedent: `migrateContext7Grants`).

Resolution (user answers, 2026-12-12):

- bg tasks → `bg_tasks__spawn`, `bg_tasks__watch`, `bg_tasks__list`, `bg_tasks__status`, `bg_tasks__log`, `bg_tasks__stop`, `bg_tasks__clear`.
- Antigravity → namespace `agy`: `agy__ask`, `agy__web_search`, `agy__read_url`; Codex → namespace `codex`: `codex__ask`.
- thoth-mem coupling: grant both old and new memory names for now (`mem_recall`, `mem_get`, `thoth_mem__mem_recall`, `thoth_mem__mem_get`).

Plan review round 1 (Oracle, REJECT): (1) the S-7 grep could not pass because canonical specs, the new delta and the migration fixtures contain legacy names; rescoped to callable identifiers with explicit exemptions. (2) The S-6/R-1 Context7-conflict branch skipped the whole write, leaving a wildcard-grant definition's `AskCodex` denial unmigrated; added independent denial migration on that branch and a fail-closed rule for an emptied explicit grant list.
Plan review round 2 (Oracle, REJECT): glob denials are rejected by both parsers, so denial matching is exact-name only (malformed globs keep the existing preserve-with-diagnostic path); the denied-grant rule now applies only to grants the migration replaces or adds.
Final verification round 1 (Oracle, FAIL, R-2 PASS). Two R-1/S-6 repairs, owned by unit B: (1) `replaceDenials` breaks indentless YAML block sequences under `disallowed_tools`, so the Context7-conflict branch leaves `AskCodex` unmigrated. (2) The empty-list guard counts entries that native parsing or delegation filtering discards (quoted empty, `subagent_*`), so removing a denied replacement can let the tools fall back to defaults.

## Specs

### Intent

Every first-party Pi tool this repository registers inside a namespace is named `<namespace>__<verb>`, so Pi codemode scripts can call it as `tools.<namespace>.<verb>(...)` as well as by its full name, and all model-facing text names the new identifiers. Thoth Pi specialists keep memory access across the thoth-mem rename, and existing managed specialist definitions follow the renames without losing any explicit denial.

### Non-goals

- No backward-compatible aliases for the old tool names (repository rule: ignore backward compatibility); old session history may show unknown tool names.
- No change to the hidden `antigravity` replay wrapper's name or behavior, to the Claude bridge `AskClaude` tool (no namespace), or to thoth-mem itself.
- No change to human-facing product/feature labels (card titles such as "AskAntigravity", `/agy` setting labels, `AskCodexConfig` type names, config directory `askcodex`) beyond text that tells a model or user which tool to call.
- No migration of user `subagents.json` overlay patterns; no version bumps; no upstream Pi change.

### Acceptance

- S-1: pi-background-tasks registers exactly `bg_tasks__spawn`, `bg_tasks__watch`, `bg_tasks__list`, `bg_tasks__status`, `bg_tasks__log`, `bg_tasks__stop`, `bg_tasks__clear` in namespace `bg_tasks` (no `bg_task_*` tool remains), with exposure and behavior unchanged, and every model-facing string it emits (descriptions, guidelines, namespace description/instructions, status/log hints, callback inspect targets) names the new tools and the codemode form `tools.bg_tasks.<verb>`.
- S-2: pi-antigravity-bridge registers `agy__ask`, `agy__web_search`, `agy__read_url` in namespace `agy` with behavior unchanged; the `antigravity` replay wrapper keeps its name, stays executable and stays omitted from provider requests; bridge-internal and circular-skip sets exclude the new names exactly as they excluded the old ones; model-facing text and `/agy` notices that name tools use the new names.
- S-3: pi-askcodex registers `codex__ask` in namespace `codex` with behavior unchanged, and model-facing text (description, namespace instructions, continuation hint) names `codex__ask`.
- S-4: A per-package test in pi-background-tasks, pi-antigravity-bridge and pi-askcodex fails if any tool registered with a `namespace` is not named `<namespace.name>__<verb>`.
- S-5: Generated Pi specialist definitions grant `mem_recall, mem_get, thoth_mem__mem_recall, thoth_mem__mem_get` (in that order, after the base tools) for every role.
- S-6: Pi managed specialist sync rewrites installed `tools` and `disallowed_tools` entries naming a renamed first-party tool (`bg_task_<verb>` → `bg_tasks__<verb>`, `AskAntigravity` → `agy__ask`, `agy_web_search` → `agy__web_search`, `agy_read_url` → `agy__read_url`, `AskCodex` → `codex__ask`) without duplicates or other changes, and adds `thoth_mem__mem_recall`/`thoth_mem__mem_get` next to installed `mem_recall`/`mem_get` grants and denials. A grant this migration replaces or adds is omitted when an installed (exact-name) denial names it; grants the migration does not touch stay unchanged even if denied, and definitions with malformed glob denials keep the existing preserve-unchanged-with-diagnostic behavior. Denial migration also applies when the Context7 grant migration is blocked by a denial conflict: that definition is written with only this rename/memory migration, without introducing `mcp__context7` or retiring sources, and the Context7 diagnostic is kept. If omitting denied replacements would leave an explicit `tools` list empty, sync writes nothing for that definition and emits a diagnostic; it never writes an empty list or relies on default-tool fallback. The existing backup convention is kept.
- S-7: Package READMEs/docs, `docs/agent/harness-packaging.md`, root `README.md`, `pi-packages/pi-thoth-theme/README.md`, the in-repo tests that name these tools (pi-core, pi-subagents) and each touched package's CHANGELOG `[Unreleased]` use the new names. No stale callable identifier remains in tool publications, model-facing text, consumers or documentation: `git grep -nE "bg_task_(spawn|watch|list|status|log|stop|clear)|agy_web_search|agy_read_url" -- . ':!**/CHANGELOG.md' ':!**/UPSTREAM-CHANGELOG.md' ':!.thoth/**' ':!src/cli/pi-resources.ts' ':!src/cli/pi-resources.test.ts'` prints nothing. The exemptions cover released history, canonical specs and change records (updated by the archive deltas, which name legacy identifiers as migration inputs), and unit B's migration map and fixtures. Unit B keeps the legacy-name map inside `src/cli/pi-resources.ts`.

## Decisions

- D-1: Naming follows Pi's `<ns>__<verb>` convention chosen by the user (Log, Resolution).
- D-2: Antigravity namespace is `agy` to avoid the `antigravity` replay-wrapper collision instead of renaming or re-exposing the wrapper.
- D-3: Memory grants list both old and new thoth-mem names so definitions work before and after the thoth-mem release; removing the old names is a later change.
- D-4: Human-facing labels keep product names; only identifiers and call instructions change (Non-goals).
- D-5: Existing installs migrate through managed sync, mirroring `migrateContext7Grants`, applied to both `tools` and `disallowed_tools` so a denial keeps denying the renamed tool.
- D-6 (assumption, technical, reversible): `pi-packages/pi-core/test/adaptive-tool-exposure.test.ts` and pi-subagents real-SDK tests that load pi-background-tasks are updated to the new names; pi-subagents tests that use `AskAntigravity` only as an arbitrary fixture name stay unchanged.

## Risks

- R-1: Managed sync migration drops or weakens an explicit `disallowed_tools` denial, keeps or adds a renamed or memory grant that an installed exact-name denial names, leaves a denial unmigrated on the Context7-conflict skip branch, or writes an empty explicit tool list that falls back to defaults, silently widening a specialist's tool access (S-6).
- R-2: The antigravity rename leaves a bridge exclusion keyed on an old name, exposing `agy__ask` or the web tools back to agy through the bridge MCP server (circular delegation) or dropping them from the internal set (S-2).

## Deltas

- `MODIFIED pi-ecosystem` **Codemode delegation boundary** — Thoth delegation controls, the child `ask_orchestrator` and `notify_orchestrator` tools and `ask_user_question` are `model-only` direct calls that codemode scripts cannot invoke, and root guidance directs batching only of script-callable work. Every first-party tool registered in a package namespace MUST be named `<namespace>__<verb>` so codemode resolves `tools.<namespace>.<verb>`. Occasional first-party tools (`bg_tasks__list`, `bg_tasks__log`, `bg_tasks__stop`, `bg_tasks__clear`, `codex__ask`, `agy__ask`, `agy__web_search`, `agy__read_url`) MUST register in their package namespace with `deferred` exposure when the session has `codemode` or `tool_search` active and the `THOTH_AGENTS_PI_EXPOSURE` override is not `direct`, and MUST otherwise register as active `direct` tools; the installer MUST enable `tool_search` next to `codemode` unless the operator explicitly disabled it.
  - GIVEN a Pi session; WHEN it starts without `codemode` or `tool_search`, or with either active, and a codemode script calls `tools.bg_tasks.list({})`; THEN the occasional tools are declared directly in the first case and deferred in the second, and the script call reaches `bg_tasks__list`.
- `MODIFIED pi-ecosystem` **Compact model-facing Pi tool definitions** — The in-repo Pi packages pi-background-tasks, pi-questions-user, pi-todo, pi-antigravity-bridge, pi-askcodex and pi-subagents MUST keep each package's serialized tool definitions (name, description, parameter schema, prompt snippet and guidelines) within a size budget enforced by a package test, state shared guidance once per tool, and declare no deprecated parameter aliases; pi-background-tasks MUST expose the standalone tools `bg_tasks__spawn`, `bg_tasks__watch`, `bg_tasks__list`, `bg_tasks__status`, `bg_tasks__log`, `bg_tasks__stop` and `bg_tasks__clear` and no action-wrapper tools, and MUST declare `bg_tasks__watch` conditions with one flat condition schema whose per-type fields are validated before launch; pi-antigravity-bridge MUST keep its `antigravity` replay wrapper active and executable while omitting its declaration from provider requests.
  - GIVEN a Pi session with these packages loaded; WHEN their registered tool definitions are serialized and a provider request is prepared; THEN each package stays within its tested budget, no definition declares `maxBytes`, `tail_lines` or an `effort` alias, the background-task tools are exactly the seven standalone tools with shell guidance stated once per tool, a watch condition missing its per-type field is rejected before launch, and the request declares no `antigravity` tool while provider-emitted replay calls still execute.
- `MODIFIED pi-ecosystem` **AskCodex app-server delegation** — `@thoth-agents/pi-askcodex` MUST register a `codex__ask` tool in namespace `codex`, unless disabled by configuration, that delegates a task to the local Codex harness through `codex app-server` over stdio, resolving the binary from explicit configuration, then the Codex Desktop-bundled executable, then PATH with a warning; it MUST map `plan` to a read-only sandbox and `accept-edits` to workspace-write, return the final agent message, a continuation id that resumes the same Codex thread, token usage and every approval decision; it MUST answer Computer Use app elicitations by accepting allowlisted apps with session scope only, asking the user through Pi UI for other approvals when UI is available and declining them otherwise, never granting persistent approval; and it MUST interrupt the turn and terminate its own process tree on abort or timeout, except that on Windows without an available job launcher it terminates only the app-server leader as defined by AskCodex Windows job containment.
  - GIVEN Codex Desktop running, `notepad.exe` allowlisted and no Pi UI; WHEN `codex__ask` asks Codex to type text into Notepad and Codex requests Computer Use approval for Notepad and later a command approval outside the sandbox; THEN the Notepad request is accepted with session persistence, the command approval is declined, both decisions appear in the result, and the result includes the final message and a continuation id.
- `ADDED cli-installation` **Migrate renamed Pi tool names in managed agents** — Pi managed agent sync MUST rewrite installed `tools` and `disallowed_tools` entries `bg_task_<verb>`, `AskAntigravity`, `agy_web_search`, `agy_read_url` and `AskCodex` to `bg_tasks__<verb>`, `agy__ask`, `agy__web_search`, `agy__read_url` and `codex__ask`, and MUST add `thoth_mem__mem_recall` and `thoth_mem__mem_get` next to installed `mem_recall` and `mem_get` entries in both fields. It MUST NOT duplicate entries or alter entries it does not migrate, and MUST omit a grant it replaces or adds when an installed exact-name denial (after migration) names it. It MUST apply this denial migration even when the Context7 grant migration is skipped for a denial conflict, without introducing the Context7 proxy. It MUST write nothing for a definition whose explicit tool list would become empty, reporting a diagnostic instead. It MUST keep a backup of the previous file per the existing sync convention.
  - GIVEN an installed managed worker with tools `read, mem_recall, bg_task_list, custom_tool` and disallowed_tools `AskAntigravity, thoth_mem__mem_recall`; WHEN Pi install sync runs; THEN the tools become `read, mem_recall, bg_tasks__list, custom_tool`, the disallowed_tools become `agy__ask, thoth_mem__mem_recall`, and a backup of the previous file exists.

## Plan

Approach: rename registrations at their single definition sites, then replace every model-facing identifier the packages emit; add a shared-shape invariant test per package (namespaced name starts with `<namespace>__`). Installer: extend `getPiSpecialistDefaultTools` and add a sync migration beside `migrateContext7Grants` in `src/cli/pi-resources.ts` covering both frontmatter fields. Two writers on disjoint surfaces run in parallel; root owns this record, spec deltas (applied at archive) and per-unit commits. Decisive difficulty for both units is correctness (exact identifier coverage, denial preservation) → thoth-worker. Local closeout by root: `pnpm run check:ci`, `pnpm run typecheck`, `pnpm run build`, then a fresh Oracle final verification on R-1 and R-2.

- [x] S-1: Rename pi-background-tasks tools and model-facing text
  - Owner: thoth-worker (unit A)
  - Writes: `pi-packages/pi-background-tasks/**` (src, test, docs, README, CHANGELOG), `pi-packages/pi-core/test/adaptive-tool-exposure.test.ts`, pi-subagents tests that load pi-background-tasks (`test/runner/background-tasks-real-sdk.test.ts`, `test/runner/ordered-tools-real-sdk.test.ts`, `test/runner/fixtures/background-job-readiness.ts`)
  - Check: `pnpm --filter` / package vitest for pi-background-tasks and the touched pi-core/pi-subagents test files pass; package typecheck passes
- [x] S-2: Rename pi-antigravity-bridge tools to the `agy` namespace and update exclusion sets
  - Owner: thoth-worker (unit A)
  - Writes: `pi-packages/pi-antigravity-bridge/**` (src, extensions, tests, README/docs, CHANGELOG; not UPSTREAM-CHANGELOG)
  - Check: pi-antigravity-bridge vitest incl. bridge-catalog, mcp-server, tool-publication, web-tools tests pass with new names; replay-wrapper test still asserts hidden declaration
- [x] S-3: Rename pi-askcodex tool to `codex__ask`
  - Owner: thoth-worker (unit A)
  - Writes: `pi-packages/pi-askcodex/**`, `scripts/pi-extension-bundles.test.mjs` if it names the tool
  - Check: pi-askcodex vitest and typecheck pass
- [x] S-4: Namespaced-name invariant tests
  - Owner: thoth-worker (unit A)
  - Writes: one test per package in pi-background-tasks, pi-antigravity-bridge, pi-askcodex
  - Check: each test fails when a namespaced tool name lacks the `<namespace>__` prefix (demonstrated by a temporary local mutation or an inline negative case) and passes on the renamed code
- [x] S-7: Docs and stale-name sweep
  - Owner: thoth-worker (unit A)
  - Writes: `docs/agent/harness-packaging.md`, `README.md`, `pi-packages/pi-thoth-theme/README.md`, touched package CHANGELOG `[Unreleased]` entries
  - Check: the S-7 scoped `git grep` prints nothing
- [x] S-5: Specialist default tools grant old and new memory names
  - Owner: thoth-worker (unit B)
  - Writes: `src/harness/writers/pi-agent.ts`, its tests, generated `pi/agents/*.md` assets if checked in or regenerated by build, `src/cli/pi-tool-config.test.ts`, `src/cli/pi-resources.test.ts` expectations
  - Check: focused vitest for pi-agent, pi-tool-config, pi-resources pass
- [x] S-6: Managed sync migration for renamed and memory tool names
  - Owner: thoth-worker (unit B)
  - Writes: `src/cli/pi-resources.ts` (migration beside `migrateContext7Grants`), `src/cli/pi-resources.test.ts`
  - Check: new tests cover the ADDED scenario, duplicate avoidance, a replaced/added grant named by an exact denial is omitted while an untouched denied grant (tools `read, bash, AskCodex`, denial `bash`) stays unchanged, unrelated entries untouched, malformed glob denials still preserved unchanged with the existing diagnostic, backup kept, denial migration applied on the Context7-conflict branch without introducing `mcp__context7` (e.g. tools `*, mcp__context7__query_docs`, denials `mcp__context7, AskCodex` → denials gain `codex__ask`), and a sole denied grant yields a diagnostic with no write; focused vitest passes
## Authorization

Accepted values: Plan review: `OKAY` or `NOT_REQUESTED`; Implementation:
`AUTHORIZED`. Put notes on separate lines below the fields.

**Plan review**: OKAY
**Implementation**: AUTHORIZED

Plan review OKAY in round 3 (Oracle task subtask_thoth-oracle_1797113411650_902ec12b, validated verdict). The user chose "Revisar el plan e implementar si da OKAY", so implementation is authorized.

## Verification

After PASS, root pastes exactly one unchanged final-verification envelope bound to
this record's path and the SHA-256 of the exact UTF-8 bytes before the
case-sensitive `## Authorization` heading.

**Oracle envelope**:

```thoth-result
{
  "schemaVersion": 1,
  "role": "oracle",
  "status": "complete",
  "conclusion": "PASS: both prior R-1/S-6 blockers are resolved. No regression found in the repair diff.",
  "evidence": [
    {
      "id": "E1",
      "kind": "repository",
      "locator": "git diff 9d37b232..7a061065",
      "claim": "Inspected repair edcf6679 and record update 7a061065. Worktree clean; independently computed record-prefix digest matches.",
      "basis": "observed",
      "uncertainty": ""
    },
    {
      "id": "E2",
      "kind": "test",
      "locator": "src/cli/pi-resources.test.ts:122-195",
      "claim": "Independent focused Vitest run passed 130/130 tests, including the new denial-list and effectively-empty grant regressions.",
      "basis": "observed",
      "uncertainty": ""
    },
    {
      "id": "E3",
      "kind": "adversarial-check",
      "locator": "src/cli/pi-resources.ts:366-394",
      "claim": "All 16 in-memory block-list combinations passed, covering indented and indentless sequences, LF/CRLF, comments and following fields. Native parsing and permission resolution confirmed migrated denials, preserved Context7 grants and no renamed-tool access.",
      "basis": "observed",
      "uncertainty": "Focused combinations, not exhaustive YAML coverage."
    },
    {
      "id": "E4",
      "kind": "adversarial-check",
      "locator": "src/cli/pi-resources.ts:397-429",
      "claim": "Both original effectively-empty reproductions now yield no write and an empty-list diagnostic. Seven dry-run cases preserved native grants correctly; 169 comparisons between hasEffectiveGrant and the native loader agreed.",
      "basis": "observed",
      "uncertainty": "Adversarial filesystem inputs were simulated in memory."
    }
  ],
  "verification": [
    {
      "check": "R-1/S-6 indentless denial replacement",
      "method": "Inspect repair and independently run focused tests and native permission probes.",
      "outcome": "pass",
      "evidenceIds": ["E1", "E2", "E3"],
      "reason": "Block sequences now serialize with sufficient scalar indentation, preserving denial enforcement."
    },
    {
      "check": "R-1/S-6 effectively-empty grant detection",
      "method": "Replay prior failures and compare repaired normalization against native loading.",
      "outcome": "pass",
      "evidenceIds": ["E2", "E4"],
      "reason": "Both installed and final grant checks reject remainders that would trigger default-tool fallback."
    }
  ],
  "risks": [],
  "openQuestions": [],
  "nextAction": "Root → archive validation.",
  "review": {
    "kind": "final-verification",
    "verdict": "PASS",
    "reviewedRecord": ".thoth/changes/pi-codemode-namespaced-tool-names.md",
    "reviewedRecordSha256": "1f5fcddb1d18a000a318abf18915b340abdd2009f1b54ebc91c5c3a3e87c5e5a"
  }
}
```

- S-1: PASS | pi-background-tasks typecheck + vitest (818 passed; 2 Windows timing/EPERM failures passed on isolated `--maxWorkers=1` rerun), pi-core adaptive-tool-exposure (23), pi-subagents real-SDK (11) | commit a8716116; tool budget 10,211/10,300
- S-2: PASS | pi-antigravity-bridge typecheck + vitest (2,137 passed; 6 timing failures passed on isolated rerun) | BRIDGE_INTERNAL_TOOLS and SKIP_CIRCULAR use agy__ask/agy__web_search/agy__read_url; replay wrapper `antigravity` unchanged
- S-3: PASS | pi-askcodex `pnpm run test` (320 passed, 4 skipped) and typecheck | root rerun
- S-4: PASS | per-package namespaced-name invariant tests | each rejected the original registration (bg_task_spawn, AskAntigravity, AskCodex) before the rename (worker red evidence)
- S-5, S-6: PASS | `pnpm vitest run src/harness/writers/pi-agent.test.ts src/cli/pi-tool-config.test.ts src/cli/pi-resources.test.ts` (195 passed, root rerun after repair) | commits f13b1717 + repair; red first (11 + 8 failures, then 5 repair regressions: indentless LF/CRLF denials, quoted-empty and quoted subagent_ remainders)
- S-7: PASS | scoped S-7 `git grep` prints nothing (root rerun); `node --test scripts/pi-extension-bundles.test.mjs` 19/19 | docs/CHANGELOG [Unreleased] updated
- S-1, S-2, S-3, S-4, S-5, S-6, S-7: PASS | `pnpm run check:ci` exit 0 (warnings only), `pnpm run typecheck` exit 0, `pnpm run build` exit 0 | root closeout
- Source: .thoth/specs/pi-ecosystem/spec.md | sha256:4c7ab325da770fec400f279f44ba94b7e82138a9a8b349baa5fdafe98fa59cd0
- Source: .thoth/specs/cli-installation/spec.md | sha256:6ff0dcfa8822b92882851e056e49f894475644b61470325c5f462de79033b15b

**Archive**: READY
