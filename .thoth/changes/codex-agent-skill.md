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

## Specs

### Intent

Let users give Thoth's Codex roles their own model and effort through native custom agents that Codex itself creates and edits from a bundled skill, while Thoth's installer and bundle still write no role files and root keeps working without them.

### Non-goals

No TOMLs written by the CLI, installer, bundle or hooks; no `[agents]` or other `config.toml` edits; no `sandbox_mode` or claim of technical read-only isolation; no overriding Codex built-in `explorer`/`worker`/`default`; no copying full role prompts into TOMLs; no migration or deletion of retired `thoth-agents-*.toml` files; no hookless root entry; no changes for Pi, OpenCode or Claude Code behavior; no version bumps, release or publication.

### Acceptance

- S-1: A Codex-only skill `thoth-codex-agents` ships in the Codex bundle and in no Claude Code, Pi or OpenCode skill surface; the Codex manifest still exposes every shared Thoth skill.
- S-2: Invoked, the skill asks scope (global `~/.codex/agents/` or project `.codex/agents/`) and, per role (explorer, worker, oracle), a model family (luna, sol, astra) and effort, recommending Explorer luna max, Worker sol medium and Oracle astra high; it names families without version numbers.
- S-3: The skill resolves each family to the newest visible model the client lists (models cache or client model list), accepts only efforts that model supports, and asks the user when it cannot resolve or validate; the skill text contains no versioned model ids.
- S-4: The skill writes only `thoth-explorer.toml`, `thoth-worker.toml` and `thoth-oracle.toml` in the chosen scope with `name` equal to the filename stem, a short role `description`, a short `developer_instructions` that defers to the Thoth assignment (Explorer and Oracle: no edits; Oracle: no delegation or self-approval), `model` and `model_reasoning_effort`; no `sandbox_mode` or other session keys; before replacing an existing file it shows the change and keeps a backup.
- S-5: Re-invoked with existing files, the skill shows current role models and efforts and changes only what the user selects, preserving unrelated keys and other agent files.
- S-6: The Codex root prefers a listed `thoth-explorer`, `thoth-worker` or `thoth-oracle` custom agent for that role, otherwise keeps today's fallback (listed `explorer`, then default children); role instructions, scope and skills still travel in every assignment; root never claims sandbox enforcement from custom agents; Codex root stays within its budget.
- S-7: `thoth-agents doctor --agent=codex` reports, read-only, which `thoth-*` custom agents exist per scope with model and effort, and points to `$thoth-codex-agents` when none exist; uninstall never touches them.
- S-8: Generated plugin assets, specs, docs and tests agree; local closeout passes per docs/agent/testing.md.
- S-9: After user confirmation of model consumption, a short live Codex check in a scratch project creates project-scope agents through the skill and shows a root delegation using `thoth-explorer`; outcomes logged without cost claims.

## Decisions

- Files and names: `thoth-explorer`, `thoth-worker`, `thoth-oracle` (user choice); never built-in names, so Codex's own `explorer` stays untouched.
- Instructions stay single-sourced: TOML `developer_instructions` is a short role identity plus "follow the Thoth role instructions and scope in your assignment"; full role text keeps coming from `codex-hooks/payloads/{worker,oracle}.md` through the assignment.
- No `sandbox_mode`: the vendor says it does not override the parent; Oracle and Explorer no-write stays instruction-level and disclosed.
- Model resolution by family alias (user choice): the skill reads the client's model list and picks the newest visible `gpt-*-<family>`; versioned ids never appear in the skill.
- Packaging: a generated Codex-only skills tree (`plugin/codex-skills/` holding the shared Thoth skills plus `thoth-codex-agents`) referenced by the Codex manifest's single `skills` path; `plugin/skills/` stays the Claude tree.
- Scope question at runtime (user choice); doctor reads both scopes for the current project.
- Live Codex check consumption requires explicit user confirmation at S-9.

## Risks

- R-1: The skill writes outside the three `thoth-*` files, overwrites user edits without backup, sets session keys or pins wrong or stale model ids or unsupported efforts (S-2, S-3, S-4, S-5).
- R-2: Root dispatch to custom agents drops role instructions, scope or skills, contradicts the Oracle/Explorer no-write disclosure, breaks the fallback when no files exist, or exceeds the Codex root budget (S-6).
- R-3: Packaging leaks the Codex-only skill into Claude Code, Pi or OpenCode or hides shared skills from Codex (S-1).

## Deltas

- `MODIFIED multi-harness-agent-pack` **Generate the shared plugin from canonical source** — The shared bundle MUST generate Claude agents and separate explicitly referenced manifest, MCP, hook and Codex skills resources from canonical sources with one owned skills source, no cross-discovered hooks/hooks.json and no Codex role TOMLs in bundle or CLI output; the Codex skills tree MUST add only the Codex custom-agent skill to the shared Thoth skills.
  - GIVEN a fresh build; WHEN inspected; THEN Claude discovers two specialists and no Codex-only skill, and Codex requires no role files and lists every shared Thoth skill plus the custom-agent skill.
- `MODIFIED multi-harness-agent-pack` **Deliver Codex orchestration through plugin hooks** — Codex MUST inject root via trusted shell-independent SessionStart on startup, resume, clear and compact; provide child instructions through native assignments and packaged resources without named SubagentStart matches, global AGENTS.md or Thoth-written role TOMLs; prefer a listed user-created `thoth-explorer`, `thoth-worker` or `thoth-oracle` custom agent for its role, else native fallbacks, sending the same assignment either way; disclose unavailable delivery. Oracle assignments MUST prohibit mutations and further delegation in the message; inherited permissions do not bar review unless technical isolation is explicitly required. Never claim sandbox enforcement; reject observed writes and unverified provenance.
  - GIVEN a listed `thoth-oracle` custom agent; WHEN root delegates a gate; THEN it spawns that agent with the full Oracle assignment and claims no sandbox.
