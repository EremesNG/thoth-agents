# Change: pi-explorer-native-discovery

**Classification**: substantial
**Scope**: cross-cutting
**Uncertainty**: medium
**Risk**: high

## Log

Quitamos explorer pero me parece que no debimos quitarlo de Pi, entiendo que de Claude, Codex y OpenCode si, porque ya tienen un explorer integrado, pero en Pi no lo tenemos.
Si estaría bien que nuestros prompts se adapten al modelo también.

Coincido con tus 5 puntos, solo que creo que en Pi debemos regresar a Explorer.
La fecha de retiro al código de migración diría que 3 meses a partir de aquí.

Answers to root questions (2026-12-17): «4 cambios en orden»; fallback chains «Fuera de alcance»; model adaptation «Por familia, Pi y OpenCode»; migration sunset «Test guardián + docs»; Explorer: «Aquí lo que debe pasar es que esto debe ser como si hubieramos solo fusionado designer y worker, explorer queda como antes, como el resultado de fusionar explorer y librarian. Aún no publicamos nada, asi que solo en esta maquina se ha ejecutado la migración, debes tener archivos de .bak para los diferentes agentes, asi que puedes regresar a explorer».

- This record is change A of four, in order: A) Pi Explorer and native explorers; B) prompt audit plus model-family prompts for Pi and OpenCode; C) Codex hookless entry plus hook-trust doctor; D) migration sunset 2027-03-17 with guard test and docs. B–D get their own classification and plan after A. Fallback model chains are out of scope for all four.
- Baseline 2c6dea43; last release tag v0.21.0, 25 unreleased commits. Explorer and Designer retirement (97da827a, 33d7b167) and the Pi tool union (3f153939..5daba399) are unpublished; v0.21.0 users still have thoth-explorer, thoth-designer and thoth-worker. Designer retirement migration remains required for them; Explorer retirement does not.
- v0.21.0 shipped tools: Worker and Designer `read, bash, edit, write, grep, find, ls, thoth_mem__mem_recall, thoth_mem__mem_get`; Explorer adds `codemode, mcp__context7, mcp, web_search, fetch_content, get_search_content, source_check` without edit/write; all `openai-codex/gpt-6-luna` max. Current Worker ships the Explorer research tools by consolidation.
- This machine ran the migration at 2026-12-16 21:51: `~/.pi/agent/agents/thoth-explorer.md.bak` holds the direct-first Explorer (body digest a12da2a4… in pi-retired-tools.ts) with operator header; live Worker gained Explorer-only `mcp__grep__searchGitHub, mcp__grep, mcp__context7, web_search, get_search_content, source_check` plus Designer grants `fetch_content, web_enable` and image tools (Designer backup grants fetch_content and web_enable too, so they stay); `C:\DEV\Proyectos\Roblox\Build a Loot Store\.pi\subagents.json` lost its tracked `thoth-explorer` overlay (`HEAD:.pi/subagents.json`, HEAD a0009f7, blob 9581ead, still has it) and Designer overlay was merged into Worker.
- Plan review round 1 REJECT: S-8 now removes only the six Explorer-only grants and cites `HEAD:.pi/subagents.json`; added deltas for two-specialist Pi requirements and the Explorer migration exception with the cli-installation baseline; S-4 now covers scripts/verify-pi-package.mjs and harness-specific model-preview inventories. Retry limited to these findings and repair regressions.
- Implementation progress: S-1 baseline added test-first (routing cases v11 with read-explorer-* and explorer-hard-no-write-isolation, research-routes-to-explorer eval): 6 routing failures before contracts, green after S-3/S-6. Rendered Pi Explorer is byte-identical to 8f8a853d pi/agents/thoth-explorer.md. Assumption (technical, reversible): adapting the Pi CLI migration test suites (about 60 failures in src/cli/pi-*.test.ts, src/pi*.test.ts, operations/pi) is delegated to one Worker to isolate noisy context; root keeps the record, contracts, prompts and commits, with disjoint writes.
- Implementation notes: OpenCode previously removed the host `explore` subagent (src/opencode/agents.ts); S-6 now keeps it and still removes `general`. Codex root has no room under its 9,600-byte budget for spawn syntax, and existing tests forbid `agent_type` text, so the Codex directory names the built-in `explorer` (inherits write access) without spawn parameters. Commits: 2248fa90 (S-2), 8d0afcba (S-1, S-3–S-6, S-7 generated assets), ab35f280 (S-7 docs). Worker task subtask_thoth-worker_1797550317735_cfa0978a adapted the Pi CLI suites without production changes (test counts preserved; one combined v0.21 global/project upgrade test added). S-8 done on this machine with backups `*.bak-pi-explorer-restore-20261217-s8`; read-only scan found no other project migrated after 2026-12-16 (Build An Adventurer Empire, its luck-baseline and RobloxToolkit still hold pre-migration overlays and will migrate Designer only when opened).
- Final verification round 1 FAIL (subtask_thoth-oracle_1797552227929_8fcb8d26, digest d355eceb…): (1) R-1/S-3 shared writerRouting and SDD implement protocol still sent read-only research to Worker; (2) R-3/S-6 Claude runtime told every Agent call to use a namespaced role, conflicting with native Explore; (3) R-3/S-6 Codex named explorer unconditionally without the decided read-only default-child fallback. Root repair 748913ad: writerRouting "Explorer: read-only discovery; Worker: bounded outcomes with relevant skills and authorized writes"; SDD "delegate read-only discovery to the explorer and bounded design, implementation and verification to Worker"; Claude "`subagent_type` `Explore` for read-only discovery, else the namespaced Worker/Oracle role above"; Codex "listed `explorer`, else read-only default child (inherits write access)" with Codex runtime wording shortened to stay within 9,600 characters; tests, routing case, eval contracts and docs updated test-first. pnpm test 3886/3886, check:ci, typecheck and build pass.
- Plan review round 2 REJECT: S-4 preview matrix now keeps existing managed previews per harness (Claude Worker/Oracle, OpenCode orchestrator/Worker/Oracle, Codex empty) and the roster delta applies only to harnesses with managed activation.
- Native read-only explorers exist elsewhere: Claude Code `Explore` (no Edit/Write/NotebookEdit; code.claude.com/docs/en/sub-agents), OpenCode v2 `explore` subagent (no edits; opencode.ai/docs/agents), Codex built-in `explorer` agent type (inherits parent sandbox; instructions are not a read-only sandbox; developers.openai.com/codex/subagents). Pi has no native subagent or explorer.
- Constitution 14.0.0 Principle 3 limits the pack to orchestrator, worker and oracle; this change needs an amendment.

