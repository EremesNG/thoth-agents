# CLI and installation

## Responsibility

`src/cli/` owns installation, parsing, help, TUI, status, repair, model
configuration, and managed I/O. Installation depends on the CLI; normal work
execution does not.

## Invariants

- OpenCode is the default CLI harness and requires stable >=2.3.0; missing,
  unparseable, prerelease or older hosts fail Install/applied Update before config
  writes. Config resolves via `OPENCODE_CONFIG_DIR`, then
  `${XDG_CONFIG_HOME:-~/.config}/opencode`.
- `src/cli/opencode-profiles.ts` owns global OpenCode model profile I/O at
  `<opencode-config-dir>/thoth/profiles.json`. Install/sync write `openai` and
  activate it only without a valid global selection. The Ink model editor's
  Apply materializes and activates a complete `agents` profile (including
  unchanged roles and no-dirty applies); status/readback recognize it.
  Update and shipped-default restore operate on profiles, retaining valid
  operator overrides during update. CLI never manages project pins or session
  selections; those use the auto-loaded TUI `/subagents-model` command.
  Session → project pin → global → `default` precedence means a global apply
  need not change a pinned session/project. See
  [runtime profile contract](runtime-integrations.md#model-profiles-and-tui).
- `@latest` is valid for selecting the CLI package to execute, but every
  OpenCode config mutation uses the executing package's exact semantic version.
  Package identity is resolved before managed writes and failure never falls
  back to a `latest` plugin entry. Managed entries from legacy `plugin` and
  v2 `plugins` converge to one `thoth-agents@<version>` under `plugins`,
  preserving unrelated entries. No `agent.*.disable` is written.
- OpenCode registers the five owned skills from package `skills/<name>/SKILL.md`
  paths. OpenCode config-discovered copies shadow same-ID package skills.
  Install/Update detects legacy copies; interactive CLI/TUI asks for confirmation,
  or non-interactive runs require `--move-legacy-opencode-skills`. Only then does
  same-volume rename move each copy to a new no-clobber hidden backup under
  `$XDG_DATA_HOME/thoth-agents/.opencode-legacy-skills/` (default data root
  `~/.local/share`), never deleting or overwriting. Without confirmation or on
  failure, originals remain with a shadowing warning. Dry-run/status report
  copies and planned moves. Restore by moving a backup to its original path
  without overwriting; this restores shadowing too. Roots configured inside
  the backup or non-dot symlinks into it can expose backups despite hidden
  traversal protection. See [backup layout and recovery](../installation.md#opencode-legacy-skill-copies).
  `/thoth-init` only initializes missing project governance.
- Mandatory external skills are installed from canonical repositories through
  `npx skills add`; this repository must not vendor their source.
- After owned setup and external skills, published harness installs invoke
  `npx -y "thoth-mem@>=0.7.0" setup <harness> --json` (global provider setup).
  Dry-run adds `--plan`; success requires exit 0 with `planned` for dry-run or
  `complete` for apply. Codex/Claude `unsupported` and `requires-user-action`
  exit 1 and are unsuccessful. Thrown failures exit 1 with stderr only; invalid
  hosts/options exit 2. Malformed output, mismatched reported hosts and status/exit
  or mode contradictions fail without recording completion. Explicit local Pi
  package installs omit provider setup, record thoth-agents completion, and
  direct the operator to install thoth-mem separately from its local checkout.
- Provider actions, warnings, diagnostics, receipt path and restart requirement
  (when present) are surfaced; stderr-only failures show bounded diagnostics.
  Consumer reset never becomes provider `--force`, rollback, removal, or file repair.
- Browser and QA executables remain project-owned.
- Install and applied Update share the complete selected-harness orchestration:
  OpenCode refreshes exact plugin/config with package-provided skills; Codex performs
  native plugin setup before its global pack; Claude performs native plugin
  refresh; Pi installs the exact executing first-party package before nine
  minimum-constrained selected packages and attributable resources. Every
  harness then installs required external skills. Published installs require provider-complete
  evidence before recording CLI completion last; an explicit local Pi package
  install omits provider setup and records only thoth-agents completion.
- Update previews by default. Preview and dry-run write nothing; any required
  apply failure returns failure and does not claim or record completion. Reset
  touches only bounded managed targets.
- `${XDG_CONFIG_HOME:-~/.config}/thoth-agents/install-state.json` is the
  schema-versioned CLI-owned ledger. Its `opencode`, `codex`, `claude`, and `pi`
  records advance independently and atomically only after complete success.
  Missing state remains missing; malformed state is backed up and repaired only
  when a successful operation is ready to commit its selected harness.
- Status treats each ledger record as the official last complete CLI-managed
  version, exposes it beside the executing CLI version, and never infers or
  advances it from OpenCode/Pi package state or native marketplace state.
- Codex and Claude marketplace trust and normal cache lifecycle remain
  manager-owned. Installers use official native manager commands first. After
  the central Codex plugin is verified and with Codex closed, the Codex installer
  may additionally remove only its fixed, preflight-approved legacy
  cache/snapshot roots; Claude caches are never edited. Native plugin updates do
  not prove that CLI-managed agents, skills, configuration, or provider setup are
  aligned.
- Codex CLI installation is mandatory for global agents, root instructions,
  feature configuration, external global skills, and native plugin setup. It
  fails closed before global writes when Codex manager inspection or plugin
  verification fails. `$thoth-init` creates project work governance only.
- Claude requires native marketplace add/install before its plugin surfaces
  exist; then the CLI installs external skills and requests provider setup
  without editing Claude's cache.
- Pi setup requires Pi `>=1.5.0` and Node.js `>=22.19.0`, rejecting older
  hosts before changing Pi state. It rejects unowned/conflicting first-party
  state, then installs either `npm:thoth-agents@<executing-version> --no-approve`
  or an explicit normalized absolute `--local-package-root` with `--agent=pi`,
  proves configured, loadable, and receipt-bound observed state, and atomically
  commits `pi-package.json`. The receipt keeps Pi's canonical configured `source`
  separately from the command-safe `installSource`: npm values are identical,
  while a packed absolute local input is matched through Pi's reported relative
  source plus its exact resolved installed path. Rollback always uses the prior
  `installSource` and verifies both prior source and path. Status classifies
  missing, configured-unowned, owned-missing, owned-current, and conflicting
  first-party state from the receipt plus Pi's configured source/resolved path;
  it never attributes packaged skills to the executing CLI root. Update blocks
  configured-unowned or conflicting state with a manual recovery action.
  Operation previews and results inspect the five package-declared skills only
  beneath that validated configured root; they are diagnostic evidence, not
  globally synchronized or changed targets. Sync blocks when that root or any
  declared skill is unavailable. Only
  then may it migrate attributable legacy root/skill copies and install the nine
  selected sources as `npm:@thoth-agents/pi-subagents@>=0.3.0`,
  `pi-web-access@>=0.27.0`,
  `pi-mcp-adapter@>=2.32.1`, `@thoth-agents/pi-questions-user@>=0.1.0`,
  `@thoth-agents/pi-todo@>=0.3.0`, `@thoth-agents/pi-thoth-theme@>=0.3.0`,
  `@thoth-agents/pi-background-tasks@>=0.3.0`, and
  `@thoth-agents/pi-sidebar@>=0.3.0` for the first-party read-only right sidebar,
  plus `@thoth-agents/pi-contained-shell@>=0.1.0` for Windows shell containment
  (no tool overrides on other platforms).
  Theme, background tasks and sidebar opt into
  `preserveUserCopy`: an existing copy from any source at or above the floor is
  preserved and individually verified without reinstalling; an older copy is
  left untouched and blocks completion with manual upgrade guidance. Unreadable
  identity or ambiguous sources fail closed. The operator recovery procedure
  upgrades local/Git checkouts in place, or switches the configured source through
  Pi's native remove/install commands after ownership review, then verifies the
  installed manifest and reruns the complete flow. Dry-run performs no mutation.
  Other selected packages keep
  their existing source-migration policy; the Claude/Antigravity bridges and
  pi-openai-fast remain unmanaged. The pi-subagents floor is the first release
  owning `/subagents-tools`; paired upgrades with thoth-agents avoid
  missing or duplicate command owners. The compatible status-line upgrade pairs
  pi-subagents and pi-thoth-theme at `>=0.3.0`, followed by `/reload`, to use the
  v1 pi-core
  `thoth:subagents:usage` envelope, not the removed raw `thoth:subagent-usage` bus
  event (the checkpoint discriminator remains unchanged). The first-party
  question extension supplies root-owned `ask_user_question` with
  `header` and `question`, optional options and multi-select, and built-in free
  text. The model reads `"question"="answer"` pairs in the result text.
  Its expanded questionnaire replaces the editor without covering chat;
  `Ctrl+]` collapses to an editor-input dock and re-expands while open. See the
  [dock and focus contract](harness-packaging.md#pi-question-dock-and-editor-slot).
  Setup and applied Update
  remove an installed user-scope `@juicesharp/rpiv-ask-user-question` or
  `@upstash/context7-pi` through
  native `pi remove <configured-source> --no-approve` after root-package
  verification and before selected-package installation. Removal is verified;
  failure stops completion. Project-scope replaced-package conflicts block before
  mutation with manual `pi remove <configured-source> --local --approve`
  guidance, requiring the operator to review ownership and trust first.
  Context7 now uses the lazy global `context7` MCP entry through pi-mcp-adapter
  (`https://mcp.context7.com/mcp`, protocol `auto`, no `directTools`, optional
  `CONTEXT7_API_KEY` environment header). Status reports its entry evidence
  separately from web access and grep, without claiming live provider success.
  Setup enables `tool_search` beside `codemode`, preserving explicit disables.
  Dry-run previews configured user removals and project blockers without
  executing commands or changing settings. The first-party task-list extension supplies
  the session-owned `todo` tool, `/todos`, and current-session editor widget.
  Setup and applied Update install and individually verify it; status treats it
  as a managed package. Unrelated task extensions remain operator-owned. Pi's
  native manager owns installation and subsequent independent updates within
  these open-ended stable ranges. Setup validates
  each resolved package manifest's exact name and SemVer floor, accepts newer
  stable versions, and does not reinstall an already satisfying managed range.
  Legacy exact sources for packages without `preserveUserCopy` are migrated
  through Pi's native install command so
  object-form resource filters and unrelated settings survive; a detected
  downgrade fails setup and triggers restoration, verified against a fresh
  listing and manifest; unverifiable recovery exposes manual guidance. The
  first-party thoth-agents source and ownership receipt remain exact. Historical
  evidence only: an isolated native package-manager probe on Pi 0.86.1 showed
  that it parses `>=` as an unpinned valid range and preserves object-form
  filters while replacing a source; this does not establish support below the
  current minimum. Setup merges `session_resources: "lean"` and
  `enable_continue: false` into global `subagents.json`, synchronizes five
  specialists, installs four external skills, runs provider setup, and commits
  the unchanged last-complete ledger. Project-local `subagents.json` can
  override global lean isolation; full child resources are unsupported. A custom
  `PI_CODING_AGENT_DIR`, unowned canonical agent, or conflicting global `grep`
  entry blocks mutation. A configured incumbent `pi-subagents` or former
  `pi-subagents-j0k3r` runtime also blocks before mutation and returns manual
  recovery guidance; setup never deletes it or loads both delegation runtimes.
  The incumbent `@juicesharp/rpiv-todo` also blocks preflight before mutation,
  whether declared in string/object-form settings or identified by Pi's package
  listing and installed manifest. Pi 1.0.2's `pi list --no-approve` omits project
  packages, so setup, status, and Update inspect `<cwd>/.pi/settings.json` and
  resolved manifests read-only: npm packages under `.pi/npm/node_modules`, local
  paths relative to `.pi` (including absolute paths, home paths, and file URLs),
  and Git checkouts under `.pi/git/<host>/<repository>` regardless of ref.
  Git normalization is ported from the SDK's `parseGitUrl` using the same exact
  `hosted-git-info` version, with differential tests against SDK 1.5.0's parser
  and install-path resolver. A defense-in-depth scan of `.pi/git` and `.pi/npm`
  also identifies installed incumbent manifests even without a mapped settings
  source. It reads linked package manifests without recursively walking links
  outside the install root, and avoids directory cycles. Apply repeats both
  inspections before mutation. No project code is executed and no trust is
  granted or persisted. An incumbent-looking source with an unavailable manifest
  blocks with an explicit identity limitation; an unrelated source cannot be
  identified as an incumbent without its manifest.
  Dry-run reports configured blockers without mutation; status and Update
  previews expose the conflict and manual removal:
  `pi remove npm:@juicesharp/rpiv-todo --no-approve` for user scope. For project
  scope, the operator procedure reviews project ownership and trust before
  `pi remove npm:@juicesharp/rpiv-todo --local --approve` from that project.
  Approval trusts project-local settings for this command only without saving
  a trust decision. Both commands apply when both scopes contain the conflict;
  the CLI never removes it automatically. For an unmapped manifest, diagnostics
  name the installed directory, while removal uses the matching configured
  settings source after ownership review (`pi remove <source> --local --approve`),
  not the diagnostic directory. Recovery ends with `pi list` verification and a
  rerun of the complete flow.
  Partial native package state remains
  visible and is recovered by resolving the blocker and rerunning the complete
  flow.
- OpenCode runtime update checking and tmux (including `--tmux`) are removed.
  Updates require the latest CLI installer or explicitly applied Update.
- Scope: `--scope=user|project` and `--project-root=<absolute existing dir>`
  are parsed in `src/cli/install-scope.ts` and accepted by install, update,
  sync and status (default user; root defaults to cwd). Codex with project is
  rejected with `CODEX_GLOBAL_ONLY_MESSAGE`; per-harness support lives in
  `PROJECT_SCOPE_SUPPORT`. Project scope performs no Thoth-owned global write:
  host config goes to `.claude/settings.json` (Claude `--scope project`, never
  `local`), `opencode.json(c)` plus `.opencode/`, or Pi `-l --approve`
  (`.pi/settings.json`, `.pi/npm`, `.pi/subagents.json`, `.pi/agents/`, research
  MCP in `<root>/.mcp.json`). Skills run `skills add` without `--global` and
  cwd=root (`.claude/skills` or `.agents/skills`, `skills-lock.json`). The
  ledger and Pi receipt live in `<root>/.thoth-agents/install-state.json` and
  `pi-package.json`. Host/package caches and runtime preferences stay global.
  OpenCode runtime detection uses the project `opencode.json(c)` plugin
  declaration; Pi uses `.pi/settings.json` plus a matching receipt; global Thoth
  files are read-only there. The TUI Scope menu does not change Models, which
  edit user config. Project-scope provider setup awaits the thoth-mem release
  (`setup <host> --scope=project --project-root=<root>`, receipts in
  `<root>/.thoth-mem/`, `user-scope-active` means satisfied by the global
  activation). <!-- TODO(S-8): thoth-mem min version -->
- CLI changes require parser/help/tests and public docs in the same change.

## Verification

- parser/help/runtime: `parser.test.ts`, `commands.test.ts`, `index.test.ts`
- install/config: install, path, and operation tests; `pi-git-source.test.ts`
  compares Git install paths with the pinned Pi SDK 1.5.0
- external skill command construction: `skills.test.ts`
- provider command/result contract: `thoth-mem-install.test.ts`
- TUI: `src/cli/tui/**/*.test.tsx`
