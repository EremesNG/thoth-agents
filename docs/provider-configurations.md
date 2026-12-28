# Provider Configuration

The OpenCode >=2.3.0 integration ships one built-in model profile: `openai`.
Kimi, GitHub Copilot, ZAI/GLM, and mixed-provider mappings are not generated;
you can create your own profiles using models available to your account.

## Default OpenAI mapping

| Role | Model | Effort/variant |
| --- | --- | --- |
| `orchestrator` | `openai/gpt-6.2-sol` | `high` |
| `oracle` | `openai/gpt-6.3-astra` | `high` |
| `designer` | `openai/gpt-6.3-astra` | `medium` |
| `worker` | `openai/gpt-6.3-astra` | `low` |

Model IDs and supported variants depend on the active harness catalog.
These are reasoning-effort defaults, not measured task price, latency, token,
or quality guarantees. `quick` and `deep` are not accepted effort aliases.
Other harnesses retain their native model configuration: see [native Codex
settings](codex-model-customization.md) for session and assignment controls.

## Recommended models

| Role | Default | Effort | Recommended models |
| --- | --- | --- | --- |
| Designer (Pi, OpenCode) | gpt-6.3-astra | `medium` | claude-opus-5-6, claude-sonnet-5-6, gemini-4-neon |
| Worker | gpt-6.3-astra | `low` | gpt-6.3-astra, claude-sonnet-5-6 |
| Oracle | gpt-6.3-astra | `high` | gpt-6.3-astra, claude-opus-5-6 |
| Explorer (Pi) | gpt-6.2-sol | `low` | gpt-6.2-sol, claude-sonnet-5-6, gemini-helium |

These are suggestions; use the matching provider ID from your own catalog.
**Oracle should come from a different model family than your orchestrator:**
models tend to be lenient with work from their own family. For example, keep
gpt-6.3-astra when a Claude model orchestrates, and choose claude-opus-5-6 when
a GPT model does. Nothing checks this for you.

Installing or synchronizing moves a role to the current default only if it still
has an exact earlier default. Any other model or effort you chose stays.

## OpenCode profile files and selection

Profiles store only model and variant assignments for the four roles, including
`orchestrator`. They do not contain prompts, tools, or permissions.

| Scope | File |
| --- | --- |
| Global | `<opencode-config-dir>/thoth/profiles.json` |
| Project | `<project>/.opencode/thoth/profiles.json` |

The OpenCode config directory resolves from `OPENCODE_CONFIG_DIR`, then
`$XDG_CONFIG_HOME/opencode`, then `~/.config/opencode`.
Both files use this schema (assignments may be partial):

```json
{
  "version": 1,
  "active": "focused",
  "profiles": {
    "focused": {
      "agents": {
        "orchestrator": { "model": "openai/gpt-6.2-sol", "variant": "high" },
        "worker": { "model": "openai/gpt-6.3-astra", "variant": "low" }
      }
    }
  }
}
```

A project profile shadows a global profile with the same name. Effective
selection is **session → project pin → global active → `default`**. The project
file's `active` field is the project pin; the global file's `active` field is the
global selection. Missing selections warn and fall through. Session selections
are stored per session in OpenCode plugin storage, not in these files.

`default` is a reserved, virtual, read-only profile representing the effective
`thoth-agents.json` roster. For each role, resolution is profile assignment →
`thoth-agents.json` role configuration → shipped defaults. Profile values win
over root model settings; other role configuration remains unchanged.

**Model and variant form a pair.** An entry containing `model` owns its variant:
omitting `variant` means no variant, not the inherited model's variant. A
variant-only entry applies to the inherited model. An absent role inherits its
base model and variant together.

The effective profile sets role defaults at plugin setup, including the first
cold session's orchestrator. Native `subagent` calls without an explicit model
receive the parent session's effective role model as `provider/id#variant`
(without the suffix when there is no variant). Explicit call models are untouched.
Activation switches the current session's orchestrator; project/global changes
also reload agent defaults. An unavailable model leaves activation state
unchanged and produces a warning.

## OpenCode fallback configuration

Set `fallback` in `thoth-agents.json` (not in a profile file):

```json
{
  "fallback": {
    "enabled": true,
    "timeoutMs": 15000,
    "retryDelayMs": 500,
    "chains": { "worker": ["provider/backup"] }
  }
}
```

The defaults are `enabled: true`, `timeoutMs: 15000`, `retryDelayMs: 500`,
and empty per-role `chains`. OpenCode switches models on retryable provider
errors; its retry hook switches immediately (`delay: 0`), rather than using
these timeout/delay settings as a timer.

With fallback enabled, each role's chain is its explicit `agents.<role>.model`
array (or configured/shipped scalar primary), followed by `fallback.chains`
for that role. A named project/global profile prepends its resolved model.
Duplicate model IDs are removed, keeping the profile's variant when present.
With `enabled: false`, profile/scalar roles do not switch models and
`fallback.chains` is ignored. Explicit model arrays still allow retries,
including a named profile's model first when selected. Profile injection itself
is unchanged. The virtual `default` profile leaves the configured chain intact.

## Manage profiles inside OpenCode

Run **`/subagents-model`** in OpenCode's interactive TUI. The package's `./tui`
entry loads automatically; this is not a headless/server command.

- Overview markers: `●` effective, `S` session selection, `P` project pin,
  `G` global active, `~` shadowed global profile.
- Open a profile to inspect all four role rows and edit models (provider → model)
  and variants. Create from `default`, clone, rename, or delete saved profiles.
  Clone `default` to customize it; it cannot be edited directly.
