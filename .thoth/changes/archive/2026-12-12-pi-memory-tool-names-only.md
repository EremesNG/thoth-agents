# Change: pi-memory-tool-names-only

**Classification**: substantial
**Scope**: local
**Uncertainty**: low
**Risk**: medium

## Log

Verbatim request:

> Ya se resolvió lod e thoth-mem, deberias de tener ya las tools con la solucion

User answers (2026-12-12):

- "thoth-mem 0.9.2 ya registra thoth_mem__mem_*. ¿Seguimos concediendo a los subagentes los nombres antiguos mem_recall/mem_get junto a los nuevos?" = "Solo los nuevos"
- "¿Sincronizo ahora tus definiciones instaladas en ~/.pi/agent/agents con el instalador de esta rama, para que los subagentes recuperen la memoria ya?" = "Sí, primero en modo dry-run"

Exploration:

- Follow-up to archived change `2026-12-12-pi-codemode-namespaced-tool-names` (D-3 deferred dropping the old memory names until thoth-mem shipped).
- thoth-mem `0.9.2` (`a8c7972`, "register memory tools as thoth_mem__<tool> for codemode namespaces") is released. In this session only `thoth_mem__mem_*` exist, and `tools.thoth_mem.mem_recall` works.
- The installed `~/.pi/agent/agents/thoth-*.md` still grant `mem_recall, mem_get`; every child today reported "Dropped tools unavailable … mem_recall, mem_get".
- Final verification round 1 (Oracle, FAIL; D-2 and Explorer advancement passed). Two R-1/S-2 repairs: (1) on the Context7-conflict branch, rewriting an explicit-key (`? tools`) indentless `tools` sequence produces invalid YAML, so a `*` grant exposes `thoth_mem__mem_recall` (`replaceToolsField`, src/cli/pi-tool-config.ts). (2) Quoted inline grants (`'mem_recall'`) are matched raw while the native loader unquotes them, so the old denial is renamed but the legacy grant survives, and a sole denied quoted grant skips fail-closed preservation. The worker's write scope adds src/cli/pi-tool-config.ts and its test.
- Final verification round 2 (Oracle, FAIL; both round-1 blockers passed). Repair regression: `inlineToolName` also unquotes YAML sequence items (`tools: [read, "'mem_recall'"]`), which native Pi keeps literal, so the sync newly grants `thoth_mem__mem_recall`. Only scalar inline tokens may be unquoted; sequence items must be matched literally, or the sync must fail closed.
- Current code: `getPiSpecialistDefaultTools` grants both names; `src/cli/pi-resources.ts` `MEMORY_ALIASES` adds `thoth_mem__mem_*` next to installed `mem_*` entries.

## Specs

### Intent

Thoth Pi specialists are granted only the thoth-mem 0.9.2 tool names `thoth_mem__mem_recall` and `thoth_mem__mem_get`. Managed sync replaces the legacy `mem_recall`/`mem_get` entries instead of adding aliases, under the same denial and empty-list safeguards as the other renamed tools.

### Non-goals

- No change to the pi-packages renames, the Context7 or Librarian migrations, or the historical `PRE_MERGE_EXPLORER_TOOLS` fingerprint.
- Syncing the user's installed definitions is an operator step after this change (dry-run first), not part of acceptance.

### Acceptance

- S-1: Generated Pi specialist definitions (`getPiSpecialistDefaultTools`, regenerated `pi/agents/*.md` and `pi/.thoth-agents-assets.json`) grant `thoth_mem__mem_recall, thoth_mem__mem_get` in place of `mem_recall, mem_get` for every role, and no longer grant the legacy names.
- S-2: Managed sync rewrites installed `mem_recall`/`mem_get` entries in `tools` and `disallowed_tools` to `thoth_mem__mem_recall`/`thoth_mem__mem_get`, exactly like the other renamed tools. It does not duplicate entries or touch other entries. A replaced grant is omitted when an installed exact-name denial (after migration) names it. The Context7-conflict branch, the effectively-empty fail-closed rule and the backup convention are unchanged.
- S-3: `docs/agent/harness-packaging.md` and the `docs/installation.md` reset-defaults paragraph describe the replacement instead of the alias addition, and `git grep -nE "\bmem_(recall|get)\b" -- src pi docs README.md` matches only the migration map, its tests, the historical fingerprint `PRE_MERGE_EXPLORER_TOOLS` with its fixtures and tests, and the retired-librarian fixture.

