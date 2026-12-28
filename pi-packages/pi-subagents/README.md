# Pi Subagents Extension

Pi extension for delegating work to markdown-defined subagents. Continuation is unavailable by default: `subagent_continue` is exposed only when effective `enable_continue` is explicitly `true`. The extension registers tools for the orchestrator, runs subagents in isolated persisted Pi SDK sessions, tracks task history, provides a TUI history panel, and supports per-subagent model/thinking-effort profiles.

Requires Pi `>=1.5.0` and Node `>=22.19.0`; development SDK/TUI dependencies are pinned to `1.11.0`. This fork delegates LLM subagents. Background shell jobs belong to the separate `@thoth-agents/pi-background-tasks` package; its lifecycle passes through by default, and child jobs stop with the child. Launches and continuations run in background by default; only explicit invocation `mode: "task"` waits. Model/tool commands and opt-in continuation availability are unchanged.

## What it provides

- Markdown-defined subagents loaded from global and project directories.
- `subagent_run` for task-mode or background delegation to one agent per call.
- Optional `subagent_continue` for resuming the exact persisted nested session with optional mode/model/effort overrides when `enable_continue: true`.
- `subagent_send_message` for live same-parent steering of owned background tasks on supported Pi runtimes.
- Child-provided `ask_orchestrator` for blocking questions with parent `subagent_reply`, and independent `notify_orchestrator` for non-blocking progress and problem reports (both enabled by default unless denied).
- Status/result/list/cancel tools for delegated tasks.
- Isolated persisted SDK sessions for each subagent run, with an in-memory compatibility fallback.
- Subagent markdown used as system prompt, with delegated task/context as the user prompt.
- Project-scoped task history in a global SQLite data/cache location.
- TUI history panel via `/subagents` or `ctrl+,` by default.
- Task-to-background handoff via `ctrl+h` by default, configurable in `subagents.json`, or automatically on timeout attention.
- Automatic background completion/failure notifications that start or queue a parent-orchestrator response; no polling is needed just to wait. While the root is busy they are held and steered at its next completed turn boundary (after the current tool calls, before the next LLM call), like queued user input, instead of waiting for the whole run to finish. Notifications already handled at that boundary (result read through `subagent_result`, question answered through `subagent_reply`, stale attention) are dropped; aborted or failed turns keep holding until the run settles.
- TUI execution rendering can expand/collapse tool and rendered component output with `ctrl+o`, show/hide assistant thinking blocks with `ctrl+t`, and display queued/consumed steering messages in the owning task detail timeline.
- Named model profiles via `/subagents-model` and definition tool editor via `/subagents-tools`, both on pi-core's shared list-editor shell.
- Per-agent/default model and thinking-effort configuration.
- Tool allowlist filtering that prevents subagents from delegating to other subagents.
- Generic subagent-to-parent interaction handoff so human decisions happen on the main thread.

## Task summary and usage channels

Publishes complete snapshots on pi-core's v2 `thoth:subagents:state` channel with
source `@thoth-agents/pi-subagents` and envelope
`{ v, source, sessionId, at, data }` (`at` is Unix milliseconds). Data contains
active-session in-memory task summaries: id, agent/display name, mode/status,
model/effort, lifecycle times, input/output token usage and cost, and an output
preview bounded to 800 UTF-16 code units, plus status counts and persisted totals.
It contains no prompts, context, transcripts, results, thread snapshots or
questions. The required `history` field contains up to 100 persisted session
task summaries selected and ordered by descending cost, using the same strict
allow-list as live tasks; persisted totals remain separate. V1 snapshots are
not accepted by the v2 contract.

Snapshots are published after task changes (activity uses the manager's 150 ms
coalescing), on session start/switch/tree/compact, and in response to
`thoth:subagents:state:request`. Subscribe before requesting with `data: {}` and
the target session ID in the envelope. Pre-readiness requests are answered once
by the session readiness snapshot; consumers replace state rather than merge
deltas. There is no replay cache or shared child/parent event bus.

