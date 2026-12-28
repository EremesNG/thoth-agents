# Quick Reference

## Install and initialize

```bash
# OpenCode, in a terminal
npx thoth-agents@latest install --agent=opencode --dry-run
npx thoth-agents@latest install --agent=opencode
```

```text
# OpenCode, after restart
/thoth-init
```

```bash
# Codex, in a terminal; includes native marketplace/plugin installation
npx thoth-agents@latest install --agent=codex --dry-run
npx thoth-agents@latest install --agent=codex
```

```text
# Restart Codex, check /plugins and /hooks, then initialize each repository
$thoth-init
```

```bash
# Claude Code, in a terminal
claude plugin marketplace add https://github.com/EremesNG/thoth-plugins.git --scope user
claude plugin install thoth-agents@thoth-plugins --scope user
npx thoth-agents@latest install --agent=claude --dry-run
npx thoth-agents@latest install --agent=claude
```

```text
# Claude Code, after restart or /reload-plugins
/thoth-agents:thoth-init
```

```bash
# Pi, in a terminal; restart and ask Pi to use the thoth-init skill
npx thoth-agents@latest install --agent=pi --dry-run
npx thoth-agents@latest install --agent=pi
```

Assisted installation uses the thoth-agents CLI to install external skills through
`npx skills add`; published installs then invoke provider-owned thoth-mem setup.
An explicit local Pi package install omits the provider step and directs the
operator to install local thoth-mem separately. OpenCode >=2.3.0 registers six
owned skills from package paths; 2.2.5 config-discovered same-ID copies shadow
them. The installer offers a confirmed backup move, never deletion; otherwise
it warns. See [legacy skill recovery](installation.md#opencode-legacy-skill-copies).
Provider success requires exit 0 with `planned` for dry-run or `complete` when
applied. Provider actions, warnings, diagnostics, receipt path and restart
requirement (when present) are shown; see [provider outcomes](installation.md#thoth-mem-companion-setup).
For [native Codex setup](codex-install.md), the plugin and trusted hooks supply
orchestration without a CLI bootstrap. Use native model and effort controls.

## Roles

| Role | Mode | Use |
| --- | --- | --- |
| `orchestrator` | root | Does small or coupled work directly and runs sizeable independent parts together; owns intent, decisions, acceptance and synthesis |
| `explorer` | read-only (Pi only) | Discovery and research with evidence and gaps; other harnesses use their native explorer |
| `worker` | bounded assignment | Design, implementation and checks, including visual QA |
| `designer` | bounded assignment (Pi and OpenCode only) | Work whose visual or creative result decides success |
| `oracle` | non-writing | Independent advice, optional plan review and mandatory substantial final judgment |

Delegate when requested, when independent parts worth several minutes each finish sooner together, when
discovery turns broad or noisy, or for independent judgment. Keep
one behavior with its tests and docs. Parallel writers need independent interfaces
and disjoint edits. Read-only instructions are not a sandbox; if enforced
isolation is required, verify it first.

## Workflow

**Explore → resolve uncertainty → classify → plan → implement task by task →
verify → archive.** Small means resumable from the original request and `git diff`
alone with contained risk; any named high risk forces substantial. Small work
uses a brief in-session plan and focused verification, without a record or archive.

For substantial work, root owns `.thoth/changes/<id>.md`. At ready, unless already
authorized to implement, ask once: **Implement / Review plan, then implement if
OKAY / Stop**. Recommend review for named high risks, otherwise Implement. An
explicit review choice permits implementation on OKAY; a fallback review without
an answer does not. After authorization, test first for behavior changes. Root
commits each accepted verified unit locally without adding its SHA to the record.
Push, PR, and merge need separate explicit authorization. The first final Oracle
judges only named R-n risks and regressions in what they touch; root verifies
other S-n outcomes. Record the unchanged PASS envelope and evidence for every
outcome, then run `archive.mjs`, which validates before archiving. See the
[SDD guide](sdd-pipeline.md) for unanswered decisions, gates, and retries.

Root works directly on small, sequential or coupled work. When two or more
independent parts are worth several minutes each and finish sooner together, it launches the ones it is not doing in one
message and keeps working on the rest. There is no minimum number of agents. Accept
only terminal native results and start dependent work after accepting the
upstream results. Keep one writer per mutable surface. Material choices require
human authority.

## Skills

`thoth-init`, `thoth-sdd`, `thoth-constitution`, `thoth-archive`,
`plan-reviewer`, and `final-verifier` ship in every harness bundle. The installer
obtains `simplify`, `tdd`, `progressive-context-router`, and `grill-me` from their
canonical repositories.

## Operations

```bash
npx thoth-agents@latest status
npx thoth-agents@latest list
npx thoth-agents@latest update --harness=opencode
npx thoth-agents@latest update --harness=opencode --apply
npx thoth-agents@latest update --harness=codex --apply
npx thoth-agents@latest update --harness=claude --apply
npx thoth-agents@latest doctor --agent=codex
```

`@latest` selects the CLI release. OpenCode is configured with that release's
exact version under `plugins`, never a `latest` plugin entry. Config honors
`OPENCODE_CONFIG_DIR`, then `${XDG_CONFIG_HOME:-~/.config}/opencode`. `update` previews by default;
`--apply` performs the complete selected-harness installation refresh, including
native setup where applicable, managed surfaces, required skills, and provider
setup. Rerunning `install --agent=<harness>` is the equivalent explicit update
path.

The CLI records each harness's last fully completed version independently in
`${XDG_CONFIG_HOME:-~/.config}/thoth-agents/install-state.json`. Dry-runs and
failures do not advance it. Codex and Claude native marketplace updates do not
advance it either; `status` reports the executing and recorded CLI versions.

OpenCode runtime update checking and tmux are removed. Use explicit CLI updates.
Native delegation uses `subagent`. Background Oracle gate completion reports
carry a frozen verdict, stable across requests and plugin reloads. Use the
explicit compact-validator fallback only when no verdict was delivered. See
[runtime contracts](agent/runtime-integrations.md).

## OpenCode model profiles

Run `/subagents-model` in OpenCode's TUI (auto-loaded package `./tui` entry).
Native dialogs edit model/variant pairs for all four roles, including orchestrator.
Use action rows to save drafts, activate/clear session or global selection, and
pin/unpin the project. Markers: `●` effective, `S` session, `P` project, `G` global,
`~` shadowed. Session-only actions require a session.

- Global: `<opencode-config-dir>/thoth/profiles.json`; config directory resolves
  `OPENCODE_CONFIG_DIR` → `$XDG_CONFIG_HOME/opencode` → `~/.config/opencode`.
- Project: `<project>/.opencode/thoth/profiles.json`; same-name project profiles
  shadow global profiles.
- Selection: session → project pin → global active → virtual read-only `default`
  (effective `thoth-agents.json` roster).
- Model + variant are a pair: a model without a variant means none; a
  variant-only entry uses the inherited model.
- CLI model editing manages global profiles only; Apply materializes and
  activates the complete `agents` profile. Project/session selections still win.

See [Provider Configuration](provider-configurations.md) for schema and runtime
semantics.

## Boundaries

- OpenCode ships only the `openai` built-in model profile.
- Every `thoth-init` surface only initializes or synchronizes minimum `.thoth/`
  governance; installation owns skills, agents, plugins, harness configuration,
  and dependencies.
- Codex needs Node on PATH and trusted hooks. Native assignments require no
  role TOMLs or global `AGENTS.md` edits. Check [terminal identity and gate
  validation](codex-install.md#delegation-and-proportional-sdd) separately.
- Claude Code discovers namespaced agents from the plugin. If the deprecated
  `settings.json` agent setting is ignored, launch `claude --agent thoth-agents:orchestrator`.
- A fresh Pi Explorer has read-only research tools and Worker has editing
  tools. Upgrades preserve explicit lists. Check `/subagents-tools` before relying on a particular capability.
- Codex and Claude native managers own plugin versions and normal cache
  lifecycle; the CLI ledger is the authority only for the separate complete
  CLI-managed setup. With Codex closed, installation removes only the selected
  product's fixed legacy IDs and preflight-approved orphan roots after verifying
  its central plugin. Claude legacy state remains preserved.
- thoth-mem owns its hooks, MCP, skill, lifecycle, persistence, receipts, and
  recovery. thoth-agents only invokes its public setup during installation.
- Runtime memory authorization is `none`, `recall`, or `observe` and does not
  alter workspace write permission. Root lifecycle never transfers.
- `.thoth/` holds active change records, durable contracts, and constitution;
  historical material remains preserved. Project work is not mirrored into thoth-mem.
- QA executables remain separate and project-owned.
