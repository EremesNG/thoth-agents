---
name: subagents-configuration
description: "configure Pi Subagents with explicit global/project scope, markdown definitions, cascaded subagents.json defaults, opt-in continuation, model profiles, execution modes, tool allowlists, shortcuts, history, and live background steering guidance."
license: Apache-2.0
metadata:
  author: j0k3r
  version: "1.2"
---

# Subagents Configuration

## Registry Contract

Use this block as the machine-readable source for `.pi/skill-registry.json` generation. Keep it valid JSON.

```json
{
  "category": "workflow",
  "domains": ["subagents-configuration", "subagent-config", "model-profile-config", "execution-mode-config", "tool-allowlist-config", "subagent-history-config", "subagent-shortcut-config", "live-steering-config"],
  "triggers": {
    "paths": [
      ".pi/agents/**/*.md",
      ".pi/subagents/**/*.md",
      ".pi/subagents.json",
      "agents/**/*.md",
      "subagents/**/*.md",
      "subagents.json",
      "~/.pi/agent/agents/**/*.md",
      "~/.pi/agent/subagents/**/*.md",
      "~/.pi/agent/subagents.json"
    ],
    "keywords": [
      "subagents configuration",
      "configure subagents",
      "configurar subagents",
      "configuro subagents",
      "como configurar subagents",
      "cómo configurar subagents",
      "como configuro subagents",
      "cómo configuro subagents",
      "como se configura subagents",
      "cómo se configura subagents",
      "configurar subagentes",
      "configuro subagentes",
      "como configurar subagentes",
      "cómo configurar subagentes",
      "como configuro subagentes",
      "cómo configuro subagentes",
      "como se configura subagentes",
      "cómo se configura subagentes",
      "configuracion subagents",
      "configuración subagents",
      "configuracion subagentes",
      "configuración subagentes",
      "subagent config",
      "subagents.json",
      "model profiles configuration",
      "tool allowlist configuration",
      "subagent history configuration",
      "background handoff shortcut",
      "background_handoff_shortcut",
      "enable_continue",
      "enable_ask_orchestrator",
      "enable_notify_orchestrator",
      "ask_timeout_ms",
      "ask_orchestrator",
      "notify_orchestrator",
      "disallowed_tools",
      "subagent_reply",
      "subagent_continue mode",
      "continuation enablement",
      "subagent_send_message",
      "live background steering",
      "global subagents config",
      "project subagents config",
      "local or global subagents",
      "configuracion global o local",
      "configuración global o local",
      "interaction handoff configuration"
    ]
  },
  "related_skills": [],
  "priority": 88
}
```

Field conventions:

- `category`: short grouping such as `base`, `transversal`, `workflow`, `quality`, `security`, or `runtime`.
- `domains`: stable domain tags used for routing.
- `triggers.paths`: glob-like project paths that should activate this skill.
- `triggers.keywords`: configuration-only keywords that should activate this skill.
- `related_skills`: configuration-adjacent skills only; do not add usage, implementation, or workflow skills.
- `priority`: routing priority from 0 to 100. Higher means consider earlier when multiple skills match.

## Activation Contract

Use this skill only when the user asks how to configure Pi Subagents or when editing/reviewing subagent configuration files: package installation/update settings, markdown subagent definitions, project/global `subagents.json`, model profiles, allowed tools, history settings, execution defaults, opt-in continuation, continuation modes, background handoff shortcuts, lean resources, live background steering requirements, runtime task/background behavior, and generic interaction handoff as configuration topics only.

Do not load this skill for ordinary subagent delegation/use (`subagent_run`, task status/result polling), extension implementation work, task history browsing, or editing this skill file; those are not configuration questions.

## Hard Rules

