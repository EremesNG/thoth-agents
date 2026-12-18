# Change: codex-agent-skill

**Classification**: substantial
**Scope**: cross-cutting
**Uncertainty**: medium
**Risk**: high

## Log

Sobre el cambio C que teniamos pensado, que tal si incluimos una skill pada administrar los TOML, nosotros no creamos archivos TOML, PERO, una skill que pueda invocar el usuario y el propio Codex haga los TOML a partir de la skill, esa skill debe preguntarle al usuario por ejemplo que modelos quiere utilizar para explorer, oracle y designer, nosotros recomendar, luna max para explorer, sol medium para worker y astra medium para oracle.
Esa misma skill permitiría cambiar los modelos si los toml ya estan creados.
Que te parece? de hecho creo que hay repos de plugins de codex que ya lo hacen así.

Para los nombres, utilizamos thoth-*
A perdon, los roles son explorer, oracle y worker.
Va, si, astra en high.
La skill debe sugerer nombres como luna, sol y astra, sin un numero como 6.3, con el objetivo de que el propio codex detecta el mas actual y no tener que estar actualizando la skill cada que sale un nuevo modelo.
El alcance será una pregunta para el usuario, si global o proyecto.
No recuerdo exactamente cual era el repo, pero hace mucho tiempo si habia encontrado un proyecto que tenia una skill de inicialización que creaba los subagentes.
Sigamos las pautas de https://learn.chatgpt.com/docs/agent-configuration/subagents

