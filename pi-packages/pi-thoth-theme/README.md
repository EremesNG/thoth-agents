# @thoth-agents/pi-thoth-theme

Modular Thoth styling for Pi, with a gold-on-black Egyptian dark theme.

Requires Pi `>=1.5.0` and Node `>=22.19.0`. Development Pi SDK/TUI
dependencies are pinned to `1.11.0` in the root workspace lockfile.

## Install

Thoth's complete Pi Install and applied Update install and individually verify
`npm:@thoth-agents/pi-thoth-theme@>=0.3.0`. An existing copy from any source at or
above that floor is preserved without reinstalling; an older copy remains
untouched and blocks completion with manual upgrade guidance. Ambiguous identity
fails closed. Upgrade a local/Git checkout in place, or review ownership before
switching its configured source with Pi's native remove/install commands; verify
the installed manifest and rerun setup. Dry-run performs no mutation.

For a standalone install:

```sh
pi install 'npm:@thoth-agents/pi-thoth-theme@>=0.3.0'
```

For workspace development, build first and run `pi install ./pi-packages/pi-thoth-theme`
from the repository root. Restart Pi after installation.

Select the `thoth` theme in Pi's theme settings. Theme selection is independent
of the module toggles below.

## User messages

The `thoth` theme renders user messages in `#E8DCB5` on `#120E0A`.
The extension surrounds the original Markdown with a top `╭── <icon> user ─…╮`
and bottom `╰─…╯` frame, separated from the content by blank lines. Both borders
fill the content width after Pi's horizontal padding and adapt on terminal resize.
Framing is skipped when the width is missing, invalid, or too narrow to fit the
title, one fill cell and the closing corner (13 columns with the current icons).
Framing is display-only: it does not change stored messages.
Blank content and already-framed messages are left alone. The frame is independent
of the optional modules below.

The frame reuses `icons`: `"nerd"` (the existing default) selects nf-fa-user
(U+F007), `"unicode"` selects `●` (U+25CF), and `"ascii"` selects `@`.
Set `"icons": "nerd"` in the package configuration and use a Nerd Font in your
terminal for the Nerd glyph; use `"icons": "unicode"` for its Unicode fallback.

Markdown accents and syntax colors remain shared with assistant messages; only
ordinary user text and the frame use `userMessageText` (`#E8DCB5`).

## Chat timestamps

Timestamps are on by default in live chat and session history. They show local
`HH:MM:SS` for today and `YYYY-MM-DD HH:MM:SS` for other days.

- **User messages:** at the right end of the box's top border.
- **Assistant responses, default custom messages and expanded summaries:** a
  dim, right-aligned last line of each Markdown block. Streaming assistant text,
  thinking blocks and custom messages with their own renderer are not stamped.
- **Themed tool cards:** the call time is the last dim part of the frame's footer
  or the first row's tail in `compact` and `line` mode. This also applies to tools
  using the theme's standard Render KIT footer or compact rows. Narrow cards
  drop the timestamp before the status glyph or expand key. The call time is
  separate from the execution duration.

The theme uses persisted session-entry times where available. If a live message
has no matching entry, its time is the first render time. Identical live text
on the same type of message may show the earlier occurrence's time until Pi
rebuilds the chat from session entries. Each finished assistant text block has
its own stamp. A tool call not found in the entries can use its execution-start
time; it has no timestamp until one of those times is available.

To turn timestamps off, uncheck **Timestamps** in `/thoth-theme`, or set
`"timestamps": { "enabled": false }` in `pi-thoth-theme.json`. The panel applies
changes immediately to new renders and refreshes themed tool cards; cached
Markdown blocks update when Pi renders them again (for example on resize).

## Modules

- **Status line**: a responsive footer below the input showing cumulative
  session cost (including subagents), main-session input/output totals, cache hit
  percentage and output speed in `tok/s`. Input includes uncached, cache-read and
  cache-write tokens; the hit percentage is cache-read divided by total input
  (`—` when total input is zero). Subagent tokens are excluded. Narrow widths
  drop speed, then cache, then tokens before truncating cost. Editor-border
  metadata is decorated in place without claiming the custom editor slot.
