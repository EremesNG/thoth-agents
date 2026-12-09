# Change: project-scope-install

**Classification**: substantial
**Scope**: cross-cutting
**Uncertainty**: medium
**Risk**: high

## Log

Verbatim request:

> Nuestros diferentes plugins se pueden instalar por carpeta/proyecto? y no de forma global? por ejemplo, en un proyecto instalar thoth-agents en codex/claude/opencode/pi pero solo local para ese proyecto, el funcionamiento global no se ve afectado, es posible?

> Bien, debemos trabajar para lograr una paridad completa en Claude Code, OpenCode y Pi.
> Codex debemos declararlo como global unicamente, ya que el plugin no se puede instalar en un scope de proyecto solamente.

Exploration (2026-12-08, four read-only Explorer runs, static evidence only):

- The installer has no scope option; every harness writes user scope (`src/cli/parser.ts:167-267`).
- Claude Code: `src/cli/claude-code-install.ts:258-344` already forwards a scope to marketplace add and plugin install/enable/update. The CLI pins `user` (`src/cli/install.ts:683-711`, `src/cli/operations/claude-code.ts:189-201`, `src/cli/tui/operations.ts:97-102`). Native `--scope project` writes `extraKnownMarketplaces`/`enabledPlugins` to `<root>/.claude/settings.json`. Inspection checks fetched marketplace identity, not the declaration in the selected settings file, and ignores the plugin's `projectPath` (`claude-code-install.ts:167-252,321-325`). Host caches under `~/.claude/plugins` stay shared and host-owned.
- OpenCode: config root `OPENCODE_CONFIG_DIR` → `$XDG_CONFIG_HOME/opencode` → `~/.config/opencode`. Install writes `opencode.json(c)` (plugin pin), `thoth-agents.json(c)` and `thoth/profiles.json` (`src/cli/paths.ts:5-77`, `config-io.ts`, `install.ts:386-430`, `operations/opencode.ts:1732-1764,1942-1996`). The runtime already overlays project `.opencode/thoth-agents.json(c)` and resolves a project profile pin (`src/opencode/context.ts:46-50,104-118`, `src/config/loader.ts:172-201`). Legacy skill migration moves global skill copies (`src/cli/owned-skills.ts:189-308`). Runtime `toolStore.refresh()` can rewrite legacy entries in the global `thoth/tools.json` (`src/opencode/context.ts:148-163`, `tool-overrides/store.ts:203-266`).
- Pi: `pi install … --no-approve` runs without `-l` (`src/cli/pi-install.ts:1253-1284`). It writes global `settings.json`, `subagents.json`, four `thoth-*.md` agents and research MCP `${XDG_CONFIG_HOME:-~/.config}/mcp/mcp.json` (`pi-install.ts:893-970,2173-2195`, `pi-resources.ts:431,578-605`, `pi-paths.ts:27-56`). Startup `session_start` syncs specialists to `options.piRoot → PI_CODING_AGENT_DIR → ~/.pi/agent` regardless of declaration scope (`src/pi.ts:117-135,194-224`). Native `-l` uses `.pi/settings.json`; `-l --no-approve` is rejected and `--approve` grants one-invocation trust. pi-subagents overlays `.pi/subagents.json` and discovers `.pi/agents/`. pi-mcp-adapter reads project `.mcp.json`/`.pi/mcp-adapter.json`/`.pi/mcp.json` behind Pi trust plus adapter approval. The `pi-package.json` receipt schema permits only `scope: "user"` (`src/cli/pi-package-receipt.ts:16,62-105`). Runtime preferences of sidebar/theme/subagents history and caches stay user-level.
- External skills: `npx skills add … --global` (`src/cli/skills.ts:38-156`). Without `--global`, skills 1.10.1 installs relative to cwd (`.claude/skills` for Claude; `.agents/skills` for OpenCode/Pi) and writes `skills-lock.json`. Owned skills ship inside each plugin package.
- Provider: thoth-mem v0.8.2 rejects `--scope`/`--project` (`../thoth-mem/src/cli.ts:413-437`). Its setup writes host activation plus `${XDG_CONFIG_HOME:-~/.config}/thoth-mem` config and receipts.
- Ledger: one user `thoth-agents/install-state.json` schema v1 `{schemaVersion,harnesses:{id:{version}}}` (`src/cli/install-ledger.ts:14-26,109-171`). `doctor`/`uninstall` are Codex-only (`src/cli/commands.ts:569-595`).

Resolution (user answers, 2026-12-08):

- Isolation means no Thoth-owned global configuration, activation, agent, skill, MCP entry or ledger write in project scope. Host- and package-owned caches and runtime preference stores are accepted.
- Project-scope thoth-mem setup is included. It is requested from the thoth-mem repository through Orca orchestration. thoth-mem follows its own SDD; this change states only the requirement.
- `--scope project` covers install, update, sync and status for Claude Code, OpenCode and Pi. `doctor`/`uninstall` stay Codex-only.
- Claude Code supports `project` only, not native `local`.

Progress (2026-12-08):

- Orca run `run_85f5e843c329`, dispatch `ctx_1fa6612667dd` (Pi worker in thoth-mem worktree `project-scope-setup`, based on origin/master). The worker may use in-process Pi subagents for its own SDD.
- thoth-mem design answers (root, within D-7):
  - CLI: `setup <claude|opencode|pi> --scope=project --project-root=<abs> [--plan] [--json]`. Codex + project → exit 2. Project JSON echoes `scope` and `projectRoot`. Receipts go in `<root>/.thoth-mem/`.
  - No project provider config; `--data-dir` is rejected in project scope. Runtime memory data stays in the provider's normal data dir (package-owned runtime store).
  - If the host already has a user-scope thoth-mem activation, project setup fails closed with a stable machine-readable `user-scope-active` outcome. S-8 treats that outcome as "provider satisfied by the existing global activation".
  - The status probe is project-scope `--plan --json`.
