# Change: merge-librarian-tools-full

**Classification**: substantial
**Scope**: local
**Uncertainty**: low
**Risk**: medium

## Log

Verbatim request:

> Al momento de hacer la migración, se deben agregar a explorer todas las que tenga librarian en ese momento, aunque explorer esté personalizado. Es como hacer un merge del explorer con librarian, ambos podrian estar modificados y aun asi se hace el merge.

Plan review round 1 (Oracle, REJECT): (1) a marked Explorer reduced by the operator to the exact pre-merge default list is advanced to bundled tools by regeneration, silently restoring removed tools; (2) shadow deferral of an unedited owned librarian conflicts with retirement requirements in multi-harness-agent-pack and external-required-skills, which need narrow deltas. Root repaired S-2, R-1, Deltas and plan rows.

Plan review round 2 (Oracle, REJECT): (1) unmarked exact-pre-merge advancement writes a bundled tool that Explorer's `disallowed_tools` denies before the merge reports it blocked; (2) the discovery delta still requires exactly four specialists while a deferred librarian stays discoverable. Root repaired S-1, the discovery delta and the S-1 plan row.

Final verification round 1 (Oracle, FAIL, open): with a project-local `.pi/subagents/thoth-explorer.md` denying `web_search`, sync merged into the global Explorer, reported `web_search` as added and removed the unedited librarian. User decision: "No: el merge es global y se aplica igual; el aviso aclara que el explorer local de ese proyecto no se modifica". Root amended S-2 and the deltas: shadow deferral considers only global discovery roots; when the current project has its own Explorer definition, the migration warning states that it was not modified. Repair commit: 697d7b4b (global-only shadow deferral; project-local Explorer note in preview, apply and startup; root reran Pi suites 449 passed, typecheck, check:ci).

Context: archived change `migrate-librarian-tools` (2026-12-02) migrates only Pi global librarian `tools` beyond the v0.18.0 shipped Librarian list, and only from edited (digest-mismatch) live files or retirement backups. Live test on the user's machine: Explorer (customized pre-merge, so sync did not advance it to the new default) received `web_enable, mcp__grep__searchGitHub, mcp__grep, mcp__context7__query_docs, mcp__context7__resolve_library_id` but not the shipped research tools `mcp__context7, web_search, fetch_content, get_search_content, source_check`, which the librarian had. Any user who customized Explorer before the merge, with an edited or unedited librarian, loses those research tools.

Resolution: Pi global migration becomes a full union: every `tools` entry the librarian has at migration time is merged into Explorer, including shipped entries, and unedited thoth-owned librarian files are merged before removal. Pi project overlays and OpenCode already migrate every librarian grant and are unchanged. The previous filtering never shipped in a release, so recorded markers keep their meaning; the user's local marker is reset manually outside the product.

## Specs

### Intent

Make Pi global librarian retirement a full merge of the librarian's tool list into Explorer, regardless of whether either definition was customized.

### Non-goals

- No change to Pi project overlay or OpenCode migration (already full unions of grants).
- No migration of denials, models or prompts; no change to Explorer-wins blocking, shadow deferral, one-time marker or write safety.
- No product handling to re-run migrations already recorded under the previous rule (never released).

### Acceptance

- S-1: Pi global migration merges every librarian `tools` entry (shipped or custom) absent from Explorer's `tools` into Explorer, order-stable and deduplicated, subject to the existing Explorer-denial blocking and reporting; legacy pre-merge-default advancement of an unmarked Explorer likewise never writes a bundled entry that Explorer's own `disallowed_tools` denies.
- S-4: An Explorer definition carrying a librarian migration marker keeps its explicit `tools` list on regeneration: legacy pre-merge-default advancement never applies to a marked Explorer, so tools the operator removed after migration are not restored (including when the remaining list equals the exact pre-merge default).
- S-2: A thoth-owned unedited live `thoth-librarian.md` is merged into Explorer (same marker, same atomic write, same shadow deferral) before its removal; while global native precedence (`<piRoot>/agents` and `<piRoot>/subagents` only) selects a noncanonical Explorer, the unedited librarian is kept live with a diagnostic and retired once the shadow clears and the merge completes; a project-local Explorer definition never defers the global merge, and when one exists for the current project the migration warning states that it was not modified and added tools apply to the global Explorer only; an Explorer that already contains every entry records the marker with nothing added.
- S-3: Docs describe the full-merge behavior; existing migration tests are updated and focused, full and build checks pass.

## Decisions