## Decisions

- D-1: User chose new names only (Log). The memory rename joins the renamed-tool map, so denials and empty-list protection reuse one code path.
- D-2 (assumption, technical, reversible): the retired-Librarian migration notice would report legacy names (`added tools: mem_recall, mem_get`) after the final rename. It is normalized to the post-migration names, minus tools already present; the actual merged, blocked and written grants are unchanged.

## Risks

- R-1: Replacing (rather than aliasing) memory entries weakens a denial, keeps a denied replacement grant, or empties an explicit tool list so the subagent falls back to defaults (S-2).

## Deltas

- `MODIFIED cli-installation` **Migrate renamed Pi tool names in managed agents** — Pi managed agent sync MUST rewrite installed `tools` and `disallowed_tools` entries `bg_task_<verb>`, `AskAntigravity`, `agy_web_search`, `agy_read_url`, `AskCodex`, `mem_recall` and `mem_get` to `bg_tasks__<verb>`, `agy__ask`, `agy__web_search`, `agy__read_url`, `codex__ask`, `thoth_mem__mem_recall` and `thoth_mem__mem_get`. It MUST NOT duplicate entries or alter entries it does not migrate, and MUST omit a grant it replaces when an installed exact-name denial (after migration) names it. It MUST apply this denial migration even when the Context7 grant migration is skipped for a denial conflict, without introducing the Context7 proxy. It MUST write nothing for a definition whose explicit tool list would become empty, reporting a diagnostic instead. It MUST keep a backup of the previous file per the existing sync convention.
  - GIVEN an installed managed worker with tools `read, mem_recall, mem_get, bg_task_list, custom_tool` and disallowed_tools `AskAntigravity, thoth_mem__mem_recall`; WHEN Pi install sync runs; THEN the tools become `read, thoth_mem__mem_get, bg_tasks__list, custom_tool`, the disallowed_tools become `agy__ask, thoth_mem__mem_recall`, and a backup of the previous file exists.

## Plan

Approach: drop the legacy names from `getPiSpecialistDefaultTools` and regenerate the package Pi agent assets the same way as commit f13b1717. Move `mem_recall`/`mem_get` from `MEMORY_ALIASES` into the `RENAMED_TOOLS` map in `src/cli/pi-resources.ts` and remove the alias branch. Update test expectations and docs. Decisive difficulty is correctness of the denial-preserving migration, so the owner is thoth-worker. Root then runs focused vitest, `pnpm run check:ci`, `pnpm run typecheck` and `pnpm run build`, followed by a fresh Oracle final verification on R-1.

- [x] S-1: Default specialist grants use only the new memory names
  - Owner: thoth-worker
  - Writes: `src/harness/writers/pi-agent.ts`, `src/harness/writers/pi-agent.test.ts`, `src/cli/pi-tool-config.test.ts`, `pi/agents/*.md`, `pi/.thoth-agents-assets.json`
  - Check: focused vitest for pi-agent and pi-tool-config passes
- [x] S-2: Sync replaces legacy memory entries
  - Owner: thoth-worker
  - Writes: `src/cli/pi-resources.ts`, `src/cli/pi-resources.test.ts`
  - Check: tests updated test-first cover the MODIFIED scenario, a `mem_recall` denial becoming a `thoth_mem__mem_recall` denial, no duplicate when both names are installed, a sole `mem_recall` grant denied by `thoth_mem__mem_recall` producing a diagnostic with no write, and the Context7-conflict branch; focused vitest passes