- The main agent remains the orchestrator; subagents must not delegate to other subagents.
- Never allow `subagent_*` tools in subagent tool allowlists; the extension filters them, but configs should not include them.
- Explicit exact-name tool allowlists are the default and recommended per subagent. Keep lists narrow; do not grant write/bash tools unless the subagent purpose requires them. Globs, including `*`, are advanced, case-sensitive selections over all registered root tools (active and inactive), broader than the previous active-only behavior. In `/subagents-tools`, `p` switches Global/Project scope; `a` adds a name/glob, Project `x` adds a removal pattern, `e` edits a selected manual/overlay row in place, and `d`/Delete deletes it; save from the overview with `s`. Project `r` clears the overlay; Global `r` resets only when an adapter supplies defaults. Unmatched globs contribute nothing at launch.
- Project subagent definitions live in `.pi/agents/*.md` and `.pi/subagents/*.md`; global user definitions live in `$PI_CODING_AGENT_DIR/agents/*.md`, `$PI_CODING_AGENT_DIR/subagents/*.md`, `~/.pi/agent/agents/*.md`, or `~/.pi/agent/subagents/*.md`.
- The npm package is the extension runtime only; do not tell users or future agents to inspect `node_modules/@thoth-agents/pi-subagents/agents` for subagent definitions. Use the real global/project definition directories above, or runtime listing via `subagent_list_agents` / `subagent({ action: "list" })`.
- A definition's identity is its filename stem, trimmed and normalized to lowercase. Optional frontmatter `name` must match it case-insensitively; a mismatch fails loading with a diagnostic to rename the file to `<name>.md` or change `name`. Project definitions override global definitions with the same filename identity. Within the same scope, `subagents` overrides `agents` with that identity, and Pi should warn at session startup so users can clean up the duplicate. Every failed load, for any reason, blocks lower-priority definitions with the failed file's identity; invalid `custom.md` claiming `name: worker` cannot override or block a separate `worker.md`.
- Before proposing or editing configuration, ask which scope the user wants unless it is already explicit: global for every project, project-local for the current workspace, or definition-specific frontmatter. Do not infer configuration scope from where the npm package is installed.
- Explain the consequence before the user chooses: global config supplies defaults to all projects, project config overrides only fields present locally and inherits missing fields globally, and definition frontmatter affects only that subagent.
- Do not edit both global and project config unless the user explicitly asks for both. Do not copy inherited global values into project config unless the user wants to pin a local override.
- For answer-only configuration questions, explain the choices and recommended path without editing; asking how configuration works is not authorization to change files.
- Subagents config resolves as a cascade: project `.pi/subagents.json` overrides global `$PI_CODING_AGENT_DIR/subagents.json` or `~/.pi/agent/subagents.json`; missing project fields fall back to global config; fields missing from both fall back to built-in defaults. Exception: `agents.<name>.tools.{add,remove}` is project-only; global `agents` is ignored and no ancestor config is searched. Prefer this overlay over copying definitions for project-only tool changes.
- Tool precedence is a non-empty definition `tools` list, then project `default_tools`, then global `default_tools`, then built-in `["read", "bash", "edit", "write", "grep", "find", "ls", "mem_recall", "mem_get"]`. Omitted `tools` and `tools: []` both inherit the configured defaults when definitions load, so runtime, listings, thread views and `/subagents-tools` agree. The built-in list includes native shell/write tools and only minimal thoth-mem reads; use narrower explicit lists for read-only specialists. Panel adapter defaults remain available for an explicit reset, not as an alternative inheritance source.
- `enable_continue` is built-in default `false` and follows that same cascade. Project `enable_continue` overrides global only when present; omitting it locally inherits the global value. Continuation guidance and new continuation execution are available only when the effective value is `true`.
- When effective `enable_continue` is `false`, `subagent_continue` is not registered, direct or stale continuation attempts must be described as generic unavailable behavior, historical task and continuation records remain visible, and failed/cancelled/interrupted/stopping terminal results plus terminal background notifications must not recommend continuation. Total-timeout partial context still reports `subagent_continue: disabled`; other terminal output must not mention the tool.
- `enable_ask_orchestrator` defaults to `true` and follows the same global/project cascade. It gates child-provided `ask_orchestrator` and parent `subagent_reply`; changing parent tool exposure requires `/reload` or restart. Every enabled child receives the tool unless its definition denies it, including globs (such as `*`), explicit lists omitting it and empty/default selections. Disabled or denied names are removed before SDK registration and verification, never reported as missing implementations.
- `enable_notify_orchestrator` defaults to `true` and follows the global/project cascade independently of the ask flag. Every child receives `notify_orchestrator` unless disabled or denied by `disallowed_tools`, including Oracle. `ask_orchestrator` takes `{ message }`; `notify_orchestrator` also accepts optional `kind`. Both are `model-only`, unavailable to codemode scripts. Availability for timeout steering is unknown until verified and resets on continuation.
- `ask_timeout_ms` defaults to `600000` (10 minutes) and must be a positive integer. Each `ask_orchestrator({ message })` blocks until the exact originating parent session answers via `subagent_reply({ task_id, request_id?, message })`; omit `request_id` only for exactly one pending question. Unknown/stale, ambiguous, anonymous, foreign-session and empty replies are rejected. Questions may repeat in one live session and reject on expiry, cancellation or session shutdown. Waiting suspends `stall_timeout_ms` but does not pause the execution deadline; only `subagent_extend` grants more time within the configured bounds, so human escalation can exhaust the total budget.
- `ask_orchestrator` is child-only and need not be named in `tools` or `default_tools`. Resolve one effective permitted list: append project overlay `add` to definition/inherited tools before expansion, subtract overlay `remove` matches, inject enabled orchestrator controls (remove disabled controls), subtract exact `disallowed_tools`, then exclude native `subagent_*`. Overlay removals cannot suppress injected controls. SDK tools, injection and verification all use that list; an empty effective list fails launch. The tool is for material alignment questions, not a substitute for discovery, human dialogs, or delegation. Automated `subagent-question` notifications are subagent input, not user messages or approval; the root may escalate a material user decision through its own question tool before replying.
- Every definition's frontmatter must be a strict YAML mapping with unique keys, restricted to plain scalars, sequences and mappings. Anchors (`&`), aliases (`*`), merge keys (`<<`) and explicit tags (`!`, `!!` or any custom tag) anywhere in frontmatter fail loading with a source diagnostic and block lower-priority same-filename fallback. Quoted strings containing these characters remain ordinary text. Quote the wildcard as `tools: "*"` (or `tools: ["*"]`) and values containing `: `, such as `description: "worker: x"`. There is no legacy parser or conditional strict mode. Parse errors, duplicate keys, non-mapping/null documents, invalid types for supported fields, and malformed denials also fail closed. Quoted keys and YAML string escapes work normally.
- Edit definition `disallowed_tools` manually for injected tools and trimming glob results; it accepts a comma-separated string or YAML list of exact names. Absence, an empty value/string or `[]` means no denial. Globs, non-string items, nested values and ambiguous declarations fail definition loading with a source diagnostic. Uninstalled denied names are ignored silently. Thoth-generated specialists use explicit lists omitting the interactive question tool, task-list tool and third-party delegation tools; only Oracle declares `disallowed_tools`, denying `ask_orchestrator`. Preserve valid operator tools (including globs) and denials, including an intentional explicit empty override, during synchronization.
- `timeout_ms` defaults to `1800000` (30 minutes) for the initial deadline per attempt. `timeout_warning_ms` defaults to `180000` (3 minutes before that deadline); it is normalized to `0` (disabled) when greater than or equal to `timeout_ms`. `max_total_timeout_ms` defaults to `3600000` (60 minutes including extensions) and is raised to `timeout_ms` when lower. `max_timeout_extensions` defaults to `3`. These fields follow the global/project cascade.
- Launch and continuation prompts show the start, deadline, hard ceiling, and approximate minutes remaining. Model fallback shares the existing window; `subagent_continue` starts a fresh one. At the warning lead, blocking task-mode calls in the same parent session are handed off to background before checkpoint steering and attention.
- Before the current deadline, one `subagent-attention` follow-up gives the root remaining time, extensions used/remaining, received progress/checkpoints, and a partial preview tail; stale held notices are dropped. The best-effort background checkpoint steering request shows elapsed and remaining time and asks the child to report through `notify_orchestrator` only when present in the verified child selection for the current attempt, then continue; enqueue is not proof of consumption or a received checkpoint. Root-only `subagent_extend({ task_id, extra_ms? })` defaults to an extra `timeout_ms`, clamps grants to the total ceiling, and enforces the extension count. It requires exact parent ownership and rejects unknown, foreign, terminal, stopping, expired, or exhausted tasks. Extension results include `child_notice: sent` when the steering channel accepted the new deadline and ceiling notice for a live background child (not proof the model received it), or `child_notice: skipped` otherwise. Extend only on useful progress, not merely elapsed time.
- Total timeout remains `failed` / `total_timeout`; completion and `subagent_result` include partial context with progress/checkpoints, preview tail, extensions used, nested-session availability, and whether `subagent_continue` is enabled. Partial context is not a final result or a guarantee of resumability; continuation remains opt-in.
- `notify_orchestrator({ message })` defaults to passive `kind: "progress"` and does not trigger a root turn. Use `kind: "problem"` for task or environment problems: it records the report like progress and requests a root follow-up labeled as child input, not user authorization. Neither kind waits for a reply. At most one wake per session/task stays pending through the consuming root turn; stale or foreign reports are dropped before handoff. The task retains the latest five `progress_updates`. `subagent_status` / `subagent_list_tasks` surface progress and outstanding `pending_questions` (UUID `request_id`, message, creation time) and `pending_question_count`; the task widget shows the latest progress. Pending questions cannot be answered across sessions or after the parent ends. This channel is distinct from the existing human interaction bridge.
- Named model profiles apply by normalized agent name regardless of definition scope. Selection is session → project pin → global active → read-only virtual `default`; a project profile shadows a same-named global profile. Missing references warn and fall back to the next level.
- Prefer configuring subagent `model` and `effort` in named profiles: global `<agentDir>/thoth/profiles.json` (`agentDir` honors `PI_CODING_AGENT_DIR`, default `~/.pi/agent`) or project `<project>/.pi/thoth/profiles.json`. The former `model_profiles` field in `subagents.json` is no longer read or written. Markdown definitions should usually contain identity, description, tool allowlist, and behavioral instructions only.
- Nested subagent sessions should use `session_resources: "lean"` by default so the subagent markdown body becomes the nested session system prompt, the delegated user prompt includes orchestrator context/task and the execution budget, and prompt templates, themes, context files, append-system files, and startup context injections are not auto-loaded. Skill metadata may be available depending on the child configuration; do not assume skill access. In Thoth assignments, include `SKILLS` with each required skill's name and absolute `SKILL.md` path, or `none` if no skill is required.
- Lean catalogs discover user skills, configured package manifest `pi.skills`, trusted project `.pi/skills` and trusted ancestor `.agents/skills` for the child cwd. Child-local settings never mutate the parent; trust is the parent session decision within its project, otherwise the persisted native decision, otherwise untrusted. Missing packages are skipped without installation, including loader reload; missing SDK APIs and discovery failures produce task-details/transcript diagnostics and omit affected entries. `disable-model-invocation` skills are hidden.
- Optional definition frontmatter `skills` is a YAML list of names or glob patterns, e.g. `skills: [tdd, "review-*"]`. Omission includes all discovered skills; `[]` includes none. Unmatched patterns are diagnostic only. Global/project `subagents.json` boolean `lean_skills` defaults to `true`; project overrides global, and `false` disables lean catalogs.
- In lean mode, non-listed extensions retain selected tools and tool-safety hooks (`tool_call`, `tool_result`, `user_bash`); other handlers are stripped except `session_shutdown` for load-time provider owners. `lifecycle_passthrough` is a **trust list** of exact package names, defaulting to `["@thoth-agents/pi-claude-bridge", "@thoth-agents/pi-antigravity-bridge", "@thoth-agents/pi-junie-bridge", "@thoth-agents/pi-background-tasks", "@thoth-agents/pi-openai-fast", "@thoth-agents/pi-image-gen"]`; a project array replaces the global array and explicit `[]` disables it. Non-string entries and the adaptive-root injector package `thoth-agents` are rejected with a warning; `thoth-agents` never receives passthrough. Identity uses the nearest `package.json` of the real extension file, stops at the first manifest, and fails closed on missing, unreadable, or invalid manifests.
- Listed packages retain **all event handlers**, including `session_start`, `session_shutdown`, and `model_select`. Child startup (`reason: "startup"`) is awaited after provider replay and tool-selection verification and before the first prompt. Handler errors become non-fatal task-history diagnostics. Teardown emits shutdown once per child before disposal on success, failure, cancellation, timeout, or verification failure (before startup), with the existing best-effort five-second generic cleanup bound. The listed `@thoth-agents/pi-background-tasks` shutdown handlers run once first through the public child context, with an independent ten-second bound per handler; another package's stalled shutdown cannot skip child-job cleanup before disposal.
- Listed prompt-shaping events `before_agent_start`, `agent_start`, `turn_start`, `context`, `context_with_system`, `input`, `before_provider_request`, and `before_provider_headers` are observe-only: each invocation receives its own clone of event data, opaque live members such as `AbortSignal` and functions pass through, context is unchanged, and awaited returns are discarded. The one exception is `before_provider_request`: a non-`undefined` return from a listed package replaces the provider payload (an `undefined` return or in-place mutation of the clone leaves it unchanged), which lets `@thoth-agents/pi-openai-fast` apply `service_tier: "priority"` to `-fast` models in children. Other events pass unchanged. This is defense in depth, **not a sandbox**: a trusted listed extension can still change the child session or prompt through its live `SessionManager` or the Pi API. Never list untrusted packages. Commands, flags, and shortcuts remain stripped in lean mode; full resource mode is unchanged.
- Use `@thoth-agents/pi-background-tasks` for background shell jobs, not LLM delegation. It is in the default lifecycle passthrough; child jobs stop on child completion, cancellation, error, or parent-driven teardown (including root reload), without stopping sibling or root jobs. Explicit arrays replace defaults, so include the fork if its child-job cleanup is needed. This trust list is not a sandbox.
- With Antigravity in `lifecycle_passthrough`, lean children receive its full lifecycle. Its Pi-tool MCP bridge starts lazily when the child uses an `antigravity` model (at startup, model selection, or before its first provider stream), with private per-instance discovery by default. Children that never use Antigravity do not start a bridge or spawn agy.
- Subagent task history is stored globally under data storage, but rows remain project-scoped by `cwd`; history stores delegated prompt and subagent system prompt separately.
- Debug logging is disabled by default with `debug: false`; when enabled in global or project `subagents.json`, logs are written to the executing project's `cwd/.pi/subagents-debug.log`.
- To install the package through Pi's package manager, use `npm:@thoth-agents/pi-subagents@>=0.1.0`. For this monorepo's local setup, use `pnpm run setup:pi:local`, which supplies the checked-out fork path and does not require npm publication.
- Runtime behavior to explain: `mode=task` waits and returns the full subagent response to the orchestrator; `mode=background` frees the chat, should not be polled just to wait, and sends an automatic completion/failure notification. Omitted launch and continuation mode always means `background`; only explicit invocation `mode=task` waits. `subagent_continue` is available only when effective `enable_continue` is true at extension load time, so changing that flag requires `/reload` or restart. When enabled, `subagent_continue` accepts the same optional `mode`: explicit invocation mode or `background`, independent of the previous attempt, definition, and configuration. `/subagents` opens the session history/detail panel; `ctrl+o` expands/collapses rendered tool output and responses; `subagent_result` reads a stored result when explicitly needed.
- The old UI config key `mode: "opencode" | "claude"` is removed. Do not recommend it. History, background visibility, and task-to-background handoff are available together without an UI-mode gate.
- `subagent_send_message` is runtime behavior, not a configurable permission bypass: it only targets a running background task owned by the exact originating parent Pi session, requires supported Pi live steering, uses bounded queues, and reports queue acceptance separately from model consumption. Message text is visible only in the owning task detail timeline, not list/notification/result summary surfaces.
- After changing subagent markdown/config, package settings, or extension code, tell the user to `/reload` or restart Pi. Named-profile switching is applied at run time without rewriting definitions or requiring reload.