- **Tools**: boxed calls and results for `read`, `bash`, `powershell`, `ls`,
  `grep`, `find`, `edit`, `write` and `codemode`, with Nerd Font icons, native Unicode
  glyphs or ASCII alternatives. `codemode` previews up to eight nested calls
  with status and duration; expanded results show the script, output and errors
  without replacing Pi's builtin codemode extension. `bash` and `powershell` show a live elapsed time
  while running. Execution and parameters delegate to Pi's built-in tools;
  Pi's native output toggle still
  collapses and expands results. Registered non-built-in tools keep their own
  renderers when their package matches `tools.respectPackages` (including
  thoth-agents and thoth-mem by default). Other tools get a generic frame with
  the tool name, a one-line argument summary, a collapsed text preview, error
  styling and a live elapsed footer. Images keep Pi's native rendering.
  Tool renderers require Pi `>=1.0.1`; they are runtime-guarded and inert on
  older supported Pi versions.
- **Welcome**: a header with the Thoth logo, Pi version, loaded resources and
  tool providers, and recent sessions. Resource and session details load
  best-effort through public APIs.

## Subagent usage channel

The status line subscribes to pi-core's v1 `thoth:subagents:usage` channel and
requests a snapshot on `thoth:subagents:usage:request` at session start, after
subscribing, using `data: {}`. The producer is `@thoth-agents/pi-subagents`;
envelopes are `{ v, source, sessionId, at, data }`, with the parent session ID
in the envelope, Unix-millisecond `at`, and only cumulative `totalCost` and
`runCount` in data. Pre-readiness requests are answered once after usage restore.
Invalid, unsupported-version and foreign-session envelopes are ignored; no task
prompts, results, transcripts or logs are consumed.

With the status-line module enabled, live background-mode subagents and
background processes/watches refresh Orca child holds every 30 seconds to renew
Orca's 120-second hook lease.