Cumulative parent-session `totalCost` and `runCount` are published on v1
`thoth:subagents:usage`, requested through `thoth:subagents:usage:request` with the
same envelope/empty-data contract. The raw `thoth:subagent-usage` bus event and
raw request handler are removed, with no dual publication. Its checkpoint
custom-entry type remains unchanged, including restore and replay-duplicate
suppression. Upgrade pi-subagents and pi-thoth-theme to `>=0.3.0` together and
`/reload` to retain status-line subagent cost display. See
[pi-core's exact contracts](../pi-core/README.md#task-summary-and-usage-channels).

## Rendering

Tool calls/results, completion/question messages and the shared above-editor
Work panel render through the theme's Render KIT when present, discovered through
`@thoth-agents/pi-core` at render time. Without the kit, they keep native Pi
rendering; there is no dependency on `@thoth-agents/pi-thoth-theme`.

The Agents provider uses pi-core's v2 data-only Work panel contract. Rows carry
semantic status, identity segments and keyed metric/continuation groups.
Reserved format widths keep row heights stable across digit-width changes;
sidebar consumers can request right-aligned `metricLayout: 'columns'`.
Metrics include cost and use semantic icons in nerd/unicode modes (including
`elapsed`), with explicit text labels in ASCII. History rows omit unavailable
metrics and their separators instead of showing `?`;
the host owns glyph animation and styling, not row callbacks. pi-core's
[discovery/action API](../pi-core/README.md#discovery-and-actions) lists sources,
subscribes to revisions, reads bounded rows and invokes same-session actions.
Upgrade pi-subagents, pi-background-tasks and pi-todo together to `>=0.3.0`, then
`/reload`: first-owner arbitration hides incompatible sections in mixed v1/v2
installs.

The visual palette uses theme roles instead of hardcoded neon colors or RGB
cycling. Agents retain animated braille status while running; the shared host
owns input interception and refreshes only while a child runs. While the parent
is busy or subagents are live, Agents shows queued/stopping/running work, current
prompt failures (including cancellation/interruption and timeouts), and at most
the three most recent current-prompt completions. Older outcomes remain in
history, not panel rows. Once the parent is idle with no live subagents, Agents
collapses to one selectable line with session done/failed totals; Enter opens the
same history panel as `/subagents` or `ctrl+,`. Prompt boundaries use pi-core's
observed-text heuristic for idle interactive/RPC submissions, not queued steering
or completion wake-ups. The history view and Work detail use pi-core's shared
panel primitives without changing navigation, scrolling, folding, display toggles
or cancellation. Panel overlays open through `openOwnedOverlay`.

### Child rate-limit warnings

The Agents Work panel row and `/subagents` detail show a warning-role field for
`allowed_warning` (`rate limit warning`) or `rejected` (`rate limited`)
observations reported by that task's live child session through pi-core's
provider-limits registry. The text identifies the provider/window and shows
`reset HH:MM` in local 24-hour time when supplied. Task status is unchanged.
Warnings clear at reset without further task activity, or when the same task
reports `allowed` for that window; an unknown reset remains visible until a
replacement or cache eviction.

Capture starts when the extension loads, before child queries or UI subscriptions.
An in-memory UI cache retains the 512 most recently reported task/provider/window
observations, independently of row visibility, child teardown, and account-window
replacement by other sessions. Detail opened after child teardown reads the same
cache. This is not persisted history, replay of the account-wide registry, or
quota fetching; extension shutdown/reload discards the cache.

## Install as a Pi package

This fork is an installable Pi package named `@thoth-agents/pi-subagents`.
Thoth-managed public setup requires `>=0.3.0`, the first release owning
`/subagents-tools`, and uses this npm source:

```bash
pi install 'npm:@thoth-agents/pi-subagents@>=0.3.0'
```

For local development in this monorepo, use the checkout directly:

```bash
pnpm run setup:pi:local
```

The helper supplies the fork path to Thoth's Pi installer and does not require
publishing the local package to npm. To configure Pi directly, use the same
scoped source and add `-l` to install for one project instead of globally:

```bash
pi install -l 'npm:@thoth-agents/pi-subagents@>=0.3.0'
```

The package manifest exposes:

```json
{
  "pi": {
    "extensions": ["./dist/index.ts"],
    "skills": ["./skills"]
  }
}
```

The npm metadata includes the `pi-package` keyword required for Pi package gallery discovery. After publishing the npm package, it is eligible to appear on the Pi package page.

Use `/reload` after changing extension code, skill files, config, or markdown subagent definitions during an interactive session.

Package installation scope and configuration scope are independent. A globally installed extension can still use project-local `.pi/subagents.json` and `.pi/subagents/*.md`; a project-local package installation does not require every subagent setting to be project-local.

For project-only tool changes, prefer an overlay in `<project>/.pi/subagents.json` instead of copying a global definition:

```json
{
  "agents": {
    "thoth-worker": {
      "tools": { "add": ["mcp__blender*"], "remove": ["write"] }
    }
  }
}
```

`agents.<name>.tools` accepts optional `add` and `remove` string arrays. Only the current project's file is read (no ancestor search); global `subagents.json` `agents` is ignored. Invalid shapes, non-string/empty entries and `@active` are ignored with debug diagnostics. Other settings retain their global/project cascade.

The overlay applies to the winning definition, including a project copy: use its non-empty `tools` or inherited `default_tools`, append `add` before expansion, then subtract `remove` matches, `disallowed_tools` and native `subagent_*` exclusions. Globs use case-sensitive `*` matching against all registered tools, active and inactive; unmatched patterns are silent. Missing exact additions follow normal dropped-tool reporting. Enabled injected `ask_orchestrator`/`notify_orchestrator` are unaffected by overlays; their flags and `disallowed_tools` still control them. A `remove` entry written with a tool's earlier name, such as `mem_get`, `bg_task_*` or `mcp__context7__query_docs`, also removes the tool that replaced it.

For Blender, add `mcp__blender*` only in that project's overlay and configure the Blender MCP server only there. Never grant the generic `mcp` gateway as a substitute: it can expose other servers. A glob alone scopes access only if that MCP server is not also configured globally.

## Subagent definitions

Subagents are markdown files with optional strict YAML frontmatter. Each definition's identity is its filename stem, trimmed and normalized to lowercase. If frontmatter `name` is present, it must match that identity case-insensitively; otherwise loading fails with a diagnostic telling you to rename the file or change `name`.

Load order:

1. Global user agents from `$PI_CODING_AGENT_DIR/agents/*.md`.
2. Global user subagents from `$PI_CODING_AGENT_DIR/subagents/*.md`.
3. Project agents from `.pi/agents/*.md`.
4. Project subagents from `.pi/subagents/*.md`.

Project definitions override global definitions with the same normalized filename identity. Within the same scope, `subagents` definitions override `agents` definitions with that identity and Pi shows a startup warning so the duplicate can be cleaned up. Every failed definition load blocks lower-priority definitions with its filename identity, not a name claimed in invalid frontmatter.

The npm package is the extension runtime only. It does not ship or load subagent definitions from `node_modules/@thoth-agents/pi-subagents/agents`; use the directories above, or run `subagent_list_agents` to inspect the definitions Pi actually loaded.

Default global agent directory:

```txt
~/.pi/agent
```

Override with:

```bash
PI_CODING_AGENT_DIR=/path/to/pi-agent-dir
```

### Definition format

Example (`discovery.md`):

```md
---
name: discovery
description: investigates isolated ideas, code, documentation, and context7 before deciding whether deeper design work is needed
tools:
  - read
  - bash
  - context7_status
  - context7_search_library
model: anthropic/claude-sonnet-4-5
effort: low
---

# Discovery Subagent

You are an isolated research executor...
```

Supported frontmatter:

| Field | Description |
|---|---|
| `name` | Optional name; must match the filename stem after trimming and case-insensitive normalization. Identity always comes from the filename. A mismatch fails loading; rename the file to `<name>.md` or change `name`. |
| `description` | Short description shown by `subagent_list_agents`. |
| `tools` | Tool allowlist: a comma-separated inline list or multiline YAML list, never both. Explicit exact-name lists are the recommended default. Manual advanced globs, including `*`, match all registered root tools (active and inactive); exact names also work when root-inactive. The runner then adds enabled `ask_orchestrator` and `notify_orchestrator`, subtracts `disallowed_tools`, and excludes native `subagent_*` tools. Missing permitted implementations are dropped with a durable warning; launch fails if none remain. Omitted or empty `tools` uses effective configured `default_tools` (project, then global, then built-in defaults). |
| `disallowed_tools` | Manually configured exact tool names removed after allowlist resolution, for injected tools and trimming glob results. Accepts a comma-separated string or YAML list. Absent, empty string/value, or `[]` means no denial. Globs, non-string items, nested values, and ambiguous declarations fail definition loading with a source diagnostic. Uninstalled denied names are inert and produce no warning. |
| `model` | Optional model as `provider/model-id`. |
| `effort`, `thinking_level`, `thinkingLevel` | Optional thinking effort: `off`, `minimal`, `low`, `medium`, `high`, `xhigh`. |
| `model_family_openai`, `model_family_claude`, `model_family_gemini` | Optional strings. After the child resolves its serving model (including fallback attempts and process hosts) and before the first request, the runner appends only the field matching that model's family, detected from the model id (`claude`, `gemini`, `gpt-<n>`, `o<n>` or `codex`). Other models, virtual or unresolved models and definitions without the fields get no addition; the recorded system prompt equals the one sent. Older runtimes ignore these fields. |

### `/subagents-tools`

Pi-subagents owns `/subagents-tools` (from `0.3.0`). In interactive TUI mode it
opens the shared pi-core list-editor shell: arrows/j/k, g/G or wheel navigate;
enter/e opens a tool picker, space toggles a registered exact tool, and `a` adds
a name or glob. `p` switches the visible Global/Project scope. Project starts
selected when the project config has a non-empty `agents` object or a project
definition shadows a global one; otherwise Global starts selected.
In the picker, `e` edits the selected Global manual or Project overlay entry in place;
`d`/Delete removes it. Project base entries stay read-only;
enter/esc/q returns, s saves, and esc/q cancels with dirty-draft discard confirmation.
The add/edit input supports Enter to confirm, Esc to cancel, Backspace to delete,
and Ctrl+U to clear. Editing prefills the current value with the cursor at the end
and preserves its position and add/remove lane. Unchanged edits are no-ops;
empty edits are rejected (use `d`/Delete to remove). The wide table
starts at 84 columns and the cursor-centered viewport follows terminal height.

Global edits target the global definition even when a project copy shadows it;
a warning explains that the copy hides the change here. Project edits target only
`agents.<name>.tools` in `.pi/subagents.json`, with the winning base shown read-only.
In Project's picker, `a` adds an `add` pattern, `x` adds a `remove` pattern, and
`d`/Delete deletes a selected overlay entry; `r` clears that agent's overlay.
Manual patterns are checked only against their target add/remove list; an explicit
add of a base entry is retained, and an exact base entry can be removed with `x`.
Exact-name toggles update the overlay, but cannot enable a tool blocked by a
remove glob (the blocking pattern is shown).

The panel discovers all registered root tools
(active and inactive) on each open and identifies the child-provided
`ask_orchestrator` and `notify_orchestrator` separately. Native `subagent_*` controls are not selectable.
There is no dynamic `*` mode, and `@active` is rejected. The navigable Manual
entries rows show globs and unregistered exact names with this session's match
counts and case hints. Globs are advanced, case-sensitive selections over all
registered tools; unmatched globs contribute nothing at launch, which is expected
when a tool/server is not registered. Adding a registered eligible exact name
checks its checkbox instead. All edits remain drafts until save.

Global save edits only the definition's `tools` field, preserving unrelated
frontmatter, `disallowed_tools` and body bytes. Project save preserves untouched
add/remove entries and other JSON keys, prunes empty overlays, and never edits
Markdown. Writes are atomic with stale-content detection and `.bak-<pid>-<uuid>`
backups; partial saves report changes and allow retry with the original draft.
Running children and ambient root tools are unchanged.

In Project's overview, `c` converts only a copy shadowing a same-name global
definition. Save or discard drafts first. Confirmation summarizes candidate add/remove
entries and names every lost non-tools aspect (description, instructions/body and
other frontmatter fields, including `disallowed_tools`), without dumping values or
body text. Lost content stays in the `.bak` copy. It warns that future tools matched
by global globs now apply.
The candidate adds copy entries absent from the global list and removes exact
names in expanded global tools absent from expanded copy tools (current inventory).
Press `d` to convert or `k`/Esc to cancel without changes. Conversion refuses if
another same-name project definition would remain, or if the candidate overlay
fails to preserve the current effective selection against either the global
definition or the still-present copy, using the current registered inventory.
This comparison includes enabled orchestrator controls and their `disallowed_tools` denials.
After stale checks, it writes the overlay first, then retires the copy to an
exclusive `.bak-<pid>-<uuid>` backup. Overlay-write failure leaves the copy alone;
retirement failure reports partial state with an equivalent tool selection.

An optional host adapter supplies reset defaults and managed-file validation.
Without one, the command works generically and Global `r defaults` is unavailable;
Project `r clear overlay` remains available.
Thoth's adapter applies only to its marked, canonical global `agents/thoth-*.md`
specialists; project and unmanaged definitions stay generic. Explicit reset may
remove manual entries in favor of the adapter's defaults.

The structural protocol uses
`Symbol.for('thoth-agents.pi-subagents.tools-panel.v1')`: a registry with
`version: 1`, an optional `adapter` (`version: 1`, `appliesTo(target, content)`,
`validate(target, content)`, optional `defaultTools(target, content)`), and a
command-ownership `capability` (`version: 1`, `command: 'subagents-tools'`).
Targets contain `role`, `filePath`, and `scope`. Preserve other registry fields
when registering. Incompatible versions are ignored; adapters are discovered
on open and managed validation stays bound across save retries.

Upgrade Thoth and pi-subagents together and `/reload`. New Thoth warns once at
session start when command ownership is absent; new pi-subagents warns when Pi's
registered commands expose duplicate owners from an older Thoth extension.

### Tool allowlist formats

Use an explicit exact-name list by default, and choose exactly one `tools` format per subagent definition.

Comma-separated inline list:

```yaml
tools: read, write, bash
```

Multiline YAML list:

```yaml
tools:
  - read
  - write
  - bash
```

Both examples load the same allowlist: `read`, `write`, and `bash`. Comma splitting applies to `tools` and `disallowed_tools`; scalar fields such as `description` can contain commas without becoming lists.

Every definition's frontmatter must be a strict YAML mapping with unique keys, regardless of whether it declares `disallowed_tools`. Only plain scalars, sequences and mappings are supported: anchors (`&`), aliases (`*`), merge keys (`<<`) and explicit tags (`!`, `!!` or custom tags) anywhere in the frontmatter fail loading with a diagnostic and block same-filename fallback. Quoted strings containing these characters are ordinary text. Quote the wildcard as `tools: "*"` (or `tools: ["*"]`) and quote values containing `: `, such as `description: "worker: x"`. Unquoted `tools: *` and colon-containing plain descriptions are invalid YAML and are not accepted as legacy syntax.

YAML parse errors, duplicate keys, non-mapping/null documents, invalid types for supported fields, name mismatches, malformed `disallowed_tools`, and unreadable files fail definition loading with a source diagnostic and block fallback with the same filename identity. Diagnostics for invalid YAML include quoting guidance. A failed `custom.md` claiming `name: worker` blocks `custom`, not a separate `worker.md`; it cannot act as a worker override. Quoted keys and YAML string escapes are supported; `tools` accepts a comma-separated string or a list of strings.

Globs are manual advanced selections, not the default. Ordinary globs, including `tools: "*"` and `agent_browser_*`, expand at launch against all tools registered in the root session via `getAllTools()` (active and inactive). With compatible MCP discovery, `mcp__`-prefixed globs instead match the child's registry, including late registrations. `*` is an ordinary glob, alone or mixed with exact names; this is broader than the previous active-only behavior. Preserve glob entries when saving or synchronizing rather than expanding them. The removed `@active` selector is rejected with a diagnostic recommending exact names.

The runtime natively excludes only `subagent_*`, for every selection form. Other packages' tools, including `ask_user_question`, `todo` and third-party delegation tools, are selectable unless the definition denies them. Shell-job tools from `@thoth-agents/pi-background-tasks` remain selectable under `*`; its lifecycle passes through by default, and child jobs stop with the child.

With `enable_ask_orchestrator: true` (the default), every child receives the child-provided `ask_orchestrator` unless its `disallowed_tools` denies it. This includes globs (including `*`), explicit lists that omit it, and empty/default selections; even an empty or unavailable root inventory under `*` still yields the enabled injected tools. Disabled or denied names are removed before SDK registration and verification, never reported as missing implementations. The same effective permitted list controls SDK tools, custom-tool injection and registry verification. An empty effective selection fails launch. Independently, `enable_notify_orchestrator: true` injects `notify_orchestrator` under the same selection and denial rules; disabling ask does not disable notify.

Edit `disallowed_tools` manually in the definition file to deny injected tools or trim glob results. For example, either format removes injected `ask_orchestrator` and ordinary `bash`:

```yaml
disallowed_tools: ask_orchestrator, bash
```

```yaml
disallowed_tools:
  - ask_orchestrator
  - bash
```

Thoth-generated specialists use explicit lists that omit the interactive question tool, task-list tool and third-party delegation tools. Only Oracle declares `disallowed_tools`, denying `ask_orchestrator` to preserve independent judgment. The runtime itself is role-agnostic. Thoth synchronization preserves operator `tools` (including globs) and operator `disallowed_tools`, including an explicit empty denial.

These exclusions are not a sandbox: shell and MCP tools can still launch agents indirectly.

For every selection form—explicit lists and globs (including `*`), alone or mixed—a selected tool without a child-loadable implementation is dropped after session creation, and the child runs with the remaining tools. Dropped names are persisted as `dropped_tools` in task and attempt history and shown as a compact warning on running/queued Agents rows in the Work panel, in task details, and in status, result, and completion notifications; they are never listed in the child prompt. If every selected tool is missing, launch fails with the missing-implementation diagnostic. All selections still reject unexpected extra child tools, and unrelated startup failures remain errors.

Exact names and tools matched by globs reach the child even when inactive in the root. For example, `agent_browser_*` includes root-inactive registered browser capabilities that the child may activate. All selections are checked against the child's registered implementations, rather than requiring every selected tool to be active in the model tool list. Selected tools with `deferred` or `codemode` exposure remain callable through Pi's native nested-tool interface. When the effective selection includes the `codemode` tool, lean children load Pi's public codemode extension in mode `on`; scripts can call only the child's selected script-callable tools. Children without `codemode` selected do not load that extension. Excluded and prohibited tools are absent from the child's registered inventory.

If the root's registered inventory is unavailable or an ordinary glob matches no registered tool, that glob contributes nothing; exact names and enabled `ask_orchestrator` and `notify_orchestrator` still apply. There is no fallback to the root's active inventory. Native `subagent_*` controls remain excluded, and `disallowed_tools` applies to every form. Without MCP discovery, launch fails when no permitted implemented tool remains.

With Pi 1.8+ and a compatible stock pi-mcp-adapter, select real tools such as `mcp__context7` or use a `mcp__`-prefixed glob. The child starts the adapter and discovers referenced servers before its first turn, applying its allowlist and denials to late-registered tools. The adapter may also start other servers according to its normal startup configuration. Project servers follow the adapter's headless policy: Pi must trust the project, and the default `ask` policy additionally requires matching saved approval. Children never prompt for approval. If discovery reaches its deadline, the child starts with the tools already available and reports still-missing selections with known server outcomes. Older SDKs or adapters without the protocol use the original root-expanded selection and emit a diagnostic. The generic `mcp` gateway is not added automatically.

Do not mix the formats or declare `tools` more than once:

```yaml
# Invalid: inline and multiline formats are mixed.
tools: read, write
  - bash
```

Invalid definitions are not loaded. On startup or `/reload`, Pi shows a warning with the subagent name, file path, and validation issue. Use either the inline or list format without duplicate keys. The parser accepts frontmatter files with either LF or Windows CRLF line endings.

The markdown body becomes the subagent instructions.

## Project and global config

Choose the narrowest scope that matches the intended behavior:

| Scope | Path | Use it when |
|---|---|---|
| Global defaults | `$PI_CODING_AGENT_DIR/subagents.json`, or `~/.pi/agent/subagents.json` when the environment variable is unset | The setting should apply across projects unless locally overridden. |
| Project-local overrides | `.pi/subagents.json` | This workspace needs different defaults, shortcuts, or tools. |
| One definition | Frontmatter in the selected global/project Markdown definition | Only that subagent needs a tool allowlist or an explicit per-file model/effort override. |

Config resolves as a field-by-field cascade:

`enable_continue` follows the same cascade and defaults to `false`. Because tool exposure is decided when the extension loads, changing `enable_continue` takes effect after `/reload` or a Pi restart.


1. Project `.pi/subagents.json` values win when present.
2. Missing project fields inherit from global `$PI_CODING_AGENT_DIR/subagents.json` or `~/.pi/agent/subagents.json`.
3. Fields missing from both use built-in defaults.

Avoid copying every global value into project config: add only intentional local overrides unless you specifically want to pin inherited values. Changing where the package is installed does not change this cascade.

Named model profiles are stored separately in `thoth/profiles.json`, not in `subagents.json`, and apply by normalized agent name regardless of definition scope. See [Model profile resolution](#model-profile-resolution). The former `model_profiles` field in `subagents.json` is no longer read or written.

### Asking an agent to configure Subagents

You can ask the bundled `subagents-configuration` skill for setup or explanation. If your request does not already name a scope, the agent should explain the cascade and ask whether you want:

1. a global default for every project;
2. a project-local override for the current workspace; or
3. a change to one subagent definition only.

The agent should also ask for unresolved configuration choices—such as which model or effort to use—before editing. Execution mode is not configurable: omitted launch and continuation mode always means `background`; only explicit invocation `mode: "task"` waits. A question about how configuration works is not authorization to change files, and the agent should not edit both global and project config unless you explicitly request both.

Example requests:

```txt
Explain whether default_effort belongs in global or project config. Do not edit anything.
Set default_effort to medium only for this project.
Configure the global reviewer profile, but leave project overrides unchanged.
Give the project-local discovery definition read-only tools without changing other agents.
```

### Config example

The same JSON shape is valid globally or project-locally; place it only in the scope you intend:

```json
{
  "default_model": "anthropic/claude-sonnet-4-5",
  "default_effort": "medium",
  "enable_continue": false,
  "enable_ask_orchestrator": true,
  "enable_notify_orchestrator": true,
  "ask_timeout_ms": 600000,
  "timeout_ms": 1800000,
  "timeout_warning_ms": 180000,
  "max_total_timeout_ms": 3600000,
  "max_timeout_extensions": 3,
  "stall_timeout_ms": 240000,
  "tool_stall_timeout_ms": 900000,
  "stall_suspend_max_ms": 900000,
  "max_concurrency": 5,
  "debug": false,
  "session_resources": "lean",
  "lifecycle_passthrough": [
    "@thoth-agents/pi-claude-bridge",
    "@thoth-agents/pi-antigravity-bridge",
    "@thoth-agents/pi-junie-bridge",
    "@thoth-agents/pi-background-tasks",
    "@thoth-agents/pi-openai-fast",
    "@thoth-agents/pi-image-gen"
  ],
  "history_detail_retention_days": 14,
  "history_panel_shortcut": "ctrl+,",
  "detail_cancel_shortcut": "x",
  "background_handoff_shortcut": "ctrl+h",
  "default_tools": [
    "read",
    "bash",
    "edit",
    "write",
    "grep",
    "find",
    "ls",
    "mem_recall",
    "mem_get"
  ]
}
```

### Config fields

| Field | Default | Description |
|---|---:|---|
| `default_model` | current orchestrator model | Fallback model for all subagents. Format: `provider/model-id`. |
| `default_fallback_models` | none | Ordered fallback model chain used when neither the selected profile entry nor the definition sets `fallback_models`. See [Model fallback chains](#model-fallback-chains). |
| `default_effort` | current orchestrator effort | Fallback thinking effort. Also accepts `default_thinking_level` or `thinkingLevel`. |
| `enable_continue` | `false` | Opt-in gate for new continuations and `subagent_continue` tool exposure. Project values override global values; changing it requires `/reload` or restart before tool availability changes. |
| `enable_notify_orchestrator` | `true` | Independently inject child-provided `notify_orchestrator` unless denied by the definition. Follows the global/project cascade. |
| `enable_ask_orchestrator` | `true` | Gate for always-on child-provided `ask_orchestrator` (unless denied by that definition) and parent `subagent_reply`. Follows the global/project cascade; `/reload` or restart after changes to update parent tool exposure. |
| `ask_timeout_ms` | `600000` | Positive integer reply timeout per question (10 minutes). Waiting suspends `stall_timeout_ms`, but does not pause the execution deadline. |
| `timeout_ms` | `1800000` | Initial execution deadline per subagent attempt (30 minutes); also the default extension amount. |
| `timeout_warning_ms` | `180000` | Warning lead time before the current deadline (3 minutes). Normalized to `0` (disabled) when greater than or equal to `timeout_ms`. |
| `max_total_timeout_ms` | `3600000` | Total execution ceiling including extensions (60 minutes). Raised to `timeout_ms` when lower. |
| `max_timeout_extensions` | `3` | Maximum number of deadline extensions per attempt. |
| `stall_timeout_ms` | `240000` | Inactivity timeout when no tools are active (4 minutes). Suspended during pending orchestrator questions, context compaction, and auto-retry backoff; resuming refreshes both session and active-tool inactivity budgets. |
| `mcp_discovery_timeout_ms` | `15000` | Positive integer deadline for MCP child startup, connections and tool-status synchronization, not Pi's first-turn preflight. Ignored for children without compatible MCP discovery. |
| `tool_stall_timeout_ms` | `900000` | Positive integer inactivity budget per active tool (15 minutes), raised to at least `stall_timeout_ms`. Uses the same numeric normalization, invalid-value fallback, and global/project cascade. Each tool update refreshes that tool's inactivity timer. |
| `stall_suspend_max_ms` | `900000` | Positive integer safety ceiling for each compaction or auto-retry backoff window (15 minutes). Compaction ends on `compaction_end`, including errors/aborts; retry backoff ends on the next session event. Exceeding the ceiling aborts with `stall_timeout` and compaction/retry diagnostics. Uses the same numeric normalization, invalid-value fallback, and global/project cascade as `stall_timeout_ms`. It does not cap pending-question waits; the execution deadline still applies throughout. |
| `max_concurrency` | `5` | Max concurrent subagent tasks per cwd/config pair. |
| `debug` | `false` | Enable bounded runtime/interaction diagnostics in the executing project's `.pi/subagents-debug.log`. Use temporarily and disable after diagnosis. |
| `render_debug` / `renderDebug` | disabled | `{ enabled: boolean, path?: string }` configuration for render diagnostics; default path is `pi-subagents-render.jsonl` in the OS temporary directory. Project `enabled` and `path` fields override global fields independently. |
| `isolation` | `process` | `process` runs each attempt in a separate OS process so synchronous child work doesn't block Pi's event loop. Set `inline` to run subagents in the parent Pi process. See [Process cleanup](#process-cleanup). Project `.pi/subagents.json` overrides global `subagents.json` (`$PI_CODING_AGENT_DIR` or `~/.pi/agent`). An invalid value warns and uses the built-in default. |
| `session_resources` | `lean` | SDK resource loading mode. `lean` uses the subagent markdown body as the nested session system prompt, adds a metadata-only skill catalog, skips prompt templates, themes, and context files, and loads extensions in tools-only/safety-hook mode so allowlisted extension tools remain available without startup context injection. Use explicit `full` only when a subagent intentionally needs the full Pi resource set. Also accepts camelCase `sessionResources`. |
| `lean_skills` | `true` | Enable the lean child skill catalog. Project boolean overrides global; `false` disables it. |
| `lifecycle_passthrough` | `["@thoth-agents/pi-claude-bridge", "@thoth-agents/pi-antigravity-bridge", "@thoth-agents/pi-junie-bridge", "@thoth-agents/pi-background-tasks", "@thoth-agents/pi-openai-fast", "@thoth-agents/pi-image-gen"]` | Trust list: in lean mode, packages with an exact matching nearest `package.json` name retain their full event lifecycle, including startup, shutdown, and model selection. Prompt-shaping events are observe-only as defense in depth, except that a `before_provider_request` return may replace the provider payload (see isolation below); not a sandbox. Project arrays replace global arrays; `[]` disables passthrough. Non-string entries and the adaptive-root package `thoth-agents` are rejected with a warning. `@thoth-agents/pi-openai-fast` keeps passthrough only for children whose runner-selected model is a virtual model (`api: "pi-virtual"`, such as a `-fast` variant); physical-model children skip its startup variant registration. |
| `history_detail_retention_days` | `14` | Any non-negative number of days to retain terminal-task execution detail; fractional values are allowed (for example, `0.5`). `0` disables pruning (including pruning during manual compaction). Project config overrides global config. Metadata, results, usage/cost and session paths are always kept. |
| `history_panel_shortcut` | `ctrl+,` | Shortcut used to open the subagents history/detail panel. Accepts modified Pi-style shortcuts such as `ctrl+<letter>`, `ctrl+,`, `ctrl+shift+,`, or `shift+alt+,`, and also accepts camelCase `historyPanelShortcut`. |
| `detail_cancel_shortcut` | `x` | Shortcut for the subagents history/detail panel to cancel only the currently selected queued/running subagent. `ctrl+...` values are also registered as a Pi shortcut scoped by the active panel, so they still work when the TUI captures control keys; single-letter values are handled by the panel input. Accepts `ctrl+<letter>`, `ctrl+shift+<letter>`, `ctrl+,`, or one lowercase letter, and also accepts camelCase `detailCancelShortcut`. It is ignored when the panel is not active or the selected subagent is already finished. |
| `background_handoff_shortcut` | `ctrl+h` | Shortcut used to send a running task-mode subagent to the background. Accepts `ctrl+<letter>` and also accepts camelCase `backgroundHandoffShortcut`. |
| `default_tools` | see below | Fallback tool allowlist when a definition omits `tools` or sets `tools: []`. Resolved when definitions load: project config overrides global config, then built-in defaults; a non-empty definition list takes precedence. The runner, agent listings, thread views, and tools panel share this selection. Explicit exact-name lists are recommended; supports the same manual globs (including ordinary `*`) over all registered root tools as frontmatter `tools`; all forms drop missing child implementations with a durable warning, failing only if every selected tool is missing. |

While tools are active, ordinary inactivity is checked against each tool's own budget, not the session budget. At tool start, finite positive numeric `timeout` seconds on `bash`/`powershell`, or `timeout_seconds` on any tool, extend the budget to the larger of `tool_stall_timeout_ms` and the declared timeout plus 30000 ms grace, capped at normalized `max_total_timeout_ms`. If both declarations are valid, the larger applies. Invalid, zero, negative, non-numeric, or absent declarations leave the tool budget unchanged; generic `timeout` on other tools is ignored. For example, `bash` with `timeout: 1000` gets 1030000 ms by default. Stall errors identify the applied session/tool budget in milliseconds.

Pending questions, compaction, and auto-retry backoff suspend ordinary inactivity as before. The maintenance suspension ceiling and execution deadline remain independent and can abort earlier; `subagent_extend` changes only the execution deadline, not stall budgets.

Default tools:

```json
["read", "bash", "edit", "write", "grep", "find", "ls", "mem_recall", "mem_get"]
```

These are the seven native Pi tools plus thoth-mem's minimal memory-read tools. Use a narrower explicit definition list for read-only specialists. Missing memory-tool implementations follow the same dropped-tool warning behavior as other tools.

The former UI selector `mode: "opencode" | "claude"` is no longer a supported config field. Do not add it. History/background visibility and task-to-background handoff are available together and are configured independently through their shortcut fields.

Subagent delegation tools are always blocked from subagent tool allowlists, even if listed:

```txt
subagent_run
subagent_list_agents
subagent_status
subagent_result
subagent_list_tasks
subagent_cancel
any tool starting with subagent_
```

## Process cleanup

By default, Pi uses a prewarmed process host when one is ready. If the prewarmed host fails, Pi discards it and tries one cold launch, except when the host reports a different build. If launch or readiness fails, Pi runs the same attempt inline; the readiness deadline is 30 seconds from launch initiation. `subagent_result` details report the startup failure in `cleanup_diagnostics`. Cancellation never triggers inline fallback, and provider or model errors from a ready host still follow the configured model fallback chain.

Restart Pi after rebuilding or upgrading `pi-subagents` to keep using process isolation. Pi keeps the parent bundle in memory, while new hosts start from disk. A build mismatch discards the host and runs the attempt inline with a restart diagnostic instead of retrying the same host build.

Pi cleans up the host when the attempt settles or is cancelled, on session switch or shutdown, and when Pi exits or dies abruptly. This works even when the host is blocked in synchronous code. Process isolation is not a sandbox.

- **Windows:** A kill-on-close Job Object with a parent watcher contains the host and its descendants, including detached children.
- **Linux:** An independent supervisor terminates the host's process group (TERM, then KILL after a short grace). It also makes a best-effort sweep for descendants outside that group. It only signals processes with the exact per-host `PI_SUBAGENT_HOST` entry in `/proc/<pid>/environ` and rechecks process start time immediately before signaling. The recheck and signal are not atomic.
- **macOS:** The supervisor terminates the host's process group. It can report outside-group candidates, but never signals them because macOS `ps` text cannot prove which processes inherited the marker.

A process outside the group can escape if it starts with a cleared or rewritten environment, or if the environment cannot be read. Processes that leave no discoverable evidence may not be reported. When Pi is still running, ambiguous or unreadable candidates are recorded as **unverified**, not as cleaned, in the task's `cleanup_diagnostics` (available in `subagent_result` details).

## Model profile resolution

Named profiles contain model/effort settings for subagents and an optional root orchestrator, not other configuration. Storage:

- Global: `<agentDir>/thoth/profiles.json`, where `agentDir` honors `PI_CODING_AGENT_DIR` and defaults to `~/.pi/agent`.
- Project: `<project>/.pi/thoth/profiles.json`.

Both files use this versioned schema (`orchestrator` is optional, and model and effort fields may be omitted):

```json
{
  "version": 1,
  "active": "fast",
  "profiles": {
    "fast": {
      "orchestrator": {
        "model": "anthropic/claude-sonnet-4-5",
        "effort": "medium"
      },
      "agents": {
        "discovery": {
          "model": "anthropic/claude-haiku-4-5",
          "effort": "low"
        }
      }
    }
  }
}
```

Optional `active` means the global active profile in the global file, or the project pin in the project file. Global active must name a global profile (or `default`); a project pin may name a project or global profile (or `default`).

Selection precedence is **session selection → project pin → global active → `default`**. Inside a project, a project profile shadows a same-named global profile. Missing references produce a warning and fall back to the next level. The reserved, read-only virtual `default` is never stored: it has no overrides, so agents use their definition/shipped values and the fallback chain below.

Session selection is persisted in the Pi session, survives reload/resume, and never writes configuration files. Switching profiles applies at run time to new runs and continuations without rewriting definitions. Agents or fields absent from the selected profile use the same fallback chain.

### Profile orchestrator

An optional `orchestrator: { model, effort }` beside `agents` controls the current Pi session, not a subagent named `orchestrator`:

- Activating with `u`, `g`, or `p` applies the effective profile's orchestrator live.
- New sessions (`new`, or `startup` with no message history anywhere in the session) apply **project pin → global active → `default`**. Resume, reload, fork, and startup with existing message history never apply it.
- A profile without `orchestrator`, including `default`, leaves the session model untouched. A missing or unauthenticated model warns and keeps the current model and effort; unsupported effort is clamped with a notice.

The extension never writes Pi `settings.json`. Native `/model` behavior is unchanged, including any persistence of defaults it normally performs. A profile orchestrator overrides the starting model of new sessions; `/model` changes act as a session override until another profile activation or a new session applies an orchestrator.

Effective subagent model resolution order:

1. Selected profile's `agents[agent].model`
2. subagent frontmatter `model`
3. `default_model`
4. current orchestrator model
5. unresolved

Effective effort resolution order:

1. Selected profile's `agents[agent].effort`
2. subagent frontmatter `effort` / `thinking_level` / `thinkingLevel`
3. `default_effort`
4. current orchestrator thinking level
5. unresolved

If a configured model cannot be resolved, the runner reports an error. With no fallback chain configured, the runner makes one attempt with the selected model, returns `fallback_used: false` on success, and preserves the original failure on error or stall; it does not retry with the orchestrator model. See [Model fallback chains](#model-fallback-chains) for the opt-in per-subagent chain.

## Model fallback chains

A subagent can declare an ordered list of fallback models. When the run on the current model fails with an eligible provider error, pi-subagents continues the **same nested child session** (same task ID, prior turns and tool activity preserved) on the next model, without root intervention. Chains are opt-in: with none configured, behavior is unchanged.

Configure a chain in any of these places (`provider/model-id` entries, in order):

1. Selected profile entry: `agents[agent].fallback_models` in `thoth/profiles.json`.
2. Agent definition frontmatter: `fallback_models` (YAML list or comma-separated string).
3. `subagents.json`: `default_fallback_models`.

```md
---
name: worker
model: openai/gpt-5.2
fallback_models:
  - anthropic/claude-sonnet-4-5
  - google/gemini-2.5-pro
---
```

Precedence is profile entry → definition → `default_fallback_models`; the first source that configures a non-empty chain wins (chains are not merged). Entries equal to the primary model or to an earlier entry are dropped, and invalid entries in frontmatter or `subagents.json` are ignored (an invalid `profiles.json` entry is a store error). `/subagents-model` shows each agent's effective chain with its source (`[profile]`, `[agent]`, `[default]`) and edits only the selected profile's list (see below).

**Eligibility.** The model switches only when the failed attempt is classified as `provider_api_error`, `provider_rate_limit`, `provider_network_error` or `provider_auth_error`, a chain model remains, and neither cancellation nor the task deadline has fired. Failures marked non-retryable (for example request-shape errors) do not switch, except authentication errors. Timeouts and stalls, cancellation, context overflow, interaction failures and any other failure class fail the task as before, as does an exhausted chain, always with the last attempt's exact error. Pi's own same-model auto-retry runs first; fallback starts only after it surfaces the error.

**Execution.** The next model reopens the session file captured from the failed attempt with a short continuation prompt instead of replaying the delegated task, and the attempt number increases. If no session file exists yet, the original task runs on the next model. `timeout_ms` and its extensions are one deadline for the whole task and span all models.

**Overrides.** `subagent_run` has no model parameter. An explicit `model` passed to `subagent_continue` disables the chain for that call. The `subagent_continue` tool guidance "Never auto-switch models" is guidance for the root orchestrator and does not forbid a configured chain.

**Reporting.** The task and results show the current/actual model, `model_source: "fallback"` while a fallback model runs, and `fallback_used: true`. History stores one attempt row per model with its classified failure. The completion message lists each failed model with its category and reason. The failed-model list is kept in memory for the running manager (`fallback_attempts`); durable per-model details are the history attempt rows.

## Debug and interaction bridge logs

Debug logging is disabled by default. Enable it in global or project `subagents.json`:

```json
{
  "debug": true
}
```

When enabled, subagents write local debug/audit breadcrumbs to the executing project's `.pi` directory:

```txt
.pi/subagents-debug.log
```

The log is intended for runtime debugging of delegated sessions and generic interaction handoff issues. Interaction bridge entries include safe metadata such as task id, agent name, request id, kind, requester, prompt presence, and payload presence. They intentionally avoid storing raw private data beyond the bounded task/history surfaces already captured for debugging.

Useful event names:

- `runner_event` — compact SDK event shape observed by the subagent runner.
- `interaction_bridge_payload_detected` — runner found a structured interaction request.
- `interaction_bridge_payload_recovered_from_channel` — runner recovered a request from the shared interaction channel.
- `interaction_bridge_request_detected` — manager received an interaction request from the runner.
- `interaction_bridge_prompt_main_thread` — manager is prompting the main user.
- `interaction_bridge_user_response` — main user response was published for the subagent to consume.

## Tools exposed to the orchestrator

| Tool | Purpose |
|---|---|
| `subagent_list_agents` | List loaded markdown-defined subagents. |
| `subagent_run` | Delegate a task to exactly one subagent. Supports `task` and `background` mode. |
| `subagent_continue` | Enabled only when `enable_continue: true`. Resumes a completed, failed, or cancelled task in the same persisted nested Pi session, with an optional continuation-mode override. |
| `subagent_status` | Get status for a delegated task. |
| `subagent_send_message` | Queue a live message for an owned running background task. |
| `subagent_reply` | When `enable_ask_orchestrator: true`, answer an outstanding child question owned by the current parent Pi session. |
| `subagent_result` | Read the result for a delegated task. |
| `subagent_list_tasks` | List active and persisted delegated tasks for the current cwd. |
| `subagent_cancel` | Cancel a running delegated task. |
| `subagent_extend` | Extend an owned running task's execution deadline within configured limits. |

Only the main orchestrator should call these tools. Subagents are explicitly prevented from calling `subagent_*` tools.

Delegation controls use Pi's `model-only` exposure: they remain active for the orchestrator's model, while native `executeTool` and codemode cannot invoke them.

### `subagent_run`

Parameters:

```ts
{
  agent: string;
  task: string;
  name?: string;
  display_name?: string;
  context?: string;
  mode?: "task" | "background";
}
```

Behavior:

- Invocation mode stays optional. Effective resolution is `input.mode ?? "background"`: omitted mode always runs in background, regardless of definition or configuration. Only an explicit `mode: "task"` waits when the user asks to wait.
- `name` and `display_name` set an optional task display label; non-empty `display_name` takes precedence over `name`.
- `mode: "task"` waits for completion and returns compact task summaries, unless handed off to background manually or on timeout attention.
- Successful task results contain only the last assistant message with non-empty text, not earlier narration or progress notes. A textless trailing message falls back to the latest text message. Continuations select only from the current continuation's messages; earlier text remains in transcript/history.
- `mode: "background"` returns task IDs immediately. Respond to the user and wait for the automatic completion/failure turn; do not sleep, poll status, or fetch results just to wait. Use status/result tools only when you explicitly need an intermediate status or stored result.
- Batch input is intentionally unsupported: call `subagent_run` once per subagent so each delegation has an isolated lifecycle, result, and failure surface.
- Double Escape during task-mode execution cancels running subagents and aborts the main turn.

Examples:

```ts
// Omitted mode: always background.
{ agent: "analyst", task: "review the plan" }

// Explicit request to wait: task mode is preserved.
{ agent: "reviewer", task: "review the plan", mode: "task" }
```

### `subagent_continue`

`subagent_continue` is disabled by default. Set effective `enable_continue: true` and then `/reload` or restart Pi before expecting the tool to appear.

When effective `enable_continue` is `false`, the tool is not registered, direct or stale continuation attempts receive a generic unavailable response, historical task and continuation records remain visible, and failed/cancelled/interrupted/stopping terminal results plus terminal background notifications do not recommend continuation. Total-timeout partial context still reports `subagent_continue: disabled`; other terminal output does not mention the tool.

Parameters:

```ts
{
  task_id: string;
  prompt: string;
  mode?: "task" | "background";
  model?: string;
  effort?: "off" | "minimal" | "low" | "medium" | "high" | "xhigh";
}
```

Behavior:

- Continuations keep the same `task_id` and exact persisted nested Pi session.
- New continuations and continuation guidance are available only while the task cwd resolves `enable_continue: true`.
- Effective continuation mode resolves once as `input.mode ?? "background"`. Only an explicit `mode: "task"` waits.
- `mode: "task"` waits, renders `(task)`, and remains eligible for manual `ctrl+h` handoff.
- `mode: "background"` returns immediately, renders `(background)`, and relies on the automatic completion notification.
- The shared Work panel shows an `Agents · N running` section while work is active, with one compact row per eligible task and `+N more` counting only eligible overflow. Live tasks and current-prompt failures remain eligible, alongside at most the 3 latest current-prompt completions; earlier terminal tasks stay in history. While idle with no live tasks, it collapses to `Agents · N done · M failed` using session totals. Each row shows a running braille animation (or a distinct queued/terminal glyph), agent, concise task label and tool uses, lifetime input/output tokens, context percentage, average output speed (`N tok/s`) and active elapsed time, plus task cost. Metrics use semantic icons in nerd/unicode modes and text labels in ASCII; reserved widths keep wrapping stable across number-format boundaries. Running/queued rows retain a warning-colored `⚠ N dropped` count when tools were dropped. The task label truncates before warnings and metrics; narrow widths move metrics to continuation rows. Token counts exclude caches. Output speed divides accumulated measured assistant output tokens by generation time, excluding tools and compaction; its counters persist across continuations. Unavailable live values show `?`, while measured zeroes remain visible; persisted history rows omit missing metrics and separators. Resolved model, activity and other details remain in the existing task panel. With an empty root editor, press ← to focus Work, ↑↓ to select across sections, Enter to open the selected task (or history on the collapsed Agents line), or x twice to cancel a running task. Esc/→ return to the editor. Unfocused ↑↓ retain prompt history, and overlays, dialogs and the task panel receive their keys. The pi-core host alone owns the Work widget, navigation listener and running-only refresh lifecycle. Separate foreground task-mode double-Escape and manual handoff listeners reuse the host's editor-focus, overlay and suspension guard without requiring empty input; without an installed Work host they retain their existing handling.
- Omitted continuation mode always runs in background, regardless of the previous attempt's mode, agent definition, or configuration.
- Model and effort overrides still require an explicit user decision before use.

### Timeout attention and `subagent_extend`

Launch and continuation prompts show the execution window's start, current deadline, and hard ceiling as ISO 8601 timestamps, plus approximate minutes remaining. This applies to inline and process-hosted children. Model fallback shares the existing window; `subagent_continue` starts a fresh one.

Before the current deadline, the root receives one automated `subagent-attention` notification with remaining time, extensions used/remaining, recent progress/checkpoint updates, and a partial output preview tail. Blocking task-mode runs/continuations in the same parent session are automatically handed off to background before attention delivery, returning control to the parent without `ctrl+h`. Held notices are dropped if the attempt or deadline is no longer current. Like other subagent notifications, attention is child input, not user authorization.

For background runs, a best-effort checkpoint steering request gives the child approximate minutes elapsed and remaining. It asks the child to report done/pending work and touched files through `notify_orchestrator({ message: "..." })`, then continue working. The request is sent only when `notify_orchestrator` is verified for the current attempt. Enqueue does not prove consumption or that a checkpoint arrived.

```ts
{ task_id: "subtask_reviewer_...", extra_ms: 600000 }
```

Root-only `subagent_extend({ task_id, extra_ms? })` grants time only to a running task owned by the exact originating parent session. Omitted `extra_ms` defaults to `timeout_ms`; explicit values must be positive integers. Grants are clamped to `max_total_timeout_ms` and limited by `max_timeout_extensions`. Unknown, foreign, terminal, stopping, or already-expired tasks are rejected, as are exhausted extension counts or ceilings. Extend only on evidence of useful progress; silence leaves the deadline in force.

A successful extension attempts to steer a live background child with the new deadline and hard ceiling. The result includes `child_notice: sent` if steering was accepted (not proof the model received it), or `child_notice: skipped` if the notice was inapplicable, unsupported, or could not be sent. The extension stands either way.

On total timeout, the task remains `failed` with category `total_timeout`. Completion notifications and `subagent_result` include partial context: received progress/checkpoints, preview tail, extensions used, nested-session availability, and whether `subagent_continue` is enabled. This is not a final result or a guarantee of resumability; continuation remains opt-in.

### `subagent_send_message`

Use `subagent_send_message` only for a running background task owned by the exact originating parent session. Successful enqueue is not delivery.

```ts
{ task_id: "subtask_reviewer_...", message: "Please include the missing constraint." }
```

Successful response:

```json
{
  "status": "queued",
  "task_id": "subtask_reviewer_...",
  "pending_message_count": 1,
  "message": "Message accepted into the steering queue; this does not prove model consumption."
}
```

Rejected ownership/runtime examples:

```json
{
  "status": "rejected",
  "reason": "not_owner",
  "message": "Only the exact originating parent Pi session may message this live background task."
}
```

```json
{
  "status": "rejected",
  "reason": "unsupported_runtime",
  "required_pi_version": ">=1.5.0",
  "detected_pi_version": "1.4.9",
  "message": "Live background messaging requires Pi runtime >=1.5.0; detected 1.4.9."
}
```

Live-message requirements, visibility, and lifecycle:

- Live steering requires Pi runtime `>=1.5.0` and an available nested SDK `session.steer(...)` bridge. Compatibility is detected from the Pi SDK version already loaded by the runner; known old or unknown runtimes fail closed.
- Ownership is exact: only the parent Pi session that launched the currently running background attempt can send to it. Continuations rebind ownership to the parent session that starts that attempt.
- A same-parent message may be accepted before the nested steering bridge is ready. It remains in a bounded pending queue and is forwarded exactly once when readiness is established.
- `status: "queued"` proves queue acceptance, not model consumption. The owning `/subagents` task detail timeline renders each message chronologically as queued and then consumed when the SDK confirms consumption, including FIFO handling of identical message text.
- When the bridge is ready, the tool awaits Pi's asynchronous steering acknowledgment. `status: "handled"` means an input extension handled the message, clears its pending delivery expectation, and does not prove model consumption. A native rejection returns `status: "rejected"` with `reason: "enqueue_failed"` and removes that message's pending entry. Pre-ready acceptance remains queued until the bridge forwards it; a later failure contributes to the terminal undelivered count.
- Active `subagent_status` surfaces `pending_message_count`. Terminal `subagent_result` and completion notifications surface `undelivered_message_count`, including `0`.
- Pending queue entries are discarded on completion, cancellation, shutdown, restart, or continuation; they are not replayed into a new attempt.
- Message text is private to the owning task detail timeline and persisted task-detail snapshot. Lists, widgets, completion notifications, result summaries, logs, and unrelated parent sessions expose only safe counts/metadata.
- Live task-mode rendering shows the latest three safe activity labels; the compact Work panel shows task labels and metrics, with activity available in task details.

### `subagent_reply`

```ts
{ task_id: "subtask_analyst_...", request_id: "question-uuid", message: "Keep runtime scope only." }
```

Only the exact originating parent Pi session may reply. `request_id` may be omitted only when that task has exactly one pending question. Unknown tasks, unknown/stale requests, ambiguous replies, unavailable caller identity, foreign sessions, and empty replies return clear errors without consuming a question. A successful reply resolves that child tool call with the reply text; it is not a steering message or a new child session.

Questions arrive as automated `subagent-question` messages with task id, agent, UUID request id, and question text. They trigger a parent turn, or are steered at the busy root's next turn boundary, like completion notifications. They are subagent input, **not user messages or user authorization**. The orchestrator may ask the human a material decision with its own user-question tool before answering through `subagent_reply`.

## Tools exposed only to selected children

### `ask_orchestrator`

```ts
{ message: "Does the approved scope include a migration?" }
```

- The tool is injected in-process for every child when `enable_ask_orchestrator` is true unless denied by `disallowed_tools`, regardless of `tools` selection; it is not registered for the root.
- It always uses `model-only` exposure: direct model calls work with or without codemode, but scripts and native nested-tool calls cannot invoke it.
- A question blocks until the parent replies, and the child may ask repeatedly in the same live session. Replies are correlated by task id and UUID request id.
- Each question rejects on `ask_timeout_ms` expiry, task cancellation, or session shutdown. Waiting suspends stall inactivity (`stall_timeout_ms`); the inactivity budget resumes after the last pending question ends. The execution deadline continues while waiting; only `subagent_extend` grants more time within the configured bounds, so long human escalation can still exhaust the task's total budget.
- `subagent_status` and `subagent_list_tasks` expose `pending_question_count`, `pending_questions` (`request_id`, `message`, `created_at`), and recent `progress_updates` in compact details and text. Pending questions are live-only and cannot be answered after the parent session ends.
- Use questions for material alignment or decisions, not as a substitute for the child's own discovery, and never to delegate. This channel does not change the separate human interaction bridge described below.

### `notify_orchestrator`

```ts
notify_orchestrator({ message: "Discovery complete; implementation is underway." })
notify_orchestrator({ message: "The required fixture is missing.", kind: "problem" })
```

- Injected for every child when `enable_notify_orchestrator` is true (default), unless denied by `disallowed_tools`, independently of `enable_ask_orchestrator` and the tool selection form. Oracle can notify while ask remains denied.
- `kind` is optional. Omit it or use `"progress"` for routine updates and checkpoints. Progress does not send a parent message or trigger a root turn. The latest five `progress_updates` are available in task details, status/list tools and timeout context.
- Use `kind: "problem"` for task or environment problems such as a missing file, broken credential, or silently failing tool. It records the report like progress and requests a root turn via a `subagent-problem` notification that identifies the task and marks the report as child input, not a user instruction or authorization. Neither kind waits for a reply; keep working where possible.
- If the root is busy, the notification waits for its next completed turn boundary (or settlement after an aborted or failed turn). Repeats of the pending report collapse, and each session/task has at most one pending wake through the root turn that consumes it. Stale or foreign reports are dropped before handoff to Pi; after handoff there is no recall guarantee.
- Like ask, notify is child-only and `model-only`: codemode scripts cannot invoke it. `ask_orchestrator` still takes only `{ message }` and carries blocking questions.

## Commands and shortcuts

| Entry point | Description |
|---|---|
| `/subagents` | Open the session-focused TUI subagent history panel. |
| `/subagents-history-compact` | Explicitly prune expired execution detail and reclaim database disk space with VACUUM; report database + WAL sizes before and after. |
| `/subagents-model` | Manage named model profiles and select them for the session, project, or globally. |
| `/subagents-tools` | Toggle tools and add/edit/remove manual names or globs in resolved global or project definitions; reset requires adapter defaults. |
| `ctrl+,` | Open the TUI subagent history panel by default. Configurable via `history_panel_shortcut` in `subagents.json`. |
| `x` | Confirm cancellation of the selected queued/running subagent. Configurable via `detail_cancel_shortcut` in `subagents.json`. |
| `ctrl+h` | Send the running task-mode subagent task to the background by default. Configurable via `background_handoff_shortcut` in `subagents.json`. |
| `ctrl+o` | Expand or collapse rendered tool output and subagent responses in Transcript. |
| `ctrl+t` | Show or hide assistant thinking blocks in Transcript, using Pi's `app.thinking.toggle` keybinding. |

### History panel

`/subagents` groups executions under Needs attention, Running, Completed and
Failed, newest first within each group. Select with ←/→ or the mouse; Enter/Space
on a group header collapses or expands it. `/` filters by name, agent or status;
Enter keeps the filter and Esc clears it before closing.

Views: `1` Result, `2` Transcript, `3` Prompt, `4` Tools, `5` Metrics. Terminal
tasks open in Result; active tasks open in Transcript. Tools shows retained calls
with failures first; missing execution detail is explicitly marked unavailable.
↑/↓, PgUp/PgDn and the wheel scroll; `g`/`G` or Home/End jump to top/bottom.
Transcript follows live output at the bottom. In every view, `i` toggles labeled
usage, timeout, session and full-task details.

Eligible actions appear in the footer: `x` cancel (queued/running), `e` extend
(running, current session, extensions remaining), and `y` copy Result text.
Cancel and extend require Enter to confirm or Esc to back out; extend uses the
configured default increment. Copy uses OSC 52, best-effort: terminals may silently
reject it, and no tmux passthrough is attempted. Outcomes or failures appear
briefly in the panel. Pending questions are read-only: answer, send messages or
continue tasks from the main chat with root, never from this panel.

`?` toggles binding help. Esc, `q`, Ctrl+C or the clickable `✕ Close` closes the
panel (Esc first dismisses help or clears a filter). `/todos` and `/bg` share this
close/help chrome, not the subagents groups, filter, views or actions.

`/subagents-model` shows profiles with global/local scope, shadowing and session/project/global active markers. Its sidebar appears at 90 columns or wider; narrower terminals use a stacked layout. The sidebar's “markers (not keys)” legend describes state: ● effective, S session, P project pin, G global active, ~ shadowed. Browsing does not activate a profile. The orchestrator is the first detail row (read-only in `default`, shown as “session model” when unset); a drift indicator shows when the effective profile's orchestrator differs from the current session model/effort.

Fallback chains: every agent row with a chain shows its source marker (`[profile]`, `[agent]`, `[default]`) and a width-bounded preview of the chain, at every width: an aligned `fallbacks` column when the table fits, otherwise `name model effort [source] chain` with the model/name cells shortened first (below 41 columns the marker abbreviates to `[prof]`/`[agt]`/`[def]`). The invariant is the marker plus at least four characters of the first fallback. The selected-row footer lists the full ordered chain, word-wrapped; a model id wider than the panel is split across rows, and if the panel is too short for the footer a `… +N more · f to view` row says so. Press `f` on an agent row to edit that profile's own list (an empty list shows the inherited chain as read-only rows): `a` appends a model through the provider/model picker (the primary and existing entries are refused), `d` deletes, `[`/`]` move up/down, `c` clears the list so the chain is inherited again (there is no "disable"), and Esc/q returns. The list shows the stored entries (indices for `d`/`[`/`]` are raw) but numbers them like the runtime: an entry equal to the current primary or a duplicate of an earlier entry is marked `skipped (primary)`/`skipped (duplicate)` and the rest show their effective ordinal (`3/11`); the detail view says `3 of 11 effective` or `skipped: same as primary`. Long ids are shortened in the middle so the distinguishing suffix stays visible; Enter or `v` on a row opens a read-only detail view with the whole id (wrapped by cells), its position and its source, and Enter/Esc/q returns to the same row. On the `default` profile `f` opens the same list and detail views read-only (`a`/`d`/`[`/`]`/`c` explain that `default` cannot be edited; `m`/`e` there still offer a new profile). Edits are unsaved until `s`; a cleared list is omitted from `profiles.json`.

| Key | Action |
|---|---|
| ←/→ | Browse profiles. |
| ↑/↓ | Select the orchestrator or an agent. |
| Home / End | Select the first / last detail row. |
| Enter | Edit the selected row's model/effort. |
| `m` / `e` | Edit model only / effort only. |
| `o` | Copy the current session model/effort into the selected profile's orchestrator as an unsaved draft; save with `s`. |
| `n` / `c` | New from default / clone selected profile; choose global or project scope. |
| `s` | Save the selected profile's draft or edits without closing. |
| `r` / `d` | Rename / delete a profile. |
| `u` | Toggle this Pi session's selection. |
| `g` | Toggle global active. |
| `p` | Toggle this project's pin. |

Overview letter commands in the table are case-insensitive: `S` saves, `G` toggles global active (not last-row navigation), and so on. In the model picker, Backspace deletes one search character and Ctrl+U clears the search. Ctrl+U also clears new/rename name prompts.

Pressing `u`, `g`, or `p` on that pointer's current selection clears it and applies the resulting effective profile's orchestrator, if set. Picker “reset” restores default's effective model or effort for that agent. On `default`, `o` offers creating a new profile.

New and cloned profiles are in-memory drafts until `s` and cannot be activated before saving. Saving an unedited new profile stores a full copy of default's effective model/effort for every listed agent; saved profiles are self-contained snapshots. Editing `default` offers creating a new profile instead; it cannot be renamed or deleted. Renaming carries session, project pin and global active pointers that resolve to the profile to its new name; deleting confirms and clears those pointers. Closing with unsaved changes asks for confirmation.

Both list editors use pi-core's shared shell with selectedBg rows, terminal-cell width handling, cursor-centered viewports, wheel navigation and dirty-discard confirmation. Native CSI-u/kitty keys work without per-panel bindings. The overlay host releases regular-mode mouse reporting on close, rejection or disposal; fullscreen-owned tracking is unchanged. The tools table uses a wide layout at 84 columns.

Non-overlay fallbacks (`ui.select` and non-TUI) support profile listing and activation only; `ui.select` sets selections without toggling them off. To edit without the overlay, edit the appropriate `thoth/profiles.json` file directly, or `tools` in the selected Markdown definition.

## Task history

Task history is stored in a global data/cache location, while each row remains scoped by project `cwd`:

```txt
$XDG_DATA_HOME/pi/subagents/subagents-history.sqlite
```

Fallback:

```txt
~/.local/share/pi/subagents/subagents-history.sqlite
```

Environment overrides:

```bash
PI_SUBAGENTS_HISTORY_DB_PATH=/absolute/path/to/subagents-history.sqlite
PI_SUBAGENTS_HISTORY_HOME=/absolute/path/to/subagents-history-home
```

Nested SDK sessions are persisted under `<history-home>/sessions`, enabling
opt-in continuation. In-memory session creation is only a compatibility fallback
when the SDK lacks `SessionManager.create`.

The history DB stores:

- task metadata;
- status and timestamps;
- model/effort used;
- usage stats when available;
- result/error/output preview;
- delegated user prompt and context;
- the latest attempt's execution detail: system prompt, transcript and compact thread snapshot.

Attempt rows retain metadata and results, not duplicate execution detail. New
writes do not append task events. Deferred maintenance after session start clears
legacy attempt detail and events, and clears execution detail for terminal tasks
older than `history_detail_retention_days` (default **14**; any non-negative number
of days, including fractional values; `0` disables pruning).
Age uses last activity, then end/start/creation time. Queued, running and stopping
tasks are never pruned. Task rows, prompts/context, results, errors, timestamps,
usage/cost and nested session paths are kept. Expired detail is marked in the
history panel; the final response remains available. Maintenance is deferred at
least 30 seconds after session start and waits while any subagent in this process
is queued, running or stopping. If activity starts between batches, the same pass
resumes when the process becomes idle, unless its owning session context is
replaced or shut down, or explicit compaction cancels the paused pass. A cancelled
pass releases the hourly throttle so a later session start can retry. It uses
small background slices with adaptive batches and pauses for terminal input and
timers, including the first pass after upgrading a large history. Individual
synchronous SQLite calls can still exceed the slice target. It skips busy
databases and is otherwise throttled to at most one pass per hour per process,
requested by a later session start; there is no recurring timer.

### `/subagents-history-compact`

Pruning makes space reusable inside SQLite; only this explicit command reclaims
file space with `VACUUM`. Run it when you need to reclaim disk space from a large
history database; it never runs automatically. The command uses the current
project's retention setting for the shared history database, across all projects;
with retention `0` it only compacts, without pruning.

Close other Pi processes or database viewers using this history database first,
and preferably let active subagents finish. The command cancels local maintenance
paused for subagent activity and waits for other in-flight maintenance to settle;
an executing batch finishes normally. It suspends new maintenance/history access
and closes this process's history connections. It then acquires SQLite exclusive
access **before any pruning**, retains it across all pruning commits and `VACUUM`,
and releases it by closing its dedicated connection. Other established WAL
connections or write locks cause refusal without data changes; newly arriving connections
cannot initialize or write until exclusion is released. A writer whose busy
timeout expires receives a persistence error rather than losing committed rows.
Normal local history access reopens lazily afterwards, including after failure.

**VACUUM can need up to twice the database size in free disk space.** Reserve that
space and ensure the database directory is writable. Space/IO failures report
this warning; pruning may already have completed even if `VACUUM` fails. Success
reports `History compacted (database + WAL): <before> bytes → <after> bytes.`,
including the `-wal` file in both measurements. SQLite compaction does not delete
session JSONL files or subagent artifacts.

When `debug: true` is configured, the extension also may write debug diagnostics to:

```txt
.pi/subagents-debug.log
```

History and debug logging are best-effort: failures to persist them should not break delegation.

## Generic interaction handling

Subagents run in isolated sessions, but any human interaction must happen on the main thread. The extension uses one generic protocol for all such cases.

A subagent-side tool or extension can publish or return an interaction request:

```json
{
  "type": "interaction_required",
  "requestId": "req-123",
  "kind": "operator-decision",
  "origin": "subagent",
  "requester": { "subagentName": "analyst", "taskId": "subtask_..." },
  "prompt": {
    "title": "Choose strategy",
    "message": "How should the subagent continue?",
    "choices": ["safe", "fast"]
  },
  "payload": { "any": "structured data needed to answer" },
  "response": { "expected": "choice" }
}
```

The parent manager surfaces the request to the main thread, collects a response with `select`, `confirm`, `input`, or `editor`, publishes:

```json
{
  "type": "interaction_response",
  "requestId": "req-123",
  "status": "answered",
  "value": "safe"
}
```

Then the subagent is retried so the subagent-side tool/extension can consume the response and continue. For unknown or rich interaction kinds, the parent falls back to an editor with the request payload so the user can return arbitrary text or JSON.

Background subagent tasks cannot request interactive main-thread handling. Rerun in `task` mode if human interaction is needed.

## Prompt and memory behavior

In the default `lean` mode, the runner treats the subagent markdown body as the nested session system prompt. The delegated user prompt contains only the orchestrator-provided context and task. The runner does not inject `AGENTS.md`, workflow skills, memory startup context, or generated memory constraints into the delegated user prompt.

Lean children discover a metadata-only skill catalog (name, description, exact file location) through native discovery for their cwd: user skills, configured packages including manifest `pi.skills`, and trusted project `.pi/skills` and ancestor `.agents/skills`. The SDK appends the catalog to the specialist system prompt when `read` or `bash` is available; skill bodies are loaded only on demand. `disable-model-invocation` skills are hidden.

Optional definition frontmatter `skills: [tdd, "review-*"]` filters skill names using glob patterns; omission includes all discovered skills, and `skills: []` includes none. Global/project `subagents.json` accepts `lean_skills: false` to disable catalogs (default `true`, project overrides global). Explicit skill paths in assignments remain valid.

Discovery is offline: missing packages are skipped, never installed, including during loader reload. Child settings are separate from the parent. Children use Pi's nearest persisted project-trust decision for their cwd, including explicit distrust. A child at the same cwd also respects a live parent-session denial. With no saved decision, children within the parent's canonical project reuse its session trust; other cwd values default to untrusted. Unavailable SDK discovery/trust APIs, skipped packages, validation errors and unmatched filters produce task-details/transcript diagnostics, not invented entries. Lean children still omit context files, prompt templates, themes, append-system files and root lifecycle injection. Full resource mode retains normal discovery for other resources.

In-process children in both resource modes skip extensions marked `@orca-managed-pi-extension`: Orca's UI/status extensions belong to the root session, and loading their factories in children can retain completed sessions through process-global callbacks. Root extensions and the root's child-lifecycle status bridge are unaffected. On Orca v1.4.258 or newer, a session-scoped liveness provider also prevents native-chat idle eviction while that session has queued, running, or stopping background subagents. Providers are independent of UI/status ownership: headless sessions whose extension lifecycle runs register only for their own session and release their provider on shutdown.

In lean mode, non-listed extensions keep tools/safety-hook isolation: selected extension tools and tool-safety hooks (`tool_call`, `tool_result`, and `user_bash`) remain available; other handlers are stripped, except `session_shutdown` for load-time provider owners. Packages in `lifecycle_passthrough` retain **all event handlers**, including `session_start`, `session_shutdown`, and `model_select`. Child startup (`reason: "startup"`) is normally awaited after parent provider replay and tool-selection verification, before the first prompt. Compatible MCP children verify after bounded startup and discovery. Of the adapter's hooks, only startup is retained in ordinary lifecycle emission; its shutdown gets an independent five-second bound before ordinary teardown. Startup handler errors are non-fatal task-history diagnostics. Teardown emits shutdown once per child before disposal, including failure, cancellation, timeout, and verification failure (where startup has not yet run); generic cleanup remains best-effort with a five-second bound. The listed background-task fork runs its shutdown handlers once first, using the public child context and an independent ten-second bound per handler, so a stalled handler in another package cannot skip child-job cleanup before disposal.

For listed packages, `before_agent_start`, `agent_start`, `turn_start`, `context`, `context_with_system`, `input`, `before_provider_request`, and `before_provider_headers` are observe-only: each invocation receives its own clone of event data, with opaque live members such as `AbortSignal` and functions passed through, unchanged context, and its awaited return discarded, except `before_provider_request`: its handler still receives a clone, but a non-`undefined` return replaces the provider payload (this is how `@thoth-agents/pi-openai-fast` sends `service_tier: "priority"` in children). All other events pass unchanged. This is defense in depth, **not a sandbox**: the list trusts packages with the child's live `SessionManager` and Pi API. A listed extension can still change the child session or prompt through those APIs. Do not list untrusted extensions. The adaptive-root injector package `thoth-agents` can never receive passthrough and is rejected with a config warning.

Package identity uses the nearest manifest of the real extension file, stops at the first manifest, and fails closed on missing, unreadable, or invalid manifests. Commands, flags, and shortcuts remain stripped in lean mode; full resource mode is unchanged.

The default list contains `@thoth-agents/pi-claude-bridge`, `@thoth-agents/pi-antigravity-bridge`, `@thoth-agents/pi-junie-bridge`, `@thoth-agents/pi-background-tasks`, and `@thoth-agents/pi-openai-fast`; explicit `[]` disables it, and a project array replaces the global array. These listed packages receive their full lifecycle in lean children, except that `@thoth-agents/pi-openai-fast` participates only when the child's runner-selected model is virtual (for example a `-fast` variant, including one inherited from the root). Physical-model children skip its per-session registration of every fast variant, which otherwise rebuilds the child's model catalog once per variant at launch; switching such a child to a fast variant through an extension is therefore unsupported. Use `@thoth-agents/pi-background-tasks` for shell jobs: child jobs stop on completion, cancellation, error, or parent-driven teardown (including root reload), without stopping sibling or root jobs. Explicit trust lists must include the fork to retain this cleanup; passthrough is not a sandbox. An Antigravity child starts its Pi-tool MCP bridge lazily when using an `antigravity` model (at startup, model selection, or before its first provider stream), with private per-instance discovery by default. Children that never use Antigravity do not start a bridge or a persistent agy process; loading the Antigravity bridge with a missing/stale model catalog cache may still run a bounded transient `agy models` probe.

Memory behavior should be specified in each subagent markdown definition. A subagent can use memory only when its tool allowlist includes the relevant memory tools.

Context7 access is controlled by each subagent definition's tool allowlist. Grant external documentation tools only to agents that need them.

## Bundled resources

This package bundles:

- `dist` — the compiled Pi extension runtime, loaded through `./dist/index.ts`.
- `skills/subagents-configuration/SKILL.md` — configuration guidance for agents that need to explain, create, or edit subagent definitions and global/project settings. It requires explicit scope selection and unresolved behavior decisions before edits.
- `README.md`, `LICENSE`, and `CHANGELOG.md`.

Subagent definitions are intentionally user/project configuration, not hard-coded package behavior. Add them globally in `$PI_CODING_AGENT_DIR/agents/*.md` or `$PI_CODING_AGENT_DIR/subagents/*.md`, or project-locally in `.pi/agents/*.md` or `.pi/subagents/*.md`. Do not inspect `node_modules/@thoth-agents/pi-subagents/agents` for definitions; that path is not part of the package design and may not exist.

## Development

This package is a member of the thoth-agents pnpm workspace; the root `pnpm-lock.yaml` pins the development Pi SDK and TUI to `1.11.0`. Run focused native SDK and renderer checks with the same version. Restore the locked tree with `pnpm install --frozen-lockfile` from the repository root before final validation.

Install dependencies once, from the repository root:

```bash
pnpm install
```

Run tests:

```bash
pnpm --filter @thoth-agents/pi-subagents run test
```

Run typecheck:

```bash
pnpm --filter @thoth-agents/pi-subagents run typecheck
```

Verify the package contents:

```bash
pnpm --filter @thoth-agents/pi-subagents run pack:dry-run
```

Run the full local check:

```bash
pnpm --filter @thoth-agents/pi-subagents run check
```

### Workspace releases

This package is published to npm by the root `v*.*.*` tag release workflow
together with the other `pi-packages/*` packages, after the workspace build.
`@thoth-agents/pi-core` is a `workspace:^` development dependency bundled into
`dist/index.ts`, not a separate runtime dependency. The workflow publishes with
`--ignore-scripts`; `prepublishOnly` builds and checks for manual publishes.

## Related project docs

- `README.md` — package usage, configuration, and development notes.
- `skills/subagents-configuration/SKILL.md` — subagent configuration policy.
- Pi package docs — `docs/packages.md` in the Pi coding-agent distribution.