Recommended global package setting in `~/.pi/agent/settings.json`:

```json
{
  "packages": [
    "npm:@thoth-agents/pi-subagents@>=0.1.0"
  ]
}
```

Recommended `subagents.json` starter:

```json
{
  "timeout_ms": 1800000,
  "timeout_warning_ms": 180000,
  "max_total_timeout_ms": 3600000,
  "max_timeout_extensions": 3,
  "stall_timeout_ms": 240000,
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
  "history_panel_shortcut": "ctrl+,",
  "detail_cancel_shortcut": "x",
  "background_handoff_shortcut": "ctrl+h",
  "enable_continue": false,
  "enable_ask_orchestrator": true,
  "enable_notify_orchestrator": true,
  "ask_timeout_ms": 600000,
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

Markdown subagent frontmatter pattern (save as `discovery.md`):

```md
---
name: discovery
description: investigates isolated ideas, code, documentation, and context7 before deciding next workflow
tools:
  - read
  - mem_recall
  - mem_get
---

# Discovery Subagent

Instructions...
```

For project-only tools, use `<project>/.pi/subagents.json`, for example:

```json
{
  "agents": {
    "thoth-worker": {
      "tools": { "add": ["mcp__blender*"], "remove": ["write"] }
    }
  }
}
```

Both arrays are optional. Invalid shapes, non-string/empty entries and `@active` are ignored with debug diagnostics. The overlay composes with the winning definition, even a project copy: append `add` before expansion, subtract `remove` matches afterward, then apply denials/native exclusions. Patterns are case-sensitive (`*` only); unmatched patterns are silent, while missing exact additions use normal dropped-tool reporting. Enabled injected orchestrator controls remain flag/`disallowed_tools` controlled, unaffected by overlays. To keep Blender tools only in this project, configure its MCP server only here too; a glob scopes access only if the server is not also configured globally. Never grant the generic `mcp` gateway as a substitute.

Use explicit exact-name lists by default. `/subagents-tools` starts in Project when the project config has a non-empty `agents` object or a project definition shadows a global one, otherwise Global; `p` switches scopes. Global save targets the global definition even when shadowed, with a warning. Project shows the winning base read-only and edits only the lossless overlay: `a` adds an `add` pattern, `x` adds a `remove` pattern, `e` edits the selected overlay entry, `d`/Delete deletes it, `r` clears it. Exact toggles cannot enable tools blocked by a remove glob; the pattern is shown. Project save preserves untouched entries and other JSON keys, prunes empty overlays, and never edits Markdown. `s` saves from the overview; writes are atomic, stale-checked and backed up.

In Project's overview, `c` converts a shadowing copy only when a global counterpart exists; save/discard drafts first. Confirmation summarizes candidate add/remove entries and names all lost non-tools aspects (description, instructions/body, other frontmatter fields including `disallowed_tools`), without values or raw body text; lost content stays in `.bak`. It warns that future global-glob matches apply. `d` confirms; `k`/Esc cancels unchanged. Refuse when another same-name project definition would remain, or the candidate overlay cannot preserve the current effective selection against both global and copy with the current inventory. After stale checks, write the overlay first, then retire the copy to `.bak-<pid>-<uuid>`. Overlay-write failure leaves the copy untouched; retirement failure reports selection-equivalent partial state.

In Global's picker, `a` adds, `e` edits, and `d`/Delete removes a selected manual row; `r` resets only with adapter defaults. Manual rows show session match counts and correctly-cased suggestions for case-only mismatches. The add/edit input supports Enter to confirm, Esc to cancel, Backspace to delete, and Ctrl+U to clear. Editing prefills the value with the cursor at the end and preserves its index and add/remove lane; unchanged edits are no-ops, while empty edits are rejected (use `d`/Delete). Picker Enter still returns to the overview; Project base entries remain read-only. Globs such as `tools: "*"` and `agent_browser_*` expand case-sensitively against the root's registered inventory (`getAllTools()`, active and inactive) at each launch; unmatched globs contribute nothing, as expected where a tool/server is not registered. `*` is an ordinary glob, alone or mixed with other entries, not a special dynamic selector; its scope is broader than the previous active-only behavior. Only native `subagent_*` exclusions are hardcoded; trim other tools through manual `disallowed_tools`. Enabled `ask_orchestrator` and `notify_orchestrator` are added even with an empty or unavailable root inventory, unless denied. Shell-job tools from `@thoth-agents/pi-background-tasks` remain selectable under `*`; its lifecycle passes through by default, and child jobs stop with the child. Preserve globs rather than expanding them while saving or synchronizing. The removed `@active` selector is rejected with a diagnostic recommending exact names.

Edit `disallowed_tools` manually in the definition file. Both denial formats below remove injected `ask_orchestrator` and ordinary `bash` after any selection form, including glob results:

```yaml
disallowed_tools: ask_orchestrator, bash
```

```yaml
disallowed_tools:
  - ask_orchestrator
  - bash
