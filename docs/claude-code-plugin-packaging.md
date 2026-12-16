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
├── settings.json
├── agents/
│   ├── orchestrator.md
│   ├── explorer.md
│   ├── oracle.md
│   ├── designer.md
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

`settings.json` activates the orchestrator in the main thread. Specialist
delegation uses the `thoth-agents:<role>` namespace. Explorer and Oracle
deny write/edit tools; implementation roles retain bounded write access.
Root works directly or delegates when worthwhile. For parallel delegation,
send independent ready units within native `Agent` capacity before waiting.
Keep one writer per mutable surface and accept only terminal native results.
Plan review is optional; substantial final verification requires a fresh
independent Oracle for its first judgment, even when root wrote the change.

Use `explorer` for read-heavy discovery or current external facts, `designer`
for presentation or creative work, and `worker` for engineering. Native Claude
execution and lifecycle govern dispatch, status/wait, steering, cancellation,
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
files/settings, both MCP surfaces, both asset inventories, and one copy of the
six thoth-owned skills. It does not generate a marketplace catalog. External
skills remain CLI-installed from their canonical repositories. Build and npm
version lifecycle commands run this synchronization, keeping release versions
and shared bundle contents aligned; release then publishes only the
thoth-agents pin to the central catalog.

## Ownership and limitations

Claude owns marketplace snapshots, installed cache files, enablement, and
packaged model defaults. thoth-agents never edits its cache. Native tool denials
protect read-only roles, but path-pattern write restriction remains
instruction-level. Background agents do not have the foreground session's full
interactive behavior. thoth-mem independently owns its hooks, MCP, skill,
lifecycle, persistence, receipts, and recovery even though thoth-agents
orchestrates its setup during installation.
