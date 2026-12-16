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
# Restart Codex, then initialize each repository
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

Every installation uses the thoth-agents CLI to install external skills through
`npx skills add`; published installs then invoke provider-owned thoth-mem setup.
An explicit local Pi package install omits the provider step and directs the
operator to install local thoth-mem separately. OpenCode >=2.3.0 registers six
owned skills from package paths; 2.2.5 config-discovered same-ID copies shadow
them. The installer offers a confirmed backup move, never deletion; otherwise
it warns. See [legacy skill recovery](installation.md#opencode-legacy-skill-copies).
Provider success requires exit 0 with `planned` for dry-run or `complete` when
applied. Provider actions, warnings, diagnostics, receipt path and restart
requirement (when present) are shown; see [provider outcomes](installation.md#thoth-mem-companion-setup).
Codex also needs the CLI for thin global role TOMLs and config;
trusted plugin hooks deliver root/role prompts instead of a global `AGENTS.md`
block. Work execution never calls either CLI.

## Roles

| Role | Mode | Use |
| --- | --- | --- |
| `orchestrator` | adaptive root | Agreement, dependency shaping, acceptance, recovery and final synthesis |
| `explorer` | read-only | Uncertain repository behavior and third-party or current API/version facts |
| `oracle` | read-only | Optional plan review and independent, risk-scoped final judgment for substantial work; rechecks decisive evidence itself |
| `designer` | writer | Work whose difficulty is producing or judging visual quality: UI/UX, interaction, accessibility, motion, 3D/assets, creative work |
| `worker` | writer | Work whose difficulty is logic or correctness, including coupled, edge-case-heavy, or high-risk changes |

A mixed unit gets one owner by its decisive difficulty; split it only when both
parts are sizeable and independent. Suggested models: Oracle from a different
family than the orchestrator, a vision-capable visually strong model for Designer,
and a cost-effective model for Worker.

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

Root works directly or delegates when worthwhile. For parallel delegation,
dispatch independent ready units within native capacity before waiting. Accept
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
npx thoth-agents@latest model --harness=codex --role=worker --model=gpt-6-luna --effort=max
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
Native dialogs edit model/variant pairs for all five roles, including orchestrator.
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
- Codex requires the CLI for thin global role TOMLs and managed config, not root
  instructions in `~/.codex/AGENTS.md`. Root/role hooks require Node on PATH and
  explicit trust; see [Codex installation](codex-install.md). `$thoth-init`
  creates project work governance only.
- Claude requires both native marketplace commands before its namespaced skill
  exists.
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
