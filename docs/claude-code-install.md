# Claude Code Install

Claude Code receives a native plugin containing the orchestrator, two namespaced
children, MCP configuration, and the six workflow skills owned by
thoth-agents. The CLI remains a required installation step for the four external
skills and provider-owned thoth-mem setup, but agents do not consume either CLI
during work execution.

The assisted installer handles missing marketplace and plugin registration.
To use it directly, [skip to step 3](#3-install-the-external-skills-and-thoth-mem).
Steps 1 and 2 show the equivalent manual native setup.

## Requirements

- Node.js `>=22.19` for bundled scripts
- Claude Code with native plugin marketplace commands
- Permission to add and trust `EremesNG/thoth-plugins`
- Network access during installation for the external skill repositories and
  thoth-mem setup package

## 1. Register the marketplace

Run in a terminal:

```bash
claude plugin marketplace add https://github.com/EremesNG/thoth-plugins.git --scope user
```

The marketplace name is `thoth-plugins`. Its catalog lives in the separate
central marketplace repository and pins this product's `plugin/` subdirectory
to an immutable release tag.

## 2. Install the plugin

```bash
claude plugin install thoth-agents@thoth-plugins --scope user
```

Claude copies the shared `plugin/` bundle into its manager-owned cache.
Codex resolves to the same source through its own marketplace. thoth-agents
never edits either manager cache directly.

Existing bare or host-specific thoth-agents marketplace/plugin records remain
separate legacy identities. Rerun the marketplace add and current installer to
create the central `thoth-plugins` identity. The installer preserves every
legacy entry without updating, uninstalling, or directly rewriting its cache.

## 3. Install the external skills and thoth-mem

Preview and run the complete assisted setup:

```bash
npx thoth-agents@latest install --agent=claude --dry-run
npx thoth-agents@latest install --agent=claude
```

The installer invokes `npx skills add` for `simplify`, `tdd`,
`progressive-context-router`, and `grill-me`, targeting the global
Claude skill root. It then invokes
`npx -y "thoth-mem@>=0.7.0" setup claude --json`; dry-run adds provider `--plan`.
A missing skill makes installation incomplete. Provider success requires exit 0
with `planned` for dry-run or `complete` for apply. Claude may instead report
`unsupported` or `requires-user-action` with exit 1; both leave installation
incomplete. Provider actions, warnings, diagnostics, receipt path and restart
requirement remain visible for recovery. See the [provider outcome contract](installation.md#thoth-mem-companion-setup)
for stderr-only failures, invalid options and evidence validation.

## 4. Reload and initialize the project

Restart Claude Code or run `/reload-plugins`. Confirm the active main agent:
Claude Code 2.1.348's validator warns that `agent` in plugin `settings.json` is
deprecated. If the orchestrator is not active, launch it explicitly:

```bash
claude --agent thoth-agents:orchestrator
```

In the target repository invoke:

```text
/thoth-agents:thoth-init
```

Init preflights and creates only missing `.thoth/` governance, including
`.thoth/constitution.md` and `.thoth/specs/`, preserving existing project-owned
content. It refuses a legacy active OpenSpec tree rather than creating a
duplicate store. Claude discovers agents and SDD phase contracts from the
plugin; external execution skills come from the preceding CLI step. Project
initialization is offline and idempotent and preserves existing constitutions.

## Packaged surfaces

| Surface | Contents |
| --- | --- |
| `agents/` | Main `orchestrator` plus `worker` and `oracle` generated from canonical source |
| `claude-hooks/hooks.json` | Native gate handlers for `PostToolUse` and `UserPromptSubmit` |
| `skills/` | Six owned workflow skills, including `final-verifier` |
| `.mcp.json` | Packaged thoth-agents research MCP configuration |
| `settings.json` | Requests the orchestrator as the main plugin agent (deprecated setting) |

Namespaced delegation uses `thoth-agents:<role>`. Worker defaults to Claude's
`sonnet` model with medium effort; Oracle uses `opus` with high effort.
Plan review is optional, and substantial
final verification is mandatory even when root wrote the change. Each gate's
first judgment uses a fresh independent Oracle.

Root works directly by default on small, sequential or coupled work and runs
sizeable independent parts together. Use `thoth-agents:worker` for a bounded
assignment spanning discovery, design, implementation and testing, or
`thoth-agents:oracle` for independent advice or a gate. Neither delegates.
Send ready independent assignments in one message, keep working on what does not
overlap, and wait only when nothing else is ready. Keep one writer per mutable surface and accept only
terminal native results. Use Claude's native lifecycle; proceed sequentially
when concurrency is unavailable.

## Verification

```bash
claude plugin marketplace list --json
claude plugin list --json
```

Inside Claude Code, inspect `/plugin`. A healthy install shows the canonical
marketplace, an enabled `thoth-agents@thoth-plugins` plugin, and all mandatory
external skills reported by the CLI:

```bash
npx thoth-agents@latest status --harness=claude
```

## Limitations

- Claude owns marketplace snapshots, cache files, and packaged model defaults;
  publish a new plugin version to change them.
- Both children deny `Agent`. Oracle also denies `Write`, `Edit` and
  `NotebookEdit`. Non-mutation through shell or MCP and fine-grained path
  limits remain instructions, not a sandbox.
- Background agents cannot surface interactive permission or clarification
  prompts like the foreground session.
- Organization `strictKnownMarketplaces` policy can block registration or
  updates; thoth-agents cannot bypass it.
- Project-scope use requires workspace trust.
- thoth-mem remains independently owned. thoth-agents invokes only its public
  setup; hooks, MCP, skill, lifecycle, persistence, receipts, and recovery remain
  provider-owned.
- Project QA executables remain separate.

At runtime, agents follow the installed thoth-mem skill. Root owns stable session
identity and lifecycle; a child receives bounded `none`, `recall`, or `observe`
authorization without gaining workspace writes. `.thoth/` holds active work,
durable contracts, and constitution; historical material remains preserved.

## Troubleshooting

If `claude plugin` is unavailable, update Claude Code and restart the terminal.
For a marketplace-name conflict, inspect `claude plugin marketplace list --json`
and resolve the conflicting native source. If policy blocks the marketplace, ask
the Claude administrator to allow the repository.

## Upstream references

- [Discover and install Claude Code plugins](https://code.claude.com/docs/en/discover-plugins)
- [Create and distribute a Claude Code marketplace](https://code.claude.com/docs/en/plugin-marketplaces)
- [Claude Code plugin reference](https://code.claude.com/docs/en/plugins-reference)
- [Claude Code subagents](https://code.claude.com/docs/en/sub-agents)