- [x] S-3: Docs and legacy-name sweep
  - Owner: thoth-worker
  - Writes: `docs/agent/harness-packaging.md` (worker); `docs/installation.md` reset-defaults paragraph (root, found by the worker's S-3 sweep)
  - Check: the S-3 grep matches only the allowed locations

## Authorization

Accepted values: Plan review: `OKAY` or `NOT_REQUESTED`; Implementation:
`AUTHORIZED`. Put notes on separate lines below the fields.

**Plan review**: NOT_REQUESTED
**Implementation**: AUTHORIZED

The user chose "Solo los nuevos", which settles both the decision and the implementation.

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
  "conclusion": "PASS. The round-2 blocker is resolved. Unsafe sequence entries are preserved without widening permissions, and no regression was found in the repair diff.",
  "evidence": [
    {
      "id": "E1",
      "kind": "test",
      "locator": "src/cli/pi-resources.test.ts; src/cli/pi-tool-config.test.ts",
      "claim": "Independent focused Vitest run passed 215/215 tests.",
      "basis": "observed",
      "uncertainty": ""
    },
    {
      "id": "E2",
      "kind": "native-probe",
      "locator": "src/cli/pi-tool-config.ts:340-378; src/cli/pi-resources.ts:125-128,661-664,727-730",
      "claim": "432 unsafe sequence cases covering installed definitions, live Librarian and backups preserved the original bytes, emitted one diagnostic and allowed an independent worker migration. All 144 applicable native permission comparisons remained unchanged, including the round-2 reproduction.",
      "basis": "observed",
      "uncertainty": "In-memory filesystem; bounded combinations."
    },
    {
      "id": "E3",
      "kind": "differential-probe",
      "locator": "src/cli/pi-resources.ts:345-363,400-444,515-543",
      "claim": "486 safe scalar and sequence migrations compared against a8fa9fca produced identical written bytes, changed paths, native permissions and diagnostics. Cases included 159 fail-closed outcomes, 190 Librarian merges and 42 Context7 conflicts.",
      "basis": "observed",
      "uncertainty": "Bounded differential matrix, not exhaustive."
    }
  ],
  "verification": [
    {
      "check": "R-1/S-2 literal YAML sequence preservation",
      "method": "Focused tests and in-memory sync with native Pi loading and permission resolution.",
      "outcome": "pass",
      "evidenceIds": ["E1", "E2"],
      "reason": "Boundary-quoted sequence items are rejected before inline conversion, preserving the definition and its permissions."
    },
    {
      "check": "Repair-diff regressions",
      "method": "Differential sync against a8fa9fca using both versions of the modified modules.",
      "outcome": "pass",
      "evidenceIds": ["E1", "E3"],
      "reason": "Safe migrations, quoted inline grants, denial enforcement and empty-list safeguards retain their previous behavior."
    }
  ],
  "risks": [],
  "openQuestions": [],
  "nextAction": "Root → validate the gate result and proceed to archive.",
  "review": {
    "kind": "final-verification",
    "verdict": "PASS",
    "reviewedRecord": ".thoth/changes/pi-memory-tool-names-only.md",
    "reviewedRecordSha256": "a88597167c934ada81faf12ac6a9b479f76eacf2084eb99c7c0ef5e600dd61d5"
  }
}
```

- S-1: PASS | `pnpm vitest run src/harness/writers/pi-agent.test.ts src/cli/pi-tool-config.test.ts src/cli/pi-resources.test.ts` (196 passed, root rerun) | commit bc16e73d; S-1 red 4 failures; regenerated pi/agents assets grant only thoth_mem__mem_*
- S-2: PASS | same focused run (217 passed after repair round 2, root rerun) | the round-2 repair keeps YAML sequence items literal and fails closed on sequence items with boundary quotes: no write, plus a diagnostic (red: 9 + 1 failures). Earlier: the repair commit adds explicit-key indentless sequences with native permission checks, quoted inline grants ('mem_recall', 'AskCodex') and quoted YAML denials (red 4 + 6 failures); the MODIFIED scenario, denial rename, no duplicates, sole-denied fail-closed, Context7-conflict and Librarian notice tests (red: 12 + 3 failures)
- S-3: PASS | `git grep -nE "\bmem_(recall|get)\b" -- src pi docs README.md` | only src/cli/pi-resources.ts (fingerprint + map), src/cli/pi-resources.test.ts (fixtures and migration inputs), src/cli/fixtures/pi-v0.18-retired-librarian.md
- S-1, S-2, S-3: PASS | `pnpm run check:ci` 0 (warnings only), `pnpm run typecheck` 0, `pnpm run build` 0 | root closeout
- Source: .thoth/specs/cli-installation/spec.md | sha256:4e37c6f029f9fd0c8088cca93865826e2249295d84c318270d094c370ea23446

**Archive**: READY
