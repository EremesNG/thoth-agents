# Change: unify-explorer-specialist-prompts

**Classification**: substantial
**Scope**: cross-cutting
**Uncertainty**: medium
**Risk**: high

## Log

Verbatim request:

> Bien, ahora, aun tomando de referencia https://github.com/alvinunreal/oh-my-opencode-slim
> Hay algo de valor que nos pueda aportar para las propias instrucciones de los subagentes? considerando que fixer es nuestro worker y explorer de ellos en nuestro caso es el conjunto de explorer y librarian
> Habia pensado en también unificar explorer y librarian.

Research (Librarian, oh-my-opencode-slim `d78adce`): five specialists (Explorer, Oracle, Designer, Fixer, Observer). Their Librarian was merged into Explorer; issue #1580 states the local/external split "rarely changed the outcome". Explorer prompt distinguishes lanes by evidence ("quote relevant code and link official docs; distinguish official sources from community patterns"); tools split by config (Explorer alone gets context7/gh_grep). Shared child conventions: `<user_request>` authoritative with conflicts flagged; writers verify destructive/broad shell targets, quote paths, dry-run when practical; Fixer returns "changes by file and checks with commands, results and skips"; Observer: "OCR screenshot text/code/errors exactly", "Say what is visible; never guess"; Designer carries ~3k chars of design principles.

Exploration (Explorer): five specialists share `src/agents/prompt-sections.ts` child composition from `src/harness/core/agent-pack.ts` AGENT_ROLES. Explorer and Librarian already share the facts-only return contract (`prompt-sections.ts:364–370`). Differences: Pi web tools only on Librarian; OpenCode Librarian `webfetch`/`exa` (Oracle and Worker also have them); Claude Explorer `haiku/medium`, Librarian `sonnet/high`; OpenAI defaults identical (`gpt-6-luna/max`). Unification touches nine surface groups: canonical roster/routing/returns; config types/schemas/model defaults; agent factories; Pi specialist registry/writer/adapter and generated agents; Codex TOMLs; Claude model maps and plugin agents; OpenCode permissions/profiles/tool overrides; CLI TUI model rows and profile/tool RPC; routing cases/tests/evals; specs and docs. Specialist base renders 3,917–4,958 chars vs strict <5,317 cap (`prompt-rendering.test.ts:1022–1033`); packaged Pi Librarian body is 5,914 chars (adapter additions not capped).

Resolution (user, this session): include unification plus ideas 1–5; idea 5 only as general guidance subordinate to project instructions/skills. Claude explorer default `sonnet/medium`. Legacy `librarian` configuration is ignored with a clear warning naming explorer. Source order by question: repository for project-owned facts, web only for third-party or current API facts, distinguishing official from community sources.

Plan review round 1 (Oracle `subtask_thoth-oracle_1796247437382_d3aff1fa`): REJECT, valid verdict. Blocking: (1) constitution Principle 3 and undeclared spec clauses still prescribe Librarian/six roles/five specialists (multi-harness-agent-pack :13, :89–95, :495; cli-installation :75; external-required-skills :13, :41, :75, :91, :109; project-tooling :33); (2) no ownership-safe upgrade checks at the real seams (`src/cli/codex-plugin-install.ts:608–635`, `src/cli/codex-install.ts:758–775`, `src/cli/claude-code-install.ts:327–365`, `scripts/verify-pi-package.mjs:133–142`, `src/opencode/profiles/store.ts:85–94,164–172` where a mixed legacy profile falls back to an empty document); (3) S-4 limited child execution but not root disclosure of sensitive text. Nonblocking: clarify OpenCode Explorer webfetch/exa transfer and override precedence; S-7 should cover method/result for non-command checks. Measured: root OpenCode 14,345/14,385, Codex 15,599/15,617, Claude 14,993/15,011, Pi 17,356/17,361; largest specialist base 4,958/5,317.

Plan review round 2 (same Oracle): REJECT, valid verdict. R-3 repaired. Blocking regressions: (1) Pi upgrade scenario expected success despite an unowned conflict that preflight blocks (`src/cli/pi-resources.ts:152–179`), and the folded install statement made provider setup unconditional against the local-install exception; (2) `scripts/verify-pi-package.mjs` was outside every unit's write boundary; (3) S-10 ran after the roster edits and its check depended on archive. Root repaired the two deltas, assigned the verifier to A3, and moved S-10 before A1 with pre-archive checks.

User decisions after round 1: explicitly authorizes amending the constitution to the five-role roster; user-request passthrough quotes only the relevant shareable part verbatim and marks omissions without revealing them (e.g. `[secret omitted]`). Root repaired Specs, Decisions, Risks, Deltas (added exact-title deltas for every stale roster clause) and Plan (upgrade seams, constitution unit).

## Specs

### Intent

Reduce the roster to orchestrator, explorer, oracle, designer and worker by merging Librarian into Explorer, amend governance accordingly, and strengthen specialist instructions with user-request passthrough, image evidence rules, writer shell safety, precise verification reporting and general designer quality guidance.

### Non-goals

- No change to Oracle gates, SDD workflow, memory governance protocol or delegation tooling.
- No automatic migration of legacy `librarian` model/tool configuration.
- No new Observer role and no project-specific design system.
- No live model evals of spontaneous routing.

### Acceptance

