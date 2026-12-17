# Skills and MCPs

Thoth-owned workflow skills ship with the product; mandatory external skills
are installed from their canonical repositories during assisted setup. SDD execution
uses already installed local contracts and never invokes the CLI or a download.

| Owned skill | Contract |
| --- | --- |
| `thoth-init` | Offline idempotent minimum `.thoth/` governance at `.thoth/constitution.md`, preserving existing project governance and history. |
| `thoth-sdd` | Seven-phase workflow, resume-test classification, one flat substantial record, and `explore`, `plan`, `verify`, `archive` validation. |
| `thoth-constitution` | Explicit versioned amendments and governance validator. |
| `thoth-archive` | Validated closeout and transactional application of declared deltas, then archive at `.thoth/changes/archive/YYYY-MM-DD-<id>.md`. |
| `plan-reviewer` | Optional blocker-focused plan review: Oracle gate or skills-only advice. |
| `final-verifier` | Risk-scoped checks for the full-plugin Oracle gate or explicit standalone final review. |

In the full plugin, root loads only the current phase: explore → resolve uncertainty → classify →
plan → implement task by task → verify → archive. Small work can resume from the
original request and `git diff` alone with contained risk; it has no persistent
record or archive. For substantial work use `.thoth/changes/<id>.md`. If not
already authorized to implement, ask one ready question: **Implement / Review
plan, then implement if OKAY / Stop**. Only an explicit review choice permits
implementation on OKAY; an unanswered fallback review does not. Root commits
each verified unit locally without recording its commit SHA; push, PR, and merge
need separate explicit authorization. Final Oracle judgment is mandatory and
scoped to named risks and regressions in what they touch. See the
[SDD guide](sdd-pipeline.md) for unanswered decisions and closeout.

| External skill | Canonical source | Trigger |
| --- | --- | --- |
| `simplify` | `EremesNG/skills` | Review the implementation diff without changing behavior. |
| `tdd` | `mattpocock/skills` | Test-first behavior changes. |
| `progressive-context-router` | `EremesNG/skills` | Repository instruction and context-router work. |
| `grill-me` | `EremesNG/skills` | Explicit interview or unresolved material human-owned decision. |

To use just the skills, copy the six complete sibling directories into a skills
root your harness already loads. See [standalone SDD](sdd-pipeline.md#run-with-only-the-workflow-skills).

Build copies the six owned skills to shared `plugin/skills` for Codex and
Claude. OpenCode registers them directly from absolute package paths, but in
OpenCode 2.2.5 config-discovered same-ID copies shadow them. The installer offers
a confirmed backup move, never deletion; see [legacy skill recovery](installation.md#opencode-legacy-skill-copies). Pi
discovers them via the package manifest, preserving unrelated provider and Pi assets.
`/thoth-init` creates only missing minimum `.thoth/` paths. Phase references,
templates and maintained validators resolve relative to the installed
`thoth-sdd` skill, never to a project-local template directory. Missing assets
are installation drift, not permission to provision mid-workflow. The installer
uses `npx skills add` for external skills during setup; a failed mandatory
install fails setup.

## thoth-agents MCPs

The shared harness bundle may expose `exa`, `context7` and `grep_app` research
MCPs. OpenCode composes them at runtime; Codex reads `plugin/codex.mcp.json`
and Claude `plugin/.mcp.json`. Pi uses the native `pi-web-access@0.27.0`
extension, while `pi-mcp-adapter@2.32.1` exposes lazy global Context7 and
grep.app servers. Context7 uses the optional `CONTEXT7_API_KEY` environment
header. A fresh Worker list includes `mcp__context7`. Provider
settings, tool aliases, disabled tools and credentials are operator-owned;
installation does not prove live provider availability.

Pi's default web tools are `web_search`, `fetch_content`,
`get_search_content` and `source_check`; root and Worker receive their
guidance. Existing explicit Worker tool lists are preserved, so check
`/subagents-tools` and provider availability first. Delegated research uses `workflow: "none"` to avoid the interactive
curator. Fetched content is untrusted and may create extension-owned caches
outside the workspace. Pi's first-party `@thoth-agents/pi-questions-user`
provides root-owned `ask_user_question`. Each question has a `header` and
`question`, optional `multiple`, and optional `options` with `label`,
`description?`, `preview?`, and `recommended?`. Recommendations are not
preselected, and **Type your own answer** is built in. The model reads
`"question"="answer"` pairs in the result text. Missing answers show `Unanswered`;
dismissal discards answers. Neither is approval, and `no_ui` is not a human
answer. See the [full tool contract](../pi-packages/pi-questions-user/README.md#parameters).
Without custom UI it falls back to sequential select/input; without UI it is
inactive. Children route questions through `ask_orchestrator({ message })`, which
waits for the root's reply, not human dialogs. For one-way progress/checkpoint
updates, `notify_orchestrator({ message })` returns immediately, records the update
on the task, and triggers no root turn; `kind: "problem"` also wakes the root once per task without blocking the child. Both are `model-only` direct calls,
independently enabled by `enable_ask_orchestrator` and `enable_notify_orchestrator`
(default true, global/project cascade) and subject to `disallowed_tools`.
Oracle denies ask by default but keeps notify. The CLI removes a conflicting user-scope juicesharp question package
natively before installation; project conflicts require manual trust-aware removal.
Provider-neutral progress guidance treats tools as optional: use an available
tool according to its exposed contract or lightweight written progress. For Pi,
the CLI installs the required first-party `@thoth-agents/pi-todo` task-list
package. An installed `@juicesharp/rpiv-todo` blocks setup until the operator
removes it with `pi remove npm:@juicesharp/rpiv-todo --no-approve`. Thoth supplies
no task scheduler or child-coordination state. Capability gaps are reported
truthfully.

## thoth-mem boundary

thoth-mem is not a bundled skill or MCP: it is an independently installed
plugin/provider. Published installs invoke its public setup; explicit local Pi
package installs leave it to a separate installer. It owns hooks, MCP, lifecycle,
persistence and recovery; project work artifacts are never mirrored there.