## Specs

### Intent

Return the read-only Explorer to Pi exactly as it existed after the Librarian merge, so the result equals having merged only Designer into Worker, and let Claude Code, Codex and OpenCode roots use their native read-only explorers instead of a shipped one. Keep direct-first delegation.

### Non-goals

No Explorer shipped for Claude Code, Codex or OpenCode; no return of Designer, Librarian or mandatory category routing; no prompt-audit or model-family work (change B), Codex hookless entry (C), migration sunset (D) or fallback model chains; no new per-call Pi permission modes; no version bumps, release or publication; no changes to other projects except the explicitly authorized restoration on this machine.

### Acceptance

- S-1: Before changing policy, extend the offline routing cases with quick lookups, parallel read-only discovery, noisy external research, a hard no-write research request and a write task on each harness; record old/new outcomes and leave live time/cost unmeasured.
- S-2: Constitution Principle 3 amended to 14.1.0 under explicit user direction: Pi ships read-only Explorer, other harnesses use their native read-only explorer; direct-first, depth one, single writer, independent Oracle and human approvals unchanged. Initialization template agrees; archives untouched.
- S-3: Canonical contracts define orchestrator, Worker, Oracle and a read-only Explorer shipped only for Pi. Explorer covers local and external discovery and research, returns evidence with sources, confidence and gaps, never edits and never delegates. Worker keeps implementation, design/visual quality and engineering. Root still works directly by default; no role is mandatory by size, domain, price or phase.
- S-4: The Pi package ships thoth-explorer, thoth-worker and thoth-oracle to the effective global or project scope and the package verifier accepts exactly those three. Explorer defaults equal v0.21.0 (tools and gpt-6-luna max, no edit/write); Worker defaults equal v0.21.0 Worker. Tool and model editors, shipped model previews, overlays, lean children and status/doctor cover Explorer for Pi only. Existing non-Pi managed previews stay unchanged: Claude Code Worker and Oracle, OpenCode orchestrator, Worker and Oracle, Codex none (native-only, model configuration disabled).
- S-5: Upgrading Pi from v0.21.0 refreshes an owned Explorer like any live specialist, preserving its header tools/model and its overlays; only Designer is retired and only Designer grants merge into Worker, with existing safeguards. Explorer is never reported as retired in Pi; OpenCode and Codex keep preserving and reporting retired explorer settings without applying them.
- S-6: Claude Code, Codex and OpenCode roots describe their native read-only explorer for useful parallel or noisy read-only discovery, never as mandatory. Codex discloses that its explorer inherits write permissions, so hard no-write needs stay blocked; Claude and OpenCode rely on native permissions. Pi root names thoth-explorer.
- S-7: Generated bundles, Pi assets, docs, diagnostics and evals agree; clean regeneration shows Explorer only in Pi output.
- S-8: On this machine, global Explorer is restored from its retirement backup, Worker drops only the six Explorer-only grants listed in Log after a preflight confirms none is granted by the Designer backup, keeping all Designer grants including fetch_content and web_enable, and Build a Loot Store regains the `thoth-explorer` overlay from `HEAD:.pi/subagents.json`. Back up every touched file, then run status to confirm the three Pi specialists load without conflicts.

