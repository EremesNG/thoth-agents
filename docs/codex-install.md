# Codex Install

The native plugin supplies orchestration. No thoth-agents CLI bootstrap, global
role TOMLs, `AGENTS.md` edits or thread tuning are required. You need Node.js
>=22.19 on Codex's PATH (including Desktop), trusted plugin hooks and supported
native delegation tools. Installation alone does not prove activation.

## 1. Install the native plugin

Use Codex's manager directly, or use the assisted installer below. For a new
native installation:

```bash
codex plugin marketplace add https://github.com/EremesNG/thoth-plugins.git --json
codex plugin add thoth-agents@thoth-plugins --json
```

[Review hook trust](#trust-and-precedence), restart and proceed to
[project initialization](#3-restart-and-initialize-each-repository). The native
commands do not install external execution skills, set up thoth-mem or clean
up earlier CLI-managed files.

For those steps, preview the assisted installation and close all Codex
processes before applying it:

```bash
npx thoth-agents@latest install --agent=codex --dry-run
npx thoth-agents@latest install --agent=codex
```

The CLI inspects `codex plugin marketplace list --json` and
`codex plugin list --available --json`, using the native commands as needed.
A source mismatch, unreadable manager state, command failure or failed
verification stops migration. Dry-run previews manager and local operations
without mutation. The separate `EremesNG/thoth-plugins` catalog pins the shared
`plugin/` bundle.

Only after that central plugin is installed, enabled, and version-exact does the
installer retire owned Codex legacy state. It removes
`thoth-agents@thoth-agents` and `thoth-agents@thoth-agents-codex` first, then
marketplaces `thoth-agents` and `thoth-agents-codex`, using official manager
commands. It may then delete only these still-orphaned roots below the resolved
`CODEX_HOME`:

- `plugins/cache/thoth-agents`
- `plugins/cache/thoth-agents-codex`
- `.tmp/marketplaces/thoth-agents`
- `.tmp/marketplaces/thoth-agents-codex`

Every existing root must be a non-link directory whose nominal and real paths
remain under `CODEX_HOME`; its manifests must identify thoth-agents and the
expected repository. The same checks run again immediately before deletion.
Sibling and unrelated state is preserved. A conflict, race, or lock keeps the
central plugin installed and returns close-Codex-and-retry guidance. No
cross-platform process-name check is claimed, and a restart activates the new
state but does not garbage-collect orphan caches.

## 2. Assisted setup and legacy files

The CLI installs four external skills via `npx skills add` and requests
provider-owned setup with `npx -y "thoth-mem@>=0.7.0" setup codex --json`.
It records completed setup separately from native plugin state. Sync does not
upgrade the plugin: follow update guidance if hook resources are missing.

Review the preview and diagnostics before upgrading:

- Only unchanged role TOMLs proven to be managed are backed up and removed.
  Edited, customized, unattributed or conflicting files stay in place. Model
  and effort choices are not transferred. `--replace-legacy-agents` is retired;
  back up and inspect preserved files manually. A journal alone is not proof.
- Legacy `~/.codex/AGENTS.md` markers may duplicate root instructions. The CLI
  warns but does not rewrite the file. Review the block and surrounding guidance.
- Native capacity applies. Only a recorded previous thread limit and an unchanged
  managed value (`6`) permit restoring that limit or removing a formerly absent
  key. No new request-input feature or thread limit is set. Hook trust requires
  [explicit consent](#trust-and-precedence).
- Keep backups until you verify the result. Local rollback does not undo native
  manager or provider operations. Resolve reported conflicts and preview again;
  do not delete unknown state to make the check pass.

Dry-run requests thoth-mem's `--plan` mode. Provider success
requires exit 0 with `planned` for dry-run or `complete` for apply. Codex may
instead report `unsupported` or `requires-user-action` with exit 1; both keep the
combined installation incomplete. Provider actions, warnings, diagnostics,
receipt path and restart requirement are surfaced. See the [provider outcome contract](installation.md#thoth-mem-companion-setup)
for stderr-only failures, invalid options and evidence validation.

## 3. Restart and initialize each repository

Restart Codex and confirm the plugin is enabled and hooks are trusted:

```text
/plugins
/hooks
```

In each target repository invoke:

```text
$thoth-init
```

This final skill step is offline and idempotent. It creates only missing
`.thoth/` governance, including `.thoth/constitution.md` and `.thoth/specs/`,
preserving existing project-owned content. It refuses a legacy active OpenSpec
tree rather than creating a duplicate store. Phase references and validators
stay in the installed `thoth-sdd` plugin skill. Init does not install agents
or change global settings.

## Optional role models (custom agents)

By default, Thoth's Codex children inherit the session model and effort. To give
the roles their own, run `$thoth-codex-agents` in Codex. The skill asks whether
to keep the agents globally (`~/.codex/agents/`) or in the project
(`.codex/agents/`, loaded only when Codex trusts the project), then a model family and effort per role, recommending
Explorer luna max, Worker sol medium and Oracle astra high. It resolves each
family to the newest model Codex lists (no version numbers to update) and writes
only `thoth-explorer.toml`, `thoth-worker.toml` and `thoth-oracle.toml`, backing
up files it replaces. Run it again to change models. Codex creates these files at
your request; the thoth-agents CLI and plugin never write them, and uninstall
keeps them.

Root prefers a listed `thoth-*` agent for its role and otherwise uses Codex's
`explorer` or default children; every child still gets the packaged role
instructions. Custom agents inherit the session's permissions: they do not
create a read-only sandbox, so Explorer and Oracle stay read-only by
instruction. See the
[Codex subagents guide](https://learn.chatgpt.com/docs/agent-configuration/subagents).

## Delegation and proportional SDD

**Explore → resolve uncertainty → classify → plan → implement task by task →
verify → archive.** The first two phases force no document, agent, or interview.
Small work is resumable from the original request and `git diff` alone with
contained risk; a named high risk forces substantial. Small work uses an
in-session plan and focused verification. Substantial work uses one flat
`.thoth/changes/<id>.md` record with compact task rows and no aliases or
sidecars. Root commits each accepted verified unit locally without recording its
commit SHA; push, PR, and merge require separate explicit authorization.

At ready, unless implementation is already authorized, ask once: **Implement /
Review plan, then implement if OKAY / Stop**. Recommend review for named high
risks, otherwise Implement. An explicit review choice is conditional consent to
implement on OKAY; an unanswered ready question may trigger a read-only review
but never authorizes implementation. Plan review does not replace final
verification, which is mandatory for substantial work even when root wrote the
change. Each gate starts with a fresh independent Oracle. See the
[SDD guide](sdd-pipeline.md) for unanswered decisions and closeout.

The ambient session works directly by default on small, sequential or coupled work
and launches ready independent parts together. For a bounded assignment it
passes the packaged Worker or Oracle instructions in the native task. No custom
`agent_type` or named `SubagentStart` match is needed. Use fresh context
(`fork_context: false` on v1, `fork_turns: "none"` on v2). Keep one writer per
surface. Use `followup_task` only where supported for the same role, objective,
phase and write scope; Oracle reuse is limited to a same-gate retry on prior
findings and repair regressions. If capacity is exhausted, reconcile native
child state rather than repeatedly spawning or starting another Codex process.

For a gate, assign a fresh reviewer distinct from the author. Explicitly forbid
edits, mutating commands, further delegation and self-approval in the message.
Inherited write capability does not by itself bar review. This is a behavioral
limit, not a sandbox. Block review on observed mutation, unavailable required
isolation, missing instructions or unverified identity.

Match the terminal sender to the native spawn result **before** accepting a
verdict. On v1, match the `completed` key to the thread ID or its verified
one-to-one native path. On v2, match the `FINAL_ANSWER` sender to the returned
task path. Mailbox activity, claimed identity and a valid envelope alone are
insufficient. The trusted `PostToolUse` hook can deliver a verdict after v1
`wait_agent`. When no verdict arrives (including v2), use the bundled
`validate-result.mjs` on the unchanged result. Reject duplicate, invalid, stale
or mismatched verdicts; require the assigned gate and current record binding
for substantial final verification. Missing validation blocks approval.

## Trust and precedence

Untrusted hooks can be skipped silently. `SessionStart` loads the root on
startup, resume, clear and compact. Without it, do not assume Thoth is active.
Trusted hooks can run outside the sandbox. Consent is explicit: pass
`--trust-hooks` on install/update, answer the CLI's default-No `[y/N]` prompt,
or accept the TUI trust step. Non-interactive runs without the flag write no
trust; dry-run reports the plan without mutation. Alternatively, review and
trust in Codex via `/hooks` or the startup **Trust all and continue** option.

Trust covers normalized hook declarations only, not prompt payload contents or
plugin version. Review changed declarations again after upgrades. The CLI's
trust hash is coupled to Codex 0.162.1; a mismatch is reported by doctor as
`modified` and should be reviewed in Codex's native hook UI.

- The CLI invokes the native manager but does not bypass marketplace trust or
  higher-precedence policy. Hook trust writes require the consent above.
- Repository and subtree instructions remain project-owned; no global root
  block is installed.
- Profile, CLI, system, managed, and organization configuration retains its
  documented precedence.
- Project `.codex/` surfaces load only in trusted repositories.
- `--reset` cannot force replacement of preserved files or broaden
  plugin cleanup. Only the verified install/update migration may retire the
  four fixed thoth-agents legacy roots and manager identities described above.

## Diagnose or uninstall

```bash
npx thoth-agents@latest doctor --agent=codex
npx thoth-agents@latest uninstall --agent=codex --dry-run
npx thoth-agents@latest uninstall --agent=codex
```

Doctor is read-only. Check plugin version and enablement, hook capability and
trust (`trusted`, `untrusted`, `modified`), Node on PATH, `thoth-*` custom
agents per scope (model and effort), native capacity and legacy-file
diagnostics. See [surface validation](codex-surface-validation.md)
for runtime checks.

Uninstall uses the native plugin manager, removes the Codex install-ledger
entry and applies the same ownership checks to local cleanup. It removes only
verifiably owned, unchanged trust entries and preserves changed or uncertain
state. It retains unrelated settings, the legacy request-input feature,
provider-owned thoth-mem surfaces, external skills and the `thoth-plugins`
marketplace registration. Preview first; inspect warnings and backup paths.

## Scope

Codex is global-only. `--scope=project` is rejected for Codex with
`Codex supports only user (global) scope; --scope=project is not available for
Codex. Use --scope=user or omit --scope.` Project-scoped installs for Claude
Code, OpenCode and Pi are documented in
[Installation](installation.md#project-scope). In the TUI, Codex always uses
user scope even while Project is selected.

## Provider boundary

thoth-mem is independent and owns its hooks, MCP, installed skill, lifecycle,
persistence, receipts, and recovery. thoth-agents orchestrates only its public
setup command after the Codex layer; it never passes provider `--force`, edits
provider targets, or emulates provider mechanics.

During runtime the root follows the installed thoth-mem skill for recall,
durable lessons, compaction, and semantic completion. Delegated `none`, `recall`,
or `observe` authorization is independent from Codex workspace permissions and
never transfers root lifecycle. `.thoth/` holds active change records, durable
specs, and constitution; historical material remains preserved.

## Upstream references

- [Build Codex plugins](https://learn.chatgpt.com/docs/build-plugins#plugin-structure)
- [Build Codex skills](https://learn.chatgpt.com/docs/build-skills#where-to-save-skills)
- [Codex custom subagents](https://learn.chatgpt.com/docs/agent-configuration/subagents)
- [Codex `AGENTS.md`](https://learn.chatgpt.com/docs/agent-configuration/agents-md)
- [Codex hooks](https://learn.chatgpt.com/docs/hooks)
