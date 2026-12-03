# Change: migrate-librarian-tools

**Classification**: substantial
**Scope**: coordinated
**Uncertainty**: medium
**Risk**: high

## Log

Verbatim request:

> Si estaría bueno que las herramientas que tenia librarian personalizadas se le agreguen a explorer, considerando también las que pudieran existir solo en un proyecto.

Context: change `unify-explorer-specialist-prompts` (archived 2026-12-02) merged Librarian into Explorer and decided to ignore legacy librarian configuration with a warning and no migration. After restarting Pi, the user's edited global `thoth-librarian.md` (custom tools such as `powershell`, `codegraph`, `grep` MCP tools) was correctly renamed to `thoth-librarian.md.bak`, but Explorer did not receive those tools. The user chose an automatic product migration for everyone, global and per project.

Exploration (Explorer, HEAD f9bac7b3): Pi global definitions `<piRoot>/{agents,subagents}/thoth-*.md` carry `tools`/`disallowed_tools` (`src/cli/pi-tool-config.ts:230–291`, `src/cli/pi-resources.ts:107–113,165–182,279–299`). Pi project overlay `<cwd>/.pi/subagents.json` uses `agents.thoth-librarian.tools.{add,remove}` (native key `thoth-librarian`; sync warning also recognizes `librarian`) (`pi-packages/pi-subagents/src/config.ts:735–805`, `src/cli/pi-resources.ts:47–59,208–220`). Pi sync/startup visits only the current project (`src/cli/pi-paths.ts:27–55`, `src/pi.ts:187–210`). Retirement: owned unedited removed, owned edited renamed to no-clobber `.md.bak`, "edited" = raw-byte digest mismatch against the v0.18.0 shipped file, whose tools are `read, bash, grep, find, ls, mem_recall, mem_get, codemode, mcp__context7, mcp, web_search, fetch_content, get_search_content, source_check` (equal to current shipped Explorer). OpenCode `tools.json` global and `<project>/.opencode/thoth/tools.json` hold ordered `allow|ask|deny` rules per role; a present project role entry replaces the global one; runtime resolves both from `ctx.location.directory`; the parser drops `librarian` with a warning (`src/opencode/tool-overrides/{store,validation}.ts`). Codex has no per-role tool customization; Claude agent settings are manager-owned.

Resolution (user): migrate in Pi and OpenCode, global and per project; migration is additive only (allowed tools; restrictions are reported, not migrated); after migrating, remove the retired `librarian` entry from project overlays and `tools.json` with a warning.

Plan review round 1 (Oracle, REJECT): R-1 wildcard precedence and OpenCode project-replaces-global inheritance unresolved; R-2 no single durable completion boundary across live file, `.md.bak` and numbered backups; R-3 lossy/stale rewrites, OpenCode parser unsuitable as rewrite model, previews and Install/Update package-owned scope not reconciled. User, on learning that an OpenCode project role entry replaces the global one: "se supone debe ser aditivo, como en Pi ... lo que no está ahi se hereda de global siempre, todo es en base de global y el archivo le dice que se agrega a global y que se quita de global". User chose to change OpenCode to layer project rules on top of global rules in this same change.

Plan review round 2 (Oracle, REJECT): either-direction wildcard matching misses overlapping patterns (`allow mcp__*search` vs `deny mcp__private*` both match `mcp__private_search`); `/subagents-tools` TUI model/flow and RPC preview still present replacement semantics; direct `install --agent=pi --dry-run` uses `buildPiSetupPlan` outside the planned writes. Root repaired S-3, S-5 and the Pi/OpenCode plan rows.

