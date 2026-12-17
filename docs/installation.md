# Installation

Thoth supports OpenCode, Codex, Claude Code and Pi. The root works directly by
default. It can assign one bounded outcome to Worker or request independent
judgment from Oracle. These CLI flows include companion setup;
[Codex also runs directly from its native plugin](codex-install.md).

## Requirements

- Node.js `>=22.19.0`
- One supported harness installed separately
- Permission to install/trust the selected plugin
- Network access during installation for the plugin, external skills, and
  provider-owned thoth-mem setup

The six thoth-owned workflow skills are packaged. Codex and Claude discover
them through their native plugin managers; OpenCode >=2.3.0 registers them
directly from the installed package. The installer obtains the four mandatory
external skills from their canonical repositories with `npx skills add`, then
published CLI installs invoke thoth-mem's public setup command. An explicit local Pi
package install omits that provider step. Once installed, workflow operations load local
contracts and provider guidance without consuming either CLI or the network.

Nested package installation is non-interactive: the CLI confirms both `npx`
package acquisition and the `skills` operation explicitly. On Windows it passes
each complete `npx` command as one `cmd.exe /c` payload and invokes the
extension-neutral `codex` command, supporting both standalone `codex.exe` and
npm's `codex.cmd` shim. Linux and macOS execute those commands directly.

## Supported flow

| Harness | Native/plugin step | Complete assisted setup |
| --- | --- | --- |
| OpenCode | `npx thoth-agents@latest install --agent=opencode` configures thoth-agents, registers package-owned skills and installs external skills, and sets up thoth-mem | Restart, then `/thoth-init` in each repository for minimum `.thoth/` governance |
| Codex | `npx thoth-agents@latest install --agent=codex` registers the marketplace and installs the plugin through Codex's native manager | The CLI adds external skills and thoth-mem; review hook trust, restart, then `$thoth-init` per repository |
| Claude Code | Add the central marketplace and install `thoth-agents@thoth-plugins` | `npx thoth-agents@latest install --agent=claude` installs external skills and thoth-mem; restart, then `/thoth-agents:thoth-init` per repository |
| Pi | `npx thoth-agents@latest install --agent=pi` installs and proves the executing first-party package before `npm:@thoth-agents/pi-subagents@>=0.3.0`, the research/interaction and task-list packages, plus `npm:@thoth-agents/pi-thoth-theme@>=0.3.0`, `npm:@thoth-agents/pi-background-tasks@>=0.3.0`, `npm:@thoth-agents/pi-sidebar@>=0.3.0` and `npm:@thoth-agents/pi-contained-shell@>=0.1.0` | The package injects one bounded adaptive-root block, configures lean child resources with continuation disabled, synchronizes Explorer, Worker and Oracle, exposes its owned skills, and the CLI invokes provider-owned `thoth-mem setup pi` |

## Common CLI options