The raw `thoth:subagent-usage` bus event/request is removed with no fallback or
dual publication. Upgrade pi-subagents and pi-thoth-theme to `>=0.3.0` together
and `/reload`; mixed old/new versions lose subagent cost display. The persisted
usage checkpoint custom-entry type remains `thoth:subagent-usage`, so checkpoint
restore and replay-duplicate suppression are unchanged. See
[pi-core's exact contract](../pi-core/README.md#task-summary-and-usage-channels).

## Render KIT

Provides the Render KIT v1 contract defined by `@thoth-agents/pi-core` for
first-party tools, custom messages and above-editor widgets. The kit shares this
package's frames, theme roles, collapse hints and working/elapsed indicators.
At narrow widths, trailing `<key> to expand` hints shorten to the key before
truncating the preceding text. Fitting rows and free-form hints stay unchanged.
The Render KIT v1 semantic icon table includes `elapsed` for work-panel metrics,
with nerd-clock, Unicode and ASCII alternatives.
Producers discover it at render time, so extension load order does not matter;
they do not depend on this package and keep native Pi rendering when it is absent.

The theme registers the kit on `session_start` only in interactive UI sessions
with `tools.enabled: true`, and withdraws only its own registration on
`session_shutdown`. Headless children neither replace nor withdraw the parent
kit, and their lifecycle does not stop the parent's indicators. Theme selection
alone does not enable the kit when tool styling is disabled.

## Configuration

Edit `~/.pi/agent/pi-thoth-theme.json` (or
`$PI_CODING_AGENT_DIR/pi-thoth-theme.json` when that environment variable is set):

```json
{
  "icons": "nerd",
  "animation": "full",
  "cacheExpiry": {
    "enabled": true,
    "ttlMinutes": 60,
    "providerTtlMinutes": {}
  },
  "statusLine": {
    "enabled": true,
    "subscriptionProviders": ["claude-bridge", "antigravity", "junie"]
  },
  "inputBox": { "enabled": true },
  "timestamps": { "enabled": true },
  "tools": {
    "enabled": true,
    "respectPackages": ["thoth-agents", "@thoth-agents/*", "thoth-mem"]
  },
  "welcome": { "enabled": true }
}
```

`animation` accepts `"full"` (default), `"reduced"`, `"minimal"`, or `"off"`.
Missing or malformed values use `"full"`. Change it from the `/thoth-theme`
settings panel (see below); it applies immediately without a restart.
Levels select which effects animate, never their speed:

- `"full"`: everything, including input-border breathing and label shimmer.
- `"reduced"`: spinners and the working indicator; no border breathing or shimmer.
- `"minimal"`: only the working indicator (input glyph and native Pi loader).
- `"off"`: nothing animates.

Enabled effects step through every frame in order on a shared 100 ms clock at
their full cadence. The native Pi working indicator uses 200 ms frame intervals
at every animating level and a single static frame at `"off"`. When breathing and
shimmer are disabled, the input border stays at its bright working peak and the
label stays active gold without a highlight; at `"off"` the glyph also stays
active gold, not dimmed. Tool footers and other secondary indicators use `◐`
(`*` in ASCII mode) at `"minimal"` and `"off"`, even if a prior frame was retained.
Elapsed times in the root input label and tool cards continue updating at least
every second. At `"off"`, input refreshes stop when root work ends;
background-only input labels need no timer. Pi's separate retry, compaction and
branch-summary loaders are not controlled here.

`icons` accepts `"nerd"` (default), `"unicode"` (native Render KIT glyphs,
status symbols and animation frames, with Unicode substitutes for Nerd glyphs),
or `"ascii"` (plain-text alternatives).
Missing or malformed icon values use `"nerd"`. Each module's `enabled` key
accepts a boolean and defaults to `true`. Set it to `false` to leave Pi's native
behavior on that surface. `statusLine.subscriptionProviders` accepts an array of
provider identifier strings (defaults to `["claude-bridge", "antigravity", "junie"]`) to mark
subscription-backed usage with `(sub)` in the status line cost segment.
Classification uses the current provider for the displayed total, not a
per-message billing split. Arrays keep only nonblank strings; an empty resulting
array (including an explicit `[]`) disables subscription classification.
Antigravity costs are API-equivalent catalog estimates, not subscription charges.

`inputBox.enabled` defaults to `true` and requires `statusLine.enabled` to be
`true`. It frames the native editor in a rounded `muted` (sand) box with side borders,
a dim `type or / for commands` placeholder, and top-left ready or native working
status (including elapsed seconds). Without a usable native indicator, the fallback
can show animated `working… · N bg` while background tasks remain. Git branch and
working directory appear on the top border, using pi-core's root-exported
`formatCwd` for home abbreviation
(shared with the sidebar); model, thinking effort and context usage appear on the bottom.
Context usage draws an eight-cell hairline bar (`━` full, `╾` half, dim `─` empty; ASCII
keeps `[#=-]`) that stays in the success color up to 70%, turns warning above 70% and
error above 90%, the same rule as the sidebar Session meter.
The prompt-cache age counter (`󰔟 42:00`, `cache` in Unicode and ASCII modes)
sits immediately left of that context segment; see `cacheExpiry` below.
Native scroll indicators are preserved. The status line always stays in its
separate footer row below the box. Narrow widths use the native editor geometry.
Disable `inputBox` to keep the native editor and the same footer.

`tools.respectPackages` accepts an array of non-empty package-name strings.
The default is `["thoth-agents", "@thoth-agents/*", "thoth-mem"]`. Entries match
exact package names or a trailing `/*` scope wildcard: `@scope/*` matches
`@scope/anything`, but not `@scopex/anything`. No other globs are supported.
A user list **fully replaces** the default; `[]` gives every registered
non-built-in tool a generic frame, even if it supplies its own renderers.
Invalid values (including any empty, whitespace-only or non-string entry) use
the full default list. Package names come from the nearest `package.json`
walking upward from the tool's source directory. Built-ins always use the
themed frames; tools absent from Pi's registry keep their own renderers.

`cacheExpiry` shows elapsed time since the latest assistant request started
on the current branch. The counter runs from `00:00` to `59:59`, then shows
`1h 00m`, `1h 01m`, and so on. It starts green, turns yellow at 75% of the
estimated lifetime and stays red from 100% onward. It never stops at the
threshold. These colors are estimates, not a report of actual cache hits.

The first matching rule sets the threshold for **that request's provider**:

1. `providerTtlMinutes` overrides all other rules, including subscriptions.
   Use Pi provider IDs and positive minutes, e.g. `{"openai-codex": 90}`.
   Remove an existing entry to restore automatic selection.
2. Codex (`openai-codex`), models Pi identifies as OAuth, and providers in
   `statusLine.subscriptionProviders` (including `claude-bridge` by default)
   use 60 minutes.
3. Anthropic API (`anthropic`) uses 5 minutes; OpenAI API (`openai`) uses 30.
4. Other providers use `ttlMinutes` (default 60).

The counter is hidden before the first assistant message, during requests and
when `enabled` is `false` (default `true`). It refreshes once per second only
while visible and idle. Narrow borders drop it before shortening the context
segment. Change **Cache age** and **Fallback TTL** live in `/thoth-theme`;
provider overrides are JSON-only.

Configuration is read at extension load; use `/reload` after manual file edits
(or change the live settings from `/thoth-theme`). Missing,
malformed or invalid values use defaults unless noted above. Pi settings are
never read for package configuration.

### Settings panel

Run `/thoth-theme` (interactive TUI only) to edit the common settings in an
overlay:

```text
╭ Thoth theme settings ───────────────────────────────╮
│ pending: 2 changes                                  │
│ Space toggle · ←/→ change · Enter save · Esc cancel │
│ › * Icons         ‹ unicode ›                       │
│     Animation     ‹ full ›                          │
│     Tool density  ‹ frame ›                         │
│     [x] Cache age                                   │
│     Fallback TTL  ‹ 60m ›                           │
│     [x] Timestamps                                 │
│     [x] Status line  (requires /reload)             │
│     [x] Input box  (requires /reload)               │
│     [x] Tool cards  (requires /reload)              │
│   * [ ] Welcome  (requires /reload)                 │
╰─────────────────────────────────────────────────────╯
```

- `↑`/`↓` move; `←`/`→` cycle the enum rows (icons `nerd|unicode|ascii`,
  animation `full|reduced|minimal|off`, tool density `frame|compact|line`,
  fallback TTL `5|15|30|60|120` minutes); `Space` toggles a module, timestamps or
  the cache age counter; `*` marks changed rows.
- `Enter` or `s` saves, `Esc` or `q` cancels without changes. A failed save
  (for example a malformed config file) shows the error in the panel and leaves
  the file and the running settings untouched.
- Saving writes `pi-thoth-theme.json` atomically, preserving unknown fields and
  settings the panel does not edit.
- **Live now:** icons, animation, tool density, timestamps and both cache-expiry
  rows apply without a reload.
- **After `/reload`:** the status line, input box, tool cards and welcome
  toggles are saved at once but only take effect after `/reload`; the panel marks
  them and Pi reminds you after saving.
- `tools.respectPackages` is not editable in the panel; edit it in the JSON file
  (and `/reload`). The panel preserves it when saving.

### Collapsed tool rows

`tools.collapsed` accepts `"frame"` (default), `"compact"` or `"line"` in
`pi-thoth-theme.json`. Missing or malformed values use `"frame"`. For example:

```json
{ "tools": { "collapsed": "compact" } }
```

Apply changes with `/reload`; there is no runtime command for this setting.

- `"frame"`: the existing framed calls and results.
- `"line"`: one row with a status glyph, tool name, primary argument or summary,
  and a dim tail with elapsed time, exit code or counts as applicable, plus the
  expand key.
- `"compact"`: the same row plus a dim `└` continuation row with the first
  meaningful output line, when available. For example (colors omitted):

  ```text
  ✓ bash echo hello · 0.1s · exit 0 · 14:32:05
  └ hello · ctrl+o to expand
  ```

Running calls stay on one row in both row modes, even with a partial error flag.
Terminal errors use two rows, with the first error line in red on the second row.
The `ctrl+o` expanded view is always the full framed card, in every mode.
Pi inserts one blank row before every tool call, so a `"line"` call occupies its
content row plus that spacer.

This covers theme built-ins (`bash`, PowerShell, `read`, `edit`, `write`, `ls`,
`grep`, `find`, `codemode` and generic/MCP tools) and render-kit tool cards that
opt in, including pi-todo and pi-subagents tools. It does not cover thoth-mem
tools, `codex__ask`/`agy__ask`, `ask_user_question`, `bg_tasks__*`, or
notification/message cards.

For producers, pi-core's `RenderCardOptions` opts in with
`card({ surface: 'tool', expanded, row: { title, summary, body } })`.
Set `expanded` to the current expansion state (`false` enables collapsed rows);
`body` is an array of output lines. Cards without this opt-in stay framed.

**A Nerd Font is required for the default icons.** Configure your terminal to
use one, set `"icons": "unicode"` for native glyphs, or use `"icons": "ascii"`
for plain-text alternatives. Unicode mode substitutes a Unicode glyph where
the native fallback is a Nerd glyph (agent `⚙`).

## Attribution

MIT; see [LICENSE](LICENSE). Includes code adapted from the primary upstream,
[pi-omp-theme](https://github.com/QuangThai/pi-omp-theme) by QuangThai, and
pi-pretty by huynhgiabuu. pi-atelier by Michael and gentle-shell by Mario Zechner
are references only, not bundled code.
