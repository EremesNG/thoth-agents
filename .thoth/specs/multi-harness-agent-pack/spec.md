# Spec: Multi-Harness Agent Pack

## Requirements

### Requirement: Support exactly four harnesses

The system MUST support OpenCode, Codex, Claude Code, and Pi; OpenCode MUST remain the default when no harness is selected, and unsupported harnesses MUST fail explicitly without fallback artifacts or dispatch. Pi installation MUST complete the native delegation and research packages, managed grep.app MCP configuration, root instructions, the four canonical specialist definitions, owned skills, required external skills, provider setup (published-package installs only; explicit local-package-root installs omit it and print separate local provider-install guidance) and ledger record in order; `--dry-run` MUST report every intended command and managed target without changing Pi package, file, skill, provider or ledger state; a failed mandatory step MUST report bounded partial-state diagnostics without recording complete installation. The Pi integration MUST NOT change existing OpenCode, Codex or Claude Code adapter, installation, delegation, provider or generated-package behavior, and active package, CI, skill and documentation surfaces MUST require Node.js `>=22.19`.

#### Scenario: Support exactly four harnesses

- **GIVEN** Pi `0.86.1` or a compatible evidenced release, Node.js `>=22.19`, and an empty isolated Pi home
- **WHEN** `thoth-agents install --agent=pi` is applied
- **THEN** the native Pi delegation and research packages, managed grep.app MCP configuration, root instructions, four canonical specialist definitions (explorer, oracle, designer, worker), owned skills, required external skills, provider setup, and Pi ledger record are completed in order

### Requirement: Preserve the five-role contract

The native Pi package MUST derive one ambient orchestrator root and the four explorer, oracle, designer, and worker specialists from the canonical role contracts, MUST NOT create an orchestrator child definition, and MUST preserve role prompts, model/effort metadata where Pi supports them (including max through @thoth-agents/pi-subagents effort), memory envelopes, ownership, and return contracts. The retired quick/deep writer tier and the retired librarian role MUST NOT remain an active role or alias. Root lifecycle injection MUST provide exactly one current adaptive-root contract without duplicate APPEND_SYSTEM.md persistence. Five owned skills MUST resolve from the package manifest without copied global duplicates. Specialist synchronization MUST make exactly four attributable definitions discoverable for @thoth-agents/pi-subagents, MUST remove a previously thoth-owned librarian definition, and MUST preserve/report unowned canonical conflicts instead of overwriting them. No native child identity marker may be invented.

#### Scenario: Preserve the five-role contract

- **GIVEN** a Pi install that previously synchronized a thoth-owned `thoth-librarian.md`
- **WHEN** specialists are synchronized
- **THEN** exactly the four explorer, oracle, designer and worker definitions are discoverable, the owned librarian definition is removed, and each child keeps its role and model/effort contract without root prompt injection

### Requirement: Use adaptive-root delegation

Before substantive execution, the root MUST shape bounded ready and blocked lanes with exact dependencies, ownership, specialist fit, and verification inputs; for each declared ready parallel group it MUST create one fresh bounded native assignment per lane, dispatch every lane admitted by current native capacity before the first blocking wait or result collection, refill released capacity with remaining ready lanes before waiting again, accept only terminal native evidence for fan-in, and cross the declared barrier only after all lanes are reconciled, while preserving truthful sequential fallback when native concurrency is unavailable or unproven.

#### Scenario: US3 - Execute native fan-out before fan-in 1

- **GIVEN** a declared group whose ready lanes fit current native capacity
- **WHEN** implementation begins
- **THEN** the root creates one fresh bounded specialist assignment per lane and issues all native dispatches before the first wait, status, result, or assigned-work implementation action

#### Scenario: US3 - Execute native fan-out before fan-in 2

- **GIVEN** a declared group is wider than current native capacity
- **WHEN** a terminal result releases capacity
- **THEN** the root dispatches the next undispatched ready lane before waiting again and does not claim full-width concurrency

#### Scenario: US3 - Execute native fan-out before fan-in 3

- **GIVEN** a harness lacks or does not prove the needed concurrent primitive
- **WHEN** the group is reached
- **THEN** the root reports the capability gap and uses a truthful sequential fallback without adding a Thoth executor

#### Scenario: US3 - Execute native fan-out before fan-in 4

- **GIVEN** some group lanes are nonterminal, timed out, silent, or malformed
- **WHEN** fan-in is evaluated
- **THEN** the root keeps the barrier closed until every lane has terminal validated evidence

### Requirement: Keep role permissions explicit

The Pi extension and specialist definitions MUST apply the strongest native root and child tool controls available while stating that extension execution, root injection, resource materialization, process credentials, filesystem, and network access remain within the invoking user's privileges and are not an OS sandbox. Child tool registration filtered by `tools`, `disallowed_tools`, configuration and native `subagent_*` exclusions MAY be reported as runtime-verified registry filtering; all other role restrictions MUST be reported as instruction-level rather than unverified enforcement. @thoth-agents/pi-subagents configuration at the install scope (global `subagents.json` in user scope, `<root>/.pi/subagents.json` in project scope) MUST request lean child resources and disabled continuation, preserving unrelated keys. Project overrides can supersede global lean, and full child resources are unsupported. Root-only lifecycle injection and synchronization MUST remain absent from lean children, while normal root injection remains singular and package skills remain manifest-discovered. Unowned specialist conflicts MUST be preserved/reported. Packed contents MUST remain thoth-owned without external implementations or provider assets, and non-Pi behavior MUST remain unchanged. Obsolete pi-subagents definition and builtin-disablement settings MUST NOT be presented as active @thoth-agents/pi-subagents controls.

#### Scenario: Keep role permissions explicit

- **GIVEN** supported @thoth-agents/pi-subagents configuration and an Oracle definition denying `ask_orchestrator`
- **WHEN** definitions and guidance are generated for user or project scope
- **THEN** the denial is described as registry filtering, behavioral role limits as instruction-level, lean settings land in that scope's `subagents.json`, and no unsupported control is claimed as enforced 

### Requirement: Publish a native Pi package with runtime-autonomous assets