- S-1/S-2 (shared S-7 plumbing) accepted and committed as b62145ea. Root reran 7 focused test files (132 tests passed) and typecheck (pass). Project-scope status with no harness or `--all` skips Codex instead of failing, which root accepts: that is not a Codex-targeted operation. Per-harness `PROJECT_SCOPE_SUPPORT` guards live in `src/cli/install-scope.ts`.
- Execution ownership: S-3, S-4 and S-5 run in parallel. Each owns only its own harness-specific functions in `src/cli/install.ts` (no shared helpers). S-6 runs after them and owns `src/cli/skills.ts` plus the skill call sites.
- S-3, S-4 and S-5 accepted and committed together as a00f1385, because they interleave in shared files (install.ts, install-scope.ts, guard tests).
  - Root integration: removed the obsolete "lacks project support" guard test and Biome-formatted 8 files that had CRLF drift.
  - Root verification: src/cli + src/opencode + src/config + Pi runtime ran 84 files, 1779/1780 passing. The one failure is a `operations/pi.test.ts` timeout under load; rerun alone, it passes along with install/config-io/opencode (23 files, 372 tests). Typecheck is clean; check:ci has 0 errors.
  - Pi details: it uses `-l --approve` (one-invocation trust, nothing persisted). Read-only flows parse `.pi/settings.json` directly. The research MCP goes to `<root>/.mcp.json` (pi-mcp-adapter's documented project file). A declaration without a valid receipt skips runtime sync with a warning.
  - User decision: keep `<root>/.mcp.json` for the Pi research MCP. S-11 must document that other hosts, such as Claude Code, also read it.
  - S-9 TUI accepted as 0fccf0b0 (102 TUI tests passing). While Project is selected, the Models flow is labelled as editing user (global) configuration.
  - S-6 accepted as 4a26346b. Project scope runs `skills add` without `--global` and cwd=root, writing to `.claude/skills` (Claude) and `.agents/skills` (OpenCode/Pi; Pi discovers `.agents/skills` per Pi docs/skills.md:61). Root verification: src/cli ran 1478/1479, typecheck clean, check:ci 0 errors.
  - The one failure (`operations/pi.test.ts` "keeps install and update complete" timeout under full-suite load) is pre-existing: it reproduced on base 8fb75379 (1400/1401) in a disposable worktree, and passes alone.
  - Remaining R-1 gap until S-8b: the provider call is still the user-scope `thoth-mem setup`.
- S-11 docs accepted as ad9b59dc. The thoth-mem minimum version is a TODO until S-8b.
- S-10 isolation test accepted as 104bc7f6: 13 passing, 2 todo. It digests every file under sandboxed user roots seeded with global Thoth state across install/update/sync for the three hosts, plus runtime startup. A negative control (an injected global write) failed all 3 hosts as expected. No real global writes were found.
  - Findings:
    - (a) Pi native commands ran without cwd=projectRoot, so `-l` wrote into `process.cwd()` when `--project-root` differs. This is an S-5 defect; repair is dispatched.
    - (b) The provider call passes `cwd: process.cwd()` for Claude and Pi. Deferred to S-8b.
- thoth-mem (Orca task_8b6724f13296) is implemented and verified under its own SDD and archived (`.thoth/changes/archive/2026-12-08-project-scope-setup.md`).
  - Its Oracle verdicts: plan OKAY in round 4; final PASS in round 5 after the user chose "Continue" twice and "Amend S-7" (the project `--plan` probe guarantees no fs writes and no host commands, but not network isolation). The worker applied the S-7 amendment before the coordinator's answer arrived; the outcome matches the user's choice.
  - Contract: `setup <claude|opencode|pi> --scope=project --project-root=<abs> [--plan] [--json]`; JSON adds `host`, `scope` and `projectRoot` (realpath); `user-scope-active` exits 1 with zero mutation; the planned release is 0.9.0.
  - The user approved step 1 only (push + PR; follow-up dispatch ctx_1d6a60e1ffb0). Merge and release need separate approval.
  - S-8b was dispatched against this contract; its acceptance waits for the published version.
- S-8b integration committed as c54c3dec.
  - Commands: project scope runs `npx -y "thoth-mem@>=0.9.0" setup <host> --scope=project --project-root=<root> --json` with cwd=root (`--plan` for dry-run); user scope keeps `thoth-mem@>=0.7.0 setup <host> --json`.
  - Evidence is validated for host/scope/realpath root. `user-scope-active` counts as satisfied, matching thoth-mem `src/setup/scope.ts:161-169`, whose warning names the host id.
  - The docs TODO was replaced with >=0.9.0.
  - Root ran 4 files, 204 passed. Final acceptance waits on `npm view thoth-mem@0.9.0 version`.
- thoth-mem 0.9.0 released.
  - Release trail: PR #24 merged as 18c17685; version commit 56682f4d with tag v0.9.0; Release workflow run 48226567942 succeeded; npm provenance; thoth-plugins catalog pin at 009cb9d.
  - Root live check: `npm view thoth-mem@0.9.0 version` → 0.9.0. `setup codex --scope=project` → exit 2 with the global-only message. `setup opencode --scope=project --project-root=<tmp> --plan --json` → exit 1 `user-scope-active` with `host`/`scope`/`projectRoot` fields; this matches the S-8b parser, and the temp dir stayed empty.
  - S-8 (both rows) accepted.
- Pre-final root checks:
  - typecheck: 0 errors.
  - check:ci: 0 errors.
  - `pnpm run build`: ok.
  - src/cli + src/opencode + src/config + Pi runtime tests: 1881/1883. The two failures were load timeouts: the known pre-existing `operations/pi.test.ts` flake, plus a TUI Claude-routing test that passes alone (23/23) and passed in a rerun of src/cli (1515/1516, only the known flake).
- Final verification round 1 was FAIL (valid verdict, recordDigest match, task subtask_thoth-oracle_1796790395887_cdcc62df). R-2 and R-4 passed. Open outcomes:
  - F1 (R-1, S-4/S-7): project paths are joined lexically, so a `.opencode`/`.thoth-agents` (or other project dir) symlink or junction can redirect writes into global state. Repair: preflight physical containment of every project destination and reject global overlaps before mutation, with a linked-root test.
  - F2 (R-3, S-4): the OpenCode detector reads only the first existing project config, while native OpenCode merges `opencode.json` and `opencode.jsonc` plugin entries. Repair: follow the native union.
  - F3 (R-3, S-5): the Pi runtime does not check `ctx.isProjectTrusted()` before project sync or overlay migration. Repair: keep the project classification (no global fallback), but require native trust for project writes.
- Round-1 repairs are in 80837b90.
  - F1: a shared physical-containment preflight in `src/cli/install-scope.ts`, applied before every project apply. It rejects links that escape the root and roots that overlap the user ledger, the OpenCode config dir, the Pi agent dir, the Claude config dir or the XDG mcp dir. A junction isolation test covers it.
  - F2: OpenCode project scope is detected if either `opencode.json` or `opencode.jsonc` declares Thoth; an unparseable config suppresses global writes.
  - F3: declared Pi projects require `ctx.isProjectTrusted()` before project sync or overlay migration. The undeclared user path is unchanged (deliberate legacy).
  - Root checks: 82 files, 1830/1831 passing (only the known pre-existing flake); typecheck clean; check:ci 0 errors.
- Final verification round 2: FAIL (valid). F2 and F3 are closed. F1 stays open on Windows: the preflight resolves home from `HOME`, while the OpenCode writer uses `os.homedir()` (`USERPROFILE`). With them split, the real global OpenCode config dir is not protected. Repair: protect the exact roots the writers resolve, and add a split-HOME/USERPROFILE test.
- Round-2 F1 repair in 0d849290.
  - Protected dirs now come from the writers' own resolvers: `getConfigDir` with its XDG/default fallback, `resolvePiPaths` (Pi agent and MCP dirs), the new `getClaudeUserSettingsDir`, and the ledger and Pi receipt resolvers. Each is checked across the HOME, USERPROFILE and `os.homedir()` variants.
  - Split HOME/USERPROFILE regression tests (root equal to, inside or containing the global OpenCode dir) are rejected before any native command, with digests unchanged.
  - Root checks: 85 files, 1865/1866 passing (only the known flake); typecheck clean; check:ci 0 errors.
- Final verification round 3: FAIL (valid, recordDigest match, task subtask_thoth-oracle_1796836393428_f63b2e4f, record sha 0ec15cad…cdd86b). The split HOME/USERPROFILE repair passes, F2/F3 stay closed, and focused R-2 operation tests pass (109 + 123). F1 stays open (R-1/S-6): the containment preflight omits the shared user skills root (`~/.agents/skills`, read by OpenCode and Codex). If that root resolves into the project skills tree, a project skill install also changes global skill availability. Repair: add the skills resolver's user root to the physical overlap check, plus a junction regression that rejects before the skills CLI runs. This is the third consecutive FAIL on this gate, so the user decides the next step.
- User decision after round 3 (verbatim): "Si la carpeta de skills global es un enlace que apunte dentro del proyecto, se acepta que instalar skills en el proyecto también las vuelve disponibles globalmente, no es nuestra responsabilidad estar revisando enlaces, significaría que el usuario lo hizo manualmente y se respeta." R-1 is amended to exclude user-created links from user-scope roots into the project. No code repair; existing containment guards stay. A fresh Oracle round 4 judges the amended R-1.
- S-5 repair accepted as 91907051. `PiCommandExecutor` gained `options.cwd`. Project-scope Pi commands and the first-party native probe (isolated home and flags unchanged) now run from the project root. The isolation test asserts this with `--project-root` ≠ cwd. Root verification: 5 files, 256 passed / 1 todo (S-8b provider); typecheck clean.
  - Earlier note (superseded by S-6) — known R-1 gap until S-6/S-8: project install still runs the global `skills add` and provider calls.

## Specs

### Intent

Let an operator install, update, sync and inspect thoth-agents for Claude Code, OpenCode and Pi scoped to one project directory, with equivalent behavior across the three hosts and without Thoth-owned global writes, while Codex is declared and enforced as global-only.

### Non-goals

- Project-scope `doctor` or `uninstall`, or a native Claude `local` scope.
- Isolating host- or package-owned caches and runtime preference stores (Claude plugin cache, npm cache, Pi sidebar/theme preferences, subagent history, temp registries).
- Changing user-scope behavior, defaults or schema semantics beyond adding scope awareness.
- Implementing thoth-mem internals here; the thoth-mem repository owns its design and SDD.
- Version bumps or releases of thoth-agents.

### Acceptance

- S-1: `install`, `update`, `sync` and `status` accept `--scope=user|project` (default `user`) and optional `--project-root=<absolute path>` (default: resolved cwd) for `claude-code`, `opencode` and `pi`. User scope produces the same plans, writes and output as before this change.
- S-2: Any Codex operation with `--scope=project` fails before mutation with an explicit global-only message. CLI help and docs declare Codex global-only.
- S-3: Claude Code project install/update declares the marketplace and enables the plugin in `<root>/.claude/settings.json` through native `--scope project`. Status verifies that declaration and the plugin's matching `projectPath`. No Thoth write touches `~/.claude/settings.json`.
- S-4: OpenCode project install/update/sync/model-apply writes the plugin pin to `<root>/opencode.json(c)` and the lite config and profiles under `<root>/.opencode/`. Project scope never runs the global legacy skill migration. When the runtime is project-scoped (D-9), tool-override refresh and librarian migration never create, rewrite or migrate a global Thoth file, even when the global `thoth/tools.json` contains migratable legacy entries.
- S-5: Pi project install/update/sync installs every selected package with native `-l`. It writes settings, subagents, specialist agents and research MCP only to project-local paths, and skips global legacy migrations. When Thoth is project-scoped (D-5), runtime startup sync writes specialists to `<root>/.pi/agents`, and the startup librarian migration touches only project files. Neither writes to the global agent dir.
- S-6: Project-scope mandatory external skills install via `npx skills add` without `--global`, run in the project root. Verification checks the project destinations.
- S-7: Project-scope completion ledger and Pi package receipt live under `<root>/.thoth-agents/` and record `scope: "project"`. The user ledger and receipt stay untouched. Status reads the ledger of the requested scope.
- S-8: thoth-mem publishes project-scope setup for Claude Code, OpenCode and Pi (requested via Orca; its own SDD). Project-scope thoth-agents installs invoke that released contract at its minimum version (`--plan` only for dry-run) and report its evidence truthfully. User scope keeps the existing invocation.
- S-9: The Ink TUI lets the operator choose the scope for install/update/sync/status, defaults to user, and locks Codex to user scope.
- S-10: An isolation test proves that a project-scope install for each of the three hosts creates or modifies no Thoth-owned file under isolated user config/home roots. It runs against sandboxed HOME/XDG/host roots with mocked native commands.
- S-11: README, `docs/installation.md`, `docs/codex-install.md`, `docs/agent/cli-installation.md` and `docs/agent/harness-packaging.md` document scope usage, the isolation boundary, trust/approval prompts, `.thoth-agents/` and Codex global-only.

## Decisions

- D-1: Scope flag `--scope=user|project`, default `user`. The project root is `--project-root=<absolute>` or the resolved cwd. Claude-style naming; no `local`.
- D-2: Project bookkeeping lives in `<root>/.thoth-agents/` (`install-state.json` same schema v1 shape, plus `pi-package.json` with `scope: "project"`). One directory across hosts keeps the user ledger untouched.
- D-3: Isolation boundary as resolved in Log: no Thoth-owned global writes; host/package caches and runtime preferences accepted.
- D-4: Codex global-only is enforced in parser/command validation before any plan or mutation.
- D-5: The Pi runtime is project-scoped whenever `<cwd>/.pi/settings.json` declares the thoth-agents package, independent of completion. Then no global Thoth write happens (sync, migrations). Specialist sync into `<cwd>/.pi/agents` additionally requires a valid `<cwd>/.thoth-agents/pi-package.json` receipt with `scope: "project"` matching that declaration; a declaration without a matching receipt skips sync with a diagnostic. Without a project declaration it keeps current user behavior. CWD or module path alone is insufficient evidence. The completion ledger stays last-complete only.
- D-6: Pi project installs use `pi install -l` with the native trust flow (`--approve` for the CLI invocation). The research MCP goes to the project file pi-mcp-adapter documents as project config. Approval prompts are documented, not bypassed.
- D-7: thoth-mem requirement (sent via Orca, not prescribing implementation): `thoth-mem setup <claude|opencode|pi>` gains a project scope bound to an explicit absolute project root. It writes only project-local host activation and project-local provider config/receipts, with no global thoth-mem config write in project scope. It supports `--plan` and `--json` evidence that echoes the scope and root, and rejects project scope for Codex. thoth-mem chooses the flags and version; S-8 adapts to the published contract.
- D-9: The OpenCode runtime treats a session as project-scoped whenever the project `<directory>/opencode.json(c)` declares the thoth-agents plugin, independent of completion; the completion ledger stays last-complete only. In that case global Thoth files are read-only at runtime (overrides and profiles still overlay global then project), and migrations apply only to project files.
- D-10: Canonical requirements that name global/user paths are qualified by scope through exact-title MODIFIED deltas. Their user-scope behavior is preserved verbatim, and project scope uses the project-local equivalent.
- D-8: Mixed global+project activation is the host's merge behavior and is documented, not prevented. Pi prefers the project declaration; OpenCode and Claude merge.

## Risks

- R-1: A project-scope flow (install, update, sync, skills, ledger, MCP, provider or runtime startup) performs a Thoth-owned global write, breaking the isolation promise (S-3, S-4, S-5, S-6, S-7, S-8, S-10). Excluded: a user-scope root that the user linked into the project themselves (for example `~/.agents/skills` as a junction or symlink to the project skills tree). Global visibility through such a link is respected, not a Thoth-owned global write.
- R-2: Threading scope through shared install/operation/ledger code changes user-scope behavior or existing schemas (S-1, S-7).
- R-3: Pi or OpenCode runtime scope detection misfires. It writes global specialists, definitions or `tools.json` for a project install, or writes project files in an unrelated or untrusted directory (S-4, S-5).
- R-4: The thoth-mem project contract differs from what thoth-agents invokes, causing false success or skipped provider setup (S-8).

## Deltas

- `MODIFIED cli-installation` **Provider setup policy** — Published user-scope installers MUST invoke `npx -y thoth-mem@>=0.7.0 setup <opencode|codex|claude|pi> --json`, passing the package spec as one literal argument that no shell interprets as redirection, after thoth-agents-owned setup and mandatory external skills, adding `--plan` only for dry-run, and MUST NOT substitute `@latest`; user-scope provider setup is globally scoped by thoth-mem. Published project-scope installers for Claude Code, OpenCode and Pi MUST invoke the released thoth-mem project-scope setup contract at its minimum version for the same project root. An explicit Pi `--local-package-root` install MUST omit provider setup, record only thoth-agents completion, and direct the operator to install thoth-mem separately from its own local checkout.
  - GIVEN any supported harness using its published install source; WHEN its installation reaches provider setup; THEN user scope runs `npx -y thoth-mem@>=0.7.0 setup <harness> --json` and project scope runs the released thoth-mem project-scope setup for the same root, each with `--plan` only for dry-run, after thoth-agents-owned setup and required skills .
- `ADDED cli-installation` **Project-scoped installation** — `install`, `update`, `sync` and `status` for Claude Code, OpenCode and Pi MUST accept `--scope=project` with an absolute project root (default cwd). They MUST write activation, configuration, specialists, external skills, research MCP, the ledger and receipts only under that root, with no Thoth-owned global write. Host- and package-owned caches and runtime preference stores are outside this guarantee.
  - GIVEN isolated user config roots and a project directory; WHEN `thoth-agents install --agent=<claude-code|opencode|pi> --scope=project` is applied; THEN Thoth-owned state appears only under the project root and no Thoth-owned file under the user roots is created or modified .
- `ADDED cli-installation` **Codex is global-only** — Codex operations MUST reject `--scope=project` before any plan or mutation with an explicit message that Codex supports only user (global) scope.
  - GIVEN any Codex operation; WHEN `--scope=project` is supplied; THEN the CLI exits non-zero with the global-only message and performs no mutation .
- `ADDED external-required-skills` **Project-scoped external skills** — Project-scope installs MUST install the four mandatory external skills with `npx skills add` without `--global` in the project root and MUST verify the project destinations.
  - GIVEN a project-scope install for Claude Code, OpenCode or Pi; WHEN mandatory skills are installed; THEN `npx skills add` runs in the project root without `--global` and verification checks the project skill destinations .
- `MODIFIED cli-installation` **Activate the applied agents profile** — Applying any valid OpenCode model configuration plan MUST materialize a complete `agents` profile in the install scope's profiles file containing the changed assignment plus every unchanged effective role assignment, and MUST make it that scope's active profile. User scope uses the global profiles file and global active profile. Project scope uses `<root>/.opencode/thoth/profiles.json` and the project pin, and leaves the global profiles file unchanged.
  - GIVEN the global active profile is `openai`; WHEN the user applies one edited role in user scope, or in project scope for `<root>`; THEN the profiles file of that scope activates `agents` and its `agents` profile contains the change plus every unchanged effective role, and a project-scope apply leaves the global profiles file byte-identical .
- `MODIFIED cli-installation` **Provide a bounded hybrid research stack** — Complete Pi setup MUST install and verify pinned pi-web-access and pi-mcp-adapter. Web research MUST remain a native extension. The managed grep entry, written to the global MCP config in user scope or to the pi-mcp-adapter project config under the project root in project scope, MUST retain https://mcp.grep.app, legacy protocol, lazy lifecycle, and proxy-only tools. The managed context7 entry, written to the same scope's config, MUST use https://mcp.context7.com/mcp, auto protocol, lazy lifecycle, proxy-only tools and an optional `CONTEXT7_API_KEY` header read from the environment. Unrelated MCP configuration and operator credentials MUST remain untouched, and project scope MUST NOT modify the global MCP config. Status MUST distinguish Context7, web access, and grep evidence independently, MUST NOT require EXA_API_KEY merely for web package availability, and MUST NOT infer live provider success from package or entry presence.
  - GIVEN a global MCP config with an unrelated server; WHEN complete Pi setup runs in user scope or in project scope; THEN context7 and grep entries are written to that scope's config, the unrelated server is unchanged, a project-scope run leaves the global MCP config byte-identical, and no Context7 extension package is requested .
- `MODIFIED external-required-skills` **Install through the skills CLI** — For Pi, the installer MUST invoke the canonical `skills` CLI with the concrete `pi` selector, explicit skill name, noninteractive confirmation and copied materialization. User scope MUST use global scope into Pi's native global skill root. Project scope MUST omit `--global` and run in the project root. Failure, or a detected `PI_CODING_AGENT_DIR` destination mismatch in user scope, MUST fail or return an explicit manual action rather than claim discovery.
  - GIVEN a user-scope Pi install whose `PI_CODING_AGENT_DIR` differs from the skills CLI destination, or a project-scope Pi install; WHEN the external skills are installed; THEN the user-scope install fails or returns an explicit manual action without claiming discovery, and the project-scope install runs without `--global` in the project root and verifies the project destination .
- `MODIFIED external-required-skills` **Preserve harness-native discovery** — Pi MUST discover the five thoth-owned workflow skills directly from the installed `thoth-agents` package manifest. Pi MUST discover exactly four package-owned specialist definitions (explorer, oracle, designer, worker) from the install scope's agent directory: Pi's global agent directory in user scope, `<root>/.pi/agents` in project scope. Exception: a thoth-owned librarian whose retirement is deferred by a noncanonical global Explorer shadow stays discoverable until it is retired, after which exactly four remain. Setup MUST remove only provably attributable legacy copied skill duplicates and a thoth-owned retired librarian definition. That removal is deferred with a diagnostic while a noncanonical global Explorer shadows the owned one, until its tools are merged into Explorer. Setup MUST install the four external skills from their canonical repositories, and MUST remain independent of CLI/network access during SDD execution. The extension MUST inject exactly one adaptive-root contract without a duplicate `APPEND_SYSTEM.md` block. Unowned canonical conflicts MUST be preserved and reported. A successful user-scope update MUST remove the attributable legacy root block and duplicate owned-skill copies while leaving unrelated operator content unchanged; project scope MUST NOT modify global legacy content. Diagnosis MUST report each layer independently without inferring the last-complete ledger, and MUST return a bounded repair or manual action without falling through to another harness. The packed package MUST contain only thoth-owned extension, agent, prompt, skill and diagnostic assets referencing external runtimes by pinned source. Pi discovery rules MUST NOT change OpenCode, Codex and Claude Code flows.
  - GIVEN a complete Pi setup from the prior release with a thoth-owned unedited `thoth-librarian.md` and no unowned canonical conflict or Explorer shadow; WHEN a user-scope Update succeeds, or a project-scope install completes in `<root>`; THEN exactly four package-owned specialist definitions are discoverable from that scope's agent directory, the user-scope update retires the owned librarian after merging its tools into Explorer, and the project-scope install leaves global definitions unchanged .
- `MODIFIED multi-harness-agent-pack` **Keep role permissions explicit** — The Pi extension and specialist definitions MUST apply the strongest native root and child tool controls available while stating that extension execution, root injection, resource materialization, process credentials, filesystem, and network access remain within the invoking user's privileges and are not an OS sandbox. Child tool registration filtered by `tools`, `disallowed_tools`, configuration and native `subagent_*` exclusions MAY be reported as runtime-verified registry filtering; all other role restrictions MUST be reported as instruction-level rather than unverified enforcement. @thoth-agents/pi-subagents configuration at the install scope (global `subagents.json` in user scope, `<root>/.pi/subagents.json` in project scope) MUST request lean child resources and disabled continuation, preserving unrelated keys. Project overrides can supersede global lean, and full child resources are unsupported. Root-only lifecycle injection and synchronization MUST remain absent from lean children, while normal root injection remains singular and package skills remain manifest-discovered. Unowned specialist conflicts MUST be preserved/reported. Packed contents MUST remain thoth-owned without external implementations or provider assets, and non-Pi behavior MUST remain unchanged. Obsolete pi-subagents definition and builtin-disablement settings MUST NOT be presented as active @thoth-agents/pi-subagents controls.
  - GIVEN supported @thoth-agents/pi-subagents configuration and an Oracle definition denying `ask_orchestrator`; WHEN definitions and guidance are generated for user or project scope; THEN the denial is described as registry filtering, behavioral role limits as instruction-level, lean settings land in that scope's `subagents.json`, and no unsupported control is claimed as enforced .
- `MODIFIED multi-harness-agent-pack` **Publish a native Pi package with runtime-autonomous assets** — The published thoth-agents npm artifact MUST identify as a Pi package, MUST declare exactly one compiled native extension and the five packaged thoth-owned workflow skills through supported Pi manifest fields, MUST ship the four canonical specialist resources, and MUST remain usable from its installed package root without invoking the thoth-agents CLI or network during ordinary Pi runtime. Exactly four attributable specialists MUST be discoverable for @thoth-agents/pi-subagents in the install scope (globally in user scope, under `<root>/.pi/agents` in project scope), and the packed-package verifier MUST expect exactly those four. Unowned canonical conflicts MUST be preserved/reported. Root injection MUST remain singular without persistent duplicate APPEND_SYSTEM.md, and manifest skills MUST not acquire global copies. Installation MUST verify the exact first-party package before downstream work, preserve zero-mutation preview, block unowned replacement and all downstream work on first-party failure, and restore/verify receipt-bound prior source and path on failed replacement. Explicit normalized local-package-root installation MUST match executing identity/version, verify Pi canonical source and resolved path, complete downstream packages/skills/ledger, omit provider setup and print separate local provider-install guidance.
  - GIVEN a built package; WHEN Pi assets are verified with the packed-package verifier and installed in user or project scope; THEN exactly four canonical specialists ship and become discoverable in that scope's agent directory without global copies of manifest skills .
- `MODIFIED multi-harness-agent-pack` **Preserve native plugin-manager ownership** — Pi installation MUST install and verify the exact executing thoth-agents package through pi install, with native `-l` in project scope, before installing the selected compatible separately packaged `@thoth-agents/pi-subagents` and research packages in the same scope. It MUST treat one schema-validated thoth-agents Pi-package receipt for the install scope (user receipt for user scope, `<root>/.thoth-agents/pi-package.json` for project scope) as the sole authority for replacing or removing an existing first-party source in that scope. It MUST reject an unowned, ambiguous or receipt-inconsistent first-party source before mutation, and in user scope also a project-local one. It MUST use external packages' public native surfaces without vendoring, patching, copying their internals, or reimplementing execution, concurrency, task/history, research, or provider lifecycle in the root package. The adopted runtime source is maintained separately under pi-packages and MUST remain outside the root packed artifact. Configured incompatible incumbents pi-subagents or pi-subagents-j0k3r MUST block before mutation with manual native recovery, never automatic removal. Dry-run MUST mutate nothing; first-party verification failure MUST block downstream steps; replacement failure MUST restore and verify the prior receipt-bound source and report compensation failure. Packed contents MUST remain thoth-owned root assets and external package references, and non-Pi installation/runtime behavior MUST remain unchanged except for the shared scope option. Explicit local runtime roots MUST be validated and installed through native package management without requiring npm publication or silently falling back to npm.
  - GIVEN the adopted runtime is available in the checkout; WHEN local Pi setup is planned and applied in user or project scope; THEN it installs and verifies that runtime by local path in that scope without resolving an unpublished npm package, and a project-scope run records its receipt under `<root>/.thoth-agents/` .
- `MODIFIED multi-harness-agent-pack` **Use OpenAI as the only OpenCode built-in profile** — Generated OpenCode model configuration MUST contain only the `openai` built-in profile for the five-role roster (orchestrator, explorer, oracle, designer, worker) in the install scope's profiles file: the global profiles file in user scope, `<root>/.opencode/thoth/profiles.json` in project scope. It MUST NOT generate Kimi, Copilot, ZAI/GLM, or mixed-provider mappings, and MUST NOT write `preset` or `presets` keys.
  - GIVEN a fresh OpenCode install in user or project scope; WHEN thoth-agents writes model configuration; THEN that scope's profiles file contains the `openai` profile for the five roles and no `librarian` entry, and that scope's thoth-agents.json contains no `preset` or `presets` key .
- `MODIFIED multi-harness-agent-pack` **Migrate retired librarian tool customizations** — Configuration, profiles and tool overrides that still name `librarian` MUST NOT fail installation, loading or rendering. Librarian allowed tools MUST be merged into Explorer once and additively in Pi and OpenCode. In Pi, the sources are every global definition `tools` entry absent from Explorer (shipped or custom, from a thoth-owned live file, edited or not, or retirement backup), recorded by source digest in the Explorer definition in the same write, and, at Pi startup, the startup project's `.pi/subagents.json` `tools.add`. In OpenCode, the sources are global and current project `tools.json` `allow` rules, placed before Explorer's own rules. When the runtime is project-scoped, both harnesses MUST migrate only project files and MUST leave global definitions and the global `tools.json` unchanged. Grants that Explorer's own restrictions deny MUST NOT be migrated or reported as effective; librarian restrictions MUST NOT be migrated; the retired overlay and `tools.json` entries MUST be removed in the same write that migrates them; every migration MUST warn with the file, added tools, blocked grants and unmigrated restrictions; a recorded migration MUST NOT reapply; malformed or unowned files MUST be left untouched with a diagnostic; other librarian fields such as models MUST be ignored with a warning stating that librarian was merged into explorer.
  - GIVEN a project-scoped OpenCode or Pi runtime whose global `tools.json` or global definitions contain migratable librarian grants; WHEN the runtime starts and refreshes; THEN only project files are migrated and the global files remain byte-identical, while a user-scope runtime keeps migrating global and project files as before .
- `MODIFIED pi-ecosystem` **Codemode default activation** — The Pi installer enables codemode with mode `on` in the install scope's settings (global settings in user scope, `<root>/.pi/settings.json` in project scope) unless the user already configured codemode in that scope.
  - GIVEN settings of the install scope without codemode configuration; WHEN thoth-agents installs for Pi in user or project scope; THEN that scope's `defaultTools` selects codemode (`+codemode` additively, or plain `codemode` in an empty or replacement list) and `codemode.mode` is `on`, existing user codemode choices and unrelated settings are preserved, and a project-scope install leaves global settings unchanged .

## Plan

Approach: add one scope model (`user | project` plus absolute root) in the CLI core. Thread it through parser, commands, install/update/sync/status and operation contexts, and make path resolvers scope-aware. Harness units then implement native project behavior behind their own modules. The provider unit waits for the published thoth-mem contract. An isolation test (sandboxed HOME/XDG/host roots, mocked native executors) is the shared verification seam for R-1. Existing user-scope tests are the regression seam for R-2. Each behavior unit is test-first (`tdd`), then behavior-preserving `simplify`.

Ordering: S-8a (Orca request) starts at authorization in parallel. S-1 foundation precedes S-3/S-4/S-5/S-6. S-3, S-4 and S-5 run in parallel; each owns its harness modules and returns if it needs shared-file edits. S-7 is part of the foundation. S-8b waits on S-8a's release. S-9 and S-11 follow the harness units. S-10 closes after S-3 through S-8b.

- [x] S-8: Send the thoth-mem project-scope requirement through Orca orchestration and track it to a published release
  - Outcome: thoth-mem publishes a release with project-scope setup for claude/opencode/pi, plus its exact CLI/JSON contract and version
  - Known entrypoints: C:\DEV\Proyectos\Webstorm\thoth-mem (its own SDD); requirement D-7
  - SKILLS: orchestration C:\Users\EremesNG\.pi\agent\skills\orchestration\SKILL.md
  - Inputs: D-7 requirement; Log provider evidence
  - Dependencies: none
  - Output: released version and contract summary (flags, JSON fields, scope echo, Codex rejection)
  - Owner: root dispatches an Orca worker in the thoth-mem repo; thoth-mem's own workflow owns the work
  - Writes: none in this repository
  - Interface boundaries: thoth-mem CLI `setup` contract only
  - Focused check and PASS evidence: published version resolvable via `npm view thoth-mem@<version> version`; contract documented in its release
  - Return milestone: thoth-mem release published or a blocking design question returned
  - Stop / reassessment: thoth-mem cannot provide project scope for a host → return to the user
  - Commit: n/a (external repository)
- [x] S-1: Scope model, CLI flags, scope-aware path resolution and project ledger/receipt foundation
  - Outcome: `--scope`/`--project-root` parsed and validated; scope threaded into install/update/sync/status contexts for all harnesses; Codex project scope rejected; project ledger in `<root>/.thoth-agents/install-state.json`; Pi receipt schema accepts `scope: "project"` at the project path; user scope unchanged
  - Known entrypoints: src/cli/parser.ts, src/cli/commands.ts, src/cli/install.ts, src/cli/operations/types.ts, src/cli/install-ledger.ts, src/cli/install-completion.ts, src/cli/pi-package-receipt.ts, src/cli/tui/operations.ts (context only)
  - SKILLS: tdd C:\Users\EremesNG\.pi\agent\skills\tdd\SKILL.md; simplify C:\Users\EremesNG\.pi\agent\skills\simplify\SKILL.md; vitest C:\DEV\Proyectos\Webstorm\thoth-agents\.agents\skills\vitest\SKILL.md
  - Inputs: D-1, D-2, D-4; Log exploration anchors
  - Dependencies: none
  - Output: shared scope type and resolvers; parser/commands validation; scoped ledger/receipt; tests
  - Owner: thoth-worker
  - Writes: the entrypoints above plus their tests and a new shared scope module under src/cli/
  - Interface boundaries: harness modules receive `{ scope, projectRoot }` via context; harness-specific path changes are out of scope
  - Focused check and PASS evidence: focused vitest on parser/commands/ledger/receipt/install tests passes; existing user-scope tests unchanged and green; `pnpm run typecheck` passes
  - Return milestone: foundation merged locally with tests green
  - Stop / reassessment: a harness needs a context shape the foundation cannot express
  - Commit: b62145ea
- [x] S-2: Codex global-only enforcement and messaging
  - Outcome: every Codex operation rejects `--scope=project` before mutation with the global-only message; help text states it
  - Known entrypoints: src/cli/parser.ts, src/cli/commands.ts, src/cli/codex-lifecycle.ts
  - SKILLS: tdd C:\Users\EremesNG\.pi\agent\skills\tdd\SKILL.md; vitest C:\DEV\Proyectos\Webstorm\thoth-agents\.agents\skills\vitest\SKILL.md
  - Inputs: D-4
  - Dependencies: none (delivered inside the S-1 unit to keep one parser writer)
  - Output: validation and tests
  - Owner: thoth-worker (same S-1 session)
  - Writes: as S-1
  - Interface boundaries: Codex lifecycle commands
  - Focused check and PASS evidence: tests assert non-zero exit, message, and no executor calls for install/update/sync/status/doctor/uninstall with `--scope=project --agent=codex`
  - Return milestone: with S-1
  - Stop / reassessment: none expected
  - Commit: b62145ea
- [x] S-3: Claude Code project scope
  - Outcome: project install/update uses native `--scope project`. Inspection verifies the marketplace declaration in `<root>/.claude/settings.json` and the plugin `projectPath`. An already-fetched marketplace is still declared in project scope. Status reports per scope.
  - Known entrypoints: src/cli/claude-code-install.ts, src/cli/claude-code-paths.ts, src/cli/operations/claude-code.ts
  - SKILLS: tdd C:\Users\EremesNG\.pi\agent\skills\tdd\SKILL.md; simplify C:\Users\EremesNG\.pi\agent\skills\simplify\SKILL.md; vitest C:\DEV\Proyectos\Webstorm\thoth-agents\.agents\skills\vitest\SKILL.md
  - Inputs: accepted S-1 interface; Log Claude evidence
  - Dependencies: S-1
  - Output: scoped Claude plan/apply/status and tests
  - Owner: thoth-worker
  - Writes: the entrypoints above and their tests
  - Interface boundaries: S-1 context; native `claude plugin` CLI
  - Focused check and PASS evidence: vitest asserts project commands carry `--scope project` with cwd=root and that no write targets the user settings path; user-scope tests unchanged
  - Return milestone: tests green
  - Stop / reassessment: needs shared-file edits outside owned writes
  - Commit: a00f1385
- [x] S-4: OpenCode project scope
  - Outcome: project paths for `opencode.json(c)`, `.opencode/thoth-agents.json(c)` and `.opencode/thoth/profiles.json` across install/update/sync/model-apply/status. Legacy global skill migration is skipped in project scope. Runtime tool store creates/rewrites no global file without a global legacy entry.
  - Known entrypoints: src/cli/paths.ts, src/cli/config-io.ts, src/cli/operations/opencode.ts, src/cli/owned-skills.ts, src/opencode/context.ts, src/opencode/tool-overrides/store.ts
  - SKILLS: tdd C:\Users\EremesNG\.pi\agent\skills\tdd\SKILL.md; simplify C:\Users\EremesNG\.pi\agent\skills\simplify\SKILL.md; vitest C:\DEV\Proyectos\Webstorm\thoth-agents\.agents\skills\vitest\SKILL.md
  - Inputs: accepted S-1 interface; Log OpenCode evidence
  - Dependencies: S-1
  - Output: scoped OpenCode flows and tests
  - Owner: thoth-worker
  - Writes: the entrypoints above and their tests
  - Interface boundaries: S-1 context; runtime loader already overlays project config
  - Focused check and PASS evidence: vitest asserts project writes land under root and none under the sandboxed global config dir. Runtime tests seed a global `thoth/tools.json` with migratable librarian entries plus a project plugin declaration, in two cases (with and without a completion ledger), run startup and refresh, and assert the global file stays byte-identical while project migration still applies. User-scope tests unchanged.
  - Return milestone: tests green
  - Stop / reassessment: needs shared-file edits outside owned writes
  - Commit: a00f1385
- [x] S-5: Pi project scope (installer and runtime)
  - Outcome: `pi install -l` for all selected packages with the native trust flow. `.pi/settings.json`, `.pi/subagents.json`, `.pi/agents/` and the adapter-documented project MCP file. Global legacy migrations skipped in project scope. Runtime `session_start` syncs to `<cwd>/.pi/agents` per D-5 and never globally when project-scoped. Project receipt verification works.
  - Known entrypoints: src/cli/pi-install.ts, src/cli/pi-paths.ts, src/cli/pi-resources.ts, src/cli/pi-migration.ts, src/cli/operations/pi.ts, src/cli/pi-native-probe.ts, src/pi.ts, src/cli/pi-retired-tools.ts
  - SKILLS: tdd C:\Users\EremesNG\.pi\agent\skills\tdd\SKILL.md; simplify C:\Users\EremesNG\.pi\agent\skills\simplify\SKILL.md; vitest C:\DEV\Proyectos\Webstorm\thoth-agents\.agents\skills\vitest\SKILL.md
  - Inputs: accepted S-1 interface; D-5, D-6; Log Pi evidence
  - Dependencies: S-1
  - Output: scoped Pi flows, runtime detection and tests
  - Owner: thoth-worker
  - Writes: the entrypoints above and their tests
  - Interface boundaries: S-1 context and receipt schema; Pi native CLI; pi-subagents/pi-mcp-adapter project lookups (read-only)
  - Focused check and PASS evidence: vitest asserts `-l` commands, project-only writes (settings, subagents, agents, MCP, codemode) and skipped migrations. Runtime tests prove: project declaration + matching receipt → project sync; declaration without receipt (partial install) → no sync, diagnostic, no global write; no declaration → existing user behavior; with migratable global librarian definitions, a project-declared startup (with and without receipt) leaves the global agent dir byte-identical.
  - Return milestone: tests green
  - Stop / reassessment: Pi trust flow cannot run noninteractively without bypassing approval; needs shared-file edits
  - Commit: a00f1385, repair 91907051
- [x] S-6: Project-scope mandatory external skills
  - Outcome: project scope runs `npx skills add` without `--global` in the root for each host (Pi keeps `--copy`) and verifies project destinations
  - Known entrypoints: src/cli/skills.ts
  - SKILLS: tdd C:\Users\EremesNG\.pi\agent\skills\tdd\SKILL.md; vitest C:\DEV\Proyectos\Webstorm\thoth-agents\.agents\skills\vitest\SKILL.md
  - Inputs: accepted S-1 interface; Log skills evidence
  - Dependencies: S-1
  - Output: scoped skill install/verify and tests
  - Owner: thoth-worker
  - Writes: src/cli/skills.ts and its tests
  - Interface boundaries: callers in install/operations pass scope
  - Focused check and PASS evidence: vitest asserts args lack `--global`, cwd=root, and verification paths are project-local for claude-code/opencode/pi; user scope unchanged
  - Return milestone: tests green
  - Stop / reassessment: upstream skills CLI project destination for Pi unclear
  - Commit: 4a26346b
- [x] S-7: Project ledger/receipt status readback
  - Outcome: status for each of the three hosts reads the requested scope's ledger/receipt and reports scope and root
  - Known entrypoints: src/cli/install-ledger.ts, src/cli/commands.ts, src/cli/operations/*.ts status paths
  - SKILLS: tdd C:\Users\EremesNG\.pi\agent\skills\tdd\SKILL.md; vitest C:\DEV\Proyectos\Webstorm\thoth-agents\.agents\skills\vitest\SKILL.md
  - Inputs: S-1 ledger
  - Dependencies: S-1 (delivered inside the S-1 session for shared files; harness status details inside S-3/S-4/S-5)
  - Output: scoped status and tests
  - Owner: thoth-worker
  - Writes: as S-1 and harness units
  - Interface boundaries: ledger schema v1 shape unchanged
  - Focused check and PASS evidence: status tests per scope pass; user ledger file byte-identical after a project-scope install
  - Return milestone: with S-1 and harness units
  - Stop / reassessment: none expected
  - Commit: b62145ea (harness status in a00f1385)
- [x] S-8: Integrate the released thoth-mem project-scope contract
  - Outcome: project-scope installs for the three hosts invoke the released contract (minimum version, root, `--plan` for dry-run), parse and validate its evidence including scope/root, and report truthfully; user scope unchanged
  - Known entrypoints: src/cli/thoth-mem-install.ts, src/cli/install-completion.ts, src/cli/operations/*.ts provider plan items
  - SKILLS: tdd C:\Users\EremesNG\.pi\agent\skills\tdd\SKILL.md; vitest C:\DEV\Proyectos\Webstorm\thoth-agents\.agents\skills\vitest\SKILL.md
  - Inputs: accepted thoth-mem release contract from the Orca S-8 unit
  - Dependencies: S-8 (Orca release), S-1, and accepted S-3, S-4 and S-5 (the harness workers own the same operation modules; integration starts only after they are accepted)
  - Output: scoped provider invocation/parsing and tests
  - Owner: thoth-worker
  - Writes: the entrypoints above and their tests
  - Interface boundaries: thoth-mem CLI JSON evidence
  - Focused check and PASS evidence: vitest asserts project command/args/version and rejects evidence with mismatched scope/root; user-scope command unchanged
  - Return milestone: tests green
  - Stop / reassessment: released contract differs from D-7 in a way that weakens isolation
  - Commit: c54c3dec
- [x] S-9: TUI scope selection
  - Outcome: Ink TUI offers user/project scope for install/update/sync/status with user default; Codex locked to user with an explanation
  - Known entrypoints: src/cli/tui/ (operations.ts and related screens)
  - SKILLS: tdd C:\Users\EremesNG\.pi\agent\skills\tdd\SKILL.md; vitest C:\DEV\Proyectos\Webstorm\thoth-agents\.agents\skills\vitest\SKILL.md
  - Inputs: accepted S-1 context interface
  - Dependencies: S-1, S-3, S-4, S-5
  - Output: TUI scope step and tests
  - Owner: thoth-designer
  - Writes: src/cli/tui/** and their tests
  - Interface boundaries: operation contexts from S-1
  - Focused check and PASS evidence: TUI tests render the scope choice, pass project scope into contexts, and keep Codex locked
  - Return milestone: tests green
  - Stop / reassessment: needs non-TUI changes
  - Commit: 0fccf0b0
- [x] S-10: Cross-host isolation test
  - Outcome: one integration-style test per host runs project-scope install/update/sync with sandboxed HOME/XDG/host config roots and mocked native executors, then asserts no Thoth-owned file is created or modified under the user roots and that expected project files exist
  - Known entrypoints: src/cli/install.ts tests area (new test file)
  - SKILLS: vitest C:\DEV\Proyectos\Webstorm\thoth-agents\.agents\skills\vitest\SKILL.md
  - Inputs: S-1 through S-8 outputs
  - Dependencies: S-3, S-4, S-5, S-6, S-7, S-8 integration
  - Output: isolation test file
  - Owner: thoth-worker
  - Writes: new test file under src/cli/
  - Interface boundaries: none
  - Focused check and PASS evidence: new isolation tests pass; they fail when a global write is injected (demonstrated once during development)
  - Return milestone: tests green
  - Stop / reassessment: a host flow cannot be sandboxed without a production change
  - Commit: 104bc7f6
- [x] S-11: Documentation
  - Outcome: README and routed docs describe `--scope`, `--project-root`, the isolation boundary, `.thoth-agents/`, trust/approval prompts, host merge behavior and Codex global-only
  - Known entrypoints: README.md, docs/installation.md, docs/codex-install.md, docs/agent/cli-installation.md, docs/agent/harness-packaging.md
  - SKILLS: none
  - Inputs: accepted outputs of S-1 through S-9
  - Dependencies: S-1 through S-9
  - Output: updated docs
  - Owner: thoth-worker
  - Writes: the listed docs
  - Interface boundaries: none
  - Focused check and PASS evidence: `pnpm run check:ci` passes; docs cite actual flags verified against parser tests
  - Return milestone: docs updated
  - Stop / reassessment: none expected
  - Commit: ad9b59dc (thoth-mem min version TODO pending S-8)

## Authorization

Accepted values: Plan review: `OKAY | SKIPPED`; Plan review selection:
`EXPLICIT_REVIEW | EXPLICIT_SKIP | DEFAULT_REVIEW_AFTER_3`; Implementation:
`AUTHORIZED`. Put notes on separate lines below the fields, never on field lines.

**Plan review**: OKAY
**Plan review selection**: EXPLICIT_REVIEW

Plan review: Oracle task subtask_thoth-oracle_1796780365489_a5c4b5ee. Round 1 REJECT (3 findings, repaired). Round 2 envelope invalid (ENVELOPE_FORMAT, not counted); its D-9 finding was repaired anyway. Round 3 OKAY with a valid verdict.
**Implementation**: AUTHORIZED

Implementation authorized by the user on 2026-12-08 ("Implementar (Recomendado)"), including the Orca request to thoth-mem.

## Verification

Accepted values: Reviewer: `oracle`; Independent from implementer: `Yes`;
Verdict: `PASS`; Reviewed record SHA-256: 64 lowercase hex characters hashing
exact UTF-8 bytes before the case-sensitive `## Authorization` heading. Use
exactly one SHA field line; put notes on separate lines below the fields.

**Reviewer**: oracle
**Independent from implementer**: Yes
**Verdict**: PASS
**Reviewed record SHA-256**: dd43835ffe13f95684d7aadfa4475ba27ab97a5dae140d899f61c716ffefea6e

Final verification history:
- Round 1 FAIL (F1, F2, F3), task subtask_thoth-oracle_1796790395887_cdcc62df.
- Round 2 FAIL (F1, split HOME/USERPROFILE).
- Round 3 FAIL (F1, user skills root alias), task subtask_thoth-oracle_1796836393428_f63b2e4f. The user then amended R-1.
- Round 4 PASS, task subtask_thoth-oracle_1796836996698_2746b57c, with a validated thoth-gate-verdict (recordDigest match).

**Oracle envelope**:

```thoth-result
{
  "schemaVersion": 1,
  "role": "oracle",
  "status": "complete",
  "conclusion": "PASS. Amended R-1 explicitly excludes the user-created global-to-project skills link that caused the sole round-3 failure. No other round-3 evidence violates the amended requirement.",
  "evidence": [
    {
      "id": "E1",
      "kind": "record",
      "locator": ".thoth/changes/project-scope-install.md:91-92,139",
      "claim": "The recorded user decision and amended R-1 expressly allow global visibility through a user-created ~/.agents/skills link into the project.",
      "basis": "observed",
      "uncertainty": ""
    },
    {
      "id": "E2",
      "kind": "source",
      "locator": "src/cli/skills.ts:109-119,166-188; src/cli/install-scope.ts:173-199,251-289",
      "claim": "Project skills still install from the project root without --global. The omitted global alias is distinct from a project destination resolving outside the project, which the containment check still rejects.",
      "basis": "observed",
      "uncertainty": "Static inspection; native installation was not rerun."
    },
    {
      "id": "E3",
      "kind": "git",
      "locator": "1cad586c..cc70b264",
      "claim": "Only the record's Log and R-1 changed; there is no implementation repair diff to introduce a regression.",
      "basis": "observed",
      "uncertainty": ""
    },
    {
      "id": "E4",
      "kind": "command",
      "locator": "skills/thoth-sdd/scripts/validate.mjs --through verify",
      "claim": "Record validation exited 0, and the raw-byte prefix digest matched the bundled digest function.",
      "basis": "observed",
      "uncertainty": ""
    }
  ],
  "verification": [
    {
      "check": "Round-3 finding and repair regressions",
      "method": "Compare the finding with the amended R-1, the project skill write path, and the Git diff.",
      "outcome": "pass",
      "evidenceIds": ["E1", "E2", "E3"],
      "reason": "The finding is closed by the explicit exception, not by a code fix. No other round-3 evidence fails under that exception."
    },
    {
      "check": "Record validation and binding",
      "method": "Run the verify-stage validator and independently hash the exact bytes before the Authorization heading.",
      "outcome": "pass",
      "evidenceIds": ["E4"],
      "reason": "Validator exited 0 and both digest calculations agreed."
    },
    {
      "check": "Isolation and operation test rerun",
      "method": "Reuse the supplied round-3 evidence.",
      "outcome": "not-run",
      "evidenceIds": ["E3"],
      "reason": "The implementation and test inputs did not change."
    }
  ],
  "risks": [],
  "openQuestions": [],
  "nextAction": "root",
  "review": {
    "kind": "final-verification",
    "verdict": "PASS",
    "reviewedRecord": ".thoth/changes/project-scope-install.md",
    "reviewedRecordSha256": "dd43835ffe13f95684d7aadfa4475ba27ab97a5dae140d899f61c716ffefea6e"
  }
}
```

After PASS, root pastes the Oracle's unchanged final-verification envelope here.

- S-1: PASS | parser/install-scope/operation vitest | scope flags and --project-root for the three hosts; user-scope plans unchanged; R-2 operation tests 123/123 in round 3 (a00f1385, b62145ea)
- S-2: PASS | Codex operation and parser tests | `--scope=project` rejected before mutation with the global-only message; help and docs updated (a00f1385, ad9b59dc)
- S-3: PASS | operations/claude-code tests + isolation test | native `--scope project` writes <root>/.claude/settings.json; status checks projectPath; ~/.claude untouched (a00f1385, 104bc7f6)
- S-4: PASS | operations/opencode + opencode-project-scope tests | project pin/config/profiles; json+jsonc union detection; no global migration (a00f1385, 80837b90); Oracle R-3 PASS
- S-5: PASS | operations/pi + Pi runtime tests | `-l` installs run from the project root; runtime sync to <root>/.pi/agents only with a matching receipt and isProjectTrusted (91907051, 80837b90); Oracle R-3 PASS
- S-6: PASS | skills tests + isolation test | `npx skills add` without --global, cwd=root, project destinations verified (4a26346b); amended R-1 PASS in round 4
- S-7: PASS | ledger/status tests + isolation digests | <root>/.thoth-agents ledger/receipt with scope project; user ledger byte-identical (b62145ea, a00f1385)
- S-8: PASS | thoth-mem-install tests + live npm check | `thoth-mem@>=0.9.0 setup <host> --scope=project --project-root=<root> --json`, cwd=root; evidence validated against host/scope/root; thoth-mem 0.9.0 published (c54c3dec); Oracle R-4 PASS
- S-9: PASS | src/cli/tui tests | scope step defaults to user; Codex locked (0fccf0b0)
- S-10: PASS | src/cli/project-scope-isolation.test.ts | three hosts install/update/sync plus runtime with sandboxed roots; negative control failed as expected; junction and split HOME/USERPROFILE cases; 109 passed in round 3 (104bc7f6, 80837b90, 0d849290)
- S-11: PASS | pnpm run check:ci 0 errors | README and routed docs describe --scope, --project-root, isolation boundary, .thoth-agents/, trust prompts, Codex global-only, thoth-mem >=0.9.0 (ad9b59dc, c54c3dec)
- Source: .thoth/specs/cli-installation/spec.md | sha256:aaf855ad30e314e340cf63205261cbfb914b79404bdb41674e142f21f6e31406
- Source: .thoth/specs/external-required-skills/spec.md | sha256:813ee94a57e8da214ef7e57a5ec76a2ec287b743b05a4cbf3a33e0bbee43f5d5
- Source: .thoth/specs/multi-harness-agent-pack/spec.md | sha256:ada503f97cdf4288d634f6d183dedaa7c46541db421698e65805956a1a9ab334
- Source: .thoth/specs/pi-ecosystem/spec.md | sha256:a2caa2067d182b8239d0786eacc9573378c695aa435637c6d3a3ed86b5cbe1d8

**Archive**: READY