- `ADDED multi-harness-agent-pack` **Manage Codex custom agents through a user-invoked skill** — The Codex bundle MUST ship a skill that, when the user invokes it, asks scope and per-role model family and effort with Thoth recommendations, resolves families to the newest model the client lists, and creates or edits only `thoth-explorer`, `thoth-worker` and `thoth-oracle` custom agent files with backups, no session keys and instructions that defer to the Thoth assignment; Thoth's CLI and bundle MUST NOT write them, doctor MUST only report them and uninstall MUST NOT remove them.
  - GIVEN existing `thoth-*` files; WHEN the user changes only Worker's effort; THEN only `thoth-worker.toml` changes, a backup exists and the other files are byte-identical.

## Plan

Root owns the record, specs, root prompt, packaging, doctor, skill text and commits. Each behavior starts with a failing test, then focused checks and a local commit per verified unit.

- [ ] S-1: Generate a Codex-only skills tree with the new skill.
  - Owner: root
  - Writes: src/harness/core/owned-skills.ts, src/harness/generate-integration-packages.ts, src/harness/adapters/codex.ts, plugin/.codex-plugin/plugin.json, plugin/codex-skills/**, colocated tests
  - Check: generation tests prove Codex manifest points at the Codex tree holding every shared skill plus `thoth-codex-agents`, and Claude, Pi and OpenCode skill surfaces exclude it.
- [ ] S-2: Skill asks scope, role families and efforts with recommendations.
  - Owner: root
  - Writes: skills/thoth-codex-agents/SKILL.md, src/harness/bundled-skills.test.ts
  - Check: bundled-skill tests pin the scope question, the three roles and the luna max / sol medium / astra high recommendations with no versioned ids.
- [ ] S-3: Skill resolves families from the client model list.
  - Owner: root
  - Writes: skills/thoth-codex-agents/SKILL.md, src/harness/bundled-skills.test.ts
  - Check: tests pin newest-visible resolution, supported-effort validation and asking the user when resolution fails.
- [ ] S-4: Skill writes only the three role files with the agreed fields.
  - Owner: root
  - Writes: skills/thoth-codex-agents/SKILL.md, src/harness/bundled-skills.test.ts
  - Check: tests pin the three filenames, required fields, deferring instructions, no `sandbox_mode` or session keys, show-change and backup before replacement.
- [ ] S-5: Skill edits existing role files in place.
  - Owner: root
  - Writes: skills/thoth-codex-agents/SKILL.md, src/harness/bundled-skills.test.ts
  - Check: tests pin showing current values and changing only selected roles while preserving other keys and files.
- [ ] S-6: Prefer listed `thoth-*` custom agents in the Codex root.
  - Owner: root
  - Writes: src/agents/prompt-dialects.ts, src/harness/adapters/codex.ts, src/agents/prompt-audit.test.ts, src/agents/prompt-rendering.test.ts, src/harness/adapters/codex.test.ts, evals/contracts.*
  - Check: rendered Codex root names `thoth-explorer`/`thoth-worker`/`thoth-oracle` with fallbacks, keeps assignment and no-sandbox rules, stays ≤9,700 characters; other harnesses unchanged.
- [ ] S-7: Report `thoth-*` custom agents in Codex doctor.
  - Owner: root
  - Writes: src/cli/codex-lifecycle.ts (or its doctor helper), src/cli/codex-lifecycle.test.ts
  - Check: doctor lists files per scope with model and effort, suggests `$thoth-codex-agents` when none exist, writes nothing; uninstall tests show the files untouched.
- [ ] S-8: Regenerate, update specs/docs, run closeout.
  - Owner: root
  - Writes: plugin/**, docs/codex-install.md, docs/agent/harness-packaging.md, README.md as needed
  - Check: integration:sync clean; check:ci, typecheck, build and focused suites pass; full `pnpm test` before final verification.
- [ ] S-9: Live Codex check after user confirmation.
  - Owner: root
  - Writes: none (Log entry only)
  - Check: in a scratch project the skill creates project-scope `thoth-*` files with resolved models, and one root delegation spawns `thoth-explorer`.

## Authorization

Accepted values: Plan review: `OKAY` or `NOT_REQUESTED`; Implementation:
`AUTHORIZED`. In explicit skills-only work with direct authorization, use
`NOT_REQUESTED` for the formal gate; plan advice is not Oracle OKAY and cannot
satisfy conditional Oracle consent. Put notes on separate lines below the fields.

**Plan review**: PENDING
**Implementation**: PENDING

## Verification

In the full plugin, after PASS root pastes exactly one unchanged final-verification
envelope bound to this record's path and the SHA-256 of the exact UTF-8 bytes
before the case-sensitive `## Authorization` heading. In explicit skills-only work,
record only the matching standalone review receipt after a current PASS.

**Oracle envelope**:

```thoth-result
PENDING
```

Record concrete PASS evidence for every S-n; a row can cover multiple outcomes,
for example `- S-1, S-2: PASS | check | evidence`.

- S-1: PENDING | check | evidence
- Source: .thoth/specs/multi-harness-agent-pack/spec.md | sha256:c37a2987dc4fdff91d3852445e5b8746736e8eba26475b583862915f59f97897

Set Archive to `READY` after recording the final PASS and evidence for every S-n.

**Archive**: PENDING