- Full union replaces the "beyond the shipped Librarian list" filter (user).
- Unedited librarian files are merged too, because a customized Explorer may lack shipped librarian tools.
- Marker semantics unchanged; local markers from the unreleased previous rule are reset manually.

## Risks

- R-1: Merging unedited files or shipped entries could add tools that Explorer's own denials block, re-add tools after a recorded migration (including via pre-merge-default advancement), or change behavior when Explorer is shadowed (S-1, S-2, S-4).

## Deltas

- `MODIFIED multi-harness-agent-pack` **Migrate retired librarian tool customizations** — Configuration, profiles and tool overrides that still name `librarian` MUST NOT fail installation, loading or rendering. Librarian allowed tools MUST be merged into Explorer once and additively in Pi (every global definition `tools` entry absent from Explorer, shipped or custom, from a thoth-owned live file, edited or not, or retirement backup, recorded by source digest in the Explorer definition in the same write; and, at Pi startup, the startup project's `.pi/subagents.json` `tools.add`) and OpenCode (global and current project `tools.json` `allow` rules, placed before Explorer's own rules). Grants that Explorer's own restrictions deny MUST NOT be migrated or reported as effective; librarian restrictions MUST NOT be migrated; the retired overlay and `tools.json` entries MUST be removed in the same write that migrates them; every migration MUST warn with the file, added tools, blocked grants and unmigrated restrictions; a recorded migration MUST NOT reapply; malformed or unowned files MUST be left untouched with a diagnostic; other librarian fields such as models MUST be ignored with a warning stating that librarian was merged into explorer.
  - GIVEN a Pi project whose `.pi/subagents.json` adds `powershell` to `thoth-librarian` and removes `bash`, a customized global Explorer without `web_search`, and a retired global `thoth-librarian.md.bak` listing `web_search` and `mcp__codegraph`; WHEN Pi starts in that project, the user removes `mcp__codegraph` from Explorer, and Pi starts again; THEN after the first start Explorer has `powershell` in the project overlay and `web_search` and `mcp__codegraph` in its global tools, keeps `bash`, the librarian overlay entry is gone, and file-scoped warnings list the global moves and the project moves with the unmigrated `bash` removal; the second start changes nothing and does not re-add `mcp__codegraph`.

- `MODIFIED multi-harness-agent-pack` **Distinguish capability gaps from generation failure** — Pi capability reporting MUST independently identify first-party package state as missing, conflicting, configured, loadable, observed-at-install, unobserved, or unavailable; MUST reserve observed-at-install for a real Pi subprocess whose final provider request contains exactly one current root marker for the receipt's exact source and manifest/extension digests; and MUST independently report packaged-skill discovery, specialist materialization, delegation, research, external credentials, provider setup, and unsupported security or lifecycle guarantees. Direct native-package activation with missing external dependencies MUST degrade truthfully without crashing or claiming complete installation. Delegation reporting MUST describe @thoth-agents/pi-subagents, lean resource requirements, project override limits and unproven forced-exit cleanup truthfully. Update MUST preserve specialist discovery and unrelated operator content while removing only attributable legacy root/skill copies, MUST retire an owned unedited `thoth-librarian.md`, MUST rename an edited thoth-owned one in place to a no-clobber `.md.bak` so Pi no longer discovers it, and MUST detect an unowned `thoth-librarian.md` in the shared early ownership preflight before any public Sync, Install or Update mutation; retirement of a thoth-owned librarian MUST wait, with a diagnostic, while global native precedence selects an Explorer definition other than the canonical owned one (a project-local Explorer never defers it), and MUST complete once that shadow clears and the librarian tools are merged. Status MUST report each layer independently without advancing or inferring the last-complete ledger. Incomplete/conflicting Sync or Update MUST return bounded repair/manual guidance without harness fallback. Native root injection, package skill discovery, four attributable specialist definitions and external/provider ownership MUST remain intact; non-Pi behavior MUST remain unchanged.
  - GIVEN a Pi home with an edited thoth-owned `thoth-librarian.md`, another Pi home with an unowned `thoth-librarian.md` and pending MCP changes, and a third with an unedited thoth-owned `thoth-librarian.md` and an owned noncanonical `subagents/thoth-explorer.md` shadow; WHEN Update runs on each; THEN the first completes with the edited file renamed to `thoth-librarian.md.bak` and four discoverable specialists, the second is rejected by the early preflight with bounded guidance and zero public changes, and the third keeps the librarian with a diagnostic until the shadow is removed, after which the next Update merges its tools and removes it.
