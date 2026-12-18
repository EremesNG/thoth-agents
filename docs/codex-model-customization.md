# Codex Model Customization

Choose models and reasoning effort in **Codex**, not in the thoth-agents model
editor. The ambient session is the root. By default, Worker, Oracle and
discovery children are native assignments that inherit the session's model and
effort.

## Per-role models with custom agents

To give each role its own model, run `$thoth-codex-agents` in Codex:

1. Choose the scope: global (`~/.codex/agents/`) or this project
   (`.codex/agents/`). Codex loads project agents only in trusted projects,
   and its workspace-write sandbox protects `.codex/`, so approve the write
   when Codex asks.
2. For each role, pick a model family and effort. Thoth recommends Explorer
   luna max, Worker sol medium and Oracle astra high.
3. Codex resolves each family to the newest model it lists, checks that the
   effort is supported, and writes `thoth-explorer.toml`, `thoth-worker.toml`
   and `thoth-oracle.toml`, backing up any file it replaces.

Run the skill again to review or change models; it edits only the roles and
fields you change, keeps a model you don't change, and leaves untouched any
`thoth-*.toml` whose `name` does not match its filename. Start a new Codex session so the agents are listed, then check them with
`npx thoth-agents@latest doctor --agent=codex`.

These files belong to you. The thoth-agents CLI and plugin never write them,
and uninstall keeps them. Root uses a listed `thoth-*` agent for its role and
otherwise falls back to native children; every child still receives the packaged
role instructions. Custom agents inherit the session's permissions, so they do
not create a read-only sandbox. See the
[Codex subagents guide](https://learn.chatgpt.com/docs/agent-configuration/subagents).

## One-off settings

For a single assignment, ask for the model and effort you want and check that
the active native tool supports those overrides. If it does not, Thoth reports
the limitation rather than silently substituting another model or reducing
effort. Host policy and model availability still apply. A different model does
not establish independent identity or enforce read-only access.

The CLI `model --harness=codex` operation and role-default restoration are no
longer a configuration path. The installer does not transfer preferences from
legacy role TOMLs (`thoth-agents-*.toml`). Review any preserved files before
choosing native settings; see
[assisted setup and legacy files](codex-install.md#2-assisted-setup-and-legacy-files).