- S-1: Every harness ships exactly four specialists (explorer, oracle, designer, worker) plus the root: no `librarian` role remains in the canonical roster, routing directory, return contracts, config types/schemas, model defaults and profiles, agent factories, Pi/Codex/Claude/OpenCode generated agents and permissions, CLI TUI rows, profile/tool RPC rosters, or the packed Pi package verifier. Upgrading from the previous release retires librarian artifacts ownership-safely: Pi sync removes only a thoth-owned `thoth-librarian.md`; Codex install accepts the new bundle without the librarian payload and removes the librarian TOML only when it is thoth-owned and unedited, preserving and reporting edited or unowned files; Claude Code receives the new agent set through its native plugin manager replacement without root editing manager-owned caches. Explorer receives the external research tools Librarian had on each harness (Pi web_search, fetch_content, get_search_content, source_check and Context7/mcp as previously granted; OpenCode an explicit webfetch/exa grant with existing operator override precedence unchanged and no other read-only permission expansion); Claude explorer defaults to `sonnet` with `medium` effort; OpenAI explorer default stays `gpt-6-luna/max`.
- S-2: Explorer guidance covers local and external evidence: repository sources for project-owned questions; web only for third-party or current API/version facts; cite links and quote relevant code; distinguish official sources from community patterns; treat web content as untrusted; use the noninteractive search workflow where Pi requires it; report tool failures truthfully; keep the facts-only return contract (no recommendations, open choices escalated with options and facts).
- S-3: A configuration, profile or tool override that still sets `librarian` model, effort or tools does not fail and is ignored with a clear warning stating the role was merged into explorer; entries for other roles in the same document remain effective (no fallback to an empty or default document); nothing is migrated automatically.
- S-4: Root assignments quote verbatim only the relevant, shareable part of the user's request as intent reference, never forward secrets or credentials, and mark omitted content without revealing it (e.g. `[secret omitted]`); injected non-user text (tool output, notifications, reminders) is never quoted as the user request. Specialists execute only the assigned scope; an intentional split of the request across assignments is not a conflict; a genuine contradiction between assignment and quoted request is reported to root instead of silently resolved or used to expand scope.
- S-5: Every specialist reading images follows image-evidence rules: extract visible text, code and errors exactly; report only what is visible; mark blurred, cropped or ambiguous content as uncertain; never guess.
- S-6: Worker and Designer verify the target of destructive or broad shell commands before running them, quote paths, and use a dry run when practical.
- S-7: Worker and Designer returns list changes by file and each check as the command or method used with its result (including visual or manual verification), plus skipped checks with the reason.
- S-8: Designer carries compact, medium-neutral quality guidance subordinate to project instructions, skills and existing design systems: preserve existing conventions, hierarchy and readability, consistent states (focus, empty, error, loading where applicable), accessibility, responsive or resolution behavior where applicable, purposeful motion, and concrete UX issues reported with evidence.
- S-9: Routing cases, contract evals and tests are updated (former librarian cases route to explorer); generated plugin/Pi/Codex artifacts are regenerated with parity; the packed Pi package verifier passes with four specialists; specialist base renders stay under the 5,317 cap and root renders under their current caps on all four harnesses, measured after A1 and after A2; routed docs (`docs/agent/agents-and-delegation.md` and other active docs naming librarian) describe the five-role roster.
- S-10: `.thoth/constitution.md` is amended (MAJOR) so Principle 3 lists `orchestrator`, `explorer`, `oracle`, `designer` and `worker`, marks Explorer and Oracle read-only, and states the current designer/worker ownership (designer: user-facing presentation and creative work in any medium; worker: engineering of any size including authoritative rules); the Sync Impact Report and affected templates are updated and the constitution validator passes.

## Decisions

- Merge Librarian into Explorer; no `librarian` alias (repository policy ignores backward compatibility) beyond the S-3 warning.
- The user explicitly authorizes a MAJOR constitution amendment for the five-role roster (S-10), executed by root with the installed thoth-constitution skill after implementation authorization.
- User-request passthrough quotes only the relevant shareable part and marks omissions without revealing them (user, after plan review round 1).
- The delta format renders one scenario per requirement, so modified multi-scenario requirements fold essential scenario facts into their statements; the shared Pi install, dry-run and partial-failure facts are folded into **Support exactly four harnesses**, and the duplicated install scenarios in other requirements are replaced by a scenario matching each requirement's own statement.
- Claude explorer default `sonnet/medium` (user).
- Legacy librarian configuration: ignore with warning, no migration (user).
- Source order by question type (user).
- Image-evidence rules are a shared specialist rule, not a new role.
- Designer quality guidance is general and explicitly subordinate to project AGENTS.md/CLAUDE.md, skills and design systems (user).
- `.thoth/specs/project-identity` is not modified: its "Canonical role names remain stable" scenario constrains identity renames, not roster changes; its GIVEN reflects the roster at that time.
- Final verification round 2 FAIL (same Oracle, valid verdict): retirement ignored the global `subagents/` discovery root and native startup dropped the backup warning; Worker repaired both (ed5e62d1).
- Final verification round 1 FAIL (Oracle `subtask_thoth-oracle_1796252256576_f90428d7`, valid verdict): an edited thoth-owned Pi `thoth-librarian.md` stayed invocable after sync; an unowned `thoth-librarian.md` was rejected only after public Sync/Install/Update could mutate state; **Distinguish capability gaps from generation failure** still required five specialist definitions without a delta. User decision: rename an edited retired Pi librarian in place to `thoth-librarian.md.bak` (no-clobber, contents preserved, warned) so Pi no longer discovers it; root added the missing delta; Worker repairs the Pi sync and the shared early ownership preflight.
- Specialist cap (<5,317) and root caps stay unchanged unless a measured overflow requires a user decision.
- During A2 the configured OpenCode specialist cap (`src/agents/index.test.ts:219`, <5,116) was exceeded (Oracle 5,382, Designer 5,304); the user chose to raise only that cap to <5,400 instead of compressing existing wording; the base cap stays <5,317.

## Risks

- R-1: Incomplete librarian removal or stale installed artifacts break registration, permissions, profiles or sync on some harness, or leave a dangling role users can still invoke (S-1, S-3).
- R-2: Granting Explorer web tools exposes the most frequently used role to untrusted web content and unnecessary browsing for local questions, weakening evidence quality (S-2).
- R-3: User-request passthrough could let specialists override root-assigned scope, forward secrets or unrelated text, or mistake injected non-user text for the request (S-4).
- R-5: Ownership-unsafe upgrades could delete edited or unowned Codex/Pi files, reject the new Codex bundle, bypass Claude's native plugin manager, or drop valid profile entries for other roles (S-1, S-3).
- R-6: Governance drift: the constitution or any canonical requirement keeps prescribing Librarian or a six-role roster after archive (S-10, S-1).
- R-4: New shared rules and the merged explorer text could exceed specialist or root size caps or drift between harness renders and generated artifacts (S-5, S-6, S-7, S-8, S-9).

## Deltas