```

These exclusions are not a sandbox: shell and MCP tools can still launch agents indirectly.

Every selection form—explicit lists and globs (including `*`), alone or mixed—drops tools with missing child implementations after session creation and runs with the available subset. Dropped names persist in the `dropped_tools` task and attempt history field and appear as a compact warning on running/queued widget cards and as warnings in status, result, and completion messages, never as tool names in the child prompt. Terminal tasks leave the widget; their warnings remain on the other surfaces. If every selected tool is missing, launch fails with the missing-implementation diagnostic. Unexpected extra child tools and unrelated startup failures still fail. These rules also apply to configured `default_tools` when the definition's tool list is omitted or empty.

Exact names and tools matched by globs reach the child even when inactive in the root. For example, `agent_browser_*` includes root-inactive registered browser capabilities that the child may activate. Selected `deferred` and `codemode` tools stay callable through Pi's native nested-tool interface; child verification checks registered implementations, not only the active model tool list.

If the registered inventory is unavailable or a glob matches no registered tool, that glob contributes nothing; there is no fallback to active tools. Exact names and enabled `ask_orchestrator` and `notify_orchestrator` still apply, with the same missing-implementation reporting and launch failure only when nothing remains. Native `subagent_*` controls remain excluded, and definition `disallowed_tools` applies to every selection form. An omitted `tools` field and an empty list both use the cascaded `default_tools` in `subagents.json`, supporting exact names and globs; only when neither config scope sets `default_tools` does the built-in list apply.

Configure model/effort routing in the user-approved global or project `thoth/profiles.json`. Both use this schema; `orchestrator` is optional beside `agents`, and `model` and `effort` are optional in both orchestrator and agent entries:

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
          "model": "anthropic/claude-sonnet-4-5",
          "effort": "low"
        }
      }
    }
  }
}
```