Final verification round 1 (Oracle, FAIL, open): (1) R-1 OpenCode overlap guard ignores Explorer's shipped base deny/ask rules, so a migrated `allow edit` overrides the shipped edit deny; (2) R-2/S-5 Pi migrates into the lower-priority owned `agents/thoth-explorer.md` while native Pi selects an unowned `subagents/thoth-explorer.md` shadow, reporting an unusable grant as added and retiring the source; (3) R-3 OpenCode rewrites `tools.json` through a project `.opencode/thoth` junction outside scope. Caution: JSON parse/stringify loses non-round-trippable numbers. Repairs routed to the Pi and OpenCode owners. Repair commits: 7bc6d682 (OpenCode: explicit shipped deny/ask in overlap guard; reject linked or escaping tools.json scopes before staging and before rename; skip lossy-number rewrites), 84745035 (Pi: defer migration without marker while a noncanonical Explorer shadows the canonical one; effective denials for reporting; skip lossy-number overlay rewrites). Root checks after repair: src 3,005 passed; typecheck, check:ci, build pass.

## Specs

### Intent

Make OpenCode project tool overrides layer on global ones like Pi, then, when thoth-agents encounters a retired librarian tool customization, add the librarian's allowed tools to Explorer once, additively, at global and project scope in Pi and OpenCode, without weakening Explorer's own restrictions, and report what moved.

### Non-goals

- No migration of models, effort, denials (`disallowed_tools`, `tools.remove`, `deny`/`ask` rules) or prompts.
- No Codex or Claude Code migration (no supported per-role tool surface).
- No scan of projects other than the one Pi or OpenCode is currently running in; other projects migrate when next opened.
- No migration from project-scoped Pi Markdown definitions (`<project>/.pi/{agents,subagents}/thoth-librarian.md`).
- No change to the `tools.json` file format (version 1) or to the Pi overlay format.

### Acceptance