The published thoth-agents npm artifact MUST identify as a Pi package, MUST declare exactly one compiled native extension and the five packaged thoth-owned workflow skills through supported Pi manifest fields, MUST ship the four canonical specialist resources, and MUST remain usable from its installed package root without invoking the thoth-agents CLI or network during ordinary Pi runtime. Exactly four attributable specialists MUST be discoverable for @thoth-agents/pi-subagents in the install scope (globally in user scope, under `<root>/.pi/agents` in project scope), and the packed-package verifier MUST expect exactly those four. Unowned canonical conflicts MUST be preserved/reported. Root injection MUST remain singular without persistent duplicate APPEND_SYSTEM.md, and manifest skills MUST not acquire global copies. Installation MUST verify the exact first-party package before downstream work, preserve zero-mutation preview, block unowned replacement and all downstream work on first-party failure, and restore/verify receipt-bound prior source and path on failed replacement. Explicit normalized local-package-root installation MUST match executing identity/version, verify Pi canonical source and resolved path, complete downstream packages/skills/ledger, omit provider setup and print separate local provider-install guidance.

#### Scenario: Publish a native Pi package with runtime-autonomous assets

- **GIVEN** a built package
- **WHEN** Pi assets are verified with the packed-package verifier and installed in user or project scope
- **THEN** exactly four canonical specialists ship and become discoverable in that scope's agent directory without global copies of manifest skills 

### Requirement: Publish shared plugin bundles

The repository and npm package MUST contain one versioned shared `plugin/` bundle
with Codex and Claude manifests and one copy of the five canonical owned skills.
Marketplace catalogs remain in the separately versioned `EremesNG/thoth-plugins`
repository; this package MUST NOT generate project-local marketplace files.
Generated plugin versions MUST equal the root package version.

### Requirement: Install the Codex plugin through its native manager

The Codex installer MUST inspect JSON marketplace and plugin state, register
`EremesNG/thoth-plugins` when absent, and install or enable
`thoth-agents@thoth-plugins` through official `codex plugin` commands before
writing global agent-pack files. It MUST fail closed on unreadable state, a
same-named marketplace from another source, command failure, or failed
post-install verification. Dry-run MUST plan these commands without mutating the
native manager.

### Requirement: Generate the shared plugin from canonical source

Claude agents MUST be generated from `src/agents/`. The shared bundle MUST receive one copy of the canonical thoth-owned `skills/` tree and MUST contain separate harness-specific manifests, MCP surfaces, Codex hook declarations and Claude hook declarations, each with its payload or script files placed outside any path another harness auto-discovers and referenced explicitly by its own harness manifest, with no `plugin/hooks/hooks.json`. The Codex plugin manifest MUST NOT declare generated role TOMLs; the CLI writer remains their canonical delivery surface. Build and npm version lifecycle commands MUST synchronize the generated shared plugin output, including hook declarations, hook scripts and Codex hook payloads.

#### Scenario: Generate the shared plugin from canonical source

- **GIVEN** a changed canonical role prompt
- **WHEN** the build runs
- **THEN** the Codex hook payload for that role in `plugin/codex-hooks/` is regenerated while `codex-hooks/hooks.json` and `claude-hooks/hooks.json` declarations remain byte-identical and no `plugin/hooks/hooks.json` exists for either harness to auto-discover

### Requirement: Preserve native plugin-manager ownership

Pi installation MUST install and verify the exact executing thoth-agents package through pi install, with native `-l` in project scope, before installing the selected compatible separately packaged `@thoth-agents/pi-subagents` and research packages in the same scope. It MUST treat one schema-validated thoth-agents Pi-package receipt for the install scope (user receipt for user scope, `<root>/.thoth-agents/pi-package.json` for project scope) as the sole authority for replacing or removing an existing first-party source in that scope. It MUST reject an unowned, ambiguous or receipt-inconsistent first-party source before mutation, and in user scope also a project-local one. It MUST use external packages' public native surfaces without vendoring, patching, copying their internals, or reimplementing execution, concurrency, task/history, research, or provider lifecycle in the root package. The adopted runtime source is maintained separately under pi-packages and MUST remain outside the root packed artifact. Configured incompatible incumbents pi-subagents or pi-subagents-j0k3r MUST block before mutation with manual native recovery, never automatic removal. Dry-run MUST mutate nothing; first-party verification failure MUST block downstream steps; replacement failure MUST restore and verify the prior receipt-bound source and report compensation failure. Packed contents MUST remain thoth-owned root assets and external package references, and non-Pi installation/runtime behavior MUST remain unchanged except for the shared scope option. Explicit local runtime roots MUST be validated and installed through native package management without requiring npm publication or silently falling back to npm.

#### Scenario: Preserve native plugin-manager ownership

- **GIVEN** the adopted runtime is available in the checkout
- **WHEN** local Pi setup is planned and applied in user or project scope
- **THEN** it installs and verifies that runtime by local path in that scope without resolving an unpublished npm package, and a project-scope run records its receipt under `<root>/.thoth-agents/` 

### Requirement: Distinguish capability gaps from generation failure

Pi capability reporting MUST independently identify first-party package state as missing, conflicting, configured, loadable, observed-at-install, unobserved, or unavailable; MUST reserve observed-at-install for a real Pi subprocess whose final provider request contains exactly one current root marker for the receipt's exact source and manifest/extension digests; and MUST independently report packaged-skill discovery, specialist materialization, delegation, research, external credentials, provider setup, and unsupported security or lifecycle guarantees. Direct native-package activation with missing external dependencies MUST degrade truthfully without crashing or claiming complete installation. Delegation reporting MUST describe @thoth-agents/pi-subagents, lean resource requirements, project override limits and unproven forced-exit cleanup truthfully. Update MUST preserve specialist discovery and unrelated operator content while removing only attributable legacy root/skill copies, MUST retire an owned unedited `thoth-librarian.md`, MUST rename an edited thoth-owned one in place to a no-clobber `.md.bak` so Pi no longer discovers it, and MUST detect an unowned `thoth-librarian.md` in the shared early ownership preflight before any public Sync, Install or Update mutation; retirement of a thoth-owned librarian MUST wait, with a diagnostic, while global native precedence selects an Explorer definition other than the canonical owned one (a project-local Explorer never defers it), and MUST complete once that shadow clears and the librarian tools are merged. Status MUST report each layer independently without advancing or inferring the last-complete ledger. Incomplete/conflicting Sync or Update MUST return bounded repair/manual guidance without harness fallback. Native root injection, package skill discovery, four attributable specialist definitions and external/provider ownership MUST remain intact; non-Pi behavior MUST remain unchanged.

#### Scenario: Distinguish capability gaps from generation failure

- **GIVEN** a Pi home with an edited thoth-owned `thoth-librarian.md`, another Pi home with an unowned `thoth-librarian.md` and pending MCP changes, and a third with an unedited thoth-owned `thoth-librarian.md` and an owned noncanonical `subagents/thoth-explorer.md` shadow
- **WHEN** Update runs on each
- **THEN** the first completes with the edited file renamed to `thoth-librarian.md.bak` and four discoverable specialists, the second is rejected by the early preflight with bounded guidance and zero public changes, and the third keeps the librarian with a diagnostic until the shadow is removed, after which the next Update merges its tools and removes it