- `RENAMED multi-harness-agent-pack FROM Preserve the six-role contract` **Preserve the five-role contract** — The native Pi package MUST derive one ambient orchestrator root and the four explorer, oracle, designer, and worker specialists from the canonical role contracts, MUST NOT create an orchestrator child definition, and MUST preserve role prompts, model/effort metadata where Pi supports them (including max through @thoth-agents/pi-subagents effort), memory envelopes, ownership, and return contracts. The retired quick/deep writer tier and the retired librarian role MUST NOT remain an active role or alias. Root lifecycle injection MUST provide exactly one current adaptive-root contract without duplicate APPEND_SYSTEM.md persistence. Five owned skills MUST resolve from the package manifest without copied global duplicates. Specialist synchronization MUST make exactly four attributable definitions discoverable for @thoth-agents/pi-subagents, MUST remove a previously thoth-owned librarian definition, and MUST preserve/report unowned canonical conflicts instead of overwriting them. No native child identity marker may be invented.
  - GIVEN a Pi install that previously synchronized a thoth-owned `thoth-librarian.md`; WHEN specialists are synchronized; THEN exactly the four explorer, oracle, designer and worker definitions are discoverable, the owned librarian definition is removed, and each child keeps its role and model/effort contract without root prompt injection.
- `MODIFIED multi-harness-agent-pack` **Distinguish capability gaps from generation failure** — Pi capability reporting MUST independently identify first-party package state as missing, conflicting, configured, loadable, observed-at-install, unobserved, or unavailable; MUST reserve observed-at-install for a real Pi subprocess whose final provider request contains exactly one current root marker for the receipt's exact source and manifest/extension digests; and MUST independently report packaged-skill discovery, specialist materialization, delegation, research, external credentials, provider setup, and unsupported security or lifecycle guarantees. Direct native-package activation with missing external dependencies MUST degrade truthfully without crashing or claiming complete installation. Delegation reporting MUST describe @thoth-agents/pi-subagents, lean resource requirements, project override limits and unproven forced-exit cleanup truthfully. Update MUST preserve specialist discovery and unrelated operator content while removing only attributable legacy root/skill copies, MUST retire an owned unedited `thoth-librarian.md`, MUST rename an edited thoth-owned one in place to a no-clobber `.md.bak` so Pi no longer discovers it, and MUST detect an unowned `thoth-librarian.md` in the shared early ownership preflight before any public Sync, Install or Update mutation. Status MUST report each layer independently without advancing or inferring the last-complete ledger. Incomplete/conflicting Sync or Update MUST return bounded repair/manual guidance without harness fallback. Native root injection, package skill discovery, four attributable specialist definitions and external/provider ownership MUST remain intact; non-Pi behavior MUST remain unchanged.
  - GIVEN a Pi home with an edited thoth-owned `thoth-librarian.md`, and another Pi home with an unowned `thoth-librarian.md` and pending MCP changes; WHEN Update runs on each; THEN the first completes with the edited file renamed to `thoth-librarian.md.bak` and four discoverable specialists, and the second is rejected by the early preflight with bounded guidance and zero public changes.
- `MODIFIED multi-harness-agent-pack` **Use OpenAI as the only OpenCode built-in profile** — Generated OpenCode model configuration MUST contain only the `openai` built-in profile for the five-role roster (orchestrator, explorer, oracle, designer, worker) in the global profiles file. It MUST NOT generate Kimi, Copilot, ZAI/GLM, or mixed-provider mappings, and MUST NOT write `preset` or `presets` keys.
  - GIVEN a fresh OpenCode install; WHEN thoth-agents writes model configuration; THEN the global profiles file contains the `openai` profile for the five roles and no `librarian` entry, and thoth-agents.json contains no `preset` or `presets` key.
- `MODIFIED multi-harness-agent-pack` **Expose routable role contracts** — Every root MUST present the complete specialist roster with equally salient positive and negative semantic triggers, MUST consider all four specialists during task shaping, and MUST distinguish role existence from an actual dispatch decision: uncertain local repository discovery and current, unfamiliar, version-sensitive or externally sourced facts select `explorer` with a read-only assignment, while stable facts already established locally do not; user-facing presentation and creative work in any medium selects `designer` with bounded ownership and designer-owned visual and creative verification; known bounded engineering of any size, including authoritative rules in UI code, selects `worker` with one independently checkable outcome and bounded mutable surface when delegation has a concrete benefit and is permitted by the user's ownership instruction, not a narrow-versus-complex writer tier; when source, scope and checks are known for a minimal authorized low-risk edit and no discovery or independent judgment is needed, root retains the bounded work, including commits of already reviewed changes; material architecture, security, persistent diagnosis, contradictory evidence or high-cost uncertainty that would change confidence or authorization selects a fresh read-only `oracle`. When the user requests direct work without delegation, root performs the authorized scope directly, preserves operator-selected model and effort, and reports any unavailable independent review without claiming independent PASS or archive. For a delegated assignment with one checkable outcome, exact known entrypoints and skill paths, focused checks and a return/stop condition, when native attention fires, an agreed milestone is missed, or two consecutive attempts make no evidential progress, root inspects and steers, narrows, or safely stops the assignment instead of waiting for a generous timeout, with native notifications/waits authoritative and no polling or custom scheduler. When relevant inputs are stable after implementation, the writer reuses fresh evidence, reruns only checks invalidated by changes, reconciles background commands, and preserves the substantive handoff across late notifications.
  - GIVEN a request needing a library's current API facts and the repository location that calls it; WHEN the root shapes work; THEN it selects `explorer` for both evidence questions and no `librarian` role is offered.
- `MODIFIED multi-harness-agent-pack` **Expose complementary Pi web tools** — Pi root and explorer guidance MUST use pi-web-access default names web_search, fetch_content, get_search_content, and source_check; explorer MUST receive those tools while obsolete web_fetch, web_*_exa, and exa_research_* permissions are removed. Explorer MUST use repository sources for project-owned questions and web research only for third-party or current API/version facts, cite links, quote relevant code, and distinguish official sources from community patterns. Noninteractive research MUST use the upstream noninteractive search workflow, treat retrieved content as untrusted, and report provider/tool failures truthfully. Other roles, Context7, grep, and other harnesses MUST retain their current boundaries. Thoth MUST NOT implement provider clients or configure credentials.
  - GIVEN generated Pi agents and a noninteractive explorer session researching a library's current API; WHEN it searches; THEN explorer has web_search, fetch_content, get_search_content and source_check, no obsolete web_fetch or pi-exa patterns, uses the noninteractive workflow, labels official versus community sources, and reports failures without fabricating evidence.