## Decisions

- Explorer body restores the direct-first version (8f8a853d, digest a12da2a4…) adapted only for current shared sections; its description and routing never revive «at any size» mandates.
- Explorer is one canonical read-only role with Pi-only shipping; non-Pi adapters do not render or register it. Retired-role handling becomes harness-aware: Pi treats only Librarian and Designer as retired; OpenCode/Codex keep Explorer retired.
- Explorer keeps `bash` as in v0.21.0: edit/write are technically absent; shell non-mutation remains instruction-level and is disclosed. Hard no-write assignments needing technical isolation stay blocked rather than routed.
- Remove Explorer retirement digests, fixtures and union sources from Pi migration code; keep Designer and Librarian handling.
- This-machine repair is user-authorized («puedes regresar a explorer»), root-owned, executed after the code units with backups; other projects are only scanned read-only for retirement backups and reported.
- Codex native explorer selection uses the built-in `explorer` agent type when the live spawn tool exposes it; otherwise a default child with read-only instructions. No custom TOML.

## Risks

- R-1: Restoring Explorer could reintroduce mandatory routing, give Explorer write tools, or let Worker keep or lose the wrong grants (S-3, S-4, S-5).
- R-2: Pi upgrade and migration changes could retire or overwrite a live Explorer, drop operator overlays, mutate global state from a project, or break Designer retirement for v0.21.0 users (S-5, S-8).
- R-3: Native explorer guidance could imply a read-only guarantee where Codex inherits write permissions, or reference unavailable agent types (S-6).

## Deltas

- `RENAMED multi-harness-agent-pack FROM Use three functional roles` **Use three shared roles and a Pi Explorer** — Canonical responsibilities MUST be orchestrator, Worker and independent read-only Oracle on every harness, plus a read-only Explorer shipped only in Pi; Claude Code, Codex and OpenCode use their native read-only explorers; no built-in Designer, librarian, tier aliases or Pi orchestrator child; preserve ownership, memory, effort and result contracts.
  - GIVEN a Pi research assignment; WHEN delegated; THEN thoth-explorer receives it without edit or write tools.
- `MODIFIED multi-harness-agent-pack` **Support exactly four harnesses** — Support MUST remain limited to OpenCode (default), Codex, Claude Code and Pi with native dispatch, skills and truthful capability diagnostics; unsupported targets fail before output.
  - GIVEN Pi; WHEN installed; THEN one ambient root and three shipped children (Explorer, Worker, Oracle) are available.
- `MODIFIED multi-harness-agent-pack` **Distinguish capability gaps from generation failure** — Pi MUST distinguish missing, conflicting, configured, loadable, observed-at-install, unobserved and unavailable evidence, requiring a real subprocess observing expected source, skills, all three effective specialist definitions and runtime for observed success.
  - GIVEN an unowned shadow; WHEN probing; THEN preserve it and report the conflict.
- `MODIFIED external-required-skills` **Require the same four execution skills everywhere** — Assisted Pi installations MUST provide simplify, tdd, progressive-context-router and grill-me from the same canonical repositories required by OpenCode, Codex and Claude.
  - GIVEN an empty isolated home; WHEN applying Pi setup; THEN all four external skills and the three shipped specialists Explorer, Worker and Oracle are available.
