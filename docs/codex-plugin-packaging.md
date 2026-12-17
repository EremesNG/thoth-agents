# Codex Plugin Packaging

Codex consumes the shared distribution generated at `plugin/`. The separate
`thoth-plugins` repository publishes the canonical Codex and Claude Code
catalogs; each entry pins this repository's `plugin/` subdirectory and an
immutable `v<version>` tag. This package owns no marketplace descriptor.

## Generated layout

```text
plugin/
├── .codex-plugin/
│   ├── plugin.json
│   └── .thoth-agents-plugin-assets.json
├── .claude-plugin/
├── codex-hooks/
│   ├── hooks.json
│   ├── context.cjs
│   └── payloads/
├── codex.mcp.json
├── .mcp.json
├── agents/
├── settings.json
└── skills/
    ├── thoth-init/
    ├── thoth-sdd/
    ├── thoth-constitution/
    ├── thoth-archive/
    ├── plan-reviewer/
    └── final-verifier/
```

The Codex manifest declares `skills: "./skills/"` and
`mcpServers: "./codex.mcp.json"`, and `hooks: "./codex-hooks/hooks.json"`.
Trusted `SessionStart` loads the ambient root via Node on PATH. Root uses the
packaged Worker and Oracle payloads for native assignments, without custom
agent types or a `SubagentStart` hook. `PostToolUse` handles supported v1 wait
results; see [identity and validation](codex-install.md#delegation-and-proportional-sdd)
for the v2 fallback. The two manifests reference separate hook declarations;
there is no auto-discovered `hooks/hooks.json`. Claude agent files are inert
for Codex.

## Native installation and assisted setup

The [native plugin](codex-install.md#1-install-the-native-plugin) needs no
separate role TOMLs, global instructions or capacity settings. The optional
assisted flow invokes the same manager, checks earlier installation state,
installs four external skills and requests provider setup. Neither path bypasses
[hook trust](codex-install.md#trust-and-precedence).

`$thoth-init` remains a bundled project-governance skill. It preflights and
initializes only missing `.thoth/` governance, including `.thoth/constitution.md`
and `.thoth/specs/`, preserving existing project-owned content. It refuses a
legacy active OpenSpec tree rather than creating a duplicate store; it is not an
agent or template installer. Phase contracts resolve templates directly from
the sibling installed `thoth-sdd` skill.

## Generation lifecycle

`pnpm run integration:sync` renders both harness manifests, their MCP surfaces,
Claude agents/settings, both hook declarations, the shared gate handler,
Codex loader/payloads, and one copy of the six thoth-owned skills. It does not
render or package a marketplace catalog. The CLI installs external skills from
their canonical repositories. `pnpm run build` synchronizes before compilation. The npm version
lifecycle used by `release:patch`, `release:minor`, and `release:major` keeps
both plugin manifests aligned with the root version and pushes the product
commit and tag. That tag starts the release workflow, which waits for CI,
publishes npm, creates the GitHub release, and then uses the scoped
`thoth-plugins-release-bot` App to publish only the `thoth-agents` pin to the
central catalog. CI is the sole automatic marketplace publisher.

If the product release exists but its catalog publication fails, run `pnpm run
release:marketplace` with credentials that can write `thoth-plugins`. This
manual retry is idempotent and does not create another package version. A
concurrent update to central `main` rejects the normal push; rerun the
catalog-only command and never force-push the marketplace.

## Local development synchronization

`pnpm run setup:codex:local` builds the checkout and synchronizes the local
plugin. It validates an existing personal marketplace entry for `thoth-agents` whose local source is
`./plugins/thoth-agents`, but never edits that catalog. It stages and replaces
`~/plugins/thoth-agents`, assigning cache-busting local versions only to the
copied Codex and Claude manifests.

Local setup uses the same ownership checks for obsolete global files. It
creates no role TOMLs and sets no model, feature or thread defaults. It does
not run the central
marketplace installer, install external skills, or invoke provider-owned
thoth-mem setup. Codex plugin selection remains manager-owned; simultaneous
enabled public and personal thoth-agents identities are rejected before writes.

## Ownership and limitations

Codex owns marketplace registration, installed snapshots, trust, and caches.
thoth-agents invokes official manager commands but does not copy plugins into
personal manager directories itself. With Codex closed, the installer first
verifies the enabled, executing-version `thoth-agents@thoth-plugins` identity,
then runs these exact owned removals in order:

```bash
codex plugin remove thoth-agents@thoth-agents --json
codex plugin remove thoth-agents@thoth-agents-codex --json
codex plugin marketplace remove thoth-agents --json
codex plugin marketplace remove thoth-agents-codex --json
```

If those commands leave orphaned state, only
`plugins/cache/{thoth-agents,thoth-agents-codex}` and
`.tmp/marketplaces/{thoth-agents,thoth-agents-codex}` below the resolved
`CODEX_HOME` are eligible. Existing roots must pass provenance, product-manifest,
real-descendant, directory, and non-link checks before manager mutation and again
before deletion. No glob, directory discovery, sibling-product cleanup, or
portable process detector is used. A lock or race retains the central plugin and
requires closing Codex and retrying; restarting Codex does not garbage-collect an
orphan cache. Assignment restrictions remain behavioral unless enforced by Codex.

See [Build Codex plugins](https://learn.chatgpt.com/docs/build-plugins#plugin-structure)
and [Codex custom subagents](https://learn.chatgpt.com/docs/agent-configuration/subagents).
