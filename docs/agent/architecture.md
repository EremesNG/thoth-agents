# Architecture context

## System shape

`src/index.ts` composes the OpenCode plugin. `src/harness/` owns the canonical
five-role and SDD contracts plus OpenCode, Codex, Claude, and Pi adapters. `skills/`
is the canonical thoth-owned workflow bundle. `src/cli/` owns installation plus
status, repair, model, and TUI operations.

thoth-mem is a separate provider/plugin. thoth-agents invokes its public setup
during installation, while provider mutations, hooks, MCP lifecycle, skill,
persistence, receipts, state, and recovery remain outside this package.

## Runtime and delivery flows

1. OpenCode >=2.3.0 installation pins the plugin under `plugins` and installs
   external skills. `src/opencode/` registers native roles, permissions, tools,
   MCPs, package-path skills and `/thoth-init`; init only synchronizes project
   governance. Native `subagent` owns delegation; keyed instructions and
   compaction carry state without per-call system/history rewrites. See
   [runtime contracts](runtime-integrations.md). The host-neutral profile core in
   `src/opencode/profiles/` feeds setup defaults and parent-session subagent model
   injection. `profile-runtime.ts`, `profile-sessions.ts` and RPC handlers bridge
   the host; `src/tui/` auto-loads as `./tui` for native `/subagents-model` dialogs.
   Global/project profile files and per-session plugin storage select session →
   project pin → global active → virtual read-only `default`. See the
   [profile contract](runtime-integrations.md#model-profiles-and-tui).
   Separately, `src/opencode/tool-overrides/` resolves global/project specialist
   permission overrides. `src/opencode/tool-rpc.ts` and
   `src/opencode/tool-rpc-handlers.ts` expose state/save/reset; `src/tui/tools/`
   supplies `/subagents-tools` through the same TUI entry. Saves refresh mutable
   tool state and reload agents for the next context selection. See the
   [tool contract](runtime-integrations.md#tool-overrides-and-tui).
2. Integration generation renders Claude agents from canonical prompt source and
   assembles one shared `plugin/` bundle with a single copy of the five
   thoth-owned skills.
3. Codex CLI setup invokes the native manager to install the plugin, whose
   trusted `SessionStart`/`SubagentStart` hooks deliver root/role prompts. The CLI
   writes thin global role TOMLs (plugins cannot register roles), managed state
   and feature/capacity config, with hook trust only on consent. It migrates
   legacy `~/.codex/AGENTS.md` root blocks away with a `.bak`, installs external
   skills, and invokes provider-owned thoth-mem setup. `$thoth-init` creates
   project governance only.
4. Claude marketplace installation exposes its generated agents and owned
   skills; mandatory CLI setup installs external skills and invokes thoth-mem
   setup, while namespaced init creates project governance only.
5. Pi CLI setup first installs the exact executing `thoth-agents` package. Its
   `before_agent_start` hook contributes the bounded ambient root and
   `session_start` safely synchronizes four package-owned specialists. Pi loads
   the five owned skills from the package manifest. The CLI then installs the
   nine selected packages, including
   `npm:@thoth-agents/pi-subagents@>=0.3.0`,
   `npm:@thoth-agents/pi-todo@>=0.3.0`,
   `npm:@thoth-agents/pi-thoth-theme@>=0.3.0` and
   `npm:@thoth-agents/pi-background-tasks@>=0.3.0` and
   `npm:@thoth-agents/pi-sidebar@>=0.3.0` and
   `npm:@thoth-agents/pi-contained-shell@>=0.1.0`, plus four external skills.
   Published installs also invoke provider-owned thoth-mem; an
   explicit local Pi package install leaves thoth-mem to its separate local
   installer. Pi and the separate `@thoth-agents/pi-subagents` runtime retain
   delegation execution and task lifecycle ownership. pi-subagents registers
   `/subagents-model` and `/subagents-tools` on pi-core's shared list-editor
   shell; thoth-agents registers only the optional managed-specialist tools
   adapter, not the tools command. Compatible user copies of theme, background
   tasks and sidebar from any source are preserved and verified; older or ambiguous copies
   block completion rather than being replaced.

Pi task summaries cross package boundaries as snapshots on pi-core's
v2 `thoth:subagents:state` and v1 `thoth:background:state` envelope channels, each
with a `:request` channel. They cover the active subagent session or current
cwd/session background origin. Subagent v2 adds up to 100 cost-ranked persisted
session summaries in `history`, not full task detail/history. The theme consumes
cumulative cost/run count on `thoth:subagents:usage` and requests it through
`thoth:subagents:usage:request`. The raw `thoth:subagent-usage` bus event is removed
(the checkpoint type stays); the compatible upgrade pairs pi-subagents and
pi-thoth-theme at `>=0.3.0`. See [channel contracts and request semantics](harness-packaging.md#pi-task-channels).

## Pi provider observations

Provider limits use pi-core's process-wide versioned `Symbol.for` registry, not
an EventBus channel: in-process children share `globalThis` but have isolated
buses. Limits are account-wide, with the observing query's session id attached.
Claude SDK events report from root and child queries; pi-subagents captures live
child attribution in a bounded per-task cache so row/detail warnings survive
teardown and later account-wide replacement without changing task status.
Quota remains on demand through experimental `/claude quota` and `/agy quota`,
never periodic or sidebar quota state. Antigravity's explicit catalog mapping
reports API-equivalent cost into message/session/subagent totals; the theme's
default subscription list includes `antigravity`, with existing `(sub)` logic.
The bridges and pi-openai-fast remain operator-installed, not CLI-managed. See
[contracts, commands and pricing](harness-packaging.md#pi-provider-status-and-subscription-cost).

## Pi editor-area UI

pi-core owns the discoverable Work panel v2 registry. Root exports list sources,
subscribe to per-source changes/revisions, read bounded data-only rows and use
that session's live context for open/history/close actions. The shared host renders
semantic segments, keyed metrics with reserved widths for stable row heights,
optional right-aligned columns for sidebar consumers, and status values; providers expose no row
render callbacks or pre-styled text. The v2 upgrade pairs pi-subagents,
pi-background-tasks and pi-todo at `>=0.3.0`; first-owner arbitration hides
incompatible v1/v2 sections. See [the registry contract](harness-packaging.md#pi-work-panel-registry-v2).

pi-core's shared `registerEditorSlot` owner (exported from `./panel`) composes
work-panel rows, editor replacements and terminal-input routing without chaining
SDK editor factories. It preserves the retained editor's callbacks and app
actions. pi-questions-user replaces the editor while expanded, without a chat
overlay, and collapses with `Ctrl+]` to a one-line dock above the restored editor.
Collapsed input, including `Enter` and `Esc`, belongs to the editor or focused
overlay; `Enter` during an active run steers the agent without resolving the
question. `Ctrl+]` re-expands while open and shadows editor `jumpForward` only
for that lifetime; the open tool-call card indicates collapsed state.

Owned history/detail overlays close only their own handles. Focus repair returns
to the expanded questionnaire or otherwise the mounted root editor. Acquisition
uses owned-overlay handles to prevent focus recapture; collapse and teardown do
not steal focus from a still-visible foreign overlay. See
[the dock and focus contract](harness-packaging.md#pi-question-dock-and-editor-slot).

## Pi sidebar

pi-sidebar owns guarded, owner-restored layout adapters: a fullscreen right
HStack column and a regular-mode reduced main render plus decorative overlay.
It is read-only, leaves editor/footer ownership unchanged, and falls back to no
sidebar on unsupported private Pi seams. Only the regular live viewport is
supported, not historical scrollback. Themed Session/Workspace/Cost panels coexist
with bounded discovered work-source panels; Workspace's own git reader is
event-driven and works without the theme. Shared root `formatCwd` abbreviates
paths; porcelain v2 and numstat compare tracked changes against HEAD. Work
panels show discovery summaries, degrading columns and detail-command footers.
`/sidebar settings` persists visibility/order/startup/default width;
`/sidebar cost` shows cumulative curves behind the share-of-total Cost bar.

pi-core's process-wide UI-preferences registry unions owner-declared absorbed
work sources. The host excludes them from rendering, selection and focus until
released. Decorative overlay registration lets editor-slot/Work guards ignore
the sidebar without ignoring foreign dialogs. Old first-owner closures cannot
be patched in place; detected old owners disable the regular mount. Both the
theme status line and Session panel share core cost arithmetic and current-provider
subscription classification. See [controls and compatibility](harness-packaging.md#pi-sidebar-and-ui-coordination).

## Boundaries

| Boundary | Owner |
| --- | --- |
| OpenCode runtime, profiles and tool overrides | `src/index.ts`, `src/opencode/`, hooks, MCPs, tools; `src/tui/` owns native profile and tool-permission dialogs |
| Pi delegation runtime | Pi plus the selected external delegation package; thoth-agents supplies only policy, prompts, managed resources, installation, and diagnostics |
| Roles/prompts | `src/agents/`, `src/config/`, `src/harness/core/agent-pack.ts` |
| Adaptive SDD route and phase policy | `src/harness/core/sdd.ts` |
| Detailed work/init/archive contracts | `skills/` |
| Generated shared plugin | `src/harness/generate-integration-packages.ts`, `plugin/` |
| Installation and operations CLI | `src/cli/` |
| Memory setup/runtime mechanics | installed thoth-mem; thoth-agents only invokes its public setup and supplies bounded authorization |

## Invariants

- OpenCode is default; OpenCode, Codex, Claude, and Pi guarantees differ.
- Workflow classification and phase behavior are owned by
  `src/harness/core/sdd.ts` and `skills/`; orchestration, task shaping, and role
  selection by `src/harness/core/agent-pack.ts` and the prompt renderers in
  `src/agents/`. Tests: `src/harness/core/sdd-protocol.test.ts` and
  `src/harness/core/agent-pack.test.ts`.
- OpenCode ships only the `openai` built-in model profile. Profile model/variant
  pairs override root model settings without changing prompts or permissions;
  project profiles shadow same-named global ones. CLI profile writes are global.
- Tool overrides are independent of profiles: global precedes project per
  specialist (an absent or empty project list inherits global). These ordered
  resource-`*` overrides follow shipped rules and precede the locked
  `subagent` deny. No overrides preserves
  shipped permission arrays exactly; orchestrator is unchanged. Session policy
  may supersede displayed role effects; Code Mode removal is version-sensitive.
- Owned workflow contracts are bundled; external skills come from canonical
  repositories during installation and are never fetched during execution.
  OpenCode registers owned skills from package paths; config-discovered
  same-ID copies shadow them. The installer offers a confirmed backup move,
  never deletion; see [CLI installation](cli-installation.md).
- Every published harness install invokes
  `npx -y "thoth-mem@>=0.7.0" setup <harness> --json` (`--plan` for dry-run).
  Success requires exit 0 with `planned` for dry-run or `complete` for apply;
  see [provider outcome validation](cli-installation.md#invariants). An explicit
  local Pi package install records thoth-agents without provider setup;
  provider assets and recovery remain independently owned.
- Memory authorization is rendered from `src/harness/core/memory-governance.ts`;
  tests: `src/harness/core/memory-governance.test.ts`. `.thoth/` contains active
  project governance and preserved historical material.
- Both marketplaces resolve to the shared `plugin/` bundle; harness-specific
  manifests and MCP surfaces coexist without duplicating canonical skills.
- Build synchronizes the shared plugin before compilation and schema generation.