### Requirement: Preserve provider ownership

No generated package may bundle thoth-mem hooks, MCP lifecycle, protocol, or
persistence implementation. Provider capability MUST be reported only from
evidence as supported, degraded, or unsupported.

### Requirement: Use OpenAI as the only OpenCode built-in profile

Generated OpenCode model configuration MUST contain only the `openai` built-in profile for the five-role roster (orchestrator, explorer, oracle, designer, worker) in the install scope's profiles file: the global profiles file in user scope, `<root>/.opencode/thoth/profiles.json` in project scope. It MUST NOT generate Kimi, Copilot, ZAI/GLM, or mixed-provider mappings, and MUST NOT write `preset` or `presets` keys.

#### Scenario: Use OpenAI as the only OpenCode built-in profile

- **GIVEN** a fresh OpenCode install in user or project scope
- **WHEN** thoth-agents writes model configuration
- **THEN** that scope's profiles file contains the `openai` profile for the five roles and no `librarian` entry, and that scope's thoth-agents.json contains no `preset` or `presets` key 

### Requirement: Bundle the proportional SDD contract

Canonical skills and generated prompts MUST encode the seven phases explore, resolve, classify, plan, implement, verify, archive, the resume-test classification and the flat `.thoth/changes/<id>.md` record, keeping optional plan review and separate Implement/Stop choices.

#### Scenario: Bundle the proportional SDD contract

- **GIVEN** generated plugin skills
- **WHEN** packaging runs
- **THEN** they match canonical skills with the seven-phase vocabulary

### Requirement: Fresh delegation at work boundaries

The canonical orchestration policy MUST make a fresh subagent instance the default whenever the objective, SDD phase, mutable surface, or independent-judgment boundary changes.

#### Scenario: US1 - Receive fresh specialists at work boundaries 1

- **GIVEN** a specialist completed one bounded assignment
- **WHEN** the root delegates a different objective, SDD phase, mutable surface, or independent judgment
- **THEN** the root creates a fresh native subagent instance

#### Scenario: US1 - Receive fresh specialists at work boundaries 2

- **GIVEN** Oracle performed an optional plan review
- **WHEN** final implementation verification begins
- **THEN** the root delegates that verification to a fresh Oracle instance

#### Scenario: US1 - Receive fresh specialists at work boundaries 3

- **GIVEN** Oracle returned findings that need clarification
- **WHEN** the root asks only about those same findings without requesting a new approval or PASS judgment
- **THEN** the root may continue that exact Oracle assignment

### Requirement: Bounded continuation exception

The canonical orchestration policy MUST permit resuming or steering an existing subagent only for the exact same bounded assignment and MUST NOT treat completed role instances as a reusable pool, except that the Codex dialect MAY reuse a completed child through `followup_task` for a later unit of the same role only when the objective, SDD phase and mutable surface are unchanged (or the work is read-only) and no independent judgment is required, because Codex multi-agent capacity is bounded per session; this exception MUST NOT override `Fresh delegation at work boundaries`, `Status is not reuse` or `Fresh independent judgment`. The first Oracle judgment of each gate MUST remain fresh; only a retry of the same gate MAY continue that Oracle as defined by `Fresh independent judgment`. Other harnesses' rendered lifecycle instructions remain unchanged except for that gate-retry continuation.

#### Scenario: Bounded continuation exception

- **GIVEN** a Codex root whose completed Explorer child mapped one area during the explore phase of the current objective
- **WHEN** the root needs another read-only Explorer question in that same phase
- **THEN** it MAY send it with `followup_task` to that child, while a new phase, a different mutable surface or a first Oracle gate judgment uses a newly spawned child

### Requirement: Fresh independent judgment

The first Oracle plan review and first final verification of a gate MUST use a fresh Oracle; a retry of the same gate MAY continue that Oracle when the harness supports native continuation, scoped to its findings ledger; otherwise a fresh Oracle receives the ledger.

#### Scenario: Fresh independent judgment

- **GIVEN** a harness without native continuation
- **WHEN** a gate is retried
- **THEN** a fresh Oracle receives the prior findings ledger

### Requirement: Status is not reuse

Native wait and status operations MUST remain scoped to collecting a nonterminal assignment and MUST NOT authorize reusing that session for a later work unit.

#### Scenario: US2 - Continue only the same bounded assignment 1

- **GIVEN** a specialist is still executing a bounded assignment
- **WHEN** the root supplies a correction or missing context for that same assignment
- **THEN** the root may continue the existing session

#### Scenario: US2 - Continue only the same bounded assignment 2

- **GIVEN** a specialist completed a bounded assignment
- **WHEN** the root requests clarification or completion of that unchanged assignment and no independent judgment is required
- **THEN** the root may resume it deliberately

#### Scenario: US2 - Continue only the same bounded assignment 3

- **GIVEN** the root is waiting for a running task
- **WHEN** it uses the harness status or wait surface
- **THEN** that operation is treated as collection of the existing assignment rather than permission to reuse the session for later work

### Requirement: Native lifecycle translation

Pi root guidance MUST use one direct subagent_run with explicit canonical agent and bounded task per fresh assignment; omitted mode MUST run in background for both subagent_run and subagent_continue, task mode MUST occur only when the invocation explicitly passes `mode: "task"`, and agent definitions, subagent configuration and previous attempts MUST NOT select the execution mode. Native status/result/cancel or supported live messaging MUST be used only for a known task ID. Queued delivery, nonterminal state and cancellation requests MUST NOT prove termination or acceptance. New objectives, phases, mutable surfaces and first independent judgments MUST receive fresh assignments; a same-gate Oracle retry MAY use subagent_continue on that Oracle scoped to its findings ledger. Thoth MUST NOT use subagent orchestration APIs or claim instruction-only policy is runtime enforcement. Terminal notifications drive collection without polling; children MUST remain scoped to the parent Pi lifetime. The adopted delegation runtime MUST support Pi `>=1.5.0` through the `1.6.0` development pin with its registry and model-only exposure semantics, restrict child registered tools to the selected permitted implementations, and distinguish queued, extension-handled, rejected, and model-consumed live input. Updating this runtime MUST preserve its responsibility for LLM subagent delegation; non-LLM background task execution remains external.

#### Scenario: Native lifecycle translation

- **GIVEN** an agent definition or configuration that previously requested task mode
- **WHEN** root calls subagent_run or subagent_continue without mode
- **THEN** the child runs in background, and only an explicit `mode: "task"` invocation blocks