Optional `active` is the global active profile in the global file, or the project pin in the project file. Global active must name a global profile (or `default`); a project pin may name either scope (or `default`). Selection is session → project pin → global active → `default`, with project-over-global name shadowing. Session selection is persisted in the Pi session, survives reload/resume, and does not write config files. Switching applies to new runs and continuations without rewriting definitions.

`default` is reserved, read-only and virtual: it is never stored and has no overrides, so agents resolve to definition/shipped values and the fallback chain below. Agents or fields absent from a selected profile also fall back through that chain.

The optional `orchestrator: { model, effort }` controls the root Pi session, not a subagent named `orchestrator`. It applies live on `u`/`g`/`p` activation using the resulting effective profile. At the start of new sessions (`new`, or `startup` with no message history anywhere in the session), it uses project pin → global active → `default`. It never applies on resume, reload, fork, or startup with existing message history. Profiles without `orchestrator`, including `default`, leave the model untouched. A missing or unauthenticated model warns and keeps the current model and effort; unsupported effort is clamped with a notice.

The extension never writes Pi `settings.json`. Native `/model` behavior is unchanged, including any persistence of defaults it normally performs. A profile orchestrator overrides the starting model of new sessions; `/model` changes act as a session override until another profile activation or a new session applies an orchestrator.