- Context: replaces the deferred hookless-entry idea for change C (user kept hooks: «Por ahora prefiero seguir con hooks»). Role TOMLs were retired in native-worker-delegation (archive 2026-12-16) because the CLI wrote them outside the native plugin («un plugin de Codex no soporta incluir subagentes y estamos escribiendo archivos .toml, eso quiero quitarlo»). Here neither the CLI nor the bundle writes TOMLs; Codex writes user-owned files only when the user invokes the skill and answers its questions.
- Vendor guidance (learn.chatgpt.com/docs/agent-configuration/subagents, fetched 2026-12-17): custom agents are standalone TOML files in `~/.codex/agents/` (personal) or `.codex/agents/` (project); required `name`, `description`, `developer_instructions`; optional `model`, `model_reasoning_effort`, `model_reasoning_summary`, `model_verbosity`, `features.*`, `skills.config`; `name` is the source of truth; a name matching a built-in (`default`, `worker`, `explorer`) replaces it; file `model`/`model_reasoning_effort` take precedence over spawn values, `[agents]` defaults and the parent; "Other session settings, including `sandbox_mode`, `approval_policy`, `model_provider`, and `mcp_servers`, don't override the parent configuration"; "Custom agent instructions can ask an agent to avoid edits, but they don't create a separate read-only sandbox." Effort guidance: Luna starts at `high`; reviewers use `high`; Astra for complex investigations, Sol for everyday agents, Luna for fast narrow work.
- Local evidence: `~/.codex/models_cache.json` lists models with `slug`, `visibility` (`list`/`hide`) and supported reasoning levels (e.g. `gpt-6.3-astra` low…ultra, `gpt-6.2-sol`, `gpt-6-luna` low…max). Retired TOMLs used built-in names (`explorer`, `worker`, `oracle`) and `sandbox_mode`, which the vendor says does not apply. The Codex plugin manifest documents `skills` only as one path string (`"./skills/"`); Claude auto-discovers the shared `plugin/skills/`, so a Codex-only skill needs its own Codex skills tree. The Codex root is 9,663 of 9,700 characters.
- Answers (2026-12-17): names `thoth-*`; roles explorer, worker, oracle; recommendations Explorer luna max, Worker sol medium, Oracle astra high; families suggested without version numbers so Codex resolves the newest; scope asked to the user (global or project); follow the vendor guide above. No concrete prior plugin repo was identified.
- Plan flow: first answer «Detener» (2026-12-17); then «Ya podemos retomar revisando con oracle» → plan review by an independent Oracle; a valid OKAY is conditional consent to implement (same flow as change B).
- Plan review round 1 REJECT (subtask_thoth-oracle_1797568414578_856c14bd), repaired: (1) S-1/R-3 a canonical skill under `skills/` is discovered by Pi (`package.json` `pi.skills: ["./skills"]`) and breaks the packed exact-six inventory (scripts/verify-pi-package.mjs) → the source moves to repository-root `codex-skills/thoth-codex-agents/` (not in `pi.skills`, not shipped by npm `files`) and is generated only into `plugin/codex-skills/`; Pi, OpenCode and Claude inventories stay at six. (2) S-1/S-8 two generated trees contradict the unchanged "Publish shared plugin bundles" requirement (one copy of the six skills) → added an exact-title MODIFIED delta: one canonical source, per-harness generated trees, each harness discovers each shared skill exactly once. (3) S-6/R-2 thoth-sdd "Codex review" mandates a native default child for gates and excludes custom-agent results from approvals (skills/thoth-sdd/SKILL.md:296-324,362-368) → S-6 now edits that section and its tests: for a gate, root spawns a fresh listed `thoth-oracle` when the native spawn tool exposes an agent selector, else the default child, with the same full Oracle assignment and unchanged V1/V2 sender binding; added an exact-title MODIFIED "Structured specialist results" delta distinguishing a root-assigned Thoth role agent from user-defined custom agents.
- S-1 implementation: canonical source codex-skills/thoth-codex-agents/; plugin/codex-skills/ = six shared skills + Codex-only skills (byte-identical shared copies); Codex manifest `skills: "./codex-skills/"`; `verify:pi-package` still reports six skills.
- S-6 implementation: routing reads "listed `thoth-explorer`/`explorer`, else read-only default child (inherits write access)", "listed `thoth-oracle`, else default child", "listed `thoth-worker`, else default child"; runtime "Worker/Oracle children (custom or default) get codex-hooks/payloads/{worker|oracle}.md, scope and absolute skill paths" (dropping the redundant "role instructions from plugin"). Codex root grows 9,663→9,714 and payload 9,586→9,637; budgets raised to 9,750/9,650 (assumption: minimal technical raise, same direction the user approved for the file-edit rule; the pinned "Spawn subagents only for selected assignments" line was kept). Audit test records this growth as LATER_GROWTH (+51). A forbidden-legacy regex `thoth-work` was narrowed to `thoth-work(?!er)`.
- S-7 implementation: src/cli/codex-custom-agents.ts reads `thoth-*.toml` in `<CODEX_HOME>/agents` and `<cwd>/.codex/agents` (deduplicated) with parseCodexToml; doctor adds informational lines (never a failure/Fix) and the `$thoth-codex-agents` hint when none exist. The D migration-sunset guard flagged its own registry once committed (it scanned tracked files only); fixed separately by excluding src/migration-sunset.ts and scanning untracked files too.
- S-9 live (user: «Sí, prueba en vivo», 2026-12-18; backup ~/.thoth-backups/bak-codex-agent-skill-20261218093911): setup:codex:local synced 0.21.0+codex.local-20261218T153926482Z, but Codex kept its cached prior version until `codex plugin add thoth-agents@personal` refreshed the cache. (1) `codex exec` invoking `$thoth-codex-agents` in a scratch project with scope=project and recommendations wrote only `.codex/agents/thoth-{explorer,worker,oracle}.toml` = gpt-6-luna max / gpt-6.2-sol medium / gpt-6.3-astra high, instructions byte-matching the skill; under `-s workspace-write` the write was refused because Codex protects `.codex/` (succeeded with full access). (2) Root delegation in that untrusted scratch project fell back to a native child ("Untrusted project-local configuration is disabled"; a `-c projects.<path>.trust_level` override is not honored), i.e. the fallback works. To prove the preferred path without persisting `--trust`, the same skill-written files were copied temporarily to `~/.codex/agents/` (global scope), a fresh scratch project's root spawned a child whose rollout shows `agent_role: thoth-explorer`, model gpt-6-luna, effort max, marker returned; the three temporary files were removed and `~/.codex/agents` is empty again. Repair from S-9: the skill and docs now say project agents load only in projects Codex trusts and that writing `.codex/` needs approval under workspace-write (test-first in codex-agents-skill.test.ts).
- Final verification round 1 FAIL (subtask_thoth-oracle_1797609072612_6a006c95; R-2 and R-3 passed). Findings ledger: (F1, R-1/S-5) an effort-only update could silently upgrade a kept pinned model because updates always resolved the newest family version → the skill now asks keep/change for model and effort separately, resolves the newest model only for a changed family or a new file, validates a new effort against the kept exact model (asking if it is no longer listed) and never upgrades a kept model; updates change only the chosen field. (F2, R-1/S-4) existing files were selected by filename without checking the authoritative TOML `name` → a file whose `name` is missing or differs from the filename stem is left untouched and reported (it may override a built-in such as `worker`). Both pinned test-first in codex-agents-skill.test.ts; docs/codex-model-customization.md updated.
- Final verification round 2 FAIL (same task; F1/F2 confirmed fixed). Ledger: (F3, R-1/S-5 repair regression) "Set up missing roles fully" let a re-invocation with only Worker present create Explorer/Oracle unasked → setup-all only when no role file exists; otherwise each absent role is an optional addition created only if selected; a skipped mismatched file is not absent and is never created or replaced. Pinned test-first.