- Capture the current session model into the orchestrator row when needed.
- Edits remain drafts until **Save**; discarding changes requires confirmation.
  If another writer changes the file, reload on conflict before retrying.
- Use the action rows to activate for the session, pin the project, activate
  globally, or clear those selections. There are no single-letter action hotkeys.
- On the home route without a session, profile management and project/global
  actions remain available; session-only actions are disabled.

## Manage tool permissions inside OpenCode

Run **`/subagents-tools`** in OpenCode's interactive TUI, beside
`/subagents-model`. It works on the home route without a session and edits the
three child roles: `designer`, `worker` and `oracle`.
The orchestrator is not editable. This is an OpenCode permission editor, not
Pi's tool allowlist.

1. Choose a specialist from the overview (`G` global, `P` project, override
   count and effect summary), then choose the scope to edit.
2. Select an action and choose **allow**, **ask**, **deny**, or **Inherit**.
   Markers are `●` exact override, `○` via pattern, `·` default, `🔒` locked.
   Inherit removes exact entries for that action; matching patterns still apply.
3. Use **Add pattern** for an action name or wildcard such as `github_*`.
   Match counts refer to registered actions, not individual tool names; zero
   matches are allowed for tools that may connect later.
4. **Save** to persist the draft. Leaving with edits offers Save, Discard, or
   Keep editing. If another writer changed the file (`TOOLS_CONFLICT`), reload
   before retrying. Saving reloads agents; changes apply from the next context
   selection, not by mutating an in-flight request.

### Tool override files and layering

Tool overrides are independent of model profiles and `thoth-agents.json`:

| Scope | File |
| --- | --- |
| Global | `<opencode-config-dir>/thoth/tools.json` |
| Project | `<project>/.opencode/thoth/tools.json` |

The config directory uses the same resolution as profile files above. Both
files use this schema; omitted roles inherit:

```json
{
  "version": 1,
  "roles": {
    "worker": {
      "overrides": [
        { "action": "github_*", "effect": "ask" },
        { "action": "webfetch", "effect": "deny" }
      ]
    }
  }
}
```

For each role, global rules run first and project rules run afterward. An
absent or empty project list inherits the global rules unchanged. **Upgrade
note:** project entries used to replace the global list. Projects that relied
on that behavior may now have different effective permissions. The editor and
its permission preview show the combined rules, but each scope saves only its
own list. **Last matching rule wins.** Patterns match the whole
action: `*` includes `/`, `?` matches one character, and matching is
case-insensitive on Windows.

With no effective overrides, shipped permissions stay unchanged. Otherwise,
rules are shipped role permissions → ordered overrides with `resource: "*"`
→ final locked denials. Every child is denied `subagent`. Oracle also has
locked denials for `edit` (including native write and patch), `todowrite`,
`ast_grep_replace` and `lsp_rename`. Even a wildcard allow cannot unlock them.
These locks do not prevent arbitrary shell or MCP side effects.
A `deny` at resource `*` hides the tool from the model; `ask` prompts for approval.
These are host permissions, not an OS sandbox.

**Reset global overrides** or **Reset project overrides** removes that scope's
entry for the role after confirmation. After a project reset, global rules
still apply; to change a global effect in one project, add a matching project
rule with the intended effect.

### Retired role settings

Review warnings for `librarian` or `explorer` in global and project
files. OpenCode preserves retired entries without applying their permissions or
model preferences to active roles. Loading, refreshing or saving does not copy
an old grant to Worker. Check each active role's effective rules and explicitly
configure only the permissions you still need.

### Permission caveats and inventory limits

- Entries name **permission actions**, not necessarily tool names: `write`,
  `patch`, and `edit` share `edit`; `bash` uses `shell`. The panel groups member
  tools under each action. MCP tools use names such as `server_tool`.
- Overrides always use resource `*`, not argument-level restrictions. A matching
  `external_directory` override supersedes Worker's shipped
  resource-specific allow: `ask` prompts, `deny` blocks, and `allow` broadens access.
- Displayed effects are **role-level**. OpenCode session permissions can
  supersede them; the panel is not a session-specific policy editor.
- Disconnected or undiscovered MCP tools are absent from the inventory. Add a
  manual action/pattern for them; a zero match count does not mean invalid.
- **Code Mode catalog tools:** `deny` may not remove them. This is a known,
  version-sensitive limitation to verify in a live smoke on your OpenCode version,
  not a guaranteed tool-removal boundary.
- Invalid files or entries produce warnings; inspect them before saving. Writes
  are atomic and revision-checked to avoid silently overwriting another writer.

## CLI customization

```bash
npx thoth-agents@latest model --harness=opencode --role=worker --model=openai/gpt-6.3-astra --effort=low
```

The OpenCode CLI manages **global profiles only**; use `/subagents-model` for
project pins and session selection. Install/sync write the built-in `openai`
profile and activate it only when there is no valid global selection. Applying
from the CLI's Ink model editor materializes a complete three-role `agents`
profile and activates it globally, even if no role is dirty. Status and readback
recognize that managed profile; update and shipped-default restore operate on
profiles and preserve valid operator overrides during update. Missing
fields are completed from `thoth-agents.json` before the shipped defaults, and an
invalid stored Designer entry is ignored with a warning and kept on disk. A project pin or
session selection still takes precedence over a CLI global activation.

## Policy

- Root routing behavior is invariant across model overrides.
- `oracle` remains non-writing and owns independent gates. Root and Worker
  verify their own outcomes without self-approving a gate.
- Model choice does not create permission or capability equivalence between
  harnesses.
- Provider-owned memory is external and is never inferred from a model mapping.