### Requirement: Expose routable role contracts

Every root MUST present the complete specialist roster with equally salient positive and negative semantic triggers, MUST consider all four specialists during task shaping, and MUST distinguish role existence from an actual dispatch decision: uncertain local repository discovery and current, unfamiliar, version-sensitive or externally sourced facts select `explorer` with a read-only assignment, while stable facts already established locally do not; user-facing presentation and creative work in any medium selects `designer` with bounded ownership and designer-owned visual and creative verification; known bounded engineering of any size, including authoritative rules in UI code, selects `worker` with one independently checkable outcome and bounded mutable surface when delegation has a concrete benefit and is permitted by the user's ownership instruction, not a narrow-versus-complex writer tier; when source, scope and checks are known for a minimal authorized low-risk edit and no discovery or independent judgment is needed, root retains the bounded work, including commits of already reviewed changes; material architecture, security, persistent diagnosis, contradictory evidence or high-cost uncertainty that would change confidence or authorization selects a fresh read-only `oracle`. When the user requests direct work without delegation, root performs the authorized scope directly, preserves operator-selected model and effort, and reports any unavailable independent review without claiming independent PASS or archive. For a delegated assignment with one checkable outcome, exact known entrypoints and skill paths, focused checks and a return/stop condition, when native attention fires, an agreed milestone is missed, or two consecutive attempts make no evidential progress, root inspects and steers, narrows, or safely stops the assignment instead of waiting for a generous timeout, with native notifications/waits authoritative and no polling or custom scheduler. When relevant inputs are stable after implementation, the writer reuses fresh evidence, reruns only checks invalidated by changes, reconciles background commands, and preserves the substantive handoff across late notifications.

#### Scenario: Expose routable role contracts

- **GIVEN** a request needing a library's current API facts and the repository location that calls it
- **WHEN** the root shapes work
- **THEN** it selects `explorer` for both evidence questions and no `librarian` role is offered

### Requirement: Use the strongest truthful native role selector

The Pi adapter MUST require the public agent field with one exact canonical specialist name through subagent_run and MUST NOT use batch orchestration, implicit role inference, or a different harness's selector as evidence of native support. It MUST NOT invent async or fresh-context parameters from another runtime.

#### Scenario: Use the strongest truthful native role selector

- **GIVEN** a known specialist assignment
- **WHEN** Pi delegates
- **THEN** it uses the supported explicit agent selector and actual @thoth-agents/pi-subagents schema

### Requirement: Use Pi interactive questions truthfully

Pi root instructions MUST use ask_user_question for material user choices, follow its supported question schema, handle unavailable UI and partial/cancelled answers truthfully, and MUST NOT infer approval from cancellation or absent answers. Thoth-generated Pi child definitions MUST use explicit tool lists that omit the interactive question tool; operators whose selections use globs deny it through `disallowed_tools`. Children MUST route user-facing questions to the root: through `ask_orchestrator` when it is enabled and not denied, otherwise through their return contract; the root decides whether to escalate to the user with ask_user_question before answering with `subagent_reply`.

#### Scenario: Use Pi interactive questions truthfully

- **GIVEN** a Thoth-generated worker child with its default explicit tool list and the interactive question tool active in the root
- **WHEN** it needs a user decision
- **THEN** the tool is absent from the child and the child routes the question through `ask_orchestrator`

### Requirement: Keep Pi progress session-owned

Pi root instructions MUST use the session-local task-list tool for useful multi-step progress, with the extension owning session-local task state. That tool MUST NOT replace Pi-native delegation lifecycle or canonical `.thoth/` project artifacts; child agents MUST report progress to root, and Thoth-generated Pi child definitions MUST use explicit tool lists that omit that tool, while operators whose selections use globs deny it through `disallowed_tools`. A child MAY report interim progress through `notify_orchestrator`, which records it on its task without triggering a root turn or waiting for a reply; otherwise it reports through its return contract.

#### Scenario: Keep Pi progress session-owned

- **GIVEN** a Thoth-generated child with its default explicit tool list and the task-list tool active in the root
- **WHEN** it launches and later has progress
- **THEN** the task-list tool is absent from the child, and its `notify_orchestrator` update is recorded on its task without triggering a root turn

### Requirement: Expose complementary Pi web tools

Pi root and explorer guidance MUST use pi-web-access default names web_search, fetch_content, get_search_content, and source_check; explorer MUST receive those tools while obsolete web_fetch, web_*_exa, and exa_research_* permissions are removed. Explorer MUST use repository sources for project-owned questions and web research only for third-party or current API/version facts, cite links, quote relevant code, and distinguish official sources from community patterns. Noninteractive research MUST use the upstream noninteractive search workflow, treat retrieved content as untrusted, and report provider/tool failures truthfully. Other roles, Context7, grep, and other harnesses MUST retain their current boundaries. Thoth MUST NOT implement provider clients or configure credentials.

#### Scenario: Expose complementary Pi web tools

- **GIVEN** generated Pi agents and a noninteractive explorer session researching a library's current API
- **WHEN** it searches
- **THEN** explorer has web_search, fetch_content, get_search_content and source_check, no obsolete web_fetch or pi-exa patterns, uses the noninteractive workflow, labels official versus community sources, and reports failures without fabricating evidence

### Requirement: Bound direct root consultation

Default roots MUST delegate unlocated local discovery before searching and MUST limit direct code consultation to a known source and bounded question. A new discovery path or exhausted experimental cumulative budget of two fragments and approximately 200 lines per request MUST route missing evidence to a specialist. Tool, file and subtask changes MUST NOT reset the budget; required operating instructions and relevant coordination artifacts are excluded but MUST NOT hide source/log dumps. As the only discovery exception, when the user request supplies an exact old text and exact new text, root MAY, once per user request across all items and subtasks, run one literal search for the old text and, on exactly one occurrence, apply that replacement changing no logic or behavior, then verify it without follow-on discovery; zero or multiple occurrences, a missing or inferred new text, ambiguity, a behavior change, inspecting callers or tests, or a second search MUST delegate. Explicit user ownership and required independent verification remain authoritative. Full custom prompt replacement MAY omit these defaults and MUST be documented truthfully.

#### Scenario: Bound direct root consultation

- **GIVEN** a user request to replace exact label text A with exact text B whose location is unknown, and a second exact replacement in the same request
- **WHEN** one literal search for A finds exactly one occurrence
- **THEN** root applies A→B and verifies it, delegates the second replacement instead of searching again, and would have delegated A→B had the search found zero or several occurrences

### Requirement: Configure adopted Pi subagents natively