- `MODIFIED multi-harness-agent-pack` **Keep discovery roles evidence-only** — Explorer MUST return facts with evidence and, when non-empty, verification, risks and open questions only, MUST NOT recommend fixes, designs, defaults or next actions, and MUST escalate an open question it cannot settle as the question with its possible options and the facts for each option without choosing one. Oracle judgment and Worker/Designer implementation handoffs MUST keep their role boundaries and field sets, MAY omit empty optional fields in ordinary results, and every harness MUST render the same role-specific return contract.
  - GIVEN an Explorer assignment covering local and external evidence that ends with an open choice it cannot settle; WHEN it returns in any harness; THEN its return lists facts with sources and the open question with options and their facts, omits empty optional fields, contains no recommendation or next action, and root decides or asks Oracle.
- `MODIFIED multi-harness-agent-pack` **Native OpenCode v2 plugin integration** — The OpenCode integration MUST be a `@opencode/plugin` v2 plugin that registers the five roles, tools, MCP servers, `/thoth-init` and owned skills through OpenCode domain APIs, delegates through the native `subagent` tool, enforces role delegation boundaries through OpenCode permissions, and MUST NOT rewrite the system prompt, tool list or prior messages per request, except that it MAY append a frozen Oracle gate verdict to a background Oracle completion report identically on every request from the first request that contains it.
  - GIVEN OpenCode 2.3.0 with thoth-agents installed; WHEN a session starts and the orchestrator delegates; THEN the five roles are listed with `orchestrator` as default and no `librarian`, delegation uses `subagent`, a non-orchestrator `subagent` call is denied, and successive requests keep a byte-stable system prompt and message prefix.
- `ADDED multi-harness-agent-pack` **Ignore retired librarian configuration** — Configuration, profiles and tool overrides that still name `librarian` MUST NOT fail installation, loading or rendering; the entry MUST be ignored with a clear warning stating that librarian was merged into explorer, and MUST NOT be migrated automatically.
  - GIVEN an OpenCode profile and a Pi project overlay that set a `librarian` model and tools; WHEN thoth-agents loads them; THEN loading succeeds, a warning names the merge into explorer, and explorer keeps its own configured or default values.
- `ADDED multi-harness-agent-pack` **Carry the user request to specialists** — Every root assignment MUST quote verbatim the relevant, shareable part of the user's request as intent reference, MUST NOT forward secrets or credentials, MUST mark omitted content without revealing it, and MUST NOT quote injected non-user text as the request. Specialists MUST execute only the assigned scope, MUST treat an intentional split of the request across assignments as normal, and MUST report a genuine contradiction between the assignment and the quoted request to root instead of silently resolving it or expanding scope.
  - GIVEN a user request containing an API key and two independent fixes split into two assignments, one of which contradicts the quoted request; WHEN root dispatches and the specialists work; THEN each assignment quotes only its relevant text with the key shown as `[secret omitted]`, neither specialist treats the split as a conflict, and the contradicting assignment is reported to root rather than resolved silently.
- `ADDED multi-harness-agent-pack` **Report image evidence exactly** — Every specialist reading images MUST extract visible text, code and errors exactly, report only what is visible, mark blurred, cropped or ambiguous content as uncertain, and never guess.
  - GIVEN a screenshot with a partly cropped error message; WHEN a specialist reports it; THEN the visible text is quoted exactly and the cropped part is marked uncertain rather than completed.
- `ADDED multi-harness-agent-pack` **Guard writer shell use and report checks precisely** — Worker and Designer MUST verify the target of destructive or broad shell commands before running them, quote paths, and use a dry run when practical, and their returns MUST list changes by file and each check as the command or method used with its result, including visual or manual verification, plus skipped checks with the reason.
  - GIVEN a Worker assignment that deletes generated files and runs focused tests; WHEN it returns; THEN it confirmed the deletion target before running it, and lists changed files, each test command with its result, and any skipped check with its reason.
- `ADDED multi-harness-agent-pack` **Apply general designer quality guidance** — Designer guidance MUST include compact, medium-neutral quality criteria (preserve existing conventions, hierarchy and readability, consistent states, accessibility, responsive or resolution behavior where applicable, purposeful motion, concrete UX issues with evidence) that remain subordinate to project instructions, skills and existing design systems.
  - GIVEN a project whose AGENTS.md defines its own design system; WHEN Designer implements a UI change; THEN it follows the project's system and applies the general criteria only where the project is silent.
- `MODIFIED multi-harness-agent-pack` **Support exactly four harnesses** — The system MUST support OpenCode, Codex, Claude Code, and Pi; OpenCode MUST remain the default when no harness is selected, and unsupported harnesses MUST fail explicitly without fallback artifacts or dispatch. Pi installation MUST complete the native delegation and research packages, managed grep.app MCP configuration, root instructions, the four canonical specialist definitions, owned skills, required external skills, provider setup (published-package installs only; explicit local-package-root installs omit it and print separate local provider-install guidance) and ledger record in order; `--dry-run` MUST report every intended command and managed target without changing Pi package, file, skill, provider or ledger state; a failed mandatory step MUST report bounded partial-state diagnostics without recording complete installation. The Pi integration MUST NOT change existing OpenCode, Codex or Claude Code adapter, installation, delegation, provider or generated-package behavior, and active package, CI, skill and documentation surfaces MUST require Node.js `>=22.19`.
  - GIVEN Pi `0.86.1` or a compatible evidenced release, Node.js `>=22.19`, and an empty isolated Pi home; WHEN `thoth-agents install --agent=pi` is applied; THEN the native Pi delegation and research packages, managed grep.app MCP configuration, root instructions, four canonical specialist definitions (explorer, oracle, designer, worker), owned skills, required external skills, provider setup, and Pi ledger record are completed in order.
- `MODIFIED multi-harness-agent-pack` **Publish a native Pi package with runtime-autonomous assets** — The published thoth-agents npm artifact MUST identify as a Pi package, MUST declare exactly one compiled native extension and the five packaged thoth-owned workflow skills through supported Pi manifest fields, MUST ship the four canonical specialist resources, and MUST remain usable from its installed package root without invoking the thoth-agents CLI or network during ordinary Pi runtime. Exactly four attributable specialists MUST be discoverable globally for @thoth-agents/pi-subagents, and the packed-package verifier MUST expect exactly those four; unowned canonical conflicts MUST be preserved/reported. Root injection MUST remain singular without persistent duplicate APPEND_SYSTEM.md, and manifest skills MUST not acquire global copies. Installation MUST verify the exact first-party package before downstream work, preserve zero-mutation preview, block unowned replacement and all downstream work on first-party failure, and restore/verify receipt-bound prior source and path on failed replacement. Explicit normalized local-package-root installation MUST match executing identity/version, verify Pi canonical source and resolved path, complete downstream packages/skills/ledger, omit provider setup and print separate local provider-install guidance.
  - GIVEN a built package; WHEN Pi assets are verified with the packed-package verifier; THEN exactly four @thoth-agents/pi-subagents-compatible definitions (explorer, oracle, designer, worker) ship without copied external implementation and no librarian definition is present.