- `MODIFIED external-required-skills` **Keep SDD runtime independent of the CLI** — After setup the native Pi package MUST supply its extension and workflow contracts without invoking the Thoth CLI, npx skills add or network provisioning during SDD.
  - GIVEN an installed package; WHEN a turn starts offline; THEN one ambient root, manifest skills and three attributable specialists resolve without CLI provisioning.
- `MODIFIED cli-installation` **Materialize the complete effective roster** — Where a harness has managed role activation, it MUST resolve its existing managed roles (OpenCode orchestrator, Worker and Oracle; Pi Explorer, Worker and Oracle) by field precedence from the selected profile, config and defaults, preserving operator choices without transferring retired privileges except the scoped additive Pi Designer tool migration.
  - GIVEN a retired Pi Designer model and tool selection; WHEN upgrading; THEN only positive tools merge into Worker without changing its model or overriding denials, and Explorer keeps its own selection.
- `MODIFIED multi-harness-agent-pack` **Publish a native Pi package with runtime-autonomous assets** — The Pi npm package MUST declare one compiled extension and six owned skills, ship Explorer, Worker and Oracle to the effective scope and inject one ambient root without duplicate APPEND_SYSTEM.md or runtime CLI/network dependencies.
  - GIVEN a clean offline runtime; WHEN loaded; THEN all three definitions and packaged skills resolve.
- `MODIFIED multi-harness-agent-pack` **Bound discovery assignments** — Discovery-only assignments MUST return bounded evidence, gaps and relevant uncertainties without editing. Pi Explorer lacks edit and write tools but its shell is instruction-limited; Worker and the Codex native explorer are not read-only sandboxes.
  - GIVEN a hard no-write boundary; WHEN no constrained execution is available; THEN report the gap rather than offering an unrestricted child.
- `MODIFIED multi-harness-agent-pack` **Expose routable role contracts** — Root MUST explain direct execution, optional read-only exploration (Pi Explorer or the host-native explorer), useful bounded Worker assignments and fresh non-writing Oracle judgment; size, domain and SDD phase alone MUST NOT trigger delegation.
  - GIVEN parallel independent read-only questions; WHEN root chooses to delegate; THEN it uses the read-only explorer available on that harness.
- `RENAMED multi-harness-agent-pack FROM Merge retired Pi tool grants by scope` **Merge retired Designer tool grants by scope** — Pi MUST append unique positive tool entries of identifiable live Thoth Designer definitions and overlays to Worker in their own scope, preserving Worker restrictions, backing up and verifying the result before retirement. Explorer is live and never merged or retired. Preserve unrelated settings, ambiguous or invalid inputs with diagnostics, avoid replay and recover from failed removal. No transfer of source denials, models, Librarian or OpenCode permissions. OpenCode MUST continue preserving and reporting retired settings without applying them.
  - GIVEN v0.21.0 Explorer and Designer with project grants; WHEN a project is activated twice; THEN only Designer grants extend the project Worker once and Explorer keeps its own overlay.
- `MODIFIED multi-harness-agent-pack` **Expose complementary Pi web tools** — Pi Explorer guidance MUST support web_search, fetch_content, get_search_content and source_check subject to configured tools, exclude obsolete web_fetch, web_*_exa and exa_research_* defaults and report missing providers.
  - GIVEN web tools disabled; WHEN research is requested; THEN no fabricated evidence.
- `MODIFIED agent-delegation` **Root delegates when worthwhile** — Root MUST work directly by default, including web/vendor discovery, delegating for useful parallelism, context isolation, necessary capability, independent judgment or user direction, preferring the harness's read-only explorer for delegated read-only discovery; required gates and explicit limits prevail.
  - GIVEN one documentation lookup; WHEN root has access; THEN no child is required.
- `MODIFIED external-required-skills` **Preserve harness-native discovery** — Pi MUST discover six owned skills from the package, Explorer, Worker and Oracle in the selected global or project agent scope, one injected root, and four required external skills from canonical sources in assisted setup; no runtime network/CLI, duplicate root or removal of uncertain legacy files.
  - GIVEN a project install; WHEN opened; THEN project specialists and package skills resolve without global writes.
- `MODIFIED model-catalog` **Apply role-specific specialist effort** — Built-in OpenAI defaults MUST retain Worker and Pi Explorer gpt-6-luna max and Oracle gpt-6.2-sol xhigh where supported, OpenCode root gpt-6.2-sol high, ambient roots elsewhere and native Claude aliases; advance only previous defaults, preserve operator overrides and never silently downgrade effort.
  - GIVEN an explicit effort; WHEN unsupported; THEN report the gap rather than silently substituting.