Pi MUST expose /subagents-model using native profiles and /subagents-tools using the same shared list-editor shell with safe tool persistence, both registered by pi-subagents; /subagents-tools MUST persist, in Global scope, only the definition `tools` field generically and, in Project scope, only the project tool overlay in `<cwd>/.pi/subagents.json`, and MAY receive reset defaults and managed-file ownership validation from a registered adapter, which thoth-agents provides for its managed specialist definitions; the former Thoth model/tools commands and fork-owned SDD workflow MUST be absent. The tools panel MUST list the root's registered tools (active and inactive) and the child-provided `ask_orchestrator` and `notify_orchestrator`, offer no dynamic `*` mode, reject `@active`, and preserve glob entries and unrecognized names unchanged on save. Tool selections MAY contain globs, where `*` is an ordinary glob; every glob expands against the root's registered tools, active and inactive, excluding the native `subagent_*` tools and the definition's `disallowed_tools`. Explicitly selected tools MUST reach the child even when inactive in the root, unless removed by configuration, the project overlay, `disallowed_tools` or native exclusions. Existing explicit configurations, defaults, reserved controls, save/cancel, stale/partial recovery and unrelated fields MUST remain protected. Synchronization MUST preserve operator tool selections including globs and an operator-set `disallowed_tools`, and child launch MUST resolve its current inventory; for every selection form, selected tools without a child implementation MUST be dropped and reported as a durable warning visible on the running task's widget card and on its status, result and completion, and launch MUST fail with a truthful missing-implementation diagnostic only when no selected tool remains. When thoth-agents and pi-subagents versions do not form a supported pair for /subagents-tools ownership, the user MUST receive a truthful diagnostic with upgrade guidance instead of silent command loss; a project definition shadowing a managed specialist MUST be diagnosed with a recommendation to use the project tool overlay.

#### Scenario: Configure adopted Pi subagents natively

- **GIVEN** exact names and globs including `*` and `agent_browser_*`, with root tools that are inactive or lack a child implementation, pi-subagents with or without the Thoth adapter, and a project overlay
- **WHEN** the panel saves in Global or Project scope, synchronization runs and a child launches
- **THEN** Global saves change only the definition `tools` field, Project saves change only the project overlay, exact names and globs persist unchanged, globs include root-inactive registered tools minus `subagent_*`, overlay removals and `disallowed_tools`, missing implementations are dropped and reported, the child fails only when nothing remains, and reset-to-defaults is offered only when the adapter supplies defaults

### Requirement: Run visible background Pi specialists

Omitted mode MUST run specialists in background while respecting explicit modes, and the runtime MUST display truthful live execution metrics in a tree above input. Tool uses, lifetime tokens, available child-context percentage, average output speed in tokens per second (total output tokens over total generation time) and active elapsed time MUST remain readable even with long task/model text, using compact or separate metric rows as needed and marking absent values without fabrication. Running status MUST use an animated braille indicator, or the static running glyph when the user's Pi animation intensity is `minimal` or `off`, and terminal statuses MUST use simple distinguishable completion, cancellation and failure glyphs. Animation MUST remain inactive when no child runs and MUST clean up on task termination or session teardown without blocking root input. The widget MUST NOT consume keyboard input unless the root editor holds focus, so overlays, Thoth panels, native dialogs and other custom UIs receive their keys.

#### Scenario: Run visible background Pi specialists

- **GIVEN** a child running or queued and later completing or stopping, and an overlay possibly open
- **WHEN** the UI renders, keys are pressed and the session tears down
- **THEN** metrics including average output speed and status symbols remain truthful, keys reach the focused overlay, dialog or custom UI, root stays interactive and no idle animation timer remains

### Requirement: Expose session-owned Pi subagent consumption

The adopted runtime MUST produce Atelier-compatible session references, usage metadata and annotated async cost events attributed to the owning root session, without fabricating unavailable prices or double counting continuations.

#### Scenario: Expose session-owned Pi subagent consumption

- **GIVEN** runs belonging to distinct root sessions
- **WHEN** Atelier reads referenced artifacts
- **THEN** it attributes only each session's own child usage and cost history

### Requirement: Keep discovery roles evidence-only

Explorer MUST return facts with evidence and, when non-empty, verification, risks and open questions only, MUST NOT recommend fixes, designs, defaults or next actions, and MUST escalate an open question it cannot settle as the question with its possible options and the facts for each option without choosing one. Oracle judgment and Worker/Designer implementation handoffs MUST keep their role boundaries and field sets, MAY omit empty optional fields in ordinary results, and every harness MUST render the same role-specific return contract.

#### Scenario: Keep discovery roles evidence-only

- **GIVEN** an Explorer assignment covering local and external evidence that ends with an open choice it cannot settle
- **WHEN** it returns in any harness
- **THEN** its return lists facts with sources and the open question with options and their facts, omits empty optional fields, contains no recommendation or next action, and root decides or asks Oracle

### Requirement: Own session-scoped Pi background shell jobs

The vendored `@thoth-agents/pi-background-tasks` package MUST run local shell jobs owned by their session and, on Windows, inside Job Objects assigned before the job runs, MUST keep a session's running jobs across that session's same-process reload, MUST on Windows stop every running job of the session, including in-flight watch commands, on any other session shutdown, subagent teardown or Pi process exit including a crash, MUST on Windows terminate and verify a job's Job Object when its leader or watch command exits on its own before recording it terminal and never signal processes outside it, MUST run command jobs in the shell the caller declares (`bash` by default, resolved like Pi's bash tool; `powershell` preferring PowerShell 7 and on Windows falling back to Windows PowerShell 5.1; or `none` for direct argv), MUST fail without launching when the declared shell is unavailable and never substitute another shell, MUST disclose the available shells in its tool descriptions and the shell used in each result, and MAY handle POSIX jobs on a best-effort process-group basis with documented limits.

#### Scenario: Own session-scoped Pi background shell jobs

- **GIVEN** a Windows host with Git Bash and Windows PowerShell 5.1 but no PowerShell 7
- **WHEN** the agent spawns a bash-syntax command with the default shell, then requests `shell:"powershell"`, then a host without bash receives a default-shell request
- **THEN** the first runs in Git Bash inside a Job Object and reports bash, the second runs in Windows PowerShell 5.1 and reports it, and the third fails before launch naming the missing bash and the available PowerShell

### Requirement: Reply in the user's language

Default root orchestrator instructions for every supported harness MUST direct user-facing replies, questions and options to use the language of the user's most recent real message and keep it until the user switches; human answers to question tools and explicit language requests count as real user messages, an explicit language request takes precedence over the latest message's language and persists until the human switches, and English tool results, notifications, reminders and injected context never switch the reply language.