In `/subagents-model`, the orchestrator is the first detail row (read-only in `default`, shown as “session model” when unset); a drift indicator shows when the effective profile's orchestrator differs from the current session model/effort. ←/→ browse profiles without activation, ↑/↓ select the orchestrator or an agent, Enter edits model/effort, `m` edits model only, `e` edits effort only, `o` copies the current session model/effort into the selected profile's orchestrator as an unsaved draft (save with `s`; on `default`, it offers creating a profile), `n` creates from default, `c` clones, `s` saves, `r` renames, `d` deletes, `u` toggles session selection, `g` toggles global active, and `p` toggles the project pin: pressing on that pointer's current selection clears it. Overview letter commands are case-insensitive: `S` saves without closing and `G` toggles global active; Home/End select the first/last detail row. The sidebar labels its state indicators “markers (not keys)”: ● effective, S session, P project pin, G global active, ~ shadowed. In the model picker, Backspace deletes one search character and Ctrl+U clears the search; Ctrl+U also clears new/rename name prompts. Picker “reset” restores default's effective model or effort for that agent. New profiles choose global or project scope. New/cloned profiles remain in-memory drafts until save and cannot be activated before saving; saving an unedited new profile persists a full copy of default's effective model/effort for every listed agent. Saved profiles are self-contained snapshots. Editing `default` offers creating a profile; it cannot be renamed/deleted. Renaming carries session, project pin and global active pointers that resolve to the profile to its new name; deleting confirms and clears those pointers; closing with unsaved changes asks for confirmation. Non-overlay fallbacks (`ui.select`, non-TUI) only list/activate profiles; `ui.select` sets selections without toggling them off.

