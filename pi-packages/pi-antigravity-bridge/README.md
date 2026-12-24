# @thoth-agents/pi-antigravity-bridge

A Gemini model provider **and** the `agy__ask` delegation tool for [pi](https://github.com/earendil-works/pi), built on Google's official `agy` CLI: native **`agy acp`** by default, or **stream-json**. It registers `antigravity/gemini-*` models in pi's `/model` picker (streaming), and can provide the opt-in `agy__ask` tool for one-shot delegation (`askTool`, off by default).


If you also have [`@estebanforge/pi-ask-antigravity`](https://github.com/EstebanForge/pi-extensions/tree/main/packages/pi-ask-antigravity) installed, this bridge takes over: pi-ask-antigravity detects the bridge and registers nothing, so the `agy__ask` tool is never duplicated.

For per-call reasoning, set `thinking` (`minimal|low|medium|high|xhigh|max`), clamped to the tiers the model lists (`xhigh` on Gemini Helium, Hydrogen and Neon; up to `high` elsewhere). It overrides tiers in friendly Gemini aliases (such as `flash high`) and the configured default; exact catalog slugs and fixed-thinking families keep their resolved tier. `effort` is agy's CLI term, not a tool parameter.

## What it does

You pick a Gemini model in pi's `/model` picker. pi routes each turn through this provider. A single persistent `agy` process runs in your workspace; pi feeds it each turn, parses its stream-json events, and streams the agent text back into pi token by token. Token usage is live.

Multi-turn works. The provider binds a pi session to an agy conversation id (persisted under `~/.pi/agent/antigravity-bridge/sessions.json`) and resumes it on the next turn via `--conversation <id>`. agy keeps its own history, so only the latest user message is sent each turn.

### Two engines

Turns run through one of two engines behind the same provider surface (`config.engine`, default `acp`):

- **acp** (default): native **`agy acp`**, JSON-RPC 2.0 over stdio, requiring **agy >=1.5.3**. Shares the CLI installation and Google sign-in. Model and `thought_level` are separate settings; cancel is a notification with bounded teardown as a safety net. Exact prompt billing fields replace labeled client estimates when available. The context gauge uses observed occupancy, otherwise input + output + ceil(cacheRead / (toolBatches + 1)), resetting each turn.
- **stream-json**: the persistent `agy` CLI process; live token usage; conversation resume via `--conversation`.

Both engines support user and tool-result images. Provider plan turns and `readOnly` turns remain refused before startup: agy cannot enforce review-only writes. `agy__ask` delegations use the CLI regardless of the provider engine.

A first-run picker asks once (acp preselected; esc defers); `/agy engine` reopens it. Switches apply after restart. Install/update agy yourself, run `agy` in a terminal and complete Google sign-in. `/agy auth` and `/agy auth-manual` print instructions only; the bridge never runs an installer or a separate ACP OAuth flow. Missing CLI warnings apply to both engines on first Antigravity use.

Full capability comparison, switching, and setup/auth details: [docs/ENGINES.md](https://github.com/EremesNG/thoth-agents/blob/master/pi-packages/pi-antigravity-bridge/docs/ENGINES.md).

The standalone server, `/agy acp-bin`, `acp.bin` and `AGY_ACP_BIN` are retired. Persisted `acp.bin` is stripped on load/save; a set `AGY_ACP_BIN` warns once. `AGY_BIN` selects the CLI for both engines. Only evidence-marked old bridge-managed builds under `~/.local/opt/agy-acp` are removed; credentials under `~/.gemini/antigravity-acp` are reported for manual removal, never deleted. Sessions remain engine-scoped.

## What it cannot do

agy runs its own closed tool loop (`read_file`, `write_file`, `edit_file`, `run_command`) against `--add-dir`. Its read-only steps (`view_file`, `list_dir`, `grep_search`, `find_by_name`) re-run as real pi builtins (`read`, `ls`, `grep`, `find`) so their cards render natively; mutating steps never execute in pi - they replay through a display-only `antigravity` wrapper tool. What used to be a hard wall for pi's other tools is bridgeable; see [MCP tool bridge](#mcp-tool-bridge-agy-uses-pis-tools) below.

Residual limits (with or without the bridge):

- agy's own edits still land directly on disk; pi's inline diff review does not engage for them.
- agy commands run without per-action approval by default, same as every other tool in pi. The [Approval gate](https://github.com/EremesNG/thoth-agents/blob/master/pi-packages/pi-antigravity-bridge/docs/APPROVAL-GATE.md) can put pi-side review in front of agy's mutating native tools (off by default; `auto` enables it only when a pi permission extension is installed). See also [Permissions](#permissions) below.
- **API-equivalent cost estimate**: both engines price each message's raw input, output, cache-read, and cache-write billing counts. These estimates contribute to message, session, and subagent costs; they are not Antigravity subscription charges.

The bridge first looks up the model without its effort suffix in Pi's bundled catalog, then in a local [models.dev](https://models.dev/) pricing cache. If neither has a price, Orchestrator models use the corresponding Gemini 4 model: Neon, Carbon (base), or Argon. Otherwise, unresolved Claude models use Claude Sonnet 5.5 (or Sonnet 4.6 on older Pi catalogs); all other unresolved models use Gemini 4 Carbon (or Gemini 3.1 Pro Preview). Genuinely zero or omitted component rates, such as Neon's cache writes, stay zero.

On first Antigravity use, a background worker checks `~/.pi/agent/antigravity-bridge/models-dev-pricing.json`. A missing or 24-hour-old cache triggers a refresh with ETag revalidation, a five-second HTTP timeout, and an eight MiB streamed response limit. The worker parses the catalog and saves only the compact rates snapshot (up to 512 KiB). Registration and turns don't wait for it: Pi rates and offline proxies are available immediately, and a failed refresh keeps the last good snapshot.

## MCP tool bridge (agy uses pi's tools)

Authorized tools named `read`, `bash`, `edit`, `write`, `grep`, `find` or `ls` keep their full schemas; Pi built-in-source tools remain excluded. All other authorized tools are available only through `bridge_tool_info` (inspect descriptions and schemas; `names: ["*"]` lists names) and `bridge_call_tool` (invoke with `name` and a stringified JSON object in `arguments_json`). Raw extension-name calls are rejected. Both inspection and invocation use the current active/hidden/source filters, not a cached catalog. Pi's own tool definitions and namespaces are unchanged.

This transport-independent port includes upstream `6289360` (exit diagnostics), `01e10ff` (Windows CLI detection and empty/BOM MCP parsing), `1090801` (test isolation), `8d7c386` + `df83d3c` (block-YAML carrier native tools) and `fc95fd3` (proxies, adapted). The upstream sync base is now `cdcfc04`; native ACP, MCP-home isolation and context-shaped usage totals are hand-merged from `72d2224`, `32d6d2e`, `e03776a`, `7a4e9b8`, `22364ad`, `e0728f8` and the `01e10ff` home hunk, retaining local safeguards.

While agy is the active model it normally cannot see pi's universe of extensions: agentmemory, codegraph, web search, slack/asana, the `Ask*` delegations, and any other installed pi tool. This extension optionally bridges that gap.

The bridge starts a localhost MCP server inside pi's process. The exposed catalog is computed live from pi's active tools on every `tools/list` and re-checked immediately before every `tools/call`: the `bridgeTools` mode, the session's `/agy tools` hidden set, and the bridge's own internal tools (`agy__ask`, the display-only `antigravity` wrapper, `activate_skill`, `bridge_poll_result`, `bridge_tool_info`, `bridge_call_tool`, the `agy__web_search`/`agy__read_url` wrappers) are filtered each time, and a call for anything outside the fresh set is rejected - a cached MCP catalog is not authorization. A call that passes routes into pi's own tool loop via the round-trip described below. Discovery is instance-private by default (`bridgeDiscovery: "private"`): each extension factory acquires a short `pi-agy-<8 hex>` server name, collision-checked against live PID-owned private configs and process-wide reservations (including separately loaded package copies), and writes only its own `.agents/mcp_config.json` under `~/.pi/agent/antigravity-bridge/agy-mcp-<pid>-<instance>/`. The stream driver passes this directory through `--add-dir`; ACP supplies the same owned name through its per-session `mcpServers`. Private mode never registers or suppresses global bridge entries. It still removes dead-process `pi-bridge-*` entries while preserving live and foreign servers. Both engines normally stage isolated homes while sharing CLI app data and credentials. Stream-json uses `--gemini_dir` and writes unrelated servers plus the acquired bridge into the home MCP config; ACP uses `--gemini-dir` and leaves the home MCP server list empty. Stream-json probe/staging failure warns and keeps additive private config (never global registration); legacy-global falls back to global registration. ACP staging errors fail the turn. `AGY_AGENTS_ROOT` keeps non-isolated legacy behavior; mixed-mode warnings apply when isolation is unavailable.

**Lazy lifecycle and catalog.** Every instance, including root, starts the MCP server/private config/approval hooks only when using an `antigravity` model: at session start, on model selection, or immediately before its first provider stream. Startup is single-flight and awaited before either engine launches; shutdown invalidates pending startup. Sessions using other providers do not start the bridge or a persistent agy process. Loading uses a fresh `models-cache.json`; a missing/stale catalog triggers bounded `agy models` discovery awaited before registration. Success populates the current session; failure retains the stale cache or uses the built-in fallback. The stream-json CLI version check is also deferred to first use. Existing root/UI onboarding guards are unchanged.

**ACP tool surface.** With an isolated home, ACP snapshots the global MCP config during staging and registers its own authenticated bridge plus enabled non-Pi-bridge servers only through `mcpServers` on `session/new` and `session/load`. Leaving `config/mcp_config.json` empty of servers prevents agy versions that also read the file from registering the same servers twice. Malformed entries are skipped with debug diagnostics. A minimal home-local `--agent` carrier shares stream-json’s native tool allowlist and hides agy delegation/interaction tools such as `invoke_subagent`, `swarm` and `ask_question`; the Pi system prompt stays inline. The carrier is fixed per connection and removed with the home, without writing into global agents. If carrier writing fails, ACP warns and launches without it. `/agy agent` remains stream-json-only. `AGY_AGENTS_ROOT` bypass keeps bridge-only ACP forwarding and no carrier. See [engines](docs/ENGINES.md).

**Owned cleanup.** Session shutdown terminates the drivers, removes the private config and approval hook, disposes isolated homes only after process close (retaining fenced/timeout homes for dead-owner startup sweeping), and removes only descriptor-cache keys the instance acquired under `~/.gemini/antigravity-cli/mcp/`: its exact acquired private `pi-agy-<8 hex>` name, or the unique `pi-bridge-<pid>-<instance>` key if it successfully registered in legacy-global mode. Shared names (`pi-antigravity-bridge` and ACP's `pi-bridge`), other instances' keys, and old caches are never removed. An instance that never started the bridge removes no descriptor cache. `/new` and resume can start the same extension instance again. See [bridge lifecycle](https://github.com/EremesNG/thoth-agents/blob/master/pi-packages/pi-antigravity-bridge/docs/BRIDGE-LIFECYCLE.md).

**Tool schemas.** On both engines and discovery modes, object-root schemas without unions are advertised unchanged. Every present root `anyOf`/`oneOf` must be a non-empty object-only union, even when the root already declares `type: "object"`; eligible roots are advertised with `type: "object"`, preserving variants and root keywords (including `$defs`/`definitions`). Variants can also be `allOf` of objects or local references resolving to objects. Other non-object schemas and roots with any ineligible union (including mixed variants, empty unions and dangling/cyclic references) are omitted with one warning per tool per session (TUI toast, stderr in headless children). Pi still validates arguments against the original schema.

**Tool-name limit.** agy qualifies names as `mcp_<server>_<tool>` and accepts at most 64 characters. Before advertising, the bridge enforces `4 + serverName.length + 1 + toolName.length <= 64` using the actual discovery name: private `pi-agy-<8 hex>`, legacy stream-json `pi-bridge-<pid>-<UUID>`, or legacy ACP `pi-bridge`. Overlong tools are omitted through the same once-per-tool-per-session warning channel as unsupported schemas, rather than disappearing silently. The short private name fits the proxy names; extension names such as `agent_browser_electron` and `agent_browser_network_source` travel inside proxy arguments instead of qualified MCP names. Instance directories and approval hooks retain their full UUIDs. Legacy-global stream-json omits both proxies because its discovery name is too long; prefer private discovery.

**Upstream pi APIs only.** Bridge calls park in the provider's round-trip store; the provider ends the pi assistant message with a `toolUse` stop reason for the real pi tool, pi executes it in its own loop (native cards, permissions, hooks), and the toolResult completes the parked MCP response on the next stream call.

**Long calls don't die.** agy's MCP client abandons a `tools/call` request at a flat ~180s, which used to kill any pi tool that ran longer (a long peer review, a build, a commit preview waiting for you). A call still running after ~20 seconds (120 seconds for delegation-shaped tools) settles its HTTP request with a `STILL RUNNING` answer carrying a `callId` while pi keeps executing; agy must fetch the result through `bridge_poll_result` and keep polling until it resolves. Add custom names to `escalateLongTools` or comma-separated `AGY_ESCALATE_LONG_TOOLS` to give them the 120-second window. Escalated calls get their own 30-minute budget, so human-gated tools can take as long as the human takes. Fast calls stay fully synchronous and never see any of this. Completed results the model never polled are re-delivered once at a turn boundary in their first-stamped conversation and stay pollable; unknown-conversation results stay pollable without prompting. Recovery state is instance-local and cleared at session shutdown. If a park does fail (abort, timeout, recycle), the late result is re-routed to agy as a follow-up prompt in the same conversation instead of being lost.

**Compact poll display (ACP).** Consecutive `bridge_poll_result` calls render as one counted transcript entry (`♊︎ bridge_poll_result Poll git_commit (x30)` in the native fallback), with the poll span in expanded view and a live muted footer counter while waiting. Counts reflect calls, not start/completion frames. Target switches, non-poll events, terminal results and turn/agent end close the run; session shutdown flushes and resets only that instance. Native-tool and usage footer statuses are muted too. The entry uses the existing pi-core render kit when installed, with a native fallback; it never executes a tool or adds model context.

**Recursion safety.** Only the provider's agy receives its private `--add-dir`; `agy__ask` is filtered from the exposed tool list. In private mode delegated agy never receives the private bridge config, and no global suppression or suppression healing runs. `bridgeDiscovery: "legacy-global"` restores the upstream shared registration/suppression behavior: stream-json falls back to registering `pi-bridge-<pid>-<instance>` globally when isolation is unavailable, and agy__ask hides global bridge entries for its entire run, with marker-aware release/healing. Foreign global servers remain untouched. Discovery changes require a restart; do not mix private and legacy-global sessions.

**Cost / fan-out.** Every registered pi tool except builtins and the bridge's own internal tools is exposed (respecting the `bridgeTools` mode and any `/agy tools` hides), including other delegation tools like `codex__ask`. agy can therefore chain into other models via the bridge, which is a new cost/time fan-out vector that did not exist before this feature.

**Security.** The MCP server binds to `127.0.0.1` only and requires a per-session shared-secret header (`x-bridge-token`) that agy sends from the bridge config; browsers cannot set custom headers on a simple cross-origin POST, so this blocks web CSRF against the loopback server. Request bodies are size-capped. This is intended for single-user developer machines: any local process running as the same user can read the token from the per-pid config and call the exposed tools, so do not run it on a shared host where you do not trust other same-user processes.

### Native cards, wrapper replay, and skills

Read-only agy steps (view_file, list_dir, grep_search, find_by_name) re-run as
real pi builtins (`read`, `ls`, `grep`, `find`) when those builtins are active,
so their cards render with pi's own renderers. Mutating and agy-specialty steps
render through a display-only `antigravity` wrapper tool: its `execute()`
replays the output agy already recorded, so the transcript gets proper
toolCall/toolResult pairs without any double execution. Neither path re-runs
anything with side effects.

When the bridge is on, agy also gets one `activate_skill` tool whose enum is
your pi Agent Skills catalog; calling it returns the SKILL.md body. The bridge
answers it directly, no pi round-trip. `/agy doctor` prints driver counters,
bridge port, and the last lifecycle events without spending tokens.

On the ACP engine there is no re-exec: agy's own native tool steps render as
display-only cards in pi instead - a status icon plus the file path with
colored diff lines, the command line, or the captured output - streamed as the
steps start and complete. The stream-json engine keeps its native re-exec
cards for read-only steps.

`agy__ask` calls/results and the `agy-native-event` display-only messages
render through the theme's Render KIT when present, discovered through
`@thoth-agents/pi-core` at render time. Without the kit, they keep native Pi
rendering; there is no dependency on `@thoth-agents/pi-thoth-theme`.

## Approval gate (agy native tools)

agy runs its own agent loop with native tools (`run_command`, `create_file`, `edit_file`, ...), which pi's permission extensions never saw. The optional approval gate routes those calls through a pi-side approval: a staged PreToolUse hook parks the call, the provider surfaces it as a shadow `bash`/`write`/`edit` toolUse, and your permission extension (or the built-in ask/allow/deny fallback) decides before agy executes it. Off by default (`approvals.gateMode: auto` enables it only when a pi permission extension is detected); denials fail closed. The gate is allow-by-exception: only a read-only allowlist of agy native tools, positively identified MCP calls and `run_command` (while the separate headless guard is verified-delivered) pass without approval; `write_file`, `sed_file`, `notebook_edit` and any unknown or future tool require approval (unknown tools appear as an unknown-target operation showing their raw arguments). Known write/edit tools are approved only against an absolute target path; relative or missing targets are denied. On ACP turns the server has its own per-tool permission ask: when one fires (`skipPermissions` off), the request parks on a real pi dialog instead of a silent deny, and allow-always choices are remembered per connection.

With the gate enabled, every agy turn on either carrier is dispatched only after the owned hook group and its handler script are read back and verified (ACP delivers through the private home `config/hooks.json`, stream-json through the bridge `--add-dir`); any failure, an unavailable bridge, or a gated ACP session under the `AGY_AGENTS_ROOT` legacy override refuses the turn visibly. The hook handler always prints a verdict before agy's hook timeout. Known limitation: if agy's hook process crashes or is killed before it writes a verdict, agy may soft-pass that call. Ported from upstream `62b2a20`, `b5aa839`, `9ba4314` and `9d20772` (see UPSTREAM-CHANGELOG.md): ACP turns whose native tool failed with no model text now report a diagnostic naming the tool with a fixed message and a pointer to the agy transcript (no agy failure text), and an OK turn that is only an account-quota notice becomes a retryable rate-limit error, and one that is only a login notice becomes a non-retryable error with sign-in instructions. Turns that also ran tools or thinking keep the notice as their reply.

Full mechanics, configuration, and a sample gate extension: [docs/APPROVAL-GATE.md](https://github.com/EremesNG/thoth-agents/blob/master/pi-packages/pi-antigravity-bridge/docs/APPROVAL-GATE.md).

## Install

> The bridge runs on pi's public APIs; the extension never edits your pi install.

Install manually with pi's package manager; the Thoth installer does not manage this bridge:

```bash
pi install npm:@thoth-agents/pi-antigravity-bridge
```

Requires Pi `>=1.5.0` and Node `>=22.19.0`. Both engines require the **agy CLI** installed and authenticated (stream-json >=1.1.22; ACP >=1.5.3). Follow [Google's official install guide](https://antigravity.google/product/antigravity-cli), then run `agy` once in a terminal to complete Google sign-in. Resolution uses `AGY_BIN` or PATH. The bridge prints instructions when missing, never runs an installer. Automatic engine/bridge startup remains model-gated.

## Usage

Pick a model and talk to pi as usual:

```
/model
```

Look for the models namespaced as: antigravity

Or specify a model directly:

```
/model antigravity/gemini-3-6-flash-medium
```

Model ids are slugified from the `agy models` output (`Gemini 3.6 Flash (Medium)` becomes `gemini-3-6-flash-medium`). Extension load uses `models-cache.json` while fresh (five-minute TTL). Missing/stale caches trigger bounded `agy models` discovery (eight-second timeout) before registering provider and agy__ask models in the current session. Discovery failure retains the stale cache, then uses the built-in fallback (including Gemini 4 Argon). After an `agy update`, reload once the cache is stale to discover new models.

If discovery fails and no usable cached catalog exists, the built-in fallback populates the picker. Bridge startup and the stream-json version check are deferred until an Antigravity model is used, so binary/auth/network failures surface at first use.

### After Pi compacts a session

Successful Pi compaction starts a fresh Antigravity conversation on the next regular turn. The bridge sends a byte-bounded handoff with the latest summary and retained turns, even when `digest` is off. ACP carries it as embedded context; stream-json sends it inline. Once delivered, later turns resume the new conversation normally. If another turn is delivering the handoff, wait for it to settle and retry. Results stranded in a rotated conversation remain pollable but are not sent into a new conversation.

Pi's summary helpers use independent, tool-denying connections, so they do not wait for or change the current conversation. They stage and verify their own private home even when `AGY_AGENTS_ROOT` selects legacy behavior for ordinary turns. Helpers refuse to dispatch if isolation or deny-hook verification fails. Ordinary gated ACP turns still refuse the legacy override.

### Known limitations

On multi-session hosts that share a model runtime (such as pi-web's `sessiond`), an extension loaded before the bridge can get a `no live owner session found` error if its `session_before_compact` or `session_before_tree` handler calls an Antigravity model with `event.signal`. Pi runs handlers in load order, so the bridge has not yet associated the fresh signal with the session. Handlers running after the bridge, ordinary turns, Pi's built-in compaction and branch summaries, and sessions with a bound bridge are unaffected.

Load the bridge before the calling extension. In Pi 1.8.0, packages load in the order listed in `settings.json` → `packages`, with trusted project packages before user packages. Put `npm:@thoth-agents/pi-antigravity-bridge` before the calling package in the same list. Pi loads standalone extension files before packages, so reordering `packages` alone cannot move the bridge ahead of one. If both are loaded by file path instead, list the bridge entry point first in the same `extensions` array.

### Bridge surface

`config.json` selects the bridge surface. Boolean keys use JSON `true`/`false`; the matching slash commands accept `on`/`off`:

| Key | Values | Default |
| --- | --- | --- |
| `readOnly` | `true` refuses every provider turn and agy__ask call before startup; it does not run agy read-only. Enforce read-only in the host instead | `false` |
| `askTool` | `true` (register the agy__ask delegation tool), `false` (no delegation tool; provider and models only) | `false` |
| `webTools` | `false` (no web tools), `true` (register `agy__web_search` + `agy__read_url` as Pi tools, usable by ANY provider's model). Each call spawns a one-shot search-only `agy` agent (plan mode, bridge MCP inheritance off), gates the answer on an observed native `search_web`/`read_url_content` step, and spends Antigravity quota. Off by default: Antigravity sessions already have native web tools on both engines; these serve other providers | `false` |
| `bridgeDiscovery` | `private` (per-instance discovery, no global registration/suppression), `legacy-global` (upstream shared behavior). Env `AGY_BRIDGE_DISCOVERY` overrides the file; restart required | `private` |
| `bridgeTools` | `none` (bridge off), `all` (every non-builtin tool, incl. other `Ask*` delegations), `mcp` (pi-mcp-adapter tools + skills bridge only) | `all` |
| `runCommandGuard` | `true`: in non-interactive sessions (`mode !== "tui"`) with an active, non-hidden Pi `bash` tool, stages a `PreToolUse` guard that refuses native `run_command` and routes shell commands to Pi's bridged `bash` tool (exposing built-in `bash` while active); `tui` sessions are unaffected. `false`: disables the guard everywhere. Guard state (hooks, prompt note, and built-in `bash` source admission) is frozen once per Pi session lifecycle (at session start or first bridge startup); mid-session changes to `runCommandGuard` or activating `bash` later apply on the next session (`/new`, `/resume`, or a new subagent). Hiding or deactivating `bash` mid-session still removes it from the live MCP catalog immediately while keeping hooks and the prompt note frozen until the next session. Explicit `systemPrompt: false` suppresses system-prompt and guard-refresh notes while the `PreToolUse` hook still enforces the guard | `true` |
| `escalateLongTools` | Extra tool names with a 120-second synchronous window, alongside `subagent`/`subagent_run`-style names, `Agent`, the `agent_*` family and names containing `delegate`. Array or comma-separated string; up to 32 trimmed names. `AGY_ESCALATE_LONG_TOOLS` overrides the file (empty clears). Takes effect on the next bridge call | `[]` |
| `digest` | `false` (stable prompts; agy's prompt cache hits) or `true` (inject a delta of pi-side context - compaction summaries, other-provider turns - into each agy prompt; the delta changes every turn, so agy re-bills the full context). Enable for mixed-provider sessions where agy must see pi-side context | `false` |
| `systemPrompt` | `true`: stream-json stages a portable projection as an agy carrier agent (`--agent`), keeping custom/appended instructions, explicit section overrides, loaded project context files and skills, and the Pi Bridge tool-priority note. Omits Pi's identity and default tools/rules/docs/environment sections. A fresh automatic-carrier turn rejected with RESOURCE_EXHAUSTED/429 before model output retries once on a fresh process, without `--agent`, with the projection inline. ACP still prepends the full system prompt to its first prompt. `false`: no system-prompt delivery and suppresses guard-refresh notes (`PreToolUse` `runCommandGuard` hooks still enforce when active) | `true` |
| `agent` | Custom agy agent name (`--agent`); stream-json provider turns only, ignored by ACP. `AGY_AGENT` overrides the file | Unset (agy default) |
| `turnTimeoutMin` | Overall cap on ONE agy turn, minutes, both engines. When it fires, the bridge kills the agy process mid-task ("ACP turn exceeded the 10m deadline" / "agy exceeded the 10m turn timeout") - it is a bridge cap, not a Google server limit. Default is TTY-aware: `0` (no cap) on an interactive pi - you are the backstop with Esc; `30` headless, where nobody can abort and one runaway turn blocks the serialized turn queue. Opt into a gate with 1-1440 (free type via `config.json` or `/agy timeout <1-1440|off>`, or the `/agy` picker's preset list); `0` disables explicitly; anything else falls back to the TTY-aware default. The default 3m inactivity stall guard is suspended while native tools or bridge parks are in flight and resumes with a full budget afterward | `0` TTY / `30` headless |
| `inactivityTimeoutMin` | Progress-inactivity cap, minutes: no recognized stream-json frame / no ACP session/update for this long fails the activity wait. Checkpoints count as progress; unrecognized stdout does not. `0` disables | `3` (180000 ms) |
| `startupTimeoutMs` | Absolute deadline per startup-type wait (provider `beforeStart`, shared lazy `startFlight`, exclusive startup/termination/recycling, ACP setup). `0` disables | `120000` |
| `queueTimeoutMs` | Requester-side serialized run-queue deadline. Expiry fails only that request, never the predecessor or its parks; the expired request cannot launch later. `0` disables | `120000` |

Stream-json uses structured Pi prompt options captured per run; without a capture it derives the projection from the assembled prompt. A configured `agent` takes precedence and receives the projection inline instead of an automatic carrier. The 429 retry never runs on resumed conversations, after model output, with system-prompt delivery disabled, with a user-configured agent, or after carrier staging already fell back inline. A successful retry binds only the new conversation and never reuses its rejected carrier. Inline delivery can still encounter agy's ~25KB prompt cap; silent-drop/poisoned-resume errors continue to clear the binding.

Env overrides: `AGY_READONLY`, `AGY_AGENT`, `AGY_BRIDGE_TOOLS`, `AGY_ESCALATE_LONG_TOOLS`, `AGY_ASK_TOOL`, `AGY_WEB_TOOLS`, `AGY_DIGEST`, `AGY_SYSTEM_PROMPT`, `AGY_TURN_TIMEOUT_MIN`, `AGY_INACTIVITY_TIMEOUT_MIN`, `AGY_STARTUP_TIMEOUT_MS`, `AGY_QUEUE_TIMEOUT_MS`. Env wins over the file, so while `AGY_DIGEST` or `AGY_SYSTEM_PROMPT` is set, the matching `/agy digest` or `/agy system-prompt` toggle persists a value that never takes effect.

Wait expiry ends the provider stream with an explicit error naming the wait. Activity waits are inactivity-based, not a new absolute turn deadline: recognized frames (including checkpoint-only progress) refresh them, and parked bridge calls suspend inactivity as before. Existing overall-turn caps and all zero/disabled caps remain unchanged. Configure the parent subagent stall budget **above bridge inactivity** (default bridge 180000 ms < parent 240000 ms); the bridge cannot read the parent's budget. Checkpoints produce no Pi events, so checkpoint-only work can still trigger the parent's separate watchdog.

If agy settles while a native/wrapper replay is outstanding, its original handle, unread activities and final outcome remain available to the matching tool-result continuation for **10 minutes** (bounded to 64 retained turns). The continuation drains that turn without another prompt; unrelated fresh prompts are not blocked. Session shutdown clears these replay tombstones. The `antigravity({tool,key})` display/replay contract is unchanged.

The `activate_skill` catalog mirrors pi's directory-based skill discovery: the two global dirs plus project dirs, the latter only when pi has trusted the project (same gate pi itself applies). Pi's other skill sources - the `skills` settings array, `package.json` entries, and `--skill` CLI paths - are not mirrored and won't appear in the catalog.

### The /agy command

`/agy` configures the provider at runtime. Settings persist to `~/.pi/agent/antigravity-bridge/config.json` and take effect on the next turn.

```
/agy                      status summary, or open the full settings picker (TUI)
/agy doctor               single status surface: bridge state, driver counters, versions, acp state, lifecycle, settings, log dir
/agy tasks                browse background tasks for the bound Antigravity conversation
/agy artifacts [open <name|index>]   browse conversation artifacts, or open one by name/index
/agy subagents            show Antigravity subagents tracked this session
/agy agent [<name>|off]   list/select a custom agy agent, or clear it (stream-json only)
/agy auth                 print shared CLI installation / Google sign-in instructions
/agy mode plan            provider turns are REFUSED (the CLI cannot enforce review-only, #1181)
/agy mode accept-edits    agy applies edits directly (default)
/agy readonly on|off      refuse provider turns AND agy__ask outright (default off)
/agy permissions on|off   auto-approve / prompt for tool calls (see warning)
/agy ask on|off           register the agy__ask delegation tool (default off: only the provider and models, even with pi-ask-antigravity installed)
/agy model flash|pro|gemini   fallback model for the agy__ask tool; callers may override per call
/agy thinking low|medium|high|xhigh fallback thinking tier for the agy__ask tool; callers may override per call
/agy digest on|off        inject pi-side context into agy prompts (default off; see table above)
/agy system-prompt on|off portable carrier + one-shot inline retry on stream-json; full inline prompt on ACP (default on)
/agy bridge all|mcp|none  which pi tools the MCP bridge exposes to agy (default all; none = bridge off; a running server picks up the new catalog immediately, a stopped one on the next start)
/agy tools [hide|show <name>|reset]   session-only bridge-catalog hides (multi-word names OK; reset restores the full set; bare lists exposed + hidden; never touches saved config)
/agy web on|off            register the agy__web_search + agy__read_url pi tools for ANY provider's model (default off; applies on the next pi start or /reload; every call spawns agy and spends Antigravity quota)
/agy engine acp|stream-json   switch engine (restart to apply; default acp; native ACP requires agy >=1.5.3). No arguments opens the picker (TUI)
/agy auth-manual             print shared CLI installation / Google sign-in instructions
/agy clear                drop all session bindings (force fresh conversations)
```

### agy__ask parameters

In codemode, call `tools.agy.ask(args)`. The optional web tools are `tools.agy.web_search(args)` and `tools.agy.read_url(args)`.

Enable `askTool` to delegate a self-contained task:

| Parameter | Default | Description |
| --- | --- | --- |
| `prompt` | Required | Task and all required context. |
| `cwd` | Current Pi working directory | Workspace directory agy runs in. |
| `model` | Configured default | Alias (`flash`, `pro`, `gemini`, or a catalogued family such as `helium`, `neon` or `carbon`) or exact id; aliases support tiers (`flash high`) and versions (`4 neon`). When agy lists no Flash or Pro family, `flash` and `gemini` use Gemini Helium and `pro` uses Gemini Carbon. |
| `thinking` | Model tier/configured default | Per-call reasoning as described above; exact slugs and fixed-thinking families retain their resolved tier. |
| `mode` | Configured mode (`accept-edits` by default) | `plan` for a review-shaped run with a restricted reviewer as a damper, **not a read-only guarantee**; `accept-edits` for workspace edits. Explicit mode wins unless `readOnly` refuses the call. Supply review material: plan commands are not auto-approved and may fail. See [Permissions](#permissions). |
| `digest` | `true` for plan, otherwise `false` | Request compact digests instead of full files. |
| `conversationId` | Unset (new conversation) | Previous call's `details.conversationId` to continue that conversation. |
| `timeoutMinutes` | `10` | Hard deadline in minutes. |
| `includeContext` | `false` | Opt-in export of the Pi conversation as temporary markdown for agy to read; enable only on explicit user request (extra tokens). |

### Permissions

pi itself has no built-in approval gate. Unlike codex, claude, or agy running interactively, pi does not prompt you to confirm each tool action before it runs. That is the host environment this extension lives in.

Because agy runs non-interactively under this provider (nothing can answer a `y/n` prompt), this extension passes `--dangerously-skip-permissions` by default on `accept-edits` runs. It is technically necessary there: `accept-edits` auto-approves file edits but not shell commands, so a `run_command` would otherwise hang forever waiting for a prompt nothing can answer (upstream [google-antigravity/antigravity-cli#318](https://github.com/google-antigravity/antigravity-cli/issues/318)). The net effect is that agy executes commands the same way pi already executes your other tools: without per-action review.

**Provider turns cannot run review-only.** Upstream probes ([google-antigravity/antigravity-cli#1181](https://github.com/google-antigravity/antigravity-cli/issues/1181), 2026-10-07) found that both one-shot `-p` and stream-json plan runs can stage a plan and execute writes in the same turn, without a permission event for the write. ACP additionally has no plan mode. `/agy mode plan` therefore refuses provider turns visibly on both engines instead of running with a false safety label. No CLI path here guarantees read-only execution; enforce it in the host/sandbox rather than relying on mode or agent restrictions.

`agy__ask` follows the configured mode unless the caller specifies one. Its plan runs stage a restricted reviewer without native file-editing tools as a **damper, not enforcement**. They **never** receive any spelling of `--dangerously-skip-permissions`, including flags injected through `AGY_EXTRA_ARGS`, even when the reviewer stages successfully. Command execution is not auto-approved and may fail or end the run without an answer: supply the review material in the prompt and do not depend on command-backed checks. Commands may still have side effects if approved. Staging failure keeps the no-skip rule and uses a stricter prompt forbidding commands. `accept-edits` runs retain the skip flag when enabled. Do not combine `--sandbox` with skip-permissions ([#36](https://github.com/google-antigravity/antigravity-cli/issues/36)).

### readOnly

`"readOnly": true` in `config.json`, `AGY_READONLY=1`, or `/agy readonly on` is a fail-closed kill switch: every provider turn and every agy__ask call returns a visible refusal before lazy turn startup or agy launch. An explicit tool `mode` cannot bypass it. The error points to host-side enforcement and `/agy readonly off`; it does not pretend agy can run safely read-only. Default false. Web/search tools and metadata probes are outside this switch.

`AGY_READONLY` overrides the file: empty, `0`, `false`, or `off` disable it; every other set value (including typos) enables refusal. `/agy readonly` shows the effective value, and toggles warn if the environment overrides the saved setting. Unrelated config saves merge raw file values, never baking environment overrides into disk.

For per-action review of agy's mutating native tools (`run_command`, `create_file`, `edit_file`, ...), see the [Approval gate](https://github.com/EremesNG/thoth-agents/blob/master/pi-packages/pi-antigravity-bridge/docs/APPROVAL-GATE.md): with it on, the call must pass a pi-side approval (your permission extension, or the built-in ask/allow/deny fallback) before agy executes it.

### Windows process containment

The stream-json driver, agy__ask, web delegates and ACP server each run inside a kill-on-close Windows Job Object. On any end, including agy exiting on its own, the job ends all descendants too. Anything agy starts that should outlive it (for example a cold browser) may therefore end with it. Processes created through brokers, COM or WMI can escape the job.

Short `--version` and `models` probes use plain spawn and end only their own leader. If the job launcher is unavailable, agent launches fall back to plain spawn with a warning and leader-only termination; there is no PID-tree fallback. Console windows stay hidden through `CREATE_NO_WINDOW`, the same mechanism as before. POSIX launches retain process-group termination.

### Windows quota console diagnosis

`agy__ask` also uses `shell: false` and `windowsHide: true`. Windows launches are not detached, so agy's MCP descendants inherit the hidden console rather than allocating new visible consoles. POSIX launches remain detached for process-group termination; Windows agent termination uses the owned job described above.

`/agy quota` calls the CLI directly with `--print /usage --output-format json --print-timeout 30s`, piped output, `shell: false`, `windowsHide: true`, and `detached: false` on Windows. It does not run the configured ACP server. Prefer a real `agy.exe` in `AGY_BIN`: `.cmd`/`.bat` shims need a shell on Windows and are not supported by this direct-spawn path.

A Windows reproduction using the actual `fetchAgyQuota` helper resolved `AGY_BIN` and PATH to a real `agy.exe` (not a shim). Two calls returned quota successfully in approximately 2.4–3.1 seconds. `Get-CimInstance Win32_Process` sampling observed an agy-associated `conhost.exe` and traced several `cmd.exe /c` launchers for configured MCP servers (`npx` and `codegraph`) with agy as their parent, even for this quota-only request. The MCP launches are inside agy, not the bridge's spawn helper; a `conhost.exe` alone is not evidence of a visible console. A second trace also sampled `EnumWindows`/`IsWindowVisible` but captured no visible windows; the reported flash was **not reproduced**, so a specific visible-window cause is still unconfirmed. `windowsHide` on the bridge spawn does not establish that descendants launched by agy are hidden. No speculative spawn change was made. A live desktop reproduction/trace is still needed before attributing the flash to a particular upstream child; the quota spawn-options regression protects the existing direct, hidden Windows launch.

A follow-up probe on **agy 1.3.2** reused the bridge's temporary reviewer agent with `--agent`, `inheritMcp: false`, `inheritCustomizations: false`, `excludeDefaultComponents: true`, and `mcpServers: []`. `Get-CimInstance Win32_Process` polling still observed **four global MCP `cmd.exe` launchers directly parented by agy**, both with and without the custom agent: three `npx` commands and `codegraph serve --mcp`. Including their descendants, the baseline captured 5 `cmd.exe` / 6 `node.exe` processes, versus 7 / 8 with the agent (sampling can miss short-lived children). Both quota calls parsed two groups with two buckets each, in **2237 ms** and **2671 ms** respectively. The temporary agent was removed and no traced descendants remained. Thus the agent's MCP exclusions do **not** prevent global MCP process startup for `/usage` in this version; the ineffective change was reverted, preserving the current quota invocation. `agy --help` exposes no per-print invocation flag to disable MCP (`agy mcp disable` changes global configuration instead).

**Live desktop capture (agy 1.3.2).** While the user ran `/agy quota` repeatedly, a 125-second capture polled top-level windows every ~25 ms and process creations. Two agy launches were confirmed, each starting its four global MCP `cmd.exe` launchers; **no window from that process ancestry was ever visible**, and the user saw no flash. All short-lived windows in the interval (an `msrdc` helper, a `conhost` IME window and a 280 ms `cmd` console) stayed invisible. The earlier flash was therefore not reproduced and is most likely unrelated to `/agy quota` (another process on the desktop, such as the terminal host); `/agy quota` itself shows no visible window.

**If you do see console flashes:** inspect your own `~/.gemini/config/mcp_config.json`. On Windows, MCP commands resolving to `.cmd` shims (such as `npx` or an npm-installed `codegraph`) can create console windows. Where the server supports it, use the actual `node.exe` executable with the installed server's JavaScript entry point in `args`, or a native `.exe`, rather than the shim. This was not needed in the capture above. The bridge does not edit or disable your global MCP configuration.

### Run pi inside a sandbox

For isolation when running any agent that executes commands without a confirmation gate, run pi inside [**construct-cli**](https://github.com/EstebanForge/construct-cli) - EstebanForge's sandbox for AI agents. Isolated container, no path escape, ephemeral filesystem, `strict` / `offline` network modes, secret redaction. The blast radius of a bad command stays in the container, not your host. Install and usage instructions are in that repo.

### Environment variables

| Variable | Purpose |
| --- | --- |
| `AGY_BIN` | Path to the agy CLI for both engines. Defaults to `agy` on PATH. |
| `AGY_ENGINE` | Engine: `acp` (default) or `stream-json`. Wins over the config file. |
| `AGY_ACP_BIN` | Retired and ignored; warns once at startup. Use `AGY_BIN`. |
| `AGY_AGENTS_ROOT` | Custom carrier root; selects non-isolated legacy behavior on both engines. |
| `AGY_EXTRA_ARGS` | Extra args for agy__ask CLI delegations only. Whitespace-split; not used by provider turns, web delegates, or quota calls. |
| `AGY_CONVERSATIONS_DIR` | Override the conversations DB directory. |
| `AGY_MODE` | Override configured mode: `plan` (provider turns refused; agy__ask uses a review damper) or `accept-edits` (default). Wins over the config file. |
| `AGY_READONLY` | Fail-closed kill switch for provider turns and agy__ask: every set value except empty/`0`/`false`/`off` refuses before launch. Wins over the config file. |
| `AGY_SKIP_PERMISSIONS` | `1`/`true` (default) to pass `--dangerously-skip-permissions` so commands don't hang on an unanswerable prompt in `-p` mode. `0`/`false` to prompt (may hang non-interactive commands). Never passed on plan runs; see Permissions. Wins over the config file. |
| `AGY_USAGE_ESTIMATE` | ACP token display: `estimate` (default; live client-side per-delta text estimates), `direct` (one output token per streamed text/thought delta; input remains regex/text-estimated), `off` (no estimated usage display). Real server usage supersedes estimates. Anything else falls back to `estimate`. Wins over the config file. |
| `AGY_AGENT` | Custom agy agent name for stream-json provider turns only; overrides config `agent`. ACP ignores it. |
| `AGY_DEFAULT_MODEL` | Default model alias for the `agy__ask` tool (`flash`/`pro`/`gemini`, a catalogued family, or a tier/version qualifier). Wins over the config file. |
| `AGY_DEFAULT_THINKING` | Default thinking tier for the `agy__ask` tool: `low`/`medium`/`high`/`xhigh`. Anything else falls back to `medium`. Wins over the config file. |
| `AGY_DEBUG` | `1`/`true`/`on` writes the full trail to the daily log (driver lifecycle, raw bridge traffic). Default off: **only `error` records land on disk** - routine disk writes are zero for regular users, and warnings surface as UI toasts instead. |
| `AGY_APPROVALS` | Approval gate mode: `auto` (default; gate on only when a pi permission extension is detected), `shadow` (force the shadow-tool gate on), `dedicated`, `off`. Unknown values fall back to `auto`, so a typo can never force the gate on. Wins over `config.approvals.gateMode`. |
| `AGY_APPROVALS_MODE` | Fallback decision when no permission extension answers a gated call: `ask` (interactive prompt), `allow`, `deny` (headless default). Wins over `config.approvals.mode`. |

## Debug logs

The extension keeps a daily log on your machine, sorted by day:

```
~/.pi/extensions-data/estebanforge/pi-antigravity-bridge/logs/<YYYY-MM-DD>.ndjson
```

One JSON record per line. Two verbosity tiers keep the disk cost at zero for regular users: by default only `error` records land on disk - everything routine (turn starts, tool calls, escalations, commands, driver failures) is withheld. Warnings are not lost: the extension toasts each one in the pi UI (bridge tool failures, stalls, timeouts, process exits), so users see them and can report them; deliberate aborts and failures pi already renders as the turn's own error block stay silent. Set `AGY_DEBUG=1` before reproducing a problem for the full trail: per-event driver lifecycle (spawn, exit, session load/new, unparks), turn starts and outcomes, bridge tool calls, escalations and poll traffic, late deliveries, list-tools traffic, recycle causes, and the raw bridge chatter. `/agy doctor` prints the log directory.

Notes:

- Retention: 14 days. Older files are pruned automatically.
- Privacy: prompt text, tool arguments, and tool output never land in the log. Secret-shaped values (tokens, API keys, credentials, header blocks) are redacted, and long strings are truncated. There is no bridge-managed OAuth URL capture.
- Logging never throws: an unwritable directory is skipped silently and retried on the next record.
- SSD wear: default volume is effectively zero until something actually errors. Verbose mode (`AGY_DEBUG=1`) writes more; turn it off after reproducing.

When you report an issue, attach the last day or two of files from that directory. For anything that needs reproduction, run with `AGY_DEBUG=1` once and attach that day's file. They usually contain the exact failure sequence (engine, session, bridge call, error) with no need to guess.

## Development

Build, test, and debug instructions live in [docs/DEVELOPMENT.md](https://github.com/EremesNG/thoth-agents/blob/master/pi-packages/pi-antigravity-bridge/docs/DEVELOPMENT.md). For the internal architecture (engines, bridge round-trips, conversation discovery) see [docs/ARCHITECTURE.md](https://github.com/EremesNG/thoth-agents/blob/master/pi-packages/pi-antigravity-bridge/docs/ARCHITECTURE.md).

## Terms of Service notice

Google's [Antigravity ToS](https://antigravity.google/terms) (Section 6) prohibits accessing the service "in connection with products not provided by us", and names as its example using tools like Hermes/OpenClaw with Antigravity OAuth. That targets reusing your credentials in a non-Google harness that calls Google's backend directly.

This extension does not do that. It spawns official, unmodified Google binaries as subprocesses - the `agy` CLI, using its native `acp` subcommand when selected - which perform their own OAuth and make their own calls to Google. This code never sees, extracts, or reuses your token, and never contacts Antigravity's backend. It only reads what the binary itself produces locally: its stream-json output, or its ACP JSON-RPC messages. From Google's server-side view there is no signal that distinguishes "agy launched by pi" from "agy launched by a terminal, an IDE task runner, or cron": same signed binaries, same authenticated calls.

Google's reported enforcement to date (the February 2026 suspensions) targeted token-reuse tools, not spawning the official CLI.

@thoth-agents/pi-antigravity-bridge practical risk is low, near zero. But not zero: the "in connection with" wording is broad, and Google can suspend accounts at its discretion regardless of whether a breach is provable. Grey area. Safe for now. You should read "news" about this online from time to time.

This is engineering analysis, not legal advice. Use against your own Antigravity account at your own risk; I am not responsible for any consequence to your account.

## License

MIT.