#### Scenario: Reply in the user's language

- **GIVEN** a user writing in Spanish who answers a question tool in Spanish
- **WHEN** any harness renders the default root orchestrator instructions
- **THEN** they require Spanish user-facing replies, count the question answer as a real user message and forbid English tool or notification text from switching the language

### Requirement: Distinguish injected messages from user input

Default root orchestrator instructions MUST state that subagent completion notifications, automated tool output and injected context delivered in the user role are not user messages and MUST NOT set the reply language or count as user instructions, answers or choices, while a human's answer returned through a question tool is a real user message; Pi subagent completion content MUST identify itself as an automated system notification.

#### Scenario: Distinguish injected messages from user input

- **GIVEN** a Pi subagent completion delivered as a user-role message and a human answer returned through a question tool
- **WHEN** the root reads them
- **THEN** the completion is declared an automated system notification and is not a language signal, while the human answer counts as a real user message

### Requirement: Pi children query the root orchestrator

When enabled, every Pi child whose definition does not list it in `disallowed_tools` receives `ask_orchestrator` regardless of its tool selection form and may pose to its owning root a blocking question, continuing in the same live session with the root's `subagent_reply` answer; `ask_orchestrator` carries questions only. Independently, when `enable_notify_orchestrator` is enabled, every child whose definition does not deny it receives `notify_orchestrator`, a one-way message to its owning root that returns immediately and does not trigger a root turn. Pi agent definitions MAY declare `disallowed_tools`, exact tool names removed after `tools` resolution for every selection form including injected tools, while the native `subagent_*` exclusions always apply; denied names that are not installed are ignored and malformed values fail closed. Explicit exact-name `tools` lists are the default; globs, including `*`, are manual selections over all registered root tools, and `disallowed_tools` is edited manually in the definition file for injected tools and glob trimming. Pi agent definition frontmatter MUST parse as strict YAML; a definition that does not fails to load with a diagnostic and does not fall back to a lower-priority definition. Frontmatter is restricted to plain scalars, sequences and mappings; anchors, aliases, merge keys and explicit tags are errors. A definition's identity is its filename; a `name` that differs from it is an error. Selection-dependent wording elsewhere means this effective permitted selection. Thoth's generated specialist definitions use explicit tool lists, and only Oracle's declares `disallowed_tools`, denying `ask_orchestrator` to preserve independent judgment while keeping `notify_orchestrator`; children still never delegate.

#### Scenario: Pi children query the root orchestrator

- **GIVEN** `enable_ask_orchestrator` and `enable_notify_orchestrator` true and Thoth-generated worker and Oracle definitions
- **WHEN** both launch
- **THEN** both receive `notify_orchestrator`, only the worker receives `ask_orchestrator`, Oracle's definition is the only one declaring `disallowed_tools`, and the worker's question returns the root's `subagent_reply` answer to that same child tool call

### Requirement: Uniform Pi SDK compatibility floor

The root thoth-agents package and every Pi package under pi-packages MUST declare each Pi SDK peer dependency (`@earendil-works/*`) with the same minimum `>=1.5.0`, MUST develop and test against one shared Pi SDK development version (currently `1.6.0`), and MUST declare an `engines.node` floor of Node 22.19 (`>=22.19` or `>=22.19.0`); features that need a newer Pi API MUST detect it at runtime and degrade without failing on the minimum.

#### Scenario: Uniform Pi SDK compatibility floor

- **GIVEN** the repository manifests and root lockfile
- **WHEN** Pi SDK dependencies are inspected
- **THEN** every Pi peer range is `>=1.5.0`, every Pi development dependency resolves to the single shared version, and every manifest requires Node 22.19 or newer

### Requirement: Pi lean children discover a filtered skill catalog

Lean Pi children MUST keep the specialist prompt and lean isolation while receiving a metadata-only skill catalog from offline native discovery for the child cwd, including user, configured package and trusted project skills and excluding untrusted project skills; an optional per-specialist `skills` filter MAY narrow it and `lean_skills: false` MAY disable it; explicit skill paths in assignments remain valid, and a specialist that cannot load a protocol-required skill MUST return a blocker.

#### Scenario: Pi lean children discover a filtered skill catalog

- **GIVEN** a trusted project with a designer skill and a lean designer child without a filter
- **WHEN** the child starts
- **THEN** its effective prompt lists that skill's name, description and location without context files or root injection

### Requirement: Structured specialist results

Only Oracle results that gate SDD transitions (plan review and final verification) MUST end with exactly one fenced `thoth-result` JSON envelope conforming to the gate contract, and root MUST accept the result only from exactly one valid delivery verdict produced by the bundled validator for that result (or, when no verdict was delivered, from the bundled validator run explicitly) before recording plan-review OKAY or final-verification PASS, treat a missing or malformed envelope as no approval, allow at most one format-only repair, and still judge the content; other Thoth specialist results use compact fields judged by root, user-defined agent results keep their own free format, and neither is rejected for format nor counts as an approval.

#### Scenario: Structured specialist results

- **GIVEN** an Explorer answering a user question and an Oracle final verification whose delivery verdict reports an invalid envelope
- **WHEN** root evaluates both
- **THEN** the Explorer result is judged on content without validation and the Oracle result records no approval

### Requirement: Match progress concurrency to the native tool

Root instructions and the bundled SDD skill MUST let the Pi root mark every concurrently active unit or task in_progress in its session task list, and MUST tell OpenCode, Codex and Claude roots to keep one in_progress item in their native progress tool.

#### Scenario: Match progress concurrency to the native tool

- **GIVEN** a Pi root and an OpenCode, Codex or Claude root
- **WHEN** their root instructions and the bundled SDD skill are rendered
- **THEN** the Pi guidance permits several concurrent in_progress items and the other harnesses keep one

### Requirement: Pi subagent timeout attention and extension

The Pi subagent runtime MUST warn the owning root before a running child reaches its total execution deadline with progress context, MUST first hand off every blocking task-mode call of the same parent session to background when the warned child runs in task mode, MUST ask the child to checkpoint through `notify_orchestrator` only when that tool is in the child's verified selection, MUST let the root extend the deadline only through `subagent_extend` within a configurable hard total ceiling and extension count, and MUST include available partial progress context in the terminal result of a total timeout.

#### Scenario: Pi subagent timeout attention and extension