- `MODIFIED external-required-skills` **Preserve harness-native discovery** — Pi MUST discover the five thoth-owned workflow skills directly from the installed `thoth-agents` package manifest and MUST discover exactly four package-owned specialist definitions (explorer, oracle, designer, worker) from Pi's global agent directory, except that a thoth-owned librarian whose retirement is deferred by a noncanonical global Explorer shadow stays discoverable until it is retired, after which exactly four remain; setup MUST remove only provably attributable legacy copied skill duplicates and a thoth-owned retired librarian definition (deferred with a diagnostic while a noncanonical global Explorer shadows the owned one, until its tools are merged into Explorer), MUST install the four external skills from their canonical repositories, and MUST remain independent of CLI/network access during SDD execution. The extension MUST inject exactly one adaptive-root contract without a duplicate `APPEND_SYSTEM.md` block; unowned canonical conflicts MUST be preserved and reported; a successful update MUST remove the attributable legacy root block and duplicate owned-skill copies while leaving unrelated operator content unchanged; diagnosis MUST report each layer independently without inferring the last-complete ledger and MUST return a bounded repair or manual action without falling through to another harness; the packed package MUST contain only thoth-owned extension, agent, prompt, skill and diagnostic assets referencing external runtimes by pinned source; and OpenCode, Codex and Claude Code flows MUST remain unchanged except for shared truthful documentation.
  - GIVEN a complete Pi setup from the prior release with a thoth-owned unedited `thoth-librarian.md` and no unowned canonical conflict or Explorer shadow; WHEN Update succeeds; THEN exactly four package-owned specialist definitions are discoverable, the librarian's tools are merged into Explorer, the owned librarian definition is removed, and unrelated operator content is unchanged (an unowned canonical conflict instead blocks synchronization without mutation and is reported).

## Plan

Approach: test first; one Worker for code, tests and docs; root commits the unit.

- [x] S-1: Full union of librarian tools into Explorer
  - Outcome: Pi global migration no longer filters shipped librarian entries
  - Known entrypoints: src/cli/pi-resources.ts (planExplorerMigration, retirement); src/cli/pi-retired-tools.ts (mergePiRetiredToolGrants); src/cli/fixtures/pi-v0.18-retired-librarian.md; tests src/cli/pi-resources.test.ts
  - SKILLS: tdd C:\Users\EremesNG\.pi\agent\skills\tdd\SKILL.md
  - Inputs: S-1, S-2, S-4, R-1
  - Dependencies: none
  - Output: code and tests (customized Explorer gains shipped research tools; a shipped grant absent from a customized Explorer and denied by its `disallowed_tools` stays absent after sync and is reported blocked; marker prevents re-add; S-4: marked Explorer reduced to the exact pre-merge default list is not advanced on restart; unmarked Explorer with the exact pre-merge list and `disallowed_tools: web_search` does not gain `web_search` in its saved tools and reports it blocked)
  - Owner: thoth-worker
  - Writes: src/cli/pi-resources.ts, src/cli/pi-retired-tools.ts and tests
  - Interface boundaries: marker field and warning format unchanged
  - Focused check and PASS evidence: pnpm vitest run src/cli src/pi.test.ts; typecheck
  - Return milestone: tests green with diff summary
  - Stop / reassessment: unedited merge conflicts with preflight ownership rules
  - Commit: 71736d61
- [x] S-2: Merge unedited librarian before removal
  - Outcome: unedited owned live librarian merged with marker before removal, including shadow deferral
  - Known entrypoints: as S-1
  - SKILLS: tdd C:\Users\EremesNG\.pi\agent\skills\tdd\SKILL.md
  - Inputs: S-2, R-1
  - Dependencies: same assignment as S-1
  - Output: tests (unedited + customized Explorer, unedited + default Explorer no-op recorded, unedited + shadow deferred and not removed)
  - Owner: thoth-worker
  - Writes: as S-1
  - Interface boundaries: as S-1
  - Focused check and PASS evidence: as S-1
  - Return milestone: with S-1
  - Stop / reassessment: none
  - Commit: 71736d61
- [x] S-4: Marked Explorer keeps its explicit tools on regeneration
  - Outcome: legacy pre-merge-default advancement skipped when the migration marker is present
  - Known entrypoints: src/cli/pi-resources.ts (preserveOverrides / PRE_MERGE_EXPLORER_TOOLS advancement); tests src/cli/pi-resources.test.ts
  - SKILLS: tdd C:\Users\EremesNG\.pi\agent\skills\tdd\SKILL.md
  - Inputs: S-4, R-1
  - Dependencies: same assignment as S-1
  - Output: test (marked Explorer reduced to the exact pre-merge default list, restart, list unchanged) and fix
  - Owner: thoth-worker
  - Writes: as S-1
  - Interface boundaries: unmarked Explorer advancement unchanged except for S-1 denial filtering
  - Focused check and PASS evidence: as S-1
  - Return milestone: with S-1
  - Stop / reassessment: none
  - Commit: 71736d61