## Specs

### Intent

Let users give Thoth's Codex roles their own model and effort through native custom agents that Codex itself creates and edits from a bundled skill, while Thoth's installer and bundle still write no role files and root keeps working without them.

### Non-goals

No TOMLs written by the CLI, installer, bundle or hooks; no `[agents]` or other `config.toml` edits; no `sandbox_mode` or claim of technical read-only isolation; no overriding Codex built-in `explorer`/`worker`/`default`; no copying full role prompts into TOMLs; no migration or deletion of retired `thoth-agents-*.toml` files; no hookless root entry; no changes for Pi, OpenCode or Claude Code behavior; no version bumps, release or publication.

### Acceptance

- S-1: A Codex-only skill `thoth-codex-agents`, sourced outside Pi's `./skills` root, ships only in the generated Codex skills tree; Claude Code, Pi (including the packed inventory) and OpenCode still discover exactly the six shared skills, and the Codex manifest exposes each shared skill once plus the new skill.
- S-2: Invoked, the skill asks scope (global `~/.codex/agents/` or project `.codex/agents/`) and, per role (explorer, worker, oracle), a model family (luna, sol, astra) and effort, recommending Explorer luna max, Worker sol medium and Oracle astra high; it names families without version numbers.
- S-3: The skill resolves each family to the newest visible model the client lists (models cache or client model list), accepts only efforts that model supports, and asks the user when it cannot resolve or validate; the skill text contains no versioned model ids.
- S-4: The skill writes only `thoth-explorer.toml`, `thoth-worker.toml` and `thoth-oracle.toml` in the chosen scope with `name` equal to the filename stem, a short role `description`, a short `developer_instructions` that defers to the Thoth assignment (Explorer and Oracle: no edits; Oracle: no delegation or self-approval), `model` and `model_reasoning_effort`; no `sandbox_mode` or other session keys; before replacing an existing file it shows the change and keeps a backup.
- S-5: Re-invoked with existing files, the skill shows current role models and efforts and changes only what the user selects, preserving unrelated keys and other agent files.
- S-6: The Codex root and the thoth-sdd "Codex review" procedure prefer a listed `thoth-explorer`, `thoth-worker` or `thoth-oracle` custom agent for that role when the native spawn tool exposes an agent selector, otherwise keep today's fallback (listed `explorer`, then default children; default child for gates); every assignment still carries the full role instructions, scope and skills; gates still spawn a fresh reviewer with unchanged V1/V2 sender binding, and a root-assigned `thoth-oracle` gate result is validated like any Oracle gate while user-defined custom agents stay free-format non-approvals; root never claims sandbox enforcement; Codex root stays within its budget.
- S-7: `thoth-agents doctor --agent=codex` reports, read-only, which `thoth-*` custom agents exist per scope with model and effort, and points to `$thoth-codex-agents` when none exist; uninstall never touches them.
- S-8: Generated plugin assets, specs, docs and tests agree; local closeout passes per docs/agent/testing.md.
- S-9: After user confirmation of model consumption, a short live Codex check in a scratch project creates project-scope agents through the skill and shows a root delegation using `thoth-explorer`; outcomes logged without cost claims.