- **GIVEN** a running Pi child in task or background mode approaching its deadline
- **WHEN** the warning lead is reached
- **THEN** task-mode calls of that parent session return as background handoffs, a checkpoint request is sent only if the child has `notify_orchestrator`, the root receives one attention notification with progress context and may call `subagent_extend`, bounded by `max_total_timeout_ms` and `max_timeout_extensions`, otherwise the ceiling applies and the timeout result carries the latest checkpoint and preview

### Requirement: Deliver Codex orchestration through plugin hooks

The Codex plugin MUST deliver the ambient root prompt through a `SessionStart` hook and each specialist role prompt through a `SubagentStart` hook keyed by `agent_type`, using shell-independent commands, unlimited additional-context size and payload files generated from canonical prompts; the CLI MUST NOT write root instructions to `~/.codex/AGENTS.md` and MUST write only thin agent TOMLs carrying name, description, a pointer instruction, model/effort and sandbox.

#### Scenario: Deliver Codex orchestration through plugin hooks

- **GIVEN** a trusted thoth-agents Codex plugin and thin agent TOMLs
- **WHEN** a Codex session starts and spawns `thoth-agents-oracle`
- **THEN** the root receives the orchestrator prompt as developer context, the child receives the Oracle role prompt as developer context, and no thoth content exists in `~/.codex/AGENTS.md`

### Requirement: Delivery-time Oracle gate verdicts

Each harness integration MUST validate Oracle gate envelopes at native result delivery with the bundled validator and add exactly one compact `thoth-gate-verdict` line per delivered message (Pi background completion notifications, `subagent_result` and task-mode `subagent_run` results, OpenCode background `subagent` completion reports projected into the parent session request whose host metadata names the `oracle` agent in `completed` state, Claude Code `SubagentHandback` reports delivered to the root as `<agent-message>` prompts and completed foreground `Agent` results whose content carries the report, Codex multi-agent v1 `wait_agent` results) without altering the envelope, MUST for OpenCode background Oracle reports freeze each verdict at first validation and deliver the same bytes on every later request or reload for that report, MUST leave non-Oracle and non-gate results unchanged, and root MUST NOT re-emit an envelope to validate it when a verdict was delivered; where a delivery path exposes no native hook (Codex multi-agent v2 `FINAL_ANSWER` inter-agent messages, Claude Code background runs without hand-back), the integration MUST declare that capability gap and root MUST use the explicit validator fallback, which MUST print only the compact summary.

#### Scenario: Delivery-time Oracle gate verdicts

- **GIVEN** an OpenCode 2.3.0 root whose background `subagent` call to the Oracle completes with a valid plan-review envelope
- **WHEN** the completion report is projected into the next parent request and again after the plugin reloads
- **THEN** exactly one identical `thoth-gate-verdict` line reporting valid, plan-review and the verdict follows the unaltered envelope in both requests, and the stored transcript is unchanged

### Requirement: Native OpenCode v2 plugin integration

The OpenCode integration MUST be a `@opencode/plugin` v2 plugin that registers the five roles, tools, MCP servers, `/thoth-init` and owned skills through OpenCode domain APIs, delegates through the native `subagent` tool, enforces role delegation boundaries through OpenCode permissions, and MUST NOT rewrite the system prompt, tool list or prior messages per request, except that it MAY append a frozen Oracle gate verdict to a background Oracle completion report identically on every request from the first request that contains it.

#### Scenario: Native OpenCode v2 plugin integration

- **GIVEN** OpenCode 2.3.0 with thoth-agents installed
- **WHEN** a session starts and the orchestrator delegates
- **THEN** the five roles are listed with `orchestrator` as default and no `librarian`, delegation uses `subagent`, a non-orchestrator `subagent` call is denied, and successive requests keep a byte-stable system prompt and message prefix

### Requirement: Manage OpenCode subagent model profiles

The OpenCode plugin MUST expose `/subagents-model` from its `./tui` entry using native dialogs to manage named profiles (model and variant per canonical role including `orchestrator`) stored in `<opencode-config-dir>/thoth/profiles.json` and `<project>/.opencode/thoth/profiles.json`, with a read-only virtual `default`, draft-until-save editing, project-over-global shadowing, and effective selection session → project pin → global active → `default`. The effective profile MUST set role default models at plugin setup, MUST fill the `model` of native `subagent` calls that omit it, MUST NOT override an explicit `model`, and MUST switch the current session's orchestrator on activation; unavailable models MUST leave state unchanged with a warning.

#### Scenario: Manage OpenCode subagent model profiles

- **GIVEN** a global active profile assigning the worker a different model
- **WHEN** the orchestrator spawns the worker without a model argument
- **THEN** the child session runs on the profile's worker model

### Requirement: Manage OpenCode subagent tool permissions

The OpenCode plugin MUST expose `/subagents-tools` from its `./tui` entry using native dialogs to manage, for each of the four specialists, ordered overrides mapping an action name or OpenCode wildcard pattern to allow, ask or deny, stored in `<opencode-config-dir>/thoth/tools.json` and `<project>/.opencode/thoth/tools.json`. A role's effective overrides MUST be its global rules followed by its project rules, so project rules add to or restrict the global ones and an absent or empty project entry inherits the global rules. When a role has effective overrides they MUST be applied as `resource:"*"` permission rules after the role's shipped rules and before a final non-editable `subagent` deny; without overrides the registered permissions MUST equal the shipped ones exactly; saving MUST reload agents; the orchestrator MUST NOT be affected. A retired `librarian` entry MUST have its non-conflicting `allow` rules migrated once to the start of the same scope's explorer list and MUST then be removed from the file with a warning, and other roles' entries stay effective.

#### Scenario: Manage OpenCode subagent tool permissions

- **GIVEN** a global override denying `webfetch` and `mcp__private` for explorer and a project `tools.json` whose only entry is `librarian` allowing `mcp__codegraph*` and `mcp__*` and denying `bash`
- **WHEN** OpenCode initializes in that project
- **THEN** explorer is offered `mcp__codegraph*`, is still not offered `webfetch` or `mcp__private`, keeps `bash`, `mcp__*` is reported as blocked, the librarian entry is removed from the project file, and a warning lists the migrated allow, the blocked grant and the unmigrated deny

### Requirement: Split creative and engineering ownership

Every root MUST route by behavior ownership, not by symptom or file location: user-facing presentation and creative work in any medium (web, mobile, desktop, TUI/CLI presentation, games, 3D/Blender, audio), including gesture and interaction state, visual feedback, on-screen clamping, input/camera feel, visual style, motion, layouts/levels, characters, visual/audio assets, branding, interface copy and narrative, to `designer` as implementer; engineering of any size and authoritative rules even when colocated in UI code (business, domain and game rules, validation, allowed ranges, data, state, persistence, networking, build, mechanic scripts, calculations, AI) to `worker`, which MUST return presentation or design-judgment work to the root. Roots MUST split a unit with both at an agreed interface, MUST have Explorer locate an unknown cause before choosing Designer or Worker, MUST keep system rules and balance decisions in the user/root specification, and designer guidance MUST use whatever creative tools the harness or project provides and report a capability gap otherwise without naming specific tools.