## Plan

Root owns the record, integration and local commits, working directly: units share role schemas, generated assets and migration code, so one writer avoids conflicting edits. Start each behavior with a failing test, run focused checks, commit per verified unit. Restore from v0.21.0 and 8f8a853d sources rather than rewriting Explorer from scratch.

- [x] S-1: Extend offline routing baseline for exploration cases.
  - Owner: root
  - Writes: docs/agent/routing-cases.json, evals/contracts.json, evals/contracts-schema.ts and their tests
  - Check: focused Vitest on evals and routing tests; record baseline outcomes in Log, distinguishing prompt assertions from live behavior.
- [x] S-2: Amend Principle 3 to 14.1.0 with the thoth-constitution skill.
  - Owner: root
  - Writes: .thoth/constitution.md, skills/thoth-constitution/templates/constitution.md and initialization tests
  - Check: node skills/thoth-constitution/scripts/validate.mjs --constitution .thoth/constitution.md --json passes; ratification 2026-06-16 kept; existing-governance preservation tests pass.
- [x] S-3: Restore the Explorer role contract and Pi-only shipping in shared contracts.
  - Owner: root
  - Writes: src/config/role-names.ts, src/config/constants.ts, src/config/retired-role.ts, src/harness/core/agent-pack.ts, src/harness/pi-specialists.ts, src/agents/ and colocated tests
  - Check: typecheck; role matrix shows Explorer read-only, non-delegating, Pi-only; Worker keeps design and engineering; no mandatory routing strings; retired roles are harness-aware.
- [x] S-4: Ship Pi Explorer and restore v0.21.0 Worker and Explorer defaults.
  - Owner: root
  - Writes: src/harness/adapters/pi.ts, src/harness/writers/pi-agent.ts, pi/ generated assets, scripts/verify-pi-package.mjs, src/cli/pi-install.ts, src/cli/pi-model-config.ts, src/cli/pi-tool-config.ts, src/cli/model-defaults.ts, src/cli/tui/operations.ts, src/cli/claude-code-paths.ts (inventory consumer only), src/pi.ts and tests
  - Check: global and project fixtures resolve three specialists; Explorer has no edit/write; verify-pi-package accepts exactly Explorer, Worker and Oracle; shipped model preview uses harness-specific roles, asserting Pi Explorer/Worker/Oracle, Claude Worker/Oracle, OpenCode orchestrator/Worker/Oracle and an empty Codex preview; tool/model editors and lean-child tests include Explorer.
- [x] S-5: Limit Pi retirement and grant union to Designer; refresh live Explorer from v0.21.0.
  - Owner: root
  - Writes: src/cli/pi-resources.ts, src/cli/pi-retired-tools.ts, src/cli/pi-project-tools.ts, src/cli/fixtures/, src/opencode/context.ts if affected and migration tests
  - Check: temporary homes from v0.21.0 clean, edited Explorer header, Explorer overlay in both scopes, Designer grants, repeat no-op, interrupted retirement and project-only scope; global bytes unchanged by project runs; OpenCode retired-explorer reporting tests pass.
- [x] S-6: Teach Claude Code, Codex and OpenCode roots about native read-only explorers.
  - Owner: root
  - Writes: src/agents/prompt-sections.ts, src/agents/prompt-dialects.ts, src/harness/adapters/{claude-code,codex,opencode}.ts, plugin/codex-hooks/payloads/ via generator, skills/thoth-sdd/ and prompt tests
  - Check: rendered roots mention `Explore`, built-in `explorer` or `explore` as optional; Codex text discloses inherited write access and blocks hard no-write; no shipped explorer in Claude, Codex or OpenCode outputs.
- [x] S-7: Regenerate outputs and update documentation.
  - Owner: root
  - Writes: plugin/ and pi/ via canonical build, README.md, AGENTS.md, docs/agent/, docs/ operator guides, evals/
  - Check: compare S-1 cases; touched typechecks, focused Vitest, pnpm run check:ci, pnpm run typecheck, pnpm run build and triggered packaging tests per docs/agent/testing.md; clean regeneration shows Explorer only in Pi.