- `MODIFIED multi-harness-agent-pack` **Manage OpenCode subagent tool permissions** — The OpenCode plugin MUST expose `/subagents-tools` from its `./tui` entry using native dialogs to manage, for each of the four specialists, ordered overrides mapping an action name or OpenCode wildcard pattern to allow, ask or deny, stored in `<opencode-config-dir>/thoth/tools.json` and `<project>/.opencode/thoth/tools.json` where a project entry for a role replaces the global entry. When a role has effective overrides they MUST be applied as `resource:"*"` permission rules after the role's shipped rules and before a final non-editable `subagent` deny; without overrides the registered permissions MUST equal the shipped ones exactly; saving MUST reload agents; the orchestrator MUST NOT be affected. A retired `librarian` entry MUST be ignored with a warning while other roles' entries stay effective.
  - GIVEN a global override denying `webfetch` for explorer and a stale `librarian` entry in the same file; WHEN the orchestrator spawns explorer; THEN the explorer session is not offered `webfetch`, a warning names the librarian merge, and other roles keep their shipped or overridden access.
- `MODIFIED cli-installation` **Materialize the complete effective roster** — Before activation, the system MUST derive all five effective role configurations (orchestrator, explorer, oracle, designer, worker) from the active profile, root configuration, and canonical defaults using field-level precedence, apply the requested role changes, and preserve unrelated profiles and configuration keys; applying with no dirty role MUST still materialize and activate the same complete `agents` profile, and a stale `librarian` entry MUST NOT be materialized.
  - GIVEN no role is dirty, the TUI sends every displayed role, and the active profile still contains a `librarian` entry; WHEN the user selects Apply; THEN the same complete five-role `agents` profile is materialized and activated without a librarian entry.
- `MODIFIED external-required-skills` **Require the same four execution skills everywhere** — Pi installations MUST provide `simplify`, `tdd`, `progressive-context-router`, and `grill-me` from the same canonical repositories required by OpenCode, Codex, and Claude.
  - GIVEN an empty isolated Pi home; WHEN `thoth-agents install --agent=pi` is applied; THEN `simplify`, `tdd`, `progressive-context-router` and `grill-me` are installed from their canonical repositories together with the four canonical specialist definitions.
- `MODIFIED external-required-skills` **Install through the skills CLI** — For Pi, the installer MUST invoke the canonical `skills` CLI with the concrete `pi` selector, global scope, explicit skill name, noninteractive confirmation, and copied materialization into Pi's native global skill root; failure or a detected `PI_CODING_AGENT_DIR` destination mismatch MUST fail or return an explicit manual action rather than claim discovery.
  - GIVEN a Pi install whose `PI_CODING_AGENT_DIR` differs from the skills CLI destination; WHEN the external skills are installed; THEN the installer fails or returns an explicit manual action and does not claim the skills are discoverable.
- `MODIFIED external-required-skills` **Keep SDD runtime independent of the CLI** — Installation MAY invoke Pi, npm, the skills CLI, and provider setup, but after installation the native Pi package MUST supply its extension and thoth-owned SDD contracts without invoking the thoth-agents CLI, `npx skills add`, or a network fetch during an SDD phase.
  - GIVEN the native package is installed; WHEN Pi begins an agent turn and the package synchronizer runs; THEN exactly one adaptive-root contract is injected, the workflow skills resolve from the package manifest, and exactly four attributable specialist definitions are discoverable, all without invoking the thoth-agents CLI, `npx skills add` or the network.
- `MODIFIED external-required-skills` **Preserve harness-native discovery** — Pi MUST discover the five thoth-owned workflow skills directly from the installed `thoth-agents` package manifest and MUST discover exactly four package-owned specialist definitions (explorer, oracle, designer, worker) from Pi's global agent directory; setup MUST remove only provably attributable legacy copied skill duplicates and a thoth-owned retired librarian definition, MUST install the four external skills from their canonical repositories, and MUST remain independent of CLI/network access during SDD execution. The extension MUST inject exactly one adaptive-root contract without a duplicate `APPEND_SYSTEM.md` block; unowned canonical conflicts MUST be preserved and reported; a successful update MUST remove the attributable legacy root block and duplicate owned-skill copies while leaving unrelated operator content unchanged; diagnosis MUST report each layer independently without inferring the last-complete ledger and MUST return a bounded repair or manual action without falling through to another harness; the packed package MUST contain only thoth-owned extension, agent, prompt, skill and diagnostic assets referencing external runtimes by pinned source; and OpenCode, Codex and Claude Code flows MUST remain unchanged except for shared truthful documentation.
  - GIVEN a complete Pi setup from the prior release with a thoth-owned unedited `thoth-librarian.md` and no unowned canonical conflict; WHEN Update succeeds; THEN exactly four package-owned specialist definitions are discoverable, the owned librarian definition is removed, and unrelated operator content is unchanged (an unowned canonical conflict instead blocks synchronization without mutation and is reported).
- `MODIFIED project-tooling` **Pin or Document Corepack Package Manager Behavior** — Active package metadata, CI, release, bundled-skill compatibility declarations, generated guidance, and user documentation MUST require Node.js `>=22.19` consistently while preserving pnpm `11.2.2` as the authoritative package manager.
  - GIVEN active package, CI, release, skill and documentation surfaces; WHEN runtime requirements are evaluated; THEN they consistently require Node.js `>=22.19` and keep pnpm `11.2.2` authoritative.