#### Scenario: Split creative and engineering ownership

- **GIVEN** a timeline item that can be dragged outside its allowed hours, where the component clamps on screen and a domain rule defines the allowed range, plus a login that intermittently hangs on "validating session"
- **WHEN** the root shapes work
- **THEN** the on-screen clamp goes to `designer`, the allowed-range rule goes to `worker` with an agreed interface, and the login hang goes to Explorer first and to `worker` only after an engineering cause is located

### Requirement: Root-optimized handoffs and concise output style

Every root prompt MUST carry a shared output-style rule requiring answer-first, length-bounded replies without tool-call narration, and MUST state that brevity never reduces work depth, evidence, verification or required contract and gate fields. Every specialist prompt MUST direct ordinary results at the root model as terse labeled lines with evidence anchors and explicit uncertainty, MUST omit empty optional fields, and MUST treat size targets as soft with completeness taking priority. Oracle gate results MUST keep the validated envelope unchanged and MUST express each blocking finding as anchor, violated requirement, consequence and smallest repair.

#### Scenario: Root-optimized handoffs and concise output style

- **GIVEN** a root or specialist prompt rendered for any supported harness
- **WHEN** the prompt is inspected
- **THEN** the root contains the shared output-style rule, the specialist contains the root-reader handoff rule with optional-field markers, and the Oracle gate envelope contract is unchanged

### Requirement: Children finish before ending their turn

Every generated specialist (child) prompt on every harness MUST state that nothing wakes the child after its turn ends and that it must run checks in the foreground and finish all work before ending its turn; orchestrator prompts MUST NOT carry this rule.

#### Scenario: Children finish before ending their turn

- **GIVEN** generated Pi, OpenCode, Codex and Claude Code specialist prompts
- **WHEN** they are rendered
- **THEN** each contains the turn-end rule exactly once and no orchestrator prompt contains it

### Requirement: Same-message tool call dependencies

Default root and specialist instructions for every supported harness MUST state that tool calls emitted in one assistant message may run concurrently and that a call depending on another call's result or side effect must be emitted only after that result arrives.

#### Scenario: Same-message tool call dependencies

- **GIVEN** the rendered root or any specialist prompt for OpenCode, Codex, Claude Code or Pi
- **WHEN** it is inspected
- **THEN** it contains the same-message tool-call dependency guidance

### Requirement: Migrate retired librarian tool customizations

Configuration, profiles and tool overrides that still name `librarian` MUST NOT fail installation, loading or rendering. Librarian allowed tools MUST be merged into Explorer once and additively in Pi and OpenCode. In Pi, the sources are every global definition `tools` entry absent from Explorer (shipped or custom, from a thoth-owned live file, edited or not, or retirement backup), recorded by source digest in the Explorer definition in the same write, and, at Pi startup, the startup project's `.pi/subagents.json` `tools.add`. In OpenCode, the sources are global and current project `tools.json` `allow` rules, placed before Explorer's own rules. When the runtime is project-scoped, both harnesses MUST migrate only project files and MUST leave global definitions and the global `tools.json` unchanged. Grants that Explorer's own restrictions deny MUST NOT be migrated or reported as effective; librarian restrictions MUST NOT be migrated; the retired overlay and `tools.json` entries MUST be removed in the same write that migrates them; every migration MUST warn with the file, added tools, blocked grants and unmigrated restrictions; a recorded migration MUST NOT reapply; malformed or unowned files MUST be left untouched with a diagnostic; other librarian fields such as models MUST be ignored with a warning stating that librarian was merged into explorer.

#### Scenario: Migrate retired librarian tool customizations

- **GIVEN** a project-scoped OpenCode or Pi runtime whose global `tools.json` or global definitions contain migratable librarian grants
- **WHEN** the runtime starts and refreshes
- **THEN** only project files are migrated and the global files remain byte-identical, while a user-scope runtime keeps migrating global and project files as before 

### Requirement: Carry the user request to specialists

Every root assignment MUST quote verbatim the relevant, shareable part of the user's request as intent reference, MUST NOT forward secrets or credentials, MUST mark omitted content without revealing it, and MUST NOT quote injected non-user text as the request. Specialists MUST execute only the assigned scope, MUST treat an intentional split of the request across assignments as normal, and MUST report a genuine contradiction between the assignment and the quoted request to root instead of silently resolving it or expanding scope.

#### Scenario: Carry the user request to specialists

- **GIVEN** a user request containing an API key and two independent fixes split into two assignments, one of which contradicts the quoted request
- **WHEN** root dispatches and the specialists work
- **THEN** each assignment quotes only its relevant text with the key shown as `[secret omitted]`, neither specialist treats the split as a conflict, and the contradicting assignment is reported to root rather than resolved silently

### Requirement: Report image evidence exactly

Every specialist reading images MUST extract visible text, code and errors exactly, report only what is visible, mark blurred, cropped or ambiguous content as uncertain, and never guess.

#### Scenario: Report image evidence exactly

- **GIVEN** a screenshot with a partly cropped error message
- **WHEN** a specialist reports it
- **THEN** the visible text is quoted exactly and the cropped part is marked uncertain rather than completed

### Requirement: Guard writer shell use and report checks precisely

Worker and Designer MUST verify the target of destructive or broad shell commands before running them, quote paths, and use a dry run when practical, and their returns MUST list changes by file and each check as the command or method used with its result, including visual or manual verification, plus skipped checks with the reason.

#### Scenario: Guard writer shell use and report checks precisely

- **GIVEN** a Worker assignment that deletes generated files and runs focused tests
- **WHEN** it returns
- **THEN** it confirmed the deletion target before running it, and lists changed files, each test command with its result, and any skipped check with its reason

### Requirement: Apply general designer quality guidance

Designer guidance MUST include compact, medium-neutral quality criteria (preserve existing conventions, hierarchy and readability, consistent states, accessibility, responsive or resolution behavior where applicable, purposeful motion, concrete UX issues with evidence) that remain subordinate to project instructions, skills and existing design systems.

#### Scenario: Apply general designer quality guidance

- **GIVEN** a project whose AGENTS.md defines its own design system
- **WHEN** Designer implements a UI change
- **THEN** it follows the project's system and applies the general criteria only where the project is silent