- [x] S-3: Docs and checks
  - Outcome: docs say full merge; full checks green
  - Known entrypoints: docs mentioning librarian migration (docs/agent/harness-packaging.md, docs/installation.md, README.md)
  - SKILLS: none
  - Inputs: S-3
  - Dependencies: same assignment as S-1
  - Output: docs updated
  - Owner: thoth-worker
  - Writes: docs/, README.md
  - Interface boundaries: none
  - Focused check and PASS evidence: pnpm vitest run src --maxWorkers=2; pnpm run check:ci; pnpm run build
  - Return milestone: with S-1
  - Stop / reassessment: unrelated failures
  - Commit: 71736d61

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
**Reviewed record SHA-256**: 22f121d47720caefea743d15da0714ff97035c7996ebe0f3ecb2913c1895b08a
Oracle task subtask_thoth-oracle_1796262588608_e9e7bad1; round 1 FAIL (project-local shadow; user decision amended S-2; repaired by Worker 697d7b4b), round 2 PASS; delivered verdict valid, recordDigest match.

**Oracle envelope**:

```thoth-result
{
  "schemaVersion": 1,
  "role": "oracle",
  "status": "complete",
  "conclusion": "PASS. The prior finding is closed under amended S-2: a project-local Explorer does not defer the global merge, remains unchanged, and is identified in the migration warning. A competing global Explorer still defers retirement.",
  "evidence": [
    {
      "id": "E1",
      "kind": "isolated fixture",
      "locator": "697d7b4b: src/cli/pi-install.ts, src/pi.ts, src/cli/pi-resources.ts",
      "claim": "With the project Explorer active and denying web_search, preview and startup both reported that the project file was not modified and additions applied only to global Explorer. Startup added web_search globally, blocked globally denied fetch_content, recorded the shipped Librarian digest, and removed Librarian. The project file remained byte-identical.",
      "basis": "observed",
      "uncertainty": ""
    },
    {
      "id": "E2",
      "kind": "fixture controls",
      "locator": "697d7b4b: src/cli/pi-retired-tools.ts, src/cli/pi-resources.ts",
      "claim": "With both project and global shadows present, startup preserved Librarian without marking Explorer. Removing only the global shadow enabled migration. A subsequent startup emitted no repeat migration warning.",
      "basis": "observed",
      "uncertainty": ""
    }
  ],
  "verification": [
    {
      "check": "Amended S-2 and R-1 shadow behavior",
      "method": "Reproduced the prior fixture using native Explorer lookup, setup preview, and the session_start handler.",
      "outcome": "pass",
      "evidenceIds": ["E1", "E2"],
      "reason": "The active project definition and the global migration destination were distinguished correctly in both behavior and reporting."
    }
  ],
  "risks": [],
  "openQuestions": [],
  "nextAction": "root / archive validation",
  "review": {
    "kind": "final-verification",
    "verdict": "PASS",
    "reviewedRecord": ".thoth/changes/merge-librarian-tools-full.md",
    "reviewedRecordSha256": "22f121d47720caefea743d15da0714ff97035c7996ebe0f3ecb2913c1895b08a"
  }
}
```

- S-1: PASS | full-union and denial-filtered advancement tests in pnpm vitest run src (3,013 passed at 71736d61); Pi suites 449 passed at 697d7b4b | commits 71736d61, 697d7b4b; Oracle R-1 pass
- S-2: PASS | unedited merge, global shadow deferral and project-local note tests | commits 71736d61, 697d7b4b; Oracle R-1 pass
- S-3: PASS | docs updated; typecheck, check:ci, build pass | commits 71736d61, 697d7b4b
- S-4: PASS | marked Explorer exact-list restart test | commit 71736d61
- Source: .thoth/specs/multi-harness-agent-pack/spec.md | sha256:f6cbdd7559790a561d5d24b17eedbd1ad1a01049efecf9e7e658a38aad5d88ab
- Source: .thoth/specs/external-required-skills/spec.md | sha256:d91b28a01d054be44a0b5fcbd10239f6dba9c6549656f78bd7973eb3a8dc3eab

**Archive**: READY