- `MODIFIED model-catalog` **Apply role-specific specialist effort** — The built-in OpenAI defaults (for OpenCode, the built-in `openai` profile) MUST assign `explorer`, `designer` and `worker` `gpt-6-luna` with `max` effort and `oracle` `gpt-6.2-sol` with `xhigh` effort (provider-qualified where required), and the OpenCode managed orchestrator `gpt-6.2-sol` with `high` effort; other harness roots remain ambient. Claude Code keeps its own aliases with `explorer` on `sonnet` at `medium` effort. On update, a role whose installed model and effort equal the previous shipped default MUST advance to the new default, while valid operator overrides MUST remain effective, and every harness that supports effort metadata MUST render it without silently downgrading `max`.
  - GIVEN the built-in OpenAI profile, a Claude Code install, and an installed role still on the previous shipped default; WHEN the install is updated; THEN `worker` resolves to `gpt-6-luna` with `max`, `oracle` to `gpt-6.2-sol` with `xhigh`, Claude `explorer` to `sonnet` with `medium`, no `librarian` default exists, and customized roles keep their values.

## Plan

Approach: after implementation authorization, root first amends the constitution (S-10) so the roster edits run under aligned governance. Then, test first per unit. A1 removes Librarian at its sources and merges its external-research guidance and tools into Explorer, including legacy-config warnings and ownership-safe upgrade retirement at the named seams; removing the librarian routing text must reclaim root/specialist space before A2 adds rules. A2 adds the shared and writer/designer prompt rules. A3 regenerates integration artifacts, updates routing cases, evals, the packed Pi verifier (`scripts/verify-pi-package.mjs`) and routed docs, and confirms caps. Before archive, root verifies that no active canonical requirement outside the declared deltas still prescribes Librarian or a six-role roster; after archive it inspects the applied specs. One Worker writer per assignment; assignments are sequential on overlapping files; root commits each accepted assignment. Caps are not raised without a user decision.

- [x] S-1: Librarian removed and merged into Explorer across every harness surface
  - Outcome: four specialists everywhere; Explorer holds Librarian's tools; owned librarian artifacts cleaned up on install/sync; Claude explorer sonnet/medium
  - Known entrypoints: src/harness/core/agent-pack.ts; src/agents/prompt-sections.ts; src/agents/prompt-dialects.ts; src/config/constants.ts; src/config/schema.ts; src/agents/index.ts; src/harness/pi-specialists.ts; src/harness/writers/pi-agent.ts; src/harness/adapters/{pi,codex,claude-code}.ts; src/opencode/agents.ts; src/opencode/profiles/types.ts; src/opencode/profiles/store.ts:85–94,164–172; src/opencode/tool-overrides/types.ts; src/opencode/profile-rpc-handlers.ts; src/opencode/tool-rpc-handlers.ts; src/cli/operations/opencode.ts; src/cli/tui/operations.ts; src/cli/pi-resources.ts; src/cli/codex-install.ts:758–775; src/cli/codex-plugin-install.ts:608–635; src/cli/claude-code-install.ts:327–365; docs/agent/routing-cases.json and their tests
  - SKILLS: tdd C:\Users\EremesNG\.pi\agent\skills\tdd\SKILL.md; simplify C:\Users\EremesNG\.pi\agent\skills\simplify\SKILL.md
  - Inputs: accepted S-1..S-3 and Deltas; Explorer surface map in Log
  - Dependencies: S-10 completed and committed
  - Output: source and tests updated; failing-then-passing tests for roster of four, explorer tools per harness (OpenCode explicit webfetch/exa grant, override precedence unchanged), Claude explorer defaults, old-to-new Pi and Codex retirement removing only owned unedited librarian artifacts and preserving/reporting edited or unowned ones, Codex bundle accepted without librarian payload, Claude replacement through its native manager, Pi sync blocking without mutation on an unowned canonical conflict (packed Pi verifier deferred to A3)
  - Owner: thoth-worker
  - Writes: source and test files under src/ and docs/agent/routing-cases.json; no generated artifacts
  - Interface boundaries: public config schema (librarian key handled per S-3), harness agent registration, Pi sync ownership
  - Focused check and PASS evidence: pnpm vitest run src passes except deferred generated-byte parity tests; pnpm run typecheck passes
  - Return milestone: focused tests green with diff summary and remaining librarian references listed
  - Stop / reassessment: a surface cannot drop librarian without a public-contract decision not covered by Decisions
  - Commit: c5f2c1b0, 24f53244, ed5e62d1
- [x] S-2: Explorer local-and-external evidence guidance
  - Outcome: merged explorer contract with source-order, citation, official-versus-community, untrusted-content and facts-only rules on all harness renders
  - Known entrypoints: src/harness/core/agent-pack.ts (Explorer role); src/agents/prompt-sections.ts; src/harness/adapters/pi.ts; src/agents/prompt-rendering.test.ts
  - SKILLS: tdd C:\Users\EremesNG\.pi\agent\skills\tdd\SKILL.md
  - Inputs: accepted S-2
  - Dependencies: same assignment as S-1
  - Output: explorer guidance and assertions
  - Owner: thoth-worker
  - Writes: as listed
  - Interface boundaries: facts-only return contract unchanged
  - Focused check and PASS evidence: pnpm vitest run src/agents src/harness/core passes incl. specialist cap
  - Return milestone: with S-1
  - Stop / reassessment: specialist cap exceeded without removing policy
  - Commit: c5f2c1b0
- [x] S-3: Ignore retired librarian configuration with a warning
  - Outcome: configs, profiles and tool overrides naming librarian load with a warning and no migration
  - Known entrypoints: src/config/schema.ts; src/opencode/profiles/types.ts; src/opencode/tool-overrides/types.ts; Pi subagents project overlay handling in src/cli/pi-resources.ts
  - SKILLS: tdd C:\Users\EremesNG\.pi\agent\skills\tdd\SKILL.md
  - Inputs: accepted S-3
  - Dependencies: same assignment as S-1
  - Output: warning path and tests, including a mixed legacy profile/tool file whose other roles stay effective
  - Owner: thoth-worker
  - Writes: as listed and their tests
  - Interface boundaries: config loading must not fail on legacy keys
  - Focused check and PASS evidence: tests loading legacy librarian entries pass with warning asserted
  - Return milestone: with S-1
  - Stop / reassessment: a harness has no warning channel; report it
  - Commit: c5f2c1b0