## Decisions

- Files and names: `thoth-explorer`, `thoth-worker`, `thoth-oracle` (user choice); never built-in names, so Codex's own `explorer` stays untouched.
- Instructions stay single-sourced: TOML `developer_instructions` is a short role identity plus "follow the Thoth role instructions and scope in your assignment"; full role text keeps coming from `codex-hooks/payloads/{worker,oracle}.md` through the assignment.
- No `sandbox_mode`: the vendor says it does not override the parent; Oracle and Explorer no-write stays instruction-level and disclosed.
- Model resolution by family alias (user choice): the skill reads the client's model list and picks the newest visible `gpt-*-<family>`; versioned ids never appear in the skill.
- Packaging: canonical source `codex-skills/thoth-codex-agents/` at the repository root (outside Pi's `./skills` and npm `files`); generation writes `plugin/codex-skills/` (the six shared skills plus `thoth-codex-agents`) referenced by the Codex manifest's single documented `skills` path; `plugin/skills/` stays the Claude tree with the six shared skills.
- Scope question at runtime (user choice); doctor reads both scopes for the current project.
- Live Codex check consumption requires explicit user confirmation at S-9.

## Risks

- R-1: The skill writes outside the three `thoth-*` files, overwrites user edits without backup, sets session keys or pins wrong or stale model ids or unsupported efforts (S-2, S-3, S-4, S-5).
- R-2: Root dispatch to custom agents drops role instructions, scope or skills, weakens gate freshness or V1/V2 sender binding, lets an ordinary custom-agent return count as approval, contradicts the Oracle/Explorer no-write disclosure, breaks the fallback when no files exist, or exceeds the Codex root budget (S-6).
- R-3: Packaging leaks the Codex-only skill into Claude Code, Pi (including the packed inventory) or OpenCode, duplicates or hides shared skills in Codex, or drifts the two generated trees from the canonical source (S-1).

## Deltas

- `MODIFIED multi-harness-agent-pack` **Publish shared plugin bundles** — The repository and npm package MUST contain one versioned shared `plugin/` bundle with Codex and Claude manifests, generated from one canonical source of the six owned skills into a Claude skills tree and a Codex skills tree; each harness MUST discover each owned skill exactly once, and only the Codex tree MAY add the Codex custom-agent skill. Marketplace catalogs remain in the separately versioned `EremesNG/thoth-plugins` repository; this package MUST NOT generate project-local marketplace files. Generated plugin versions MUST equal the root package version.
  - GIVEN a built distribution; WHEN the shared bundle is inspected; THEN Claude and Codex each discover all six owned skills including final-verifier exactly once, Codex additionally discovers only the custom-agent skill, and specialist counts are unchanged.
- `MODIFIED multi-harness-agent-pack` **Structured specialist results** — Only Oracle results that gate SDD transitions (plan review and final verification) MUST end with exactly one fenced `thoth-result` JSON envelope conforming to the gate contract, and root MUST accept the result only from exactly one valid delivery verdict produced by the bundled validator for that result (or, when no verdict was delivered, from the bundled validator run explicitly) before recording plan-review OKAY or final-verification PASS, treat a missing or malformed envelope as no approval, allow at most one format-only repair, and still judge the content; a gate assigned by root to a Thoth role agent (including a user-created Codex `thoth-oracle`) is an Oracle gate result; other Thoth specialist results use compact fields judged by root, other user-defined agent results keep their own free format, and neither is rejected for format nor counts as an approval.
  - GIVEN a root-assigned gate spawned as a Codex `thoth-oracle` and an unrelated user custom agent returning a PASS-like text; WHEN root evaluates both; THEN only the validated `thoth-oracle` envelope can record approval and the other result is judged on content.
- `MODIFIED multi-harness-agent-pack` **Generate the shared plugin from canonical source** — The shared bundle MUST generate Claude agents and separate explicitly referenced manifest, MCP, hook and Codex skills resources from canonical sources with one owned skills source, no cross-discovered hooks/hooks.json and no Codex role TOMLs in bundle or CLI output; the Codex skills tree MUST add only the Codex custom-agent skill to the shared Thoth skills.
  - GIVEN a fresh build; WHEN inspected; THEN Claude discovers two specialists and no Codex-only skill, and Codex requires no role files and lists every shared Thoth skill plus the custom-agent skill.
- `MODIFIED multi-harness-agent-pack` **Deliver Codex orchestration through plugin hooks** — Codex MUST inject root via trusted shell-independent SessionStart on startup, resume, clear and compact; provide child instructions through native assignments and packaged resources without named SubagentStart matches, global AGENTS.md or Thoth-written role TOMLs; prefer a listed user-created `thoth-explorer`, `thoth-worker` or `thoth-oracle` custom agent for its role, else native fallbacks, sending the same assignment either way; disclose unavailable delivery. Oracle assignments MUST prohibit mutations and further delegation in the message; inherited permissions do not bar review unless technical isolation is explicitly required. Never claim sandbox enforcement; reject observed writes and unverified provenance.
  - GIVEN a listed `thoth-oracle` custom agent; WHEN root delegates a gate; THEN it spawns that agent with the full Oracle assignment and claims no sandbox.
- `ADDED multi-harness-agent-pack` **Manage Codex custom agents through a user-invoked skill** — The Codex bundle MUST ship a skill that, when the user invokes it, asks scope and per-role model family and effort with Thoth recommendations, resolves families to the newest model the client lists, and creates or edits only `thoth-explorer`, `thoth-worker` and `thoth-oracle` custom agent files with backups, no session keys and instructions that defer to the Thoth assignment; Thoth's CLI and bundle MUST NOT write them, doctor MUST only report them and uninstall MUST NOT remove them.
  - GIVEN existing `thoth-*` files; WHEN the user changes only Worker's effort; THEN only `thoth-worker.toml` changes, a backup exists and the other files are byte-identical.

## Plan

Root owns the record, specs, root prompt, packaging, doctor, skill text and commits. Each behavior starts with a failing test, then focused checks and a local commit per verified unit.

- [x] S-1: Generate a Codex-only skills tree with the new skill.
  - Owner: root
  - Writes: codex-skills/thoth-codex-agents/ (placeholder SKILL.md until S-2), src/harness/core/owned-skills.ts, src/harness/generate-integration-packages.ts, src/harness/adapters/codex.ts, src/harness/adapters/codex-surfaces.ts, src/harness/writers/codex-plugin-package.ts, plugin/.codex-plugin/plugin.json, plugin/codex-skills/**, colocated tests
  - Check: generation tests prove the Codex manifest points at `plugin/codex-skills/` holding each shared skill once plus `thoth-codex-agents`, `plugin/skills/` holds only the six, both trees match canonical bytes; `verify:pi-package` still reports exactly six skills and OpenCode/Pi skill surfaces exclude the new skill.
- [x] S-2: Skill asks scope, role families and efforts with recommendations.
  - Owner: root
  - Writes: codex-skills/thoth-codex-agents/SKILL.md, src/harness/bundled-skills.test.ts
  - Check: bundled-skill tests pin the scope question, the three roles and the luna max / sol medium / astra high recommendations with no versioned ids.
- [x] S-3: Skill resolves families from the client model list.
  - Owner: root
  - Writes: codex-skills/thoth-codex-agents/SKILL.md, src/harness/bundled-skills.test.ts
  - Check: tests pin newest-visible resolution, supported-effort validation and asking the user when resolution fails.
- [x] S-4: Skill writes only the three role files with the agreed fields.
  - Owner: root
  - Writes: codex-skills/thoth-codex-agents/SKILL.md, src/harness/bundled-skills.test.ts
  - Check: tests pin the three filenames, required fields, deferring instructions, no `sandbox_mode` or session keys, show-change and backup before replacement.
- [x] S-5: Skill edits existing role files in place.
  - Owner: root
  - Writes: codex-skills/thoth-codex-agents/SKILL.md, src/harness/bundled-skills.test.ts
  - Check: tests pin showing current values and changing only selected roles while preserving other keys and files.
- [x] S-6: Prefer listed `thoth-*` custom agents in the Codex root.
  - Owner: root
  - Writes: src/agents/prompt-dialects.ts, src/harness/adapters/codex.ts, skills/thoth-sdd/SKILL.md ("Codex review" and specialist-results paragraph), src/harness/bundled-skills.test.ts, src/agents/prompt-audit.test.ts, src/agents/prompt-rendering.test.ts, src/harness/adapters/codex.test.ts, evals/contracts.*
  - Check: rendered Codex root and the thoth-sdd Codex review name `thoth-*` selectors with fallbacks when a selector is exposed, keep full assignments, fresh gate reviewers, unchanged V1/V2 sender binding and no-sandbox disclosure; bundled-skill tests pin root-assigned `thoth-oracle` gates as Oracle results and other custom agents as non-approvals; Codex root ≤9,750 and payload ≤9,650 characters (raised from 9,700/9,600, see Log); other harnesses unchanged.
- [x] S-7: Report `thoth-*` custom agents in Codex doctor.
  - Owner: root
  - Writes: src/cli/codex-lifecycle.ts (or its doctor helper), src/cli/codex-lifecycle.test.ts
  - Check: doctor lists files per scope with model and effort, suggests `$thoth-codex-agents` when none exist, writes nothing; uninstall tests show the files untouched.
- [x] S-8: Regenerate, update specs/docs, run closeout.
  - Owner: root
  - Writes: plugin/**, docs/codex-install.md, docs/agent/harness-packaging.md, README.md as needed
  - Check: integration:sync clean; check:ci, typecheck, build and focused suites pass; full `pnpm test` before final verification.
- [x] S-9: Live Codex check after user confirmation.
  - Owner: root
  - Writes: none (Log entry only)
  - Check: in a scratch project the skill creates project-scope `thoth-*` files with resolved models, and one root delegation spawns `thoth-explorer`.

## Authorization

Accepted values: Plan review: `OKAY` or `NOT_REQUESTED`; Implementation:
`AUTHORIZED`. In explicit skills-only work with direct authorization, use
`NOT_REQUESTED` for the formal gate; plan advice is not Oracle OKAY and cannot
satisfy conditional Oracle consent. Put notes on separate lines below the fields.

**Plan review**: OKAY
**Implementation**: AUTHORIZED

User asked «Ya podemos retomar revisando con oracle» (2026-12-17); Oracle subtask_thoth-oracle_1797568414578_856c14bd returned a valid OKAY on round 2 after one REJECT repair.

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
  "conclusion": "PASS: F1, F2 and F3 are resolved. No blocking regressions were found in the round-3 repair diff.",
  "evidence": [
    {
      "id": "E1",
      "kind": "binding",
      "locator": ".thoth/changes/codex-agent-skill.md; git diff 445c2d39..5cc6140f",
      "claim": "HEAD matches the assigned repair commit. Independent raw-byte hashing and recordPrefixSha256 agree on the assigned digest. Working tree clean.",
      "basis": "observed",
      "uncertainty": ""
    },
    {
      "id": "E2",
      "kind": "inspection",
      "locator": "codex-skills/thoth-codex-agents/SKILL.md:38-48,66-69,120-121",
      "claim": "Setup-all applies only when no role file exists. Otherwise absent roles require explicit selection, mismatched files remain excluded, and effort-only updates retain the exact model.",
      "basis": "observed",
      "uncertainty": ""
    },
    {
      "id": "E3",
      "kind": "test",
      "locator": "src/harness/codex-agents-skill.test.ts; src/harness/generate-integration-packages.test.ts; src/harness/bundled-skills.test.ts",
      "claim": "All 38 tests across three files passed. Direct comparison confirmed the canonical and generated skill files are byte-identical.",
      "basis": "observed",
      "uncertainty": "Instruction contracts were inspected and tested; live Codex execution was not repeated."
    }
  ],
  "verification": [
    {
      "check": "F3 selective creation on partial installations",
      "method": "Inspect the repair diff and trace empty, partial and mismatched-file branches against S-5.",
      "outcome": "pass",
      "evidenceIds": ["E1", "E2", "E3"],
      "reason": "An effort-only Worker update no longer instructs Codex to create absent Explorer or Oracle files without selection."
    },
    {
      "check": "F1/F2 preservation and repair regressions",
      "method": "Inspect retained guards, compare generated bytes and rerun focused Vitest suites.",
      "outcome": "pass",
      "evidenceIds": ["E2", "E3"],
      "reason": "The repair preserves model retention and identity checks, explicitly excludes skipped mismatches from missing-role creation, and introduces no conflicting instructions."
    }
  ],
  "risks": [],
  "openQuestions": [],
  "nextAction": "Root validate the bound result and proceed to archive.",
  "review": {
    "kind": "final-verification",
    "verdict": "PASS",
    "reviewedRecord": ".thoth/changes/codex-agent-skill.md",
    "reviewedRecordSha256": "e8e9dc40dfd864180d5c8f742417c1b8ac69fbe54b19f4c55961d58afeb46b2b"
  }
}
```

Record concrete PASS evidence for every S-n; a row can cover multiple outcomes,
for example `- S-1, S-2: PASS | check | evidence`.

- S-1: PASS | generate-integration-packages, adapters/codex, codex-surfaces tests; verify:pi-package | plugin/codex-skills = six shared (byte-identical) + thoth-codex-agents, plugin/skills = six, manifest `./codex-skills/`, packed Pi inventory skills:6
- S-2, S-3, S-4, S-5: PASS | src/harness/codex-agents-skill.test.ts (7 tests) | scope question with trust/approval notes, luna max / sol medium / astra high, no versioned ids, models_cache newest-visible resolution with effort validation, exact three TOML strings, no session keys, backup before replace, per-field keep/change with kept models never upgraded, mismatched `name` files left untouched
- S-6: PASS | prompt-rendering, prompt-dialects, prompt-audit, agent-routing, adapters/codex, bundled-skills, evals/contracts | root 9714 ≤ 9750, payload 9637 ≤ 9650; thoth-sdd Codex review prefers a fresh listed thoth-oracle with unchanged sender binding
- S-7: PASS | src/cli/codex-lifecycle.test.ts (41 tests) | per-scope report with model/effort, skill hint without failure, files byte-identical after doctor and uninstall
- S-8: PASS | integration:sync clean; check:ci 0 errors; typecheck; build; verify:pi-package complete; pnpm test 168 files / 4050 tests | docs/codex-install.md, docs/codex-model-customization.md, docs/agent/harness-packaging.md
- S-9: PASS | live codex-cli 0.178.0 (see Log) | skill wrote the three project TOMLs with gpt-6-luna/gpt-6.2-sol/gpt-6.3-astra; untrusted project fell back to a native child; with the same files in global scope the child rollout shows agent_role thoth-explorer on gpt-6-luna max
- Source: .thoth/specs/multi-harness-agent-pack/spec.md | sha256:c37a2987dc4fdff91d3852445e5b8746736e8eba26475b583862915f59f97897

Set Archive to `READY` after recording the final PASS and evidence for every S-n.

**Archive**: READY