Model/effort resolution order:

1. Selected profile's `agents[agentName].model` / `effort`.
2. Markdown frontmatter `model` / `effort` only for explicit per-file overrides.
3. `default_model` / `default_effort` from effective `subagents.json` config.
4. Current orchestrator model / effort.

Execution mode for both `subagent_run` and enabled `subagent_continue`:

1. Explicit invocation `mode`, accepting `task` or `background`.
2. `background` when omitted.

Only explicit invocation `mode: "task"` waits. Execution mode is not configurable in definitions or `subagents.json`, and continuations do not inherit the previous attempt's mode.

## Decision Gates

- If the user has not chosen configuration scope, ask: **global for every project, project-local for this workspace, or one subagent definition only?** Do not edit until they choose.
- If the requested local value differs from an existing global value, explain that local wins and ask whether the user wants an override or wants to change the global default instead.
- If the user asks to configure a default execution mode, explain that omitted launches and continuations always run in `background` with an automatic completion/failure notification. There is no configurable mode default; waiting requires explicit invocation `mode: "task"`.
- If the user asks for model profiles, clarify profile storage scope (global or project) and activation scope (session, project pin, or global active), not definition scope. In Pi, `/subagents-model` manages those profiles; switching does not edit definitions.
- If the user requests a new definition but does not specify `agents` versus `subagents`, recommend `subagents` and ask only when compatibility with another harness may require `agents`.
- Clarify safeguards before allowing a subagent to modify files, run shell commands, or write memory.
- If the subagent needs human input, require a structured `interaction_required` request with enough prompt, payload, and expected-response data for the parent to answer.
- If a project wants many subagents or broad tools, recommend starting with read-only discovery agents and expanding deliberately.