- [x] S-4: User request carried verbatim to specialists
  - Outcome: root task-shaping quotes the relevant shareable user request verbatim with omissions marked and no injected text; shared child rule treats it as intent reference, accepts intentional splits and reports genuine contradictions; tests cover conflict, normal split, secret omission and injected text
  - Known entrypoints: src/harness/core/agent-pack.ts (root task-shaping); src/agents/prompt-sections.ts (child shared rules); tests
  - SKILLS: tdd C:\Users\EremesNG\.pi\agent\skills\tdd\SKILL.md; simplify C:\Users\EremesNG\.pi\agent\skills\simplify\SKILL.md
  - Inputs: accepted A1 commit; S-4
  - Dependencies: S-1..S-3 assignment accepted and committed
  - Output: root and child text plus assertions on four harnesses
  - Owner: thoth-worker
  - Writes: listed files and tests
  - Interface boundaries: assignment envelope fields
  - Focused check and PASS evidence: pnpm vitest run src/agents src/harness passes incl. caps
  - Return milestone: A2 complete
  - Stop / reassessment: root or specialist cap overflow
  - Commit: 467b6e55
- [x] S-5: Image evidence rules for specialists
  - Outcome: shared child rule on all specialists
  - Known entrypoints: src/agents/prompt-sections.ts; tests
  - SKILLS: tdd C:\Users\EremesNG\.pi\agent\skills\tdd\SKILL.md
  - Inputs: S-5
  - Dependencies: same assignment as S-4
  - Output: rule and assertions
  - Owner: thoth-worker
  - Writes: listed files and tests
  - Interface boundaries: none
  - Focused check and PASS evidence: as S-4
  - Return milestone: A2 complete
  - Stop / reassessment: cap overflow
  - Commit: 467b6e55
- [x] S-6: Writer shell safety
  - Outcome: worker and designer rule
  - Known entrypoints: src/agents/prompt-sections.ts (writer rules); src/harness/core/agent-pack.ts; tests
  - SKILLS: tdd C:\Users\EremesNG\.pi\agent\skills\tdd\SKILL.md
  - Inputs: S-6
  - Dependencies: same assignment as S-4
  - Output: rule and assertions
  - Owner: thoth-worker
  - Writes: listed files and tests
  - Interface boundaries: none
  - Focused check and PASS evidence: as S-4
  - Return milestone: A2 complete
  - Stop / reassessment: cap overflow
  - Commit: 467b6e55
- [x] S-7: Precise writer verification reporting
  - Outcome: writer return guidance lists changes by file, commands with results and skipped checks with reasons
  - Known entrypoints: src/harness/core/agent-pack.ts (WRITER_RETURN_FIELDS); src/agents/prompt-sections.ts; tests
  - SKILLS: tdd C:\Users\EremesNG\.pi\agent\skills\tdd\SKILL.md
  - Inputs: S-7
  - Dependencies: same assignment as S-4
  - Output: guidance and assertions
  - Owner: thoth-worker
  - Writes: listed files and tests
  - Interface boundaries: return field names unchanged unless tests require
  - Focused check and PASS evidence: as S-4
  - Return milestone: A2 complete
  - Stop / reassessment: cap overflow
  - Commit: 467b6e55
- [x] S-8: General designer quality guidance
  - Outcome: compact medium-neutral criteria subordinate to project instructions and skills
  - Known entrypoints: src/harness/core/agent-pack.ts (Designer role); src/agents/prompt-sections.ts; tests
  - SKILLS: tdd C:\Users\EremesNG\.pi\agent\skills\tdd\SKILL.md
  - Inputs: S-8
  - Dependencies: same assignment as S-4
  - Output: guidance and assertions
  - Owner: thoth-worker
  - Writes: listed files and tests
  - Interface boundaries: none
  - Focused check and PASS evidence: as S-4
  - Return milestone: A2 complete
  - Stop / reassessment: cap overflow
  - Commit: 467b6e55
- [x] S-9: Regenerated artifacts, evals, docs and caps
  - Outcome: generated artifacts in parity; evals and routing cases updated; routed docs describe five roles; caps pass
  - Known entrypoints: package.json integration:sync; src/harness/generate-integration-packages.ts; plugin/; pi/; scripts/verify-pi-package.mjs:133–142; evals/contracts.json; docs/agent/agents-and-delegation.md and other active docs naming librarian
  - SKILLS: tdd C:\Users\EremesNG\.pi\agent\skills\tdd\SKILL.md
  - Inputs: accepted A1 and A2 commits
  - Dependencies: S-4..S-8 assignment accepted and committed
  - Output: regenerated artifacts (removed librarian files), updated evals and docs
  - Owner: thoth-worker
  - Writes: generated outputs, scripts/verify-pi-package.mjs, evals/contracts.json, docs/
  - Interface boundaries: generated files only via integration:sync
  - Focused check and PASS evidence: second integration:sync yields no diff; pnpm vitest run src evals/contracts.test.ts passes; pnpm run check:ci, typecheck and build pass; packed Pi verifier (scripts/verify-pi-package.mjs on a fresh pack) passes with four specialists; per-harness root and specialist sizes reported
  - Return milestone: checks green with diff summary
  - Stop / reassessment: parity failure unrelated to this change
  - Commit: 69de6eb4
- [x] S-10: Constitution amended to the five-role roster
  - Outcome: MAJOR amendment of `.thoth/constitution.md` Principle 3 with refreshed Sync Impact Report and template propagation
  - Known entrypoints: .thoth/constitution.md; skills/thoth-constitution/templates/constitution.md; skills/thoth-constitution/scripts/validate.mjs
  - SKILLS: thoth-constitution C:\DEV\Proyectos\Webstorm\thoth-agents\skills\thoth-constitution\SKILL.md
  - Inputs: user's explicit amendment authorization; implementation authorization
  - Dependencies: implementation authorization only; runs before the S-1..S-3 assignment
  - Output: amended constitution (12.0.0) and template
  - Owner: root
  - Writes: .thoth/constitution.md; skills/thoth-constitution/templates/constitution.md if it names the roster
  - Interface boundaries: governance text only
  - Focused check and PASS evidence: constitution validator returns valid and the amended constitution names no librarian; before archive, a grep of .thoth/specs for librarian/six-role/five-specialist roster prescriptions matches only requirements covered by this record's Deltas; after archive, applied specs are inspected
  - Return milestone: validator valid
  - Stop / reassessment: validator rejects the amendment structure
  - Commit: c80bd82f

## Authorization

Accepted values: Plan review: `OKAY | SKIPPED`; Plan review selection:
`EXPLICIT_REVIEW | EXPLICIT_SKIP | DEFAULT_REVIEW_AFTER_3`; Implementation:
`AUTHORIZED`. Put notes on separate lines below the fields, never on field lines.