- S-1: Pi global. Source = a thoth-owned edited `thoth-librarian.md` in either global discovery root, or any `thoth-librarian.md.bak` / numbered `.md.bak.N` there whose bytes are thoth-owned. Source identity = SHA-256 of its raw bytes (identical for the live file and its backups). Customized tools = source `tools` entries not in the v0.18.0 shipped Librarian list. If the identity is not already recorded in the thoth-owned Explorer definition, those tools are appended (order-stable, deduplicated) to Explorer's `tools` and the identity is recorded in the same Explorer write, which is the single completion boundary; retirement happens only after that write. A recorded identity is never reapplied, so a tool the user later removes from Explorer stays removed. No-op sources (prompt/model-only edits) are recorded with nothing added. Explorer's `disallowed_tools` and other fields are untouched; backup bytes are preserved. The record survives Explorer regeneration, including the pre-merge-default advance.
- S-2: Pi project, at Pi startup only, for the startup project (`ctx.cwd`). In `<cwd>/.pi/subagents.json`, `agents.thoth-librarian.tools.add` (and a legacy `agents.librarian.tools.add`) entries are appended to `agents.thoth-explorer.tools.add` without duplicates, and the retired entries are deleted, in one rewrite that is the completion boundary. Install, Update and Sync never write project overlays.
- S-3: OpenCode layering. Effective rules for a role = global rules followed by project rules (project rules evaluated later, so they win under last-match); an absent or empty project entry inherits the global rules unchanged. `/subagents-tools` keeps editing and persisting each scope's own rule list, but its model, flow and permission preview (including the RPC preview) present the layered effective result and no longer offer an empty project list as a way to mask global rules. Registered permissions without any override still equal the shipped ones exactly. The behavior change is documented.
- S-4: OpenCode migration, on context initialization or refresh, for global `tools.json` and the current project's `.opencode/thoth/tools.json`: each `allow` rule of `roles.librarian` whose action is not already ruled on by Explorer in that scope and does not overlap any effective Explorer `deny`/`ask` rule (S-5) is inserted at the start of the same scope's `explorer` list (so Explorer's own later rules win); the `librarian` entry is deleted in the same rewrite, which is the completion boundary.
- S-5: Additive only and reported. Librarian restrictions are never applied to Explorer. A librarian grant is reported as blocked (not migrated, or not effective) when Explorer's own configuration denies it: Pi `disallowed_tools` or overlay `remove` matching it; OpenCode Explorer `deny`/`ask` rules in either scope whose action pattern overlaps the grant, where overlap means some action name matches both patterns (exact glob-intersection check, not one-way string matching), so e.g. `allow mcp__*search` is blocked by `deny mcp__private*`. Each migration emits one warning naming the file, added tools, blocked grants and unmigrated restrictions; Pi startup warnings surface it.
- S-6: Safe, idempotent, previewable. Pi Explorer Markdown is rewritten only when thoth-owned and parseable, through the existing owned-definition write. `subagents.json` and `tools.json` are patched from their raw parsed JSON (not the validated model): only the target Explorer list and the retired keys change, all other keys and values are preserved; the file is re-read and compared byte-for-byte immediately before the atomic replace and skipped on mismatch. Malformed, unreadable or unowned sources or targets are left untouched with a diagnostic, the legacy entry is retained, and startup/loading never fail. A second run changes nothing. Pi Install, Update and Sync previews list planned global migrations without writing.

## Decisions

- Migrate in Pi and OpenCode, global and per project (user).
- Additive only; restrictions are reported, not migrated (user: "La migración solo es aditiva.").
- Remove the retired librarian entry from `.pi/subagents.json` and `tools.json` after migrating, with a warning (user).
- OpenCode project rules layer on global rules instead of replacing them, in this change (user). Projects whose entry previously replaced global rules may see effective permissions change; this is documented, not migrated.
- Supersedes the prior "MUST NOT be migrated automatically" decision for allowed tools only; models, profiles and other librarian fields remain ignored with a warning.
- Explorer always wins: migrated grants are placed before Explorer rules (OpenCode) or are subject to Explorer denials applied after additions (Pi), and conflicting grants are skipped and reported.
- Pi global completion marker: a thoth-owned Explorer frontmatter field listing migrated source SHA-256 identities, written atomically with the tools change (field name is an implementation choice; it must be preserved by `preserveOverrides`).
- Project overlay migration runs only at Pi startup, respecting the Install/Update package-owned-only scope.

## Risks

- R-1: Migration or layering could change Explorer's effective permissions beyond the intended grants, e.g. a migrated wildcard allow overriding an Explorer deny, or librarian restrictions applied (S-3, S-4, S-5).
- R-2: The migration could replay or be lost across live file, backups and interruptions, re-adding tools the user removed or dropping customizations (S-1, S-2, S-4, S-6).
- R-3: Rewriting user files could drop unrelated content, overwrite concurrent edits, write outside the allowed scope, or block Pi/OpenCode startup on malformed input (S-2, S-4, S-6).

## Deltas

- `RENAMED multi-harness-agent-pack FROM Ignore retired librarian configuration` **Migrate retired librarian tool customizations** — Configuration, profiles and tool overrides that still name `librarian` MUST NOT fail installation, loading or rendering. Librarian allowed-tool customizations MUST be added to Explorer once and additively in Pi (global definition `tools` beyond the shipped Librarian list, from a thoth-owned edited live file or retirement backup, recorded by source digest in the Explorer definition in the same write; and, at Pi startup, the startup project's `.pi/subagents.json` `tools.add`) and OpenCode (global and current project `tools.json` `allow` rules, placed before Explorer's own rules). Grants that Explorer's own restrictions deny MUST NOT be migrated or reported as effective; librarian restrictions MUST NOT be migrated; the retired overlay and `tools.json` entries MUST be removed in the same write that migrates them; every migration MUST warn with the file, added tools, blocked grants and unmigrated restrictions; a recorded migration MUST NOT reapply; malformed or unowned files MUST be left untouched with a diagnostic; other librarian fields such as models MUST be ignored with a warning stating that librarian was merged into explorer.
  - GIVEN a Pi project whose `.pi/subagents.json` adds `powershell` to `thoth-librarian` and removes `bash`, and a retired global `thoth-librarian.md.bak` listing `mcp__codegraph`; WHEN Pi starts in that project, the user removes `mcp__codegraph` from Explorer, and Pi starts again; THEN after the first start Explorer has `powershell` in the project overlay and `mcp__codegraph` in its global tools, keeps `bash`, the librarian overlay entry is gone and one warning lists the moves and the unmigrated `bash` removal; the second start changes nothing and does not re-add `mcp__codegraph`.
- `MODIFIED multi-harness-agent-pack` **Manage OpenCode subagent tool permissions** — The OpenCode plugin MUST expose `/subagents-tools` from its `./tui` entry using native dialogs to manage, for each of the four specialists, ordered overrides mapping an action name or OpenCode wildcard pattern to allow, ask or deny, stored in `<opencode-config-dir>/thoth/tools.json` and `<project>/.opencode/thoth/tools.json`. A role's effective overrides MUST be its global rules followed by its project rules, so project rules add to or restrict the global ones and an absent or empty project entry inherits the global rules. When a role has effective overrides they MUST be applied as `resource:"*"` permission rules after the role's shipped rules and before a final non-editable `subagent` deny; without overrides the registered permissions MUST equal the shipped ones exactly; saving MUST reload agents; the orchestrator MUST NOT be affected. A retired `librarian` entry MUST have its non-conflicting `allow` rules migrated once to the start of the same scope's explorer list and MUST then be removed from the file with a warning, and other roles' entries stay effective.
  - GIVEN a global override denying `webfetch` and `mcp__private` for explorer and a project `tools.json` whose only entry is `librarian` allowing `mcp__codegraph*` and `mcp__*` and denying `bash`; WHEN OpenCode initializes in that project; THEN explorer is offered `mcp__codegraph*`, is still not offered `webfetch` or `mcp__private`, keeps `bash`, `mcp__*` is reported as blocked, the librarian entry is removed from the project file, and a warning lists the migrated allow, the blocked grant and the unmigrated deny.

## Plan

Approach: test first. Pi unit (global plus project), then OpenCode unit (layering, then migration), then docs/closeout. One Worker per unit, sequential; shared warning helper in `src/config/retired-role.ts`. Root commits each accepted unit.

- [x] S-1: Pi global librarian tools migrate into Explorer once
  - Outcome: digest-recorded union into the global Explorer definition from a live edited file or any backup form, written before retirement; survives regeneration
  - Known entrypoints: src/cli/pi-resources.ts:27–45,107–113,165–199,230–327; src/cli/pi-tool-config.ts:230–291; src/harness/writers/pi-agent.ts:17–53; src/cli/fixtures/pi-v0.18-retired-librarian.md; src/pi.ts:187–228; src/cli/operations/pi.ts:777–791,984–1014,1292–1301; src/config/retired-role.ts
  - SKILLS: tdd C:\Users\EremesNG\.pi\agent\skills\tdd\SKILL.md; simplify C:\Users\EremesNG\.pi\agent\skills\simplify\SKILL.md
  - Inputs: S-1, S-5, S-6; exploration facts in Log
  - Dependencies: none
  - Output: tests for live edited file, `.md.bak` and `.md.bak.N`, prompt-only edit (no-op recorded), interrupted retirement (Explorer written, librarian still live), user removal then restart, pre-merge-default advance keeps the record, Explorer `disallowed_tools` blocking report, unowned/malformed Explorer untouched, preview lists migration without writing through both the operation adapter and direct `install --agent=pi --dry-run` (src/cli/install.ts:488–524, src/cli/pi-install.ts:1050–1067), startup warning surfaces
  - Owner: thoth-worker
  - Writes: src/cli/pi-resources.ts, src/cli/pi-tool-config.ts, src/config/retired-role.ts, src/pi.ts, src/cli/operations/pi.ts, src/cli/pi-install.ts (`buildPiSetupPlan` fed the read-only global migration plan), src/cli/install.ts and their tests
  - Interface boundaries: Explorer frontmatter `tools` plus one owned marker field
  - Focused check and PASS evidence: pnpm vitest run src/cli src/pi.test.ts; pnpm run typecheck
  - Return milestone: tests green with diff summary (together with S-2)
  - Stop / reassessment: marker field rejected by pi-subagents frontmatter parsing
  - Commit: 6a61612a
- [x] S-2: Pi project overlay librarian tools migrate into Explorer at startup
  - Outcome: raw-JSON patch of the startup project's `.pi/subagents.json`, compare-before-replace, startup only
  - Known entrypoints: src/cli/pi-resources.ts:47–59,208–220; src/pi.ts:187–228; pi-packages/pi-subagents/src/config.ts:735–805 (format reference only)
  - SKILLS: tdd C:\Users\EremesNG\.pi\agent\skills\tdd\SKILL.md
  - Inputs: S-2, S-5, S-6
  - Dependencies: same assignment as S-1
  - Output: tests for add union, legacy `librarian` key, `remove` reported not migrated, Explorer overlay `remove` blocking report, unrelated keys preserved, concurrent change skipped, malformed file untouched, second start no change, Install/Update/Sync do not touch the overlay
  - Owner: thoth-worker
  - Writes: as S-1
  - Interface boundaries: native overlay format unchanged
  - Focused check and PASS evidence: as S-1
  - Return milestone: with S-1
  - Stop / reassessment: startup cannot write without changing pi-subagents
  - Commit: 6a61612a
- [x] S-3: OpenCode project rules layer on global rules
  - Outcome: effective = global then project per role; empty/absent project inherits
  - Known entrypoints: src/opencode/tool-overrides/store.ts:77–109; src/opencode/tool-overrides/evaluator.ts:31–49; src/opencode/agents.ts; src/tui/tools/model.ts:103–153,191; src/tui/tools/flow.ts:324–333; src/opencode/tool-rpc-handlers.ts:45–68; tests src/opencode/tool-overrides/store.test.ts, src/opencode/agents.test.ts, src/tui/tools/{model,flow}.test.ts, and RPC preview coverage (add a test file if none exists)
  - SKILLS: tdd C:\Users\EremesNG\.pi\agent\skills\tdd\SKILL.md; simplify C:\Users\EremesNG\.pi\agent\skills\simplify\SKILL.md
  - Inputs: S-3
  - Dependencies: Pi unit accepted and committed
  - Output: tests for layering order, project deny overriding global allow, empty project entry inheriting, no-override shipped equality, TUI empty-list inheritance copy and mixed-scope draft previews that do not merge persisted lists
  - Owner: thoth-worker
  - Writes: src/opencode/tool-overrides/*, src/opencode/context.ts, src/opencode/tool-rpc-handlers.ts, src/tui/tools/* and tests
  - Interface boundaries: tools.json format version 1 unchanged
  - Focused check and PASS evidence: pnpm vitest run src/opencode src/tui/tools; pnpm run typecheck
  - Return milestone: tests green with diff summary (together with S-4)
  - Stop / reassessment: TUI scope editing needs redesign
  - Commit: bb20e250
- [x] S-4: OpenCode librarian allow rules migrate into Explorer
  - Outcome: per-scope raw-JSON patch inserting non-conflicting allows at the start of explorer and deleting librarian, compare-before-replace
  - Known entrypoints: src/opencode/tool-overrides/{store,validation,evaluator}.ts; src/opencode/context.ts:48–49,149–158
  - SKILLS: tdd C:\Users\EremesNG\.pi\agent\skills\tdd\SKILL.md
  - Inputs: S-4, S-5, S-6; accepted S-3 in the same assignment
  - Dependencies: same assignment as S-3
  - Output: tests for global and project migration in the same init, wildcard overlap blocked (`mcp__*` vs Explorer `deny mcp__private`; cross-scope `allow mcp__*search` vs global `deny mcp__private*`), deny/ask reported, unrelated keys preserved, concurrent change skipped, malformed file untouched with loading succeeding, idempotence
  - Owner: thoth-worker
  - Writes: as S-3
  - Interface boundaries: as S-3
  - Focused check and PASS evidence: as S-3
  - Return milestone: with S-3
  - Stop / reassessment: none
  - Commit: bb20e250
- [x] S-5: Additive-only reporting
  - Outcome: shared warning helper used by Pi and OpenCode
  - Known entrypoints: src/config/retired-role.ts
  - SKILLS: tdd C:\Users\EremesNG\.pi\agent\skills\tdd\SKILL.md
  - Inputs: S-5
  - Dependencies: covered within the Pi and OpenCode assignments
  - Output: warning assertions in both suites
  - Owner: thoth-worker
  - Writes: as above
  - Interface boundaries: warning text only
  - Focused check and PASS evidence: warning assertions
  - Return milestone: with each unit
  - Stop / reassessment: none
  - Commit: 6a61612a, bb20e250
- [x] S-6: Docs and closeout
  - Outcome: routed docs describe layering, migration and blocked/unmigrated reporting; full checks green
  - Known entrypoints: docs/agent/harness-packaging.md; docs/agent/agents-and-delegation.md
  - SKILLS: none
  - Inputs: accepted Pi and OpenCode commits
  - Dependencies: OpenCode unit accepted and committed
  - Output: docs updated; checks
  - Owner: thoth-worker
  - Writes: docs/ (plus test fixes if a check exposes a gap, reported)
  - Interface boundaries: none
  - Focused check and PASS evidence: pnpm vitest run src --maxWorkers=2; pnpm vitest run evals; pnpm run typecheck; pnpm run check:ci; pnpm run build; second integration:sync no diff
  - Return milestone: checks green
  - Stop / reassessment: unrelated failures
  - Commit: 0287a455

## Authorization

Accepted values: Plan review: `OKAY | SKIPPED`; Plan review selection:
`EXPLICIT_REVIEW | EXPLICIT_SKIP | DEFAULT_REVIEW_AFTER_3`; Implementation:
`AUTHORIZED`. Put notes on separate lines below the fields, never on field lines.

**Plan review**: OKAY
**Plan review selection**: EXPLICIT_REVIEW
**Implementation**: AUTHORIZED

## Verification

Accepted values: Reviewer: `oracle`; Independent from implementer: `Yes`;
Verdict: `PASS`; Reviewed record SHA-256: 64 lowercase hex characters hashing
exact UTF-8 bytes before the case-sensitive `## Authorization` heading. Use
exactly one SHA field line; put notes on separate lines below the fields.

**Reviewer**: oracle
**Independent from implementer**: Yes
**Verdict**: PASS
**Reviewed record SHA-256**: e5c8aad17f71c082d01b7b96a5b3cb61073cef1ffac033e0f79e6bd7dff078c4
Oracle task subtask_thoth-oracle_1796259412555_a9117827; round 1 FAIL (repaired by Workers: 7bc6d682 OpenCode, 84745035 Pi), round 2 PASS; delivered verdict valid, recordDigest match.

**Oracle envelope**:

```thoth-result
{
  "schemaVersion": 1,
  "role": "oracle",
  "status": "complete",
  "conclusion": "PASS: all three prior blockers and the numeric-preservation caution are resolved. No blocking regression found in the repair diff.",
  "evidence": [
    {
      "id": "E1",
      "kind": "reproduction",
      "locator": "src/opencode/context.ts:149–160; src/opencode/tool-overrides/store.ts:220–224",
      "claim": "OpenCode kept Explorer's shipped edit denial, reported the migrated edit grant as blocked, and still allowed custom_search despite the implicit fallback ask.",
      "basis": "observed",
      "uncertainty": "Verified through plugin context and the repository evaluator, not a live OpenCode session."
    },
    {
      "id": "E2",
      "kind": "reproduction",
      "locator": "src/cli/pi-resources.ts:449–465; src/cli/pi-retired-tools.ts:124–141",
      "claim": "With a native global Explorer shadow, Pi kept Librarian and wrote neither the grant nor the marker. The overlay honored the shadow's denial. Removing the shadow let migration complete and preserve the Librarian backup.",
      "basis": "observed",
      "uncertainty": ""
    },
    {
      "id": "E3",
      "kind": "reproduction",
      "locator": "src/opencode/tool-overrides/store.ts:113–124,289–301",
      "claim": "A Windows project junction was diagnosed and left the external file and directory unchanged. Focused tests also passed for a junction introduced after staging.",
      "basis": "observed",
      "uncertainty": "POSIX links were not exercised independently."
    },
    {
      "id": "E4",
      "kind": "reproduction",
      "locator": "src/opencode/tool-overrides/store.ts:85–101; src/cli/pi-retired-tools.ts:177–205",
      "claim": "Both JSON migrations diagnosed 9007199254740993 and 1e400 and left the original bytes and legacy entries unchanged. Focused tests confirmed equivalent numeric spellings still migrate.",
      "basis": "observed",
      "uncertainty": ""
    },
    {
      "id": "E5",
      "kind": "command",
      "locator": "HEAD afd2585e; six focused Vitest files; thoth-sdd verify validator",
      "claim": "190 tests passed, verify-stage validation passed, and the worktree was clean with an unchanged record-prefix digest.",
      "basis": "observed",
      "uncertainty": "Root's full suite, typecheck, CI check, and build were not rerun independently."
    }
  ],
  "verification": [
    {
      "check": "Prior findings and repair-diff regressions",
      "method": "Reproduced prior cases on HEAD with isolated fixtures and ran focused Vitest suites without cache.",
      "outcome": "pass",
      "evidenceIds": ["E1", "E2", "E3", "E4", "E5"],
      "reason": "All prior reproductions now satisfy the assigned requirements; focused coverage passed."
    },
    {
      "check": "Record binding",
      "method": "Ran verify-stage validation and hashed the exact bytes before the Authorization heading.",
      "outcome": "pass",
      "evidenceIds": ["E5"],
      "reason": "The current record validated and its prefix digest was stable."
    }
  ],
  "risks": [],
  "openQuestions": [],
  "nextAction": "Root → validate gate result and run archive-stage validation.",
  "review": {
    "kind": "final-verification",
    "verdict": "PASS",
    "reviewedRecord": ".thoth/changes/migrate-librarian-tools.md",
    "reviewedRecordSha256": "e5c8aad17f71c082d01b7b96a5b3cb61073cef1ffac033e0f79e6bd7dff078c4"
  }
}
```

- S-1: PASS | Pi global migration tests (live/.bak/.bak.N, interruption, user removal, regeneration, shadow deferral) in pnpm vitest run src (3,005 passed at 84745035) | commits 6a61612a, 84745035; Oracle R-2 pass
- S-2: PASS | Pi startup overlay migration tests (union, legacy key, preserved keys, concurrent change, malformed, Install/Update/Sync untouched) | commits 6a61612a, 84745035; Oracle R-3 pass
- S-3: PASS | OpenCode layering store/agents/TUI/RPC tests in pnpm vitest run src/opencode src/tui/tools (252 passed) | commit bb20e250
- S-4: PASS | OpenCode migration tests (both scopes, overlap blocking incl. shipped deny and cross-scope wildcard, junction rejection) | commits bb20e250, 7bc6d682; Oracle R-1/R-3 pass
- S-5: PASS | shared warning assertions in Pi and OpenCode suites | commits 6a61612a, bb20e250
- S-6: PASS | typecheck, check:ci, build pass; evals 201 passed; integration:sync twice no drift; docs updated | commits 0287a455, 7bc6d682, 84745035
- Source: .thoth/specs/multi-harness-agent-pack/spec.md | sha256:3d58ff9a88275c2ac895d44bd17900b9034b7a85b37b09dadaedf98d8a422958

**Archive**: READY