## Execution Steps

1. Classify the request as package setup, definition creation, config defaults, named model profiles, shortcuts/UI, history/debug, or runtime explanation.
2. If scope is not explicit, present the three choices and wait: global (`$PI_CODING_AGENT_DIR` or `~/.pi/agent`), project-local (`.pi`), or one definition's frontmatter. Explain the cascade before asking the user to choose.
3. For package setup, inspect settings before editing; use `npm:@thoth-agents/pi-subagents@>=0.1.0` for the Thoth-managed runtime, or edit `~/.pi/agent/settings.json` only when the CLI is unavailable/broken. For this monorepo's local checkout, use `pnpm run setup:pi:local` so the fork path is supplied without npm publication.
4. After scope is approved, read the matching existing config/definition plus the fallback config needed to explain effective values. Check optional `agents` and `subagents` directories for existence before listing them.
5. Summarize existing effective values, what will be inherited, and exactly which file would change; ask for any missing model, effort, or tool choices before editing.
6. For new subagents, choose lowercase kebab-case filenames and matching optional `name` values, with clear trigger-focused descriptions. Write definitions in English by default; use another language only when explicitly requested. Prefer `subagents` unless compatibility requires `agents`.
7. Set minimal explicit exact-name tool allowlists by default; remove any `subagent_*` entries. Treat globs (including `*`) as advanced, case-sensitive choices over active and inactive registered tools; add/remove them in `/subagents-tools` or edit the definition. Unmatched globs contribute nothing. Use manual `disallowed_tools` for injected tools and glob trimming.
8. Configure named profiles in the user-approved `thoth/profiles.json` scope and clarify activation scope. Configure `default_model`, `default_effort`, and `enable_continue` only in the user-approved `subagents.json` scope. Explain profile selection and model/effort fallback, background-by-default execution with explicit task opt-in, and that `enable_continue` needs `/reload` or restart before tool exposure changes.
9. Never add the removed UI key `mode: "opencode" | "claude"`. Configure history and handoff independently with `history_panel_shortcut`, `detail_cancel_shortcut`, and `background_handoff_shortcut`.
10. Configure `debug: true` only for temporary diagnostics; keep it false by default and explain that logs are written under the executing project's `.pi` directory.
11. Validate JSON syntax and restricted strict YAML Markdown frontmatter (mapping, unique keys, no anchors/aliases/merge keys/explicit tags, valid field types, optional `name` matching the filename case-insensitively) plus body structure. Quote `"*"` and values containing `: `. Preserve unrelated existing keys and definitions.
12. Explain runtime behavior when relevant: task versus background, automatic notifications, disabled generic continuation unavailability with preserved history and no continuation recommendations in failed/cancelled/interrupted/stopping terminal results or terminal background notifications, then enabled-only continuation with background default and explicit task opt-in, `/subagents`, configured history shortcut, `ctrl+o`, and same-parent live steering.
13. Tell the user to `/reload` or restart Pi after definition/config/runtime changes; named-profile switching takes effect at run time without reload.
14. If runtime validation is requested after reload, use `subagent_list_agents` for definition/config discovery and run delegated smoke tests only when the user explicitly asks for them.

## Output Contract

Return:

- Skill applied: `subagents-configuration`.
- Scope/path configured or reviewed, including whether definitions came from `agents` or `subagents`.
- Package settings and subagents/config fields added, changed, or preserved.
- Scope decision: global, project-local, or definition-specific; include the effective cascade and why that scope was selected.
- User choices requested before editing, including model/effort choices or override intent when relevant.
- Tool allowlist, system-prompt isolation, Context7 scope, memory-tool scope, debug logging, model/effort decisions, and inheritance behavior.
- Runtime behavior explained when relevant: task vs background, automatic notifications, enabled-only continuation with background default and explicit task opt-in, same-parent `subagent_send_message`, `/subagents`, `ctrl+o`, and `subagent_result`.
- Related configuration skills considered or loaded.
- Validation executed, or the concrete reason it was not run.
- Required reload/restart note and open risks.

## References

- `README.md` — package installation, definitions, global/project config cascade, execution modes, tools, shortcuts, history, and runtime behavior.
- `src/config.ts` — config loading, parsing, definition precedence, and project/global cascade.
- `src/continuation-mode.ts` — explicit continuation mode or background default.
- `src/manager.ts` — task lifecycle, live steering ownership/queues, continuation attempts, and history-facing task state.
- `src/history.ts` — global history storage with project-scoped rows.
