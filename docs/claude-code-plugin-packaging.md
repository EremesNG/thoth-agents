# Claude Code Plugin Packaging

Claude Code consumes the shared distribution generated at `plugin/`. The
separate `EremesNG/thoth-plugins` repository publishes its central marketplace
entry; Codex resolves to this same bundle, and each harness reads its own
manifest and MCP surface.

## Generated layout

```text
plugin/
├── .codex-plugin/
├── .claude-plugin/
│   ├── plugin.json
│   └── .thoth-agents-plugin-assets.json
├── .mcp.json
├── codex.mcp.json
├── claude-hooks/hooks.json
├── codex-hooks/
├── thoth-hooks/gate-verdict.mjs
├── settings.json
├── agents/
│   ├── orchestrator.md
│   ├── oracle.md
│   └── worker.md
└── skills/
    ├── thoth-init/
    ├── thoth-sdd/
    ├── thoth-constitution/
    ├── thoth-archive/
    ├── plan-reviewer/
    └── final-verifier/
```

Every agent Markdown file is generated from the canonical `src/agents/` prompt
contract. The six owned skills are copied once from the canonical root
`skills/` tree. Codex-only assets are inert for Claude. Both plugin manifests
equal the root package version. The central catalog independently pins that
version and its immutable product tag.

## Runtime behavior

Claude Code 2.1.348's validator warns that `agent` in plugin `settings.json`
is deprecated. Verify activation and launch `claude --agent thoth-agents:orchestrator`
if needed. The Claude manifest points to `claude-hooks/hooks.json` for
`PostToolUse` on `Agent` and `UserPromptSubmit` gate handling.

Root works directly by default on small, sequential or coupled work. The native `Explore` agent (unnamespaced
`subagent_type`) handles optional read-only discovery; `thoth-agents:worker` handles bounded design,
implementation and verification; `thoth-agents:oracle` gives independent
judgment. Both deny `Agent`. Oracle also denies `Write`, `Edit` and `NotebookEdit`.
Send ready independent assignments in one message and keep working on what does
not overlap.
Keep one writer per mutable surface and accept only terminal native results.
Plan review is optional; substantial final verification requires a fresh
independent Oracle for its first judgment, even when root wrote the change.

Native Claude execution and lifecycle govern dispatch, status/wait, steering, cancellation,
and terminal results. Proceed sequentially when concurrency is unavailable;
Thoth adds no scheduler.

Claude discovers plugin skills automatically. The namespaced
`/thoth-agents:thoth-init` skill creates only missing `.thoth/` governance,
including `.thoth/constitution.md` and `.thoth/specs/`, because agents and owned
skills already reside in the manager-owned cache. It refuses a legacy active
OpenSpec tree rather than creating a duplicate. SDD phase contracts consume
references, templates, and validators directly from that installed skill tree. Mandatory external skills reside
in Claude's global skill root after CLI installation. That CLI also invokes
thoth-mem's public provider setup; no thoth-mem asset is copied into this shared
bundle.

## Generation lifecycle

`pnpm run integration:sync` regenerates both manifests, Claude agent
files/settings, hook declarations and shared gate handler, both MCP surfaces,
both asset inventories, and one copy of the
six thoth-owned skills. It does not generate a marketplace catalog. External
skills remain CLI-installed from their canonical repositories. Build and npm
version lifecycle commands run this synchronization, keeping release versions
and shared bundle contents aligned; release then publishes only the
thoth-agents pin to the central catalog.

## Ownership and limitations

Claude owns marketplace snapshots, installed cache files, enablement, and
packaged model defaults. thoth-agents never edits its cache. Native tool denials
do not prevent all shell or MCP writes. Path restrictions remain behavioral.
Background agents do not have the foreground session's full
interactive behavior. thoth-mem independently owns its hooks, MCP, skill,
lifecycle, persistence, receipts, and recovery even though thoth-agents
orchestrates its setup during installation.