- [x] S-8: Restore this machine's Pi state after code units pass.
  - Owner: root
  - Writes: ~/.pi/agent/agents/thoth-explorer.md, ~/.pi/agent/agents/thoth-worker.md, C:\DEV\Proyectos\Roblox\Build a Loot Store\.pi\subagents.json, each with a timestamped backup first
  - Check: Explorer header equals the 21:51 backup; preflight shows none of the six Explorer-only grants appears in the Designer backup; Worker tools equal current minus exactly those six, still including fetch_content, web_enable and image tools; project overlay matches `HEAD:.pi/subagents.json` for thoth-explorer only; read-only scan of C:\DEV for other retirement backups reported; Pi status shows three specialists without conflicts.

## Authorization

Accepted values: Plan review: `OKAY` or `NOT_REQUESTED`; Implementation:
`AUTHORIZED`. In explicit skills-only work with direct authorization, use
`NOT_REQUESTED` for the formal gate; plan advice is not Oracle OKAY and cannot
satisfy conditional Oracle consent. Put notes on separate lines below the fields.

**Plan review**: OKAY
**Implementation**: AUTHORIZED

User chose «Revisar plan, luego implementar si OKAY»; fresh Oracle returned validated OKAY on round 3 after two REJECT repairs.

## Verification

In the full plugin, after PASS root pastes exactly one unchanged final-verification
envelope bound to this record's path and the SHA-256 of the exact UTF-8 bytes
before the case-sensitive `## Authorization` heading. In explicit skills-only work,
record only the matching standalone review receipt after a current PASS.

**Oracle envelope**:

```thoth-result
{
  "schemaVersion": 1,
  "role": "oracle",
  "status": "complete",
  "conclusion": "PASS. Commit 748913ad resolves all three prior blockers without a blocking repair regression.",
  "evidence": [
    {
      "id": "E1",
      "kind": "binding",
      "locator": "ab35f280..748913ad; .thoth/changes/pi-explorer-native-discovery.md",
      "claim": "Reviewed the complete repair diff. Record prefix SHA-256 matches the assignment; verify-stage validation returned valid with no errors or warnings.",
      "basis": "observed",
      "uncertainty": ""
    },
    {
      "id": "E2",
      "kind": "routing",
      "locator": "src/harness/core/agent-pack.ts:233; src/harness/core/sdd.ts:328; src/harness/core/agent-routing.test.ts:284-290,540-556",
      "claim": "Shared ownership and SDD instructions now distinguish Explorer discovery from Worker implementation while retaining direct-first execution.",
      "basis": "observed",
      "uncertainty": ""
    },
    {
      "id": "E3",
      "kind": "native-dispatch",
      "locator": "plugin/agents/orchestrator.md:29,76; plugin/codex-hooks/payloads/root.md:23,72-74",
      "claim": "Claude explicitly selects unnamespaced Explore. Codex selects listed explorer or a read-only default child, discloses inherited write access and blocks unavailable required isolation. Both generated root checksums match their manifests; Codex is 9513 characters.",
      "basis": "observed",
      "uncertainty": "Native dispatch was not exercised live."
    },
    {
      "id": "E4",
      "kind": "tests",
      "locator": "Focused Vitest routing, prompt rendering, SDD protocol, four adapters, agent-pack and eval contracts",
      "claim": "Nine suites passed, 456/456 tests. Git diff check passed; specialist artifacts are unchanged.",
      "basis": "observed",
      "uncertainty": "Full suite and build were not independently rerun."
    },
    {
      "id": "E5",
      "kind": "documentation",
      "locator": "docs/agent/agents-and-delegation.md:206-207; evals/contracts.json:264",
      "claim": "Two behavioral examples and a memory-eval scenario still describe Worker discovery despite the corrected canonical policy.",
      "basis": "observed",
      "uncertainty": "These unchanged examples do not drive the repaired root prompts."
    }
  ],
  "verification": [
    {
      "check": "Record binding",
      "method": "Independent prefix digest and verify-stage validation",
      "outcome": "pass",
      "evidenceIds": ["E1"],
      "reason": "Current record and assigned digest agree."
    },
    {
      "check": "R-1/S-3 prior routing blocker",
      "method": "Inspected shared policy and executed focused regression tests.",
      "outcome": "pass",
      "evidenceIds": ["E2", "E4"],
      "reason": "Both canonical routing instructions are corrected."
    },
    {
      "check": "R-3/S-6 Claude and Codex blockers",
      "method": "Inspected generated roots, verified asset hashes and bounds, and ran adapter and routing tests.",
      "outcome": "pass",
      "evidenceIds": ["E3", "E4"],
      "reason": "Native selectors, fallback and isolation guidance satisfy the prior findings."
    }
  ],
  "risks": [
    {
      "description": "Nonblocking documentation drift: update the remaining Worker discovery examples and memory-eval scenario to distinguish Explorer research from bounded Worker implementation.",
      "severity": "low",
      "blocking": false,
      "evidenceIds": ["E5"]
    }
  ],
  "openQuestions": [],
  "nextAction": "Root validation and archive.",
  "review": {
    "kind": "final-verification",
    "verdict": "PASS",
    "reviewedRecord": ".thoth/changes/pi-explorer-native-discovery.md",
    "reviewedRecordSha256": "f9bd62ec145ae2a22a71600ef30d07f0a43c2f17fb57976e75cc2604302f4a35"
  }
}
```