| Option | Meaning |
| --- | --- |
| `--agent=opencode\|codex\|claude\|pi` | Select the installation target. |
| `--local-package-root=PATH` | Install a built local package root for Pi; the normalized path must be absolute, requires `--agent=pi`, and omits thoth-mem setup. |
| `--local-pi-runtime-root=PATH` | Use a local checkout of the Pi delegation runtime; the normalized path must be absolute and requires `--agent=pi`. Intended for local development. |
| `--dry-run` | Print native-manager and thoth-agents plans; published installs also invoke thoth-mem with its zero-write `--plan` mode. |
| `--reset` | Repair only thoth-agents-managed targets; it never becomes thoth-mem `--force`. |
| `--no-tui` | Force the non-interactive path. |
| `--scope=user\|project` | Install scope for `install`, `update`, `sync` and `status`; default `user`. Codex rejects `project`. See [Project scope](#project-scope). |
| `--project-root=PATH` | Absolute project root for `--scope=project`; defaults to the current directory. |

## OpenCode

Stable OpenCode **>=2.3.0** is required (v1 is not supported). Install and applied
Update reject missing, unparseable, prerelease or older hosts before writing
configuration.
Config lives in `OPENCODE_CONFIG_DIR` when set, otherwise
`${XDG_CONFIG_HOME:-~/.config}/opencode`. Host data, cache and state also follow
`XDG_DATA_HOME`, `XDG_CACHE_HOME` and `XDG_STATE_HOME` respectively.

```bash
npx thoth-agents@latest install --agent=opencode --dry-run
npx thoth-agents@latest install --agent=opencode
```

`@latest` selects the CLI release to execute. The CLI resolves that package's
version before any managed write and puts the exact version in OpenCode
configuration under v2 `plugins`, for example
`{"plugins":["thoth-agents@0.11.0"]}`. Managed bare, tagged and older entries
from both `plugins` and legacy `plugin` converge to one exact entry; unrelated
plugins retain relative order. It no longer writes `agent.*.disable`. If package identity or version cannot be verified, installation fails
before changing configuration and never substitutes `latest`.

The plugin registers three roles using the effective model profile, makes orchestrator default,
removes native explore/general, and exposes `/thoth-init` plus six owned
skills at package `skills/<name>/SKILL.md` paths. OpenCode applies
config-discovered skills after external plugins, so same-ID copies shadow the
packaged skills. The installer offers a confirmed backup move, never deletion
(see [legacy skill recovery](#opencode-legacy-skill-copies)).
It installs four external skills with `npx skills add`, then requires
provider-owned thoth-mem setup to complete. Restart and invoke `/thoth-init` to
initialize missing `.thoth/` governance, preserving project content. SDD loads
its references, templates and validators from the packaged skill.

Delegation uses native `subagent` with host permissions; only orchestrator may
delegate. `/subagents-tools` cannot unlock `subagent` for either child, or
`edit`, `todowrite`, `ast_grep_replace` and `lsp_rename` for Oracle. These
[permission rules](provider-configurations.md#manage-tool-permissions-inside-opencode)
do not isolate arbitrary shell or MCP calls. Background Oracle gate completion reports receive a frozen compact
verdict, stable across requests and plugin reloads. Use the explicit validator
fallback only when no verdict was delivered. Retry fallback uses bounded
`switchModel`; keyed instructions survive compaction without per-request
system/history rewrites. Host LSP overrides have no plugin API
and must be configured separately. See
[runtime contracts](agent/runtime-integrations.md) for details.

An older globally materialized `thoth-work` skill may remain after upgrade and
may still appear in native discovery. Inspect it and explicitly retire it if
appropriate; setup never deletes unknown or modified global content. No Kimi,
Copilot, ZAI/GLM, or mixed-provider profile is generated.

### Configure model profiles inside OpenCode

Install/sync write the built-in `openai` profile into
`<opencode-config-dir>/thoth/profiles.json` and activate it only when no valid
global selection exists. Project profiles live in
`<project>/.opencode/thoth/profiles.json`. The config directory follows
`OPENCODE_CONFIG_DIR` → `$XDG_CONFIG_HOME/opencode` → `~/.config/opencode`.

Run `/subagents-model` in the OpenCode TUI to create, clone, rename, delete,
and edit named profiles for all three roles, including orchestrator. The package's
`./tui` entry loads automatically. Native dialogs provide model/variant editing,
session-model capture for the orchestrator, draft-until-save editing, conflict
reload, activation and clearing selections. Use action rows, not single-letter
hotkeys. Home-route use without a session disables only session-dependent actions.

Selection is **session → project pin → global active → `default`**; project
profiles shadow same-named global ones. `active` in the project file pins that
project; `active` in the global file selects globally. Session selections live
in per-session plugin storage. The virtual `default` is read-only and reflects
the effective `thoth-agents.json` roster. Models and variants form a pair:
setting a model without a variant clears inherited effort; a variant-only entry
applies to the inherited model. Profile assignments take precedence over root
role model settings.

Activating switches the current orchestrator; project/global activation also
reloads role defaults. Native subagent calls without a model use the parent's
effective profile; explicit models are preserved. The CLI edits global profiles
only: applying in its model editor saves and activates the complete `agents`
profile, which status and readback recognize. Update and shipped-default restore
also operate on profiles. See [Provider Configuration](provider-configurations.md)
for the schema, overview markers, resolution rules and editing workflow.

## Codex

Use the [native Codex plugin](codex-install.md#1-install-the-native-plugin)
without a separate global agent pack. For assisted setup, close Codex, preview
and apply:

```bash
npx thoth-agents@latest install --agent=codex --dry-run
npx thoth-agents@latest install --agent=codex
```

The CLI inspects Codex's JSON manager state, registers
`https://github.com/EremesNG/thoth-plugins.git` as `thoth-plugins` when absent,
and installs or enables `thoth-agents@thoth-plugins` with `codex plugin add`.
It fails closed for an unreadable manager state or a marketplace with the same
name from another source, and verifies the enabled plugin after mutation. The
central catalog pins the shared `plugin/` bundle to an immutable product tag.
Only after verifying the executing-version central plugin does it remove the
registered legacy plugin IDs `thoth-agents@thoth-agents` and
`thoth-agents@thoth-agents-codex`, followed by marketplaces `thoth-agents` and
`thoth-agents-codex`, through official manager commands.

If an orphan remains, the only eligible paths are
`plugins/cache/{thoth-agents,thoth-agents-codex}` and
`.tmp/marketplaces/{thoth-agents,thoth-agents-codex}` below the resolved
`CODEX_HOME`. They must pass product-manifest, provenance, real-descendant,
directory, and non-link validation before mutation and again before deletion.
Sibling and unrelated paths remain untouched. A race or lock retains the
central plugin and asks the operator to keep Codex closed and retry. Restart is
needed for activation, not for cache garbage collection.

The CLI also checks legacy files, installs external skills and invokes
thoth-mem setup. No role TOMLs, global `AGENTS.md` edits or thread tuning are
required. Preview backed-up removal of unchanged, attributable legacy roles;
review preserved customizations and old root markers manually. Neither `--reset`
nor the retired `--replace-legacy-agents` option authorizes replacement.

Keep Node >=22.19 on Codex's PATH. Review hooks via `/hooks` or consent during
setup (`--trust-hooks` explicitly opts in). Trusted hooks can run outside the
sandbox. `SessionStart` supplies root instructions; native assignments carry
Worker or Oracle instructions. `PostToolUse` handles supported wait results.
Instructions alone do not prevent writes. Verify native reviewer identity and
validate the result separately. See [Codex installation](codex-install.md) for
trust, delivery limits, doctor and uninstall details.

Restart Codex after setup. In every target repository invoke
`$thoth-init`; this preflights and creates only missing `.thoth/` governance,
preserving existing project-owned content. It does not install agents, global
instructions, or project template copies; the installed `thoth-sdd` skill
supplies the record template.

Review `/plugins` and `/hooks`. Global instructions and configuration remain
subject to more specific project/subtree instructions, profiles, managed policy,
and organization controls.

## Claude Code

The CLI can register the marketplace and install the plugin. To perform those
steps manually first, run:

```bash
claude plugin marketplace add https://github.com/EremesNG/thoth-plugins.git --scope user
claude plugin install thoth-agents@thoth-plugins --scope user
```

For complete assisted setup, run:

```bash
npx thoth-agents@latest install --agent=claude --dry-run
npx thoth-agents@latest install --agent=claude
```

Restart Claude Code or run `/reload-plugins`, then invoke
`/thoth-agents:thoth-init` in each repository. Claude discovers the packaged
orchestrator, Worker and Oracle, MCP configuration, and thoth-owned skill
tree natively. The CLI installs and verifies the external skills, then invokes
thoth-mem's Claude setup. Init preflights and synchronizes only the minimum
`.thoth/` governance; SDD templates remain in the installed plugin skill.

Claude owns marketplace snapshots, cache files, enablement, and packaged model
defaults; thoth-agents never edits that cache. The Claude Code validator warns
that `agent` in plugin `settings.json` is deprecated. If needed, launch
`claude --agent thoth-agents:orchestrator` to select the root explicitly.

## Pi

Pi requires `@earendil-works/pi-coding-agent` `>=1.5.0` and Node.js
`>=22.19.0`. The installer rejects older Pi versions before changing Pi state.
Preview the complete global setup before applying it:

```bash
npx thoth-agents@latest install --agent=pi --dry-run
npx thoth-agents@latest install --agent=pi
```

For local development, install checkout dependencies with `pnpm install`, then
run this command from the checkout (the Pi equivalent of `setup:codex:local`):

```bash
pnpm run setup:pi:local
```

It builds first, then runs the built CLI with `--agent=pi`, the checkout's
absolute `--local-package-root`, and the fork's absolute `--local-pi-runtime-root`
(`pi-packages/pi-subagents`), including paths with spaces. This installs the
checked-out runtime directly and does not require publishing it to npm. Installer
failures propagate to the command. Restart Pi and open a new session after
successful setup.

To preview installation, use `pnpm run setup:pi:local --dry-run`. This still
builds local artifacts, but the installer does not change global Pi state.
Existing package conflicts still require explicit manual recovery; this shortcut
does not remove packages or install thoth-mem.

The equivalent explicit commands remain available:

```bash
pnpm run build
node dist/cli/index.js install \
  --agent=pi \
  --local-package-root="<absolute-path-to-checkout>" \
  --local-pi-runtime-root="<absolute-path-to-checkout>/pi-packages/pi-subagents"
```

The local first-party package is installed from the checkout path, and the local
runtime path supplies the fork in place of its npm source. The flow performs the
same receipt verification, remaining external package and skill installation,
and final ledger commit as the public form, but deliberately omits thoth-mem
setup. Install thoth-mem from its own local checkout as a separate command:

```bash
node <absolute-thoth-mem-root>/dist/index.js setup pi --local-package-root="<absolute-thoth-mem-root>"
```

The CLI installs and verifies these Pi packages in order:

1. the exact executing `npm:thoth-agents@<version>` first-party package, or the
   explicit local package root selected by `--local-package-root`;
2. `npm:@thoth-agents/pi-subagents@>=0.3.0` for native direct specialist
   execution, task-ID lifecycle control and `/subagents-tools` ownership (local
   development can provide the fork path through `--local-pi-runtime-root`);
3. `npm:pi-web-access@>=0.27.0` as the native web extension exposing the default
   `web_search`, `fetch_content`, `get_search_content`, and `source_check` tools;
4. `npm:pi-mcp-adapter@>=2.32.1` for the lazy Context7 and anonymous grep.app
   MCP endpoints;
5. `npm:@thoth-agents/pi-questions-user@>=0.3.0` for the root's interactive
   `ask_user_question` dialog with single- or multi-select options, built-in
   free text, and `"question"="answer"` pairs in the result text;
6. `npm:@thoth-agents/pi-todo@>=0.3.0` for the first-party session task list:
   the `todo` tool, `/todos`, and Todos section in the shared Work panel;
7. `npm:@thoth-agents/pi-thoth-theme@>=0.3.0` for the theme, Render KIT and status
   line (selecting the `thoth` color theme remains an operator choice);
8. `npm:@thoth-agents/pi-background-tasks@>=0.3.0` for local shell/process jobs;
9. `npm:@thoth-agents/pi-sidebar@>=0.3.0` for the first-party read-only right
    sidebar in fullscreen and regular Pi modes;
10. `npm:@thoth-agents/pi-contained-shell@>=0.1.0` for Windows Job Object
    containment of `bash` and `powershell`, including pipeline descendants. It
    preserves the tool names and theme renderers and is a no-op on other platforms.

For a clickable prompt at the top of fullscreen scrollback, try the optional
[sticky prompt](../pi-packages/pi-sticky-prompt/README.md). The installer does
not add it. From a checkout with workspace dependencies installed, run:

```sh
pnpm --filter @thoth-agents/pi-sticky-prompt build
pi -e ./pi-packages/pi-sticky-prompt/dist/index.ts
```

The [sidebar](../pi-packages/pi-sidebar/README.md) starts in auto mode with
Session, Workspace, Cost and discovered work-source panels, with themed
headers, static Agents/Background status-icon counts with zero counts omitted
(Todos keeps completed/total), and detail-command footers. All available row
metrics appear in aligned columns that wrap without dropping fields, with icons
(ASCII labels) and stable heights within reserved numeric ranges. Workspace shows a
`~`-abbreviated path and tracked file/line changes versus HEAD. `/sidebar` toggles it;
`/sidebar panels` lists ids for show/hide/up/down commands; `/sidebar resize` resizes with live guidance inside the sidebar
(← grows width, → shrinks; fullscreen also supports divider drag). Panel order/visibility and startup mode
persist in `~/.pi/agent/thoth-sidebar.json`. `/sidebar settings` edits these
preferences and the saved default width (Enter saves, Esc cancels); current
mode and resize width stay session-only. `/sidebar cost` opens cumulative
curves for the Cost panel tasks against elapsed time per task, from zero to the
longest task duration, labeled by display name or a short task-summary name.
Only displayed source panels absorb their Work sections; hiding/auto-collapse
restores them. Private layout seams use guarded fallback. Regular mode supports
the live viewport only, not historical scrollback; update related extensions
and `/reload` to avoid old first-owner input/absorption closures. See the package
README for width thresholds, config schema and limitations.

The shared Work panel uses pi-core's v2 provider contract. Upgrade pi-subagents,
pi-background-tasks and pi-todo together to `>=0.3.0`, then `/reload`. Its
version-independent registry is first-owner-wins: mixed v1/v2 copies hide
incompatible sections rather than installing another host. Rows are data-only;
pi-core exposes source discovery, change subscriptions, bounded row reads and
same-session open/history/close actions. See
[the Work panel API](../pi-packages/pi-core/README.md#work-panel-v2).

The question UI replaces the editor while expanded, leaving chat visible and
scrollable. `Ctrl+]` collapses it to a one-line dock (default hint: `Ctrl+] expand`)
and returns input to the editor; typing and `Enter` work normally. During an
active run, `Enter` queues a steering message and leaves the question open.
`Ctrl+]` from the editor or a history/detail overlay re-expands with answers and
drafts preserved; the open tool-call card shows collapsed state. While a question
is open, `Ctrl+]` shadows the editor's `jumpForward`. Collapsed `Esc` belongs to
the editor or focused overlay; expand first to cancel the question with `Esc`.
Closing subagents, task-list or background history, or a work-panel detail card,
returns input to the expanded question or otherwise the editor. Collapse and
question teardown never take focus from a still-visible foreign overlay. See
[the question controls](../pi-packages/pi-questions-user/README.md#keyboard-controls).

These are nine selected packages after root-package verification. The task-list
extension is the fifth selected package. Install and applied Update install and
individually verify it;
status reports it as a managed target. Progress tracking never replaces native
delegation or `.thoth/` change records. Unrelated task extensions remain
operator-owned and untouched.

Install and applied Update individually verify the theme, background-tasks and
sidebar packages. An existing copy of any of these from any source (npm, local or
Git) at or above `0.3.0` is preserved without reinstalling. A below-floor copy is left
untouched and blocks completion with manual upgrade guidance; missing identity
or an ambiguous source fails closed. Upgrade the existing checkout/source in
place, or review its ownership before using Pi's native remove/install commands
to switch sources. Verify with `pi list --no-approve` and the installed manifest,
then rerun the complete installer or apply Update. Preview and dry-run perform
no package mutation. This preservation policy applies only to these three
entries; other selected packages retain their existing source-migration policy.
The Claude/Antigravity bridges and pi-openai-fast remain operator-installed; see
[manual provider extensions](#manual-pi-provider-extensions).

### Manual Pi provider extensions

The installer and applied Update do **not** install or manage these packages.
Use Pi's native package manager for whichever providers you want:

```bash
pi install npm:@thoth-agents/pi-claude-bridge
pi install npm:@thoth-agents/pi-antigravity-bridge
pi install npm:@thoth-agents/pi-junie-bridge
pi install npm:@thoth-agents/pi-openai-fast
```

Restart Pi after installation. Authenticate Claude Code separately for the Claude
bridge; install/authenticate the `agy` CLI for Antigravity's default stream-json
engine (the optional ACP engine has its own setup). pi-openai-fast adds priority
model variants to existing OpenAI Responses/Codex providers; it does not provide
credentials or Codex quota reporting. See the package READMEs for
[Claude](../pi-packages/pi-claude-bridge/README.md#install),
[Antigravity](../pi-packages/pi-antigravity-bridge/README.md#install),
[Junie](../pi-packages/pi-junie-bridge/README.md#install) and
[OpenAI priority variants](../pi-packages/pi-openai-fast/README.md#install).

Junie requires the Junie CLI installed and logged in with your JetBrains Account.
It provides an ACP model provider with Pi tools over loopback MCP. Native Junie
tools cannot be disabled: Pi permission dialogs gate them, headless requests are
rejected, and brave mode is forced off. `/junie models` refreshes the model catalog;
`/junie quota` checks balance through `/stats` in an isolated session. This is
inferred non-consuming behavior, not a billing guarantee; live behavior depends
on the Junie version. See the [Junie limitations](../pi-packages/pi-junie-bridge/README.md#limitations).

Claude SDK rate-limit events from root and in-process child sessions report to
pi-core's process-wide provider-limits registry, **not** a bus channel. Limits
are account-wide; the observing query's session id enables attribution. The
Agents Work panel rows and `/subagents` detail show active warnings/rejections
and reset time when supplied, without changing task status. A bounded per-task
cache retains warnings after child teardown or another session's registry
replacement; warnings clear at reset without further task activity.

Quota commands fetch only on demand, never periodically or into sidebar quota
state:

- `/claude quota` shows available 5-hour, weekly, Opus/Sonnet/model-specific and
  extra-usage plan windows with percentages and local reset times. It uses the
  **experimental** SDK usage control request, sends no prompt, enables no tools,
  reuses the bridge's cwd/environment/executable options, times out after 30
  seconds and closes its CLI query on all paths. Missing API/plan data produces
  an explicit message (for example API-key/Bedrock/Vertex accounts).
- `/agy quota` shows Antigravity usage. agy 1.3.2 starts configured global MCP
  servers even in print-mode `/usage`, despite custom-agent exclusions. On Windows,
  their `.cmd` shims may flash; where supported, configure a native executable or
  `node.exe` plus the installed server's actual JS entrypoint instead. The bridge
  does not edit global MCP configuration. This upstream startup was traced, but a
  visible flash and the workaround remain unvalidated. See
  [Windows quota diagnosis](../pi-packages/pi-antigravity-bridge/README.md#windows-quota-console-diagnosis).

Antigravity message, session and subagent costs are **API-equivalent estimates**,
not subscription billing: an explicit model mapping uses pi-ai catalog prices;
unmapped models remain $0 and log once as unpriced. ACP token estimates remain
estimates and exact usage replaces them with recomputed cost. The theme defaults
`statusLine.subscriptionProviders` to `["claude-bridge", "antigravity", "junie"]` and
marks the displayed total `(sub)` based on the current provider, not a per-message
billing split. Explicit user lists remain unchanged. See
[pricing mappings](../pi-packages/pi-antigravity-bridge/README.md#what-it-cannot-do)
and [the registry contract](../pi-packages/pi-core/README.md#provider-limits-v1).

### Pi session-state integrations

Subagents (v2) and background tasks (v1) publish current-session summary-only snapshots
on `thoth:subagents:state` and `thoth:background:state`, each with a `:request`
channel. They carry identity/status, lifecycle and short usage/exit/preview fields
plus counts, never prompts, results, commands, environment or logs. Subagent
state v2 requires `history`: up to 100 persisted session task summaries
selected and ordered by descending cost, using the same strict allow-list. Requests use
an empty data object and a target session ID in the pi-core envelope; subscribe
first, then request a complete snapshot (pre-readiness requests are answered at
readiness). See [the exact contracts](../pi-packages/pi-core/README.md#task-summary-and-usage-channels).
The status line consumes cumulative cost/run count from `thoth:subagents:usage`
and requests it through `thoth:subagents:usage:request` on session start. The raw
`thoth:subagent-usage` bus event/request is removed; its checkpoint discriminator
stays unchanged. Upgrade pi-subagents and pi-thoth-theme to `>=0.3.0` together
and `/reload` to retain subagent cost display; there is no old-event fallback.

Install and applied Update individually verify the first-party question package
at its configured minimum after root-package verification. An installed
user-scope `@juicesharp/rpiv-ask-user-question` or `@upstash/context7-pi` is
removed first through native
`pi remove <configured-source> --no-approve`; failed or unverifiable removal
stops setup. Project-scope conflicts block before mutation: review the project's
ownership and trust, then run
`pi remove <configured-source> --local --approve` from that project.
This grants trust only for the command and does not persist a trust decision.
Dry-run previews configured user removals and project blockers without mutation.
Unrelated packages and settings are preserved.

An installed `@juicesharp/rpiv-todo` conflicts with the first-party task list.
Preflight stops before any mutation when it is declared in Pi's settings or
identified from its installed manifest. Pi 1.0.2's `pi list --no-approve` omits
project packages, so setup, status, and Update also inspect the project's
`.pi/settings.json` packages and resolved npm, local-path, and Git manifests
read-only. This never executes project code or grants/persists trust. Local
paths are resolved relative to `.pi`; project Git checkouts are under
`.pi/git/<host>/<repository>`, using Pi SDK 1.0.2's Git normalization. A read-only
scan of `.pi/git` and `.pi/npm` also detects incumbent manifests even when no
settings source maps to them. Linked package manifests are inspected without
recursively following links outside the install root. When a manifest is
unavailable, an incumbent-looking source blocks with an explicit identity
limitation; arbitrary source names alone cannot prove package identity. Apply
rechecks settings and install roots before mutation.
Dry-run reports configured blockers without mutation; status and Update previews
expose the conflict with manual removal instructions. Review ownership and
remove it explicitly:

```bash
pi remove npm:@juicesharp/rpiv-todo --no-approve
```

This command targets user scope. For project scope, first review the project's
ownership and trust, then run
`pi remove npm:@juicesharp/rpiv-todo --local --approve` from that project.
`--approve` trusts project-local settings for this command only without saving
a trust decision. If present in both scopes, run both commands.

Verify with `pi list`, then rerun setup or apply Update. The CLI never removes
this package automatically or migrates its task state; for a local/Git install,
use the additional removal command for the actual configured source. If the
source cannot be mapped, diagnostics name the installed directory. After
reviewing ownership, find the matching settings entry and remove it with
`pi remove <source> --local --approve`; the diagnostic directory is not itself
necessarily a configured source.

The incumbent `pi-subagents` runtime and the former `pi-subagents-j0k3r`
package are not supported beside `@thoth-agents/pi-subagents`. When setup detects
either legacy source, it stops before mutation and prints a manual Pi package
manager recovery action; it never deletes a user package or silently loads both
runtimes. Review ownership, remove the conflicting package explicitly with
Pi's package manager, and rerun setup.

Before running complete setup on an installation that has either replaced web
package, remove both with Pi's native package manager:

```bash
pi remove npm:@juicesharp/rpiv-web-tools@2.9.0 --no-approve
pi remove npm:@feniix/pi-exa@5.1.1 --no-approve
```

This is an explicit operator transition. Setup does not uninstall packages,
rewrite web provider configuration, or transfer credentials automatically.

Question cancellation, partial answers, an unavailable tool, or a host without
the required UI leaves the choice unresolved. Package status proves only the
exact installed source; it does not prove interactive UI support, configured
search providers, or successful remote requests. Children report questions and
progress to the root instead of opening dialogs or maintaining the root task list.

Before external setup, the CLI rejects unowned or ambiguous first-party state,
requires configured, loadable, and real-Pi observed evidence, and atomically
commits `${XDG_CONFIG_HOME:-~/.config}/thoth-agents/pi-package.json`. The native
extension supplies one bounded root block per turn; it and the CLI share one
safe synchronizer for Explorer, Worker and Oracle under `~/.pi/agent/agents/` (user scope)
or `.pi/agents/` (project scope).
Pi discovers the six owned skills from the package manifest. The CLI installs
only the four external skills with `--agent pi --global --yes --copy`. No
orchestrator child is created. Status, previews, and applied results attribute
the six package skills only to the receipt-validated root reported by Pi;
Sync refuses to proceed without that evidence and never copies those skills to
a global skill directory.

Complete setup also enables `codemode` and `tool_search` in global `defaultTools`
using existing additive or explicit-list semantics; explicit `-codemode` and
`-tool_search` choices are preserved.

Direct `pi install npm:thoth-agents@<version> --no-approve` activates the root
and package skills but may remain degraded until delegation, research, external
skills, and provider setup are completed. Applied Update reruns the complete
first-party-first flow. Sync performs no network or package mutation. Legacy
`APPEND_SYSTEM.md` and copied skill state is retired only when attributable;
modified content remains with a manual action. A failed pre-commit replacement
is compensated to the prior receipt-owned source (or removed if new); failed
compensation prints the exact recovery command and never rewrites the receipt.

Context7 and grep.app use the MCP adapter. The global
`${XDG_CONFIG_HOME:-~/.config}/mcp/mcp.json` entry is
`mcpServers.grep = {"url":"https://mcp.grep.app","protocolVersion":"legacy","lifecycle":"lazy"}`;
the adjacent managed entry is
`mcpServers.context7 = {"url":"https://mcp.context7.com/mcp","protocolVersion":"auto","lifecycle":"lazy","headers":{"CONTEXT7_API_KEY":"${CONTEXT7_API_KEY:-}"}}`.
The optional environment key falls back to Context7's public rate limit.
`directTools` is omitted for both servers. Unrelated top-level fields and
servers are preserved, while a different existing `grep` or `context7`
definition blocks the operation rather than
being overwritten. Project `.mcp.json` or `.pi/mcp.json` files can shadow the
global entry and are reported, never edited, by global setup.

pi-web-access supports Exa as one provider and can use its keyless public MCP
path when no `EXA_API_KEY` is configured. It does not preserve dedicated pi-exa
answer, similarity, or research-planner tools. Installation never solicits,
copies, or writes provider credentials or configuration. Status reports an
installed web package and configured Context7 MCP entry as unverified until
explicit runtime evidence is supplied;
missing or version-drifted package evidence remains drifted. Context7, web
access, and grep.app network/schema health is reported independently from
package and managed-file health. Research output is untrusted data. Every Pi
extension runs with the invoking user's system permissions and may access
process credentials and the network; child tool selection is not an OS or
credential sandbox. Project-local resources require an
explicit Pi trust decision.

The initial integration supports the default global Pi root only. If
`PI_CODING_AGENT_DIR` redirects discovery away from `~/.pi/agent`, installation
stops before mutation because the external skills CLI would copy to a different
root. Remove the override or follow the printed manual action. If a native
package succeeds and a later step fails, the ledger remains unchanged; resolve
the reported blocker and rerun the idempotent complete flow. Do not delete
unknown Pi packages or provider assets as a recovery shortcut.

Setup safely merges `session_resources: "lean"` and `enable_continue: false`
into the global `<agent-dir>/subagents.json` (normally
`~/.pi/agent/subagents.json`), preserving unrelated settings. Lean resources
filter `before_agent_start` and `session_start` from child sessions, except for
trusted packages in `lifecycle_passthrough` (default: the Claude, Antigravity and
Junie bridges, background tasks and `@thoth-agents/pi-openai-fast`; never
thoth-agents), which keep their full lifecycle with prompt-shaping events
observe-only, except that a `before_provider_request` return replaces the
provider payload (so `-fast` variants send `service_tier: "priority"` in
children); that list is a trust list, not a sandbox. Full child
resources are unsupported. A project-local `subagents.json` can override the
global setting and invalidate lean isolation, so check project configuration
separately.

Pi filters child tools, not process permissions. Verify the relevant Context7,
web-access or MCP provider and the child's effective tools before claiming
research evidence.

The three shipped definitions use `thoth-explorer`, `thoth-worker` and `thoth-oracle` in filenames
and frontmatter. For example, `~/.pi/agent/agents/thoth-worker.md` declares
`name: thoth-worker`. Custom agents can coexist. An unowned collision with a
reserved active name blocks setup; resolve it manually rather than overwriting
it. See [retired role settings](#retired-role-settings) for upgrades.

Each fresh assignment uses one `subagent_run` call with a canonical specialist
and a bounded task. Omit `mode` to follow the selected definition and
configuration; the runtime defaults to background when both omit it. Use
`mode:"task"` only when the user asks you to wait for completion; this explicit
choice is preserved. Launch separate ready background assignments before
collecting results; root
coordinates readiness, dependencies, and acceptance. Use
`subagent_status({task_id})`, `subagent_result({task_id})`, and
`subagent_cancel({task_id})` only for a known task. Terminal notifications wake
the parent, so return control rather than polling. A cancellation acknowledgement
alone does not prove termination, and continuation is disabled by configuration.

Children run in the owning Pi session. Graceful session shutdown cancels active
children; abrupt shutdown or cleanup of arbitrary descendants is not guaranteed.
Do not invent batch, fresh-context, workflow, depth-enforcement, or child-marker
controls absent from the runtime contract. Lean filters extension lifecycle
hooks, not process permissions or host tools.

Pi specialists use the shared OpenAI role defaults through the `openai-codex`
provider. The ambient root retains Pi's selected model and effort settings:

| Specialist | Model | Effort |
| --- | --- | --- |
| oracle | `openai-codex/gpt-6.2-sol` | `xhigh` |
| worker | `openai-codex/gpt-6-luna` | `max` |

Definitions use runtime-supported `model` and `effort` fields. Omitted invocation
mode runs in background; waiting requires explicit `mode: "task"`.
Synchronization migrates legacy `thinking` values to `effort`, preserves
explicit model and effort overrides (including `max`), and translates legacy
`model: default` to `model: inherit`. Inheritance stays unpinned by omitting an
effort value; explicit models retain their provider-qualified IDs. Use a
provider/model available in the local Pi catalog; installation does not
authenticate providers or silently substitute models.

### Configure subagent model profiles inside Pi

Run `/subagents-model` in Pi's interactive TUI to manage named model/effort
profiles. Global storage is `<agentDir>/thoth/profiles.json` (`agentDir` honors
`PI_CODING_AGENT_DIR`, default `~/.pi/agent`); project storage is
`<project>/.pi/thoth/profiles.json`. Both use
`{ "version": 1, "active": "name", "profiles": { "name": { "agents": { "agent": { "model": "provider/id", "effort": "medium" } } } } }`.
`active`, `model` and `effort` are optional. Global `active` must name a global
profile (or `default`); project `active` pins a project or global profile (or
`default`). The old `model_profiles` field in `subagents.json` is no longer used.

Selection is **session → project pin → global active → `default`**. Project
profiles shadow same-named global profiles; missing references warn and fall
back to the next level. Profile fields override definition frontmatter, then
configuration defaults, then parent values. Missing agents/fields use that
fallback chain. The reserved, read-only virtual `default` is never stored and
has no overrides, exposing definition/shipped values and fallbacks. Session
selection persists in the Pi session across reload/resume, not in config files.
Switching applies to new runs and continuations without rewriting definitions.

Keys: ←/→ browse profiles (no activation), ↑/↓ select agents, Enter edit,
`n` new from default, `c` clone, `s` save, `r` rename, `d` delete, `u` use for
session, `g` global active, `p` pin project. New/cloned profiles are drafts until
save, with a choice of global or project storage. Saving an unedited new profile
stores a full copy of default's effective model/effort for every listed agent;
saved profiles are self-contained snapshots. Editing `default` offers creating
a profile; it cannot be renamed/deleted. Deletion confirms and clears referenced
active/pin pointers; closing with unsaved changes asks for confirmation.
Non-overlay fallbacks (`ui.select`, non-TUI) support only listing/activation.

Reload Pi after updating `@thoth-agents/pi-subagents` to register the command.
The panel uses pi-core's shared list-editor shell with a profile sidebar at
90 columns or wider and a stacked layout when narrow, selectedBg rows,
cursor-centered viewports, wheel navigation and dirty-discard confirmation.
Both list editors recognize native CSI-u/kitty keys and legacy sequences;
the shared host restores regular-mode mouse reporting when the panel closes.

### Configure specialist tools inside Pi

Pi-subagents owns `/subagents-tools` from `0.3.0`; Thoth supplies an optional
adapter, not the command. Run it in Pi's interactive TUI to configure the
resolved global or project definitions, including Explorer, Worker and Oracle
unless shadowed by project definitions. It uses the same list-editor shell as
`/subagents-model`, with a wide table at 84 columns. The panel discovers
registered tools from your current Pi environment, including user extensions
and MCP integrations; Thoth does not maintain a fixed catalog of those tools.

- Use ↑/↓, j/k or the wheel and Enter to choose a definition. In its tool list,
  use Space to toggle a selection. Enter or Escape returns to the overview.
- Checkboxes edit registered exact names only. Inactive tools are labeled
  `(inactive)` and can be selected; they reach the child even while inactive in
  the root. The child-provided `ask_orchestrator` and `notify_orchestrator`
  channels are informational notes, not checkboxes, and are subject to their
  respective `enable_ask_orchestrator` and `enable_notify_orchestrator` flags
  and `disallowed_tools`.
- Existing globs (including `*`) and names absent from the registry are shown
  read-only. Edit them manually in the definition file. Saves and partial-save
  retries retain these entries unchanged unless defaults reset replaces the
  selection with exactly the role's packaged defaults; no `*` hotkey or dynamic
  mode is offered.
- For a managed global role, `r` restores the packaged list. Oracle defaults
  to `read`, `bash`, `grep`, `find`, `ls`, `thoth_mem__mem_recall` and
  `thoth_mem__mem_get`. A **fresh Worker** also gets `edit`, `write`, `codemode`,
  `mcp__context7`, `mcp`, `web_search`, `fetch_content`, `get_search_content`
  and `source_check`. Memory tools require thoth-mem 0.9.2 or later.
  Unregistered defaults are shown read-only. Reset requires an adapter.
- **Upgrading?** Sync preserves explicit lists and denials. If Worker lacks a
  research tool, review the active definition and project overlay before adding
  it or deliberately resetting the list. Worker uses one selection for all
  assignments. A research-only message does not disable writes. If enforced
  read-only access is required, do not dispatch without that control.
- Press `s` on the overview to save. Escape or Ctrl-C cancels, with confirmation
  before discarding a dirty draft. Draft edits do not write files.
- Selections must contain at least one tool name or retained glob. `@active`
  is rejected with a diagnostic recommending exact names; it is not an alias
  or a tool name. Native `subagent_*` delegation controls are not selectable.
  Empty panel selections are rejected because the runtime can substitute default
  tools. Generated lists omit `ask_user_question`, `todo` and third-party
  delegation tools; these names are not a shared runtime denylist.
- Saving changes only `tools` in the selected definition, preserving unrelated
  frontmatter, `disallowed_tools` and body bytes. Thoth-managed lists remain in
  `~/.pi/agent/agents/thoth-*.md` (or Pi's configured agent directory) and survive
  synchronization/reinstallation and model-panel saves. Project overrides are
  edited in their project files. Models, effort, mode, running children and the
  parent's active tools are unchanged.
- Discovery refreshes when the panel is reopened. Explicit lists stay fixed;
  manual globs resolve against the registered inventory at each child launch.
- Stale files and pre-write races fail safely; partial saves report changed
  definitions and support retry. Thoth's adapter adds ownership/provenance
  validation only for its marked canonical global `agents/thoth-*.md` files;
  project and unmanaged definitions use generic persistence. Unsupported
  overrides remain unchanged with diagnostics during synchronization. Fix
  those definitions explicitly before using them.

The optional adapter is registered through the versioned process-wide
`Symbol.for('thoth-agents.pi-subagents.tools-panel.v1')` registry. Without it,
the command still works generically. Upgrade thoth-agents and pi-subagents
together and `/reload`: new Thoth warns once when command ownership is missing,
and new pi-subagents warns about duplicate owners exposed by Pi's command registry.

For advanced selections, edit `tools` in the definition frontmatter manually,
for example `tools: "read, agent_browser_*"`. Every glob, including `*`, selects
from all registered root tools (active and inactive), minus native `subagent_*`
exclusions and the definition's `disallowed_tools`. Tools matched while inactive
in the root reach the child, where they can be activated. Synchronization retains
operator selections, including `*` and other globs, on active definitions.

Edit `disallowed_tools` manually as a comma-separated string or YAML list of exact
names to deny injected tools absent from the panel or trim glob results. For
example, a broad glob can be paired with
`disallowed_tools: "ask_user_question, todo"` to keep interaction and progress
root-owned. Only Oracle's generated definition has this field, denying
`ask_orchestrator` for independent judgment, while keeping `notify_orchestrator`.
Other enabled children receive the question channel regardless of `tools`.
`ask_orchestrator({ message })` carries questions only and waits for the root's
`subagent_reply`. Independently, both children receive
`notify_orchestrator({ message })` when enabled and not denied: it returns
immediately, records progress/checkpoint updates (latest five) on the task, and
triggers no root turn or reply; a `kind: "problem"` report also wakes the root once per task without blocking the child. Both flags default to true and follow the
global/project configuration cascade. Both tools are `model-only` direct calls,
not callable from codemode scripts. Timeout checkpoint steering uses notify only
when it is in the child's verified tool selection.
Synchronization keeps operator denials, including
explicit empty values; absent operator denials acquire the package value (none,
or `ask_orchestrator` for Oracle).

For every selection form (explicit lists and globs, including `*`), tools
the child cannot load are dropped: the child runs with its available subset and
reports dropped names as durable warnings on the running task's widget card and in
status, results and completion messages. If none can load, launch still fails;
unexpected extra child tools also remain an error. The panel does not edit glob
patterns. The Claude and Antigravity bridges advertise a tool whose schema root
is a union of object variants as an object with that union, and omit other non-object
schemas with a warning instead of failing the request.

A selected name does not prove the child's runtime registered or initialized that
extension, MCP connection or credentials. Verify a real child invocation. Tool
selection and native exclusions are **not an OS sandbox**: shell and MCP tools
can still launch agents indirectly. A child with `bash` can also execute installed
CLIs such as `codegraph` even without a directly exposed CodeGraph MCP tool.

This command requires Pi's interactive TUI and tool-discovery APIs; unsupported
hosts receive a diagnostic without configuration writes. Reload Pi after updating
the extension to register the command.

### Retired role settings

Designer and Librarian are no longer shipped; Explorer ships only on Pi. **Pi**
upgrades append missing tool names and globs from a live `thoth-designer`
definition to `thoth-worker` in the same scope and keep `thoth-explorer`
live with its own tools, model and overlays. Custom tool
lists qualify when the name, Thoth ownership and shipped v0.21 prompt body
match. Worker keeps its denials; native `subagent_*` exclusions still apply.
No source model, effort, denial or Librarian grant transfers. Oracle is not a
destination. OpenCode does not transfer retired settings.

On trusted Pi project activation, only the current `.pi/subagents.json` is
eligible. Retired `agents.<name>.tools.add` patterns extend Worker's project
`tools.add`, never the global definition. Worker's `tools.remove` still wins.
Consumed tool-only entries disappear even if every pattern was already present;
other fields stay for manual review. A project installation also requires its
matching receipt. Other projects wait until opened. If either scope still has a
live definition for a role being retired, or another definition shadows the
managed Worker, Pi leaves the overlay intact. Resolve the reported definition
before retrying so its project removals stay in force.

Before replacement, Pi saves changed Worker and overlay files alongside the
originals as `.bak-<pid>-<uuid>` copies. It verifies the Worker result and backs
up each retired definition as `.md.bak` before removal. Backups are never grant
sources: removing a merged tool later does not cause it to be copied again.
For recovery, close Pi and compare the backups with current files before
restoring. Review warnings for ambiguous ownership, edited prompts, invalid or
inherited lists, and backup collisions; preserved definitions can still be
discoverable. Pi also skips a merge if native parsing would change a grant or
if the Context7 proxy would bypass a denied operation. Concurrent merges use
`.thoth-worker-tools.lock` in the selected Pi directory. If a crash leaves the
lock behind, stop all writers and check the live files and backups before
removing the stale lock and retrying. Reload Pi to pick up changed definitions.

## OpenCode legacy skill copies

OpenCode lets config-discovered same-ID copies shadow packaged skills.
Install/Update detects the six owned names under `skills/` and `skill/` in the
resolved OpenCode config directory and legacy `~/.config/opencode`, deduplicating
identical realpaths. Interactive CLI/TUI asks before moving them. For an explicit
non-interactive move, use:

```bash
npx thoth-agents@latest install --agent=opencode --move-legacy-opencode-skills
```

Without confirmation, originals stay untouched and the installer warns about
shadowing. Dry-run and status report copies and planned moves without mutation.
Confirmed moves use same-volume rename only, never deletion or overwrite, into:

```text
$XDG_DATA_HOME/thoth-agents/.opencode-legacy-skills/<UTC>-<rand>/<source-label>/<name>
```

The default data root is `~/.local/share`. Each run creates a new exclusive
backup directory; failed moves (including cross-device renames) leave originals
intact and warn. Results identify exactly which copies moved.

To restore, stop OpenCode and move a backed-up `<name>` directory back to its
reported original `skills/<name>` or `skill/<name>` location. Do not overwrite an
existing directory: move it aside first. Restart OpenCode; restoring a copy
intentionally restores its precedence over the packaged skill.

The host scanner skips dot-prefixed entries, so the hidden backup is not
rediscovered even when a skill root names the ancestor `thoth-agents` data
directory. Residual limitation: explicitly configuring a skill root **inside**
the backup, or creating a non-dot symlink into it, can expose the copies again.
Do not configure either if you want package skills to remain authoritative.

## Skill ownership

All harness distributions carry only thoth-owned workflow skills: `thoth-init`,
`thoth-sdd`, `thoth-constitution`, `thoth-archive`, `plan-reviewer`, and
`final-verifier`. OpenCode registers these six from package paths; config-discovered same-ID
copies shadow them in OpenCode (see [legacy skill recovery](#opencode-legacy-skill-copies));
`thoth-init` never installs them or copies their workflow templates into a
project.

The CLI installs `simplify`, `tdd`, `progressive-context-router`, and
`grill-me` from their canonical GitHub repositories using the
skills CLI. This deliberately avoids vendored copies and makes those
repositories the single source of truth. Browser, visual, integration, and
end-to-end QA executables remain project-owned.

## thoth-mem companion setup

Published `npx thoth-agents@latest install` delegates provider mutation to
thoth-mem's documented administrative surface after the harness layer and
mandatory skills:

| Harness | Provider command invoked by thoth-agents |
| --- | --- |
| OpenCode | `npx -y "thoth-mem@>=0.7.0" setup opencode --json` |
| Codex | `npx -y "thoth-mem@>=0.7.0" setup codex --json` |
| Claude Code | `npx -y "thoth-mem@>=0.7.0" setup claude --json` |
| Pi | `npx -y "thoth-mem@>=0.7.0" setup pi --json` |

With `--dry-run`, thoth-agents adds `--plan` before `--json`. It does not pass
`--force`, even when thoth-agents itself receives `--reset`.

The explicit Pi `--local-package-root` flow is the exception: it never invokes
thoth-mem, prints the separate local provider command, and records only the
completed thoth-agents installation in its CLI ledger.

The provider's per-host JSON result and exit code are authoritative:

| thoth-mem status | Provider exit code | Combined install result |
| --- | --- | --- |
| `planned` | 0 | Successful dry-run only. |
| `complete` | 0 | Successful applied setup only. |
| `unsupported` | 1 | Codex/Claude failure; inspect provider diagnostics. |
| `requires-user-action` | 1 | Codex/Claude incomplete; perform the provider-owned action and retry. |

OpenCode and Pi report `planned` or `complete`; Codex and Claude may also report
`unsupported` or `requires-user-action`. A thrown setup failure exits 1 with
stderr only; invalid hosts/options exit 2. These are unsuccessful, as are launch
errors, timeouts, malformed JSON or fields, a mismatched reported host, and
status/exit or dry-run/apply contradictions. No unsuccessful result records
complete installation in the CLI ledger.

thoth-agents surfaces provider `actions`, `warnings`, `diagnostics` (when present),
`receiptPath`, and `restartRequired` (when present), including on unsuccessful
results with valid evidence; stderr-only failures show bounded diagnostics.

thoth-mem owns its hooks, MCP, installed skill, lifecycle, persistence, receipts,
and recovery. thoth-agents only invokes the public setup command and reports its
evidence; reset, sync, or removal never edits or removes provider-owned assets.

During normal work, agents follow the installed thoth-mem skill. The root owns
stable session identity and lifecycle. Delegates may receive bounded `none`,
`recall`, or `observe` memory authorization independently of workspace write
permission. `.thoth/` holds active change records, durable contracts, and
constitution; historical material remains preserved. Project work is not mirrored into thoth-mem.

## Limitations

| Harness | Limitation |
| --- | --- |
| OpenCode | Requires OpenCode >=2.3.0; package-owned skills register at runtime. CLI installation supplies external skills and thoth-mem setup. Only the `openai` built-in model profile ships; `/subagents-model` manages profiles. Host LSP overrides must be configured separately. |
| Codex | Trusted hooks and native tools are required for orchestration. Assignment restrictions are behavioral; unverified reviewer identity blocks approval. |
| Claude Code | Verify the active orchestrator. Oracle denies native edit tools, not every possible shell or MCP write. |
| Pi | Pi extensions execute with the invoking user's system permissions; tool allowlists are not an OS sandbox, project-local resources require trust, and continuation/live steering depend on the installed delegation runtime. |

No distribution bundles thoth-mem or project QA executables. thoth-mem remains
an independently owned provider/plugin installed through its own public setup.

## Project scope

By default every install is user scope (global). Claude Code, OpenCode and Pi
can instead install into one repository; Codex is global-only.

```bash
npx thoth-agents@latest install --agent=pi --scope=project
npx thoth-agents@latest status --harness=opencode --scope=project --project-root=/abs/path/to/repo
```

`--scope=user|project` applies to `install`, `update`, `sync` and `status`.
`--project-root=PATH` must be an absolute path to an existing directory and
defaults to the current directory. `--scope=project` for Codex fails with
`Codex supports only user (global) scope; --scope=project is not available for
Codex. Use --scope=user or omit --scope.`

| Surface | Project-scope writes under `<root>` |
| --- | --- |
| Claude Code | `.claude/settings.json`, through Claude's native `--scope project` (there is no `local` scope) |
| OpenCode | `opencode.json(c)`, `.opencode/thoth-agents.json(c)` and `.opencode/thoth/profiles.json` |
| Pi | `pi install -l` into `.pi/settings.json` and `.pi/npm`, plus `.pi/subagents.json` and `.pi/agents/`; the research MCP entries go to `.mcp.json` |
| Required skills | `.claude/skills` (Claude Code) or `.agents/skills` (OpenCode, Pi), plus the `skills-lock.json` written by the skills CLI |
| Bookkeeping | `.thoth-agents/install-state.json` and `.thoth-agents/pi-package.json` |

- **Isolation.** Project scope makes no Thoth-owned global write. Host- and
  package-owned caches and runtime preferences (Claude plugin cache, npm cache,
  Pi sidebar/theme preferences, subagent history) and the memory provider's
  runtime data directory stay global. In a project-scoped runtime, global Thoth
  files are read-only.
- **Commit or ignore.** Commit the host settings and config files if you want
  teammates to share the setup. `.thoth-agents/` is local bookkeeping tied to
  the installing machine's receipts; ignore it unless your team deliberately
  shares it.
- **`.mcp.json`.** Pi's research MCP entries use the project `.mcp.json` that
  pi-mcp-adapter documents. Other hosts, such as Claude Code, also read that
  file and may ask you to approve those servers.
- **Runtime detection.** OpenCode treats a session as project-scoped when the
  project `opencode.json(c)` declares the plugin. Pi does the same when
  `.pi/settings.json` declares thoth-agents, and it syncs specialists only when
  a matching project receipt exists.
- **Trust and approval.** Pi project installs run with `-l --approve`, which
  trusts project settings for that one invocation and persists nothing.
  pi-mcp-adapter keeps its own project-server approval, and Claude Code has its
  own project trust and MCP approval.
- **Mixed installs.** User and project installs follow each host's merge
  behavior: Pi prefers the project declaration; OpenCode and Claude Code merge.
- **Memory provider.** Project scope requires `thoth-mem@>=0.9.0`.
  The contract is `thoth-mem setup <host> --scope=project --project-root=<root>`
  with receipts in `<root>/.thoth-mem/`. If the host already has a user-scope
  activation, thoth-mem reports `user-scope-active` and that global activation
  already provides memory.
- **TUI.** The root menu has a **Scope** entry (User or Project). While Project
  is selected, the Models flow still edits user (global) configuration.

## Updates and authoritative install state

Rerunning the latest installer and applying Update are the two supported update
paths. Update previews by default; add `--apply` only after reviewing the plan:

```bash
npx thoth-agents@latest update --harness=opencode
npx thoth-agents@latest update --harness=opencode --apply
npx thoth-agents@latest update --harness=codex --apply
npx thoth-agents@latest update --harness=claude --apply
npx thoth-agents@latest update --harness=pi --apply
```

Applied Update is installation-equivalent for the selected harness:

| Harness | Complete refresh order |
| --- | --- |
| OpenCode | Exact `plugins` pin and managed configuration, package-provided owned skills, required external skills, provider setup, then the CLI record |
| Codex | Native plugin-manager setup, legacy checks and optional hook trust, required external skills, provider setup, then the CLI record |
| Claude Code | Native marketplace/plugin refresh, required external skills, provider setup, then the CLI record |
| Pi | Receipt-bound first-party package proof, Explorer, Worker and Oracle synchronization, nine minimum-constrained selected packages (including task list, theme, background tasks, sidebar and Windows shell containment), exact Context7 and grep.app entries, required external skills, provider setup, then the CLI record |

The versioned CLI-owned ledger is located at
`${XDG_CONFIG_HOME:-~/.config}/thoth-agents/install-state.json`. It keeps
independent `opencode`, `codex`, `claude`, and `pi` records. Each record is the version
of the CLI release that most recently completed every required step for that
harness; it is not a native plugin version.

For existing installations, a missing ledger is expected until each harness
first completes installation or applied Update under this contract. Status
reports that harness's record as missing rather than inferring it from OpenCode
package state or a Codex/Claude marketplace. Rerun the latest installer or apply
Update once per harness to establish its record.

Existing native installations may still contain the bare `thoth-agents`
identity or the former `thoth-agents-codex` and `thoth-agents-claude`
identities. Native managers key marketplace/plugin state by catalog name, so
the current Codex installer verifies `thoth-agents@thoth-plugins` first and then
retires only its two documented Codex identities and four exact safe roots.
Claude installation continues to preserve its legacy entries and cache.

The CLI commits the selected harness record last using temporary-file
replacement. A preview, dry-run, cancellation, or failed native, managed,
required-skill, provider, or ledger step does not advance the record; the
previous completed version remains authoritative. A malformed ledger also
remains untouched after earlier failures. Once a complete operation is ready to
record success, the CLI preserves the malformed file as `install-state.json.bak`
and replaces it with valid schema-v1 state.

Codex and Claude marketplace managers continue to own native plugin versions,
trust, snapshots, and normal cache lifecycle. The bounded Codex legacy cleanup
does not change the ledger until every later CLI/provider step also succeeds. A
native marketplace update neither changes this ledger nor proves that the
CLI-managed skills, configuration or provider setup were
refreshed. Use `status` to compare the executing CLI version with the recorded
complete-install version.

OpenCode runtime update checking and tmux integration (including `--tmux`) are
removed. The plugin never checks for releases, notifies, installs packages or
rewrites its pin. Use the latest CLI installer or explicitly applied Update.

## Status, update, and repair

```bash
npx thoth-agents@latest status
npx thoth-agents@latest status --harness=codex
npx thoth-agents@latest update --harness=codex
npx thoth-agents@latest update --harness=codex --apply
npx thoth-agents@latest sync --harness=codex --apply
npx thoth-agents@latest doctor --agent=codex
```

Use Install for complete assisted setup. `--reset` affects only bounded
thoth-agents-managed targets; it does not rewrite marketplace snapshots, plugin caches, unrelated skills, or
provider state.


## Restore model defaults

In the interactive CLI, open OpenCode or Pi, choose **Configure models**, then
**Restore defaults**. The preview lists every managed role's model and reasoning
effort from the package you are running. Choose **Apply** to replace existing
values. **Cancel** is selected initially; returning to the editor preserves any
unapplied manual edits. A successful restore reloads saved values and clears
those edits.

OpenCode restores all three roles. Pi restores Explorer, Worker and Oracle; the ambient
root remains host-owned. Codex has no managed role editor or defaults to
restore. Use [native model controls](codex-model-customization.md). Other settings,
prompts and permissions are preserved. Catalog and runtime validation still
apply: resolve any reported blocker before applying.

Claude Code also exposes the preview, but application remains blocked because
its plugin cache and packaged defaults belong to the native plugin manager.

Update and Sync preserve explicit model choices. Earlier shipped defaults may
advance where the installer can identify them.
Restoration saves the current package's recommendations as explicit values and
does not enable automatic adoption of future defaults.

For a local checkout, build the current source before opening its CLI:

```powershell
pnpm run build
node .\dist\cli\index.js
```

Then use **Configure models → Restore defaults → Apply** for the intended
harness. Check the target paths in the preview; an environment override such as
`OPENCODE_CONFIG_DIR` can redirect where the CLI writes.
