---
name: thoth-codex-agents
description: Creates or updates the Codex custom agents thoth-explorer, thoth-worker and thoth-oracle so Thoth roles run on the model and reasoning effort the user chooses. Use in Codex when the user asks to set up, review or change Thoth agent models or efforts.
license: MIT
compatibility: Codex only. Writes user-owned custom agent files in ~/.codex/agents/ or .codex/agents/ after asking the user.
metadata:
  author: thoth-agents
  version: "1.0"
---

# Thoth Codex agents

Create or update three Codex custom agents so Thoth's roles get their own model
and reasoning effort. Codex writes these files at the user's request; Thoth's
installer never does. They follow the Codex custom-agent format
(https://learn.chatgpt.com/docs/agent-configuration/subagents). Thoth's root
prefers them when they are listed and otherwise falls back to native children,
so these files are optional.

Ask with `request_user_input`. Never write before the user answers; if the user
cancels, write nothing.

## 1. Choose the scope

Ask where to keep the agents:

- **Global**: `~/.codex/agents/` (personal, every project).
- **Project**: `.codex/agents/` in the current repository root (this project only).

When offering Project, say that Codex loads project agents only in projects Codex trusts;
in an untrusted project, root keeps using native children. Codex's
workspace-write sandbox protects `.codex/`, so writing there needs the user's
approval or broader permissions; if the write is refused, report it and write
nothing else.

## 2. Show current agents

Read `thoth-explorer.toml`, `thoth-worker.toml` and `thoth-oracle.toml` in the
chosen scope. Codex identifies agents by `name`, not filename. If a file's
`name` is missing or differs from the filename stem, leave that file untouched:
report it (it may override a built-in agent such as `worker`), do not offer to
update it, and let the user rename or remove it.

For each matching file, show the role's current model and effort and ask which
roles to change; change only the roles the user changes. For each role to
change, ask the user to keep or change the model and the effort separately.
If no role file exists, set up all three. Otherwise, offer each absent role as an optional addition and create it only if the user selects it.
A skipped mismatched file is not absent: never create or replace it.

## 3. Choose model families and efforts

Offer the model families luna, sol and astra by name, without version numbers,
and recommend:

| Agent | Family | Effort |
| --- | --- | --- |
| `thoth-explorer` | sol | low |
| `thoth-worker` | astra | low |
| `thoth-oracle` | astra | high |

Astra suits implementation at low effort and independent review at high effort;
sol suits read-only discovery. Luna costs least and suits only narrow lookups.
The user may pick any family and effort.

## 4. Resolve each family to the newest model

Resolve the newest model only for a role whose family the user changes or for a
new file. For a kept model, validate the new effort against that exact model's
`supported_reasoning_levels`; if that model is no longer listed, ask the user
before writing. Never upgrade a kept model.

Read `~/.codex/models_cache.json`. Among entries whose `visibility` is `list`
and whose `slug` is `gpt-<version>-<family>` with no other suffix, pick the
highest version, comparing dot-separated numbers numerically. Use that `slug` as
`model`. Accept the chosen effort only if it appears in that entry's
`supported_reasoning_levels`; otherwise show the supported levels and ask again.
If you cannot resolve a family or read the cache, ask the user for an exact model
from the Codex model picker. Never guess a model id.

## 5. Write the files

Before replacing an existing file, show the change and copy the file to
`<name>.toml.bak-<timestamp>` in the same directory. Create the directory if it
is missing.
Write only `thoth-explorer.toml`, `thoth-worker.toml` and `thoth-oracle.toml`;
never touch other agent files, `config.toml` or `[agents]` settings.

New files contain exactly these keys, with `model` and `model_reasoning_effort`
from steps 3 and 4:

`thoth-explorer.toml`:

```toml
name = "thoth-explorer"
description = "Thoth read-only discovery: repository flow and vendor or web research."
developer_instructions = "You are thoth-explorer, Thoth's read-only discovery role. Follow the Thoth role instructions, scope and skills in your assignment. Do not edit files."
model = "<resolved sol model>"
model_reasoning_effort = "low"
```

`thoth-worker.toml`:

```toml
name = "thoth-worker"
description = "Thoth bounded implementation: design, logic, implementation and tests."
developer_instructions = "You are thoth-worker, Thoth's implementation role. Follow the Thoth role instructions, scope and skills in your assignment."
model = "<resolved astra model>"
model_reasoning_effort = "low"
```

`thoth-oracle.toml`:

```toml
name = "thoth-oracle"
description = "Thoth independent review: SDD gates, hard diagnosis and risk judgment."
developer_instructions = "You are thoth-oracle, Thoth's independent reviewer. Follow the Thoth role instructions, scope and skills in your assignment. Do not edit files, run mutating commands, delegate, or approve your own work."
model = "<resolved astra model>"
model_reasoning_effort = "high"
```

When updating an existing file, change only the `model` or
`model_reasoning_effort` the user chose to change; preserve all other keys and comments.

Never add `sandbox_mode`, `approval_policy`, `model_provider` or `mcp_servers`:
Codex ignores them in custom agents, which inherit the parent session's
permissions. Tell the user these agents do not create a read-only sandbox;
Explorer and Oracle stay read-only by instruction only.

## 6. Confirm

List each written file with its model and effort, and the backups made. Tell the
user to start a new Codex session so the agents are listed, and that
`thoth-agents doctor --agent=codex` reports them.