- S-1: PASS | src/harness/core/agent-routing.test.ts, evals/contracts.test.ts | routing cases v11 failed (6) before contracts and pass after; research-routes-to-explorer eval restored; live time/cost unmeasured.
- S-2: PASS | node skills/thoth-constitution/scripts/validate.mjs --constitution .thoth/constitution.md --json | valid 14.1.0; ratification 2026-06-16 kept; bundled-skills thoth-init test passes.
- S-3, S-6: PASS | vitest src/harness src/agents src/config src/opencode src/tui src/hooks (1583 passed) | Explorer read-only, Pi-only (getShippedAgentRoles); Worker scope has no research; roots name thoth-explorer, native `explore`, `Explore`, built-in `explorer` (inherits write access); hard no-write case guided; OpenCode keeps host explore.
- S-4: PASS | src/harness/writers/pi-agent.test.ts, src/cli/model-defaults.test.ts, pnpm run verify:pi-package | three specialists materialized (observed-at-install); Explorer v0.21.0 tools and gpt-6-luna max without edit/write; Worker v0.21.0 tools; previews Pi explorer/oracle/worker, Claude oracle/worker, OpenCode orchestrator/oracle/worker, Codex empty.
- S-5: PASS | vitest src/cli src/pi.test.ts src/pi-project-scope.test.ts (1615 passed) | Designer-only union and retirement; live Explorer refresh keeps header and overlays; project runs keep global bytes.
- S-7: PASS | pnpm run integration:sync, pnpm run build, pnpm run check:ci, pnpm run typecheck, pnpm test (3885/3886; the one failure is a 5 s esbuild timeout in validate-result.test.ts that passes alone, 164/164) | pi/agents/thoth-explorer.md byte-identical to 8f8a853d; Explorer only in Pi outputs.
- S-3, S-6: PASS | commit 748913ad repair; pnpm test 3886/3886, check:ci, typecheck, build | final verification round 1 FAIL ledger resolved (Explorer discovery vs Worker routing, unnamespaced Claude Explore, Codex listed explorer or read-only default child); Oracle round 2 PASS.
- S-8: PASS | file diffs and dist/cli status --agent=pi | Explorer header equals 21:51 backup; preflight found none of the six grants in the Designer backup; Worker lost exactly six and kept fetch_content, web_enable and image tools; Build a Loot Store thoth-explorer overlay equals HEAD:.pi/subagents.json; status lists all three specialists with the same pre-existing local-link drift/ownership warning as untouched Oracle; refresh happens at next Pi session_start.
- Source: .thoth/specs/multi-harness-agent-pack/spec.md | sha256:309ce026f9b6675f203e13b30687dd1668d8089620e2b8e9367af396573ce12a
- Source: .thoth/specs/agent-delegation/spec.md | sha256:129eb578a9870c2addc991869ca3908cc5988dea3f160a1701f4a252fd989147
- Source: .thoth/specs/external-required-skills/spec.md | sha256:cdd9e8a3f075583569ec7d84296ac8f70b0f369fd7a41e77e83b701f0343899a
- Source: .thoth/specs/model-catalog/spec.md | sha256:332a842d2207c1726d17e1339dc1ed39e85d9b2d48a2f435f00b0640c8b4011f
- Source: .thoth/specs/cli-installation/spec.md | sha256:931d437552f30d2f1c59d80b117ee64a2694861c780a13ec85e22df7c8f0a0f1

**Archive**: READY