**Plan review**: OKAY
**Plan review selection**: EXPLICIT_REVIEW
Rounds 1–2 REJECT (repaired); round 3 OKAY, valid plan-review verdict, task subtask_thoth-oracle_1796247437382_d3aff1fa.
**Implementation**: AUTHORIZED
User chose Implement after plan OKAY (this session).

## Verification

Accepted values: Reviewer: `oracle`; Independent from implementer: `Yes`;
Verdict: `PASS`; Reviewed record SHA-256: 64 lowercase hex characters hashing
exact UTF-8 bytes before the case-sensitive `## Authorization` heading. Use
exactly one SHA field line; put notes on separate lines below the fields.

**Reviewer**: oracle
**Independent from implementer**: Yes
**Verdict**: PASS
**Reviewed record SHA-256**: 78a0c4e2661ed62cc18fa158e4199a657bdcf0cfa828a501717c059f94f83361
Oracle task subtask_thoth-oracle_1796252256576_f90428d7; rounds 1–2 FAIL (repaired by Worker: 24f53244, ed5e62d1; root added a delta), round 3 PASS; delivered verdict valid, recordDigest match. Envelope below is the Oracle's format-only re-emission (relative reviewedRecord); findings and verdict unchanged.

**Oracle envelope**:

```thoth-result
{
  "schemaVersion": 1,
  "role": "oracle",
  "status": "complete",
  "conclusion": "PASS: both round-2 findings are closed. Pi retires Librarian from both global discovery roots and reports each edited backup path at native startup. No blocking regression found in the repair diff.",
  "evidence": [
    {
      "id": "e1",
      "kind": "source-and-tests",
      "locator": "src/cli/pi-resources.ts:32–38,244–277,312–327; src/cli/pi-resources.test.ts:64–128; src/cli/pi-install.test.ts:3832–3867",
      "claim": "Retirement scans both global roots and matches the native loader’s filename normalization. Tests cover exact-byte, no-clobber backups excluded by the real loader and zero-mutation preflight rejection for unowned definitions.",
      "basis": "observed",
      "uncertainty": "No live Pi upgrade run."
    },
    {
      "id": "e2",
      "kind": "source-and-tests",
      "locator": "src/pi.ts:209–223; src/pi.test.ts:253–288",
      "claim": "Native startup forwards the shared backup diagnostic as a warning. The test asserts both backup paths are each reported once across repeated startup events.",
      "basis": "observed",
      "uncertainty": "Startup handler tested without a live Pi UI."
    },
    {
      "id": "e3",
      "kind": "check",
      "locator": "HEAD ed5e62d1; assigned record; root focused-check handoff",
      "claim": "The repair diff passed git diff --check, record verification returned valid with 22 deltas, and the independently calculated record-prefix digest matched. Root reported 2,956 source tests passing and a successful build without tracked generated drift.",
      "basis": "observed",
      "uncertainty": "Root’s test and build results were reused, not rerun."
    }
  ],
  "verification": [
    {
      "check": "R-1/R-5: alternate global discovery and ownership-safe retirement",
      "method": "Compare repair diff against native loader semantics and regression assertions",
      "outcome": "pass",
      "evidenceIds": ["e1", "e3"],
      "reason": "Both global roots are covered, backups are excluded from discovery, and unowned files block before mutation."
    },
    {
      "check": "R-5: native backup warning",
      "method": "Trace diagnostic emission through native startup notification and inspect the focused test",
      "outcome": "pass",
      "evidenceIds": ["e2", "e3"],
      "reason": "The startup handler warns once per backup path."
    }
  ],
  "risks": [],
  "openQuestions": [],
  "nextAction": "root → archive-stage validation",
  "review": {
    "kind": "final-verification",
    "verdict": "PASS",
    "reviewedRecord": ".thoth/changes/unify-explorer-specialist-prompts.md",
    "reviewedRecordSha256": "78a0c4e2661ed62cc18fa158e4199a657bdcf0cfa828a501717c059f94f83361"
  }
}
```

- S-1: PASS | pnpm vitest run src (2,956 passed at ed5e62d1) incl. roster, explorer tools, Pi/Codex/Claude retirement tests | commits c5f2c1b0, 24f53244, ed5e62d1; Oracle R-1/R-5 pass
- S-2: PASS | prompt-rendering explorer source-order assertions in pnpm vitest run src | commit c5f2c1b0; Oracle R-2 pass
- S-3: PASS | legacy librarian config/profile/tool-override warning tests in pnpm vitest run src | commit c5f2c1b0
- S-4: PASS | prompt-rendering tests for conflict, split, secret omission, injected text | commit 467b6e55; Oracle R-3 pass
- S-5: PASS | shared image-evidence rule assertions on four harnesses | commit 467b6e55
- S-6: PASS | writer shell-safety rule assertions | commit 467b6e55
- S-7: PASS | writer report rule assertions (command or method, results, skips) | commit 467b6e55
- S-8: PASS | designer quality guidance assertions | commit 467b6e55
- S-9: PASS | integration:sync twice (no diff); pnpm vitest run evals 201 passed; build; verify-pi-package.mjs fresh pack with four specialists; caps per A3 report | commit 69de6eb4; Oracle R-4 pass
- S-10: PASS | constitution validator valid 12.0.0; pre-archive spec grep: remaining roster prescriptions all covered by Deltas except justified project-identity | commit c80bd82f; Oracle R-6 pass
- Source: .thoth/specs/multi-harness-agent-pack/spec.md | sha256:cbdec15d0900c4c6f89a08c0cf427ccb6f2f3d03d3aa134bb0946d4c9cd35c0b
- Source: .thoth/specs/model-catalog/spec.md | sha256:7e039e60e0a23ac13490bb85744d90d7daaca723bb8a75d1272f4b2ce567d5e8
- Source: .thoth/specs/cli-installation/spec.md | sha256:98ab56182344ecfa968816b597b479c926e7b99c7be14d43ffe8fe39a888d33a
- Source: .thoth/specs/external-required-skills/spec.md | sha256:5d8df425eb7e17955d1e2bbec7a6683a17f38356a0bee90983df238fd81b43bb
- Source: .thoth/specs/project-tooling/spec.md | sha256:c8400995b5f706f8bbdd3ea60b20d3134a5221cd64fa9df96645952b2095c1ed

**Archive**: READY
