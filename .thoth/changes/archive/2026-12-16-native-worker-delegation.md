# Change: native-worker-delegation

**Classification**: substantial
**Scope**: cross-cutting
**Uncertainty**: medium
**Risk**: high

## Log

Ok, entonces también vas a investigar a profundidad https://github.com/Gentleman-Programming/gentle-shell que sería la parte de Pi y https://claude.dev/blog/unhobbling-agent-harnesses/

Quiero hacer varias cosas
- Alinearnos a las instalaciones nativas de cada harness, por ejemplo un plugin de Codex no soporta incluir subagentes ye stamos escribiendo archivos .toml, eso quiero quitarlo y hacer mas similar a como lo hace gentle-ai
- La delegación, analizar si debemos eliminar, fusionar o cambiar totalmente los subagentes que tenemos para los harnesses que si los soporta para alinearnos a lo que dice Anthropic o lo que tu ya encontraste en Gentle-AI C:\Users\EremesNG\AppData\Local\Temp\orca-paste-1797461938486-73712b0b-8f45-45f0-9373-e073416625ab.png

Estoy totalmente de acuerdo con tus recomendaciones, las acepto.
Solo hay algo que no logro entender bien, el funcionamiento del Agent, para empezar ese nombre no me gusta, yo le dejaría el nombre de Worker, loq ue no logro de entender son las frases que no significa dar permisod e escritura de todos los agentes, hoy Explorer no puede escribir, Designer y Worker si, si todo se va a un agente generalista, al ser generalista necesita el permiso de escribir o no podria hacer las tareas de escritura... eso no logro entenderlo, hablando de Pi.

Listo, entonces tamos de acuerdo, acepto tu recomendación.

Si adelante.

Sí, incluir la enmienda

- Plan review round 1 REJECT: corrected retained Designer routing, visual and shell protections and Pi specialist counts (S-2–S-5); replaced legacy grant transfer in both tool contracts (S-6/S-9). Review retry limited to these findings and repair regressions.
- Last answer explicitly includes the Principle 3 amendment in this plan, not its application yet. Screenshot: size alone does not justify a writer; parallel units need disjoint edits and a benefit over startup.
- Baseline e82050a7: agent-pack.ts:228–234 mandates external/vendor routing; Codex adapter:175–216,298–306 binds role hooks and sandbox to registered TOMLs; codex-install.ts:406–437 tracks overrides; gate-verdict.mjs:52–75 parses status keys, not reviewer identity. Existing SessionStart already supplies root. Gentle AI 7a6af06a and Gentle Shell e9b304e3 are references, not API contracts or performance evidence.

- S-8 clarification after S-1: «Porque tenemos esta pregunta, como lo hace gentle-ai con su verify? en todo caso, es una restricción el harness, se acepta invocar un agente aunque no se le pueda restringir los permisos, se hará mediante instrucciones en el mensaje». Codex CLI 0.177.4 (upstream 50c90d2e, core/src/agent/child_config.rs and multi_agents{,_v2}/spawn.rs) inherits parent permissions; fresh context is not a sandbox. Gentle AI 7a6af06a internal/assets/codex/orchestrator.md:203–205 uses an instructed odd-verify, not its separate external reviewer. Reclassified substantial: R-3 now includes behavioral-only write restrictions in Codex; other harness limits unchanged. Prior OKAY applied to original plan.

- Final review round 1 FAIL at 05b5a374. R-2/S-4/S-5: preserve inherited Oracle and Worker tools, YAML model mappings and effort aliases; test native before/after. R-4/S-9: compensate second-removal failure without clobbering edits and prove retry; require original trust hash, preserving and reporting key-only receipts. S-10 caution: fix npm description. Recheck these findings and repair regressions only.

## Specs

### Intent

Make direct work normal, keep independent gates and provide the same three responsibilities through each host's supported packaging rather than identical files.

### Non-goals

No replacement of SDD, memory provider, scheduler or Pi subagent engine; no new per-call Pi permission modes, model shopping, hard cost thresholds, changes to other projects' constitutions, paid runs without consent, version bumps of packages, release or marketplace publication.

### Acceptance

- S-1: Before changing policy, capture reproducible offline cases for quick local/web/vendor lookups, cohesive multi-file UI with logic, broad discovery, two disjoint features, conflicting writes and independent risk review. Compare old/new routing, duplicated reads, prompt size and check outcomes; record unavailable live time/cost/token data as unmeasured.
- S-2: Principle 3 becomes v14.0.0, retaining original ratification, permissions, human approvals, depth one, single writer and independent gates. Fresh initialization agrees; existing project governance and archived records are untouched.
- S-3: All four root prompts and workflow skills default to direct work including research, design and repair. No forced specialist by category, size, price or phase. Bound delegation by net benefit, explicit direction or required judgment. Keep one behavior with its tests/docs; concurrent writers require independent interfaces and disjoint edits. No ordinary double-check ritual.
- S-4: Canonical orchestrator (Root), Worker and Oracle only. Worker can discover, design, implement and test with relevant skills; Oracle remains independent, non-writing and never a fallback writer. Preserve bounded memory authorization, fresh first judgment, limited retries, native lifecycle and user-selected model/effort. No retired built-in dispatch or alias.
- S-5: Pi package exposes one ambient root plus Worker and Oracle in both scopes. Worker uses one configured allowlist across assignments including supported research and writing tools by default; preserve denials and child exclusions. Research-only is behavioral, not a sandbox. Keep generic custom agents, continuation, lean context, tools and model editors functional.
- S-6: Claude Code plugin supplies main orchestrator and two namespaced children via native discovery; OpenCode v2 registers the three roles through domain APIs. Neither needs extra global role files. Preserve native permissions, profiles, overrides and independent review delivery.
- S-7: With trusted supported hooks and native tools, the Codex plugin supplies root and bounded task/reviewer instructions without CLI bootstrap, role TOMLs, global AGENTS.md or mandatory config edits. No dependency on custom agent_type. Preserve explicit model/effort where supported; show unavailable capabilities rather than pretending parity.
- S-8: A Codex review requires a fresh, attributable, non-writing reviewer distinct from the author. Check assigned native identity, terminal delivery, validation and record binding. Reject impersonation, missing provenance, stale, duplicate, malformed or mismatched results. On Codex explicitly instruct the native reviewer in its assignment not to edit, run mutating commands, delegate or approve its own work. Inherited write capability alone does not block review; disclose the behavioral boundary. Reject known mutation, unconfirmed identity or a missing explicitly required technical control.
- S-9: Install/update/sync/status/doctor/uninstall and dry-run agree on the new roster and ownership. No fresh Codex role files or automatic global tuning/trust. Legacy cleanup only for provably owned unchanged content with preview, backup, rollback and idempotence. Preserve modified, unowned, ambiguous and custom content and report conflicts including retired role settings without unioning privileges.
- S-10: Generated bundles, docs, diagnostics and tests agree with clean and upgraded installs. Compare S-1 cases; simple work requires no child, an independent gate cannot be bypassed, and visual quality, checking, authorization and tool constraints remain covered. No claims of measured speedups from static checks.

## Decisions

- Root retains orchestration identity internally. Worker is the single generalist; Pi option A accepted. Use skills for visual expertise. Read-only requests requiring enforcement cannot be assigned to an unrestricted Worker. Keep user tool restrictions even when that prevents a task.
- Keep critical policy resident. Load specialized guidance on demand from existing native skills/resources, not a new loader unless proven necessary. Reuse a child only within an allowed same assignment; no shared reviewer context. No automatic model substitution or automatic mapping of retired preferences.
- Install Codex via official plugin manager. Keep assisted setup and explicit consent for optional integrations separate. Do not replace TOMLs with another unmanaged file. Keep the generic Pi extension independent of shipped Thoth roles.
- Sequence behavior changes before structural removal. Keep old installation readable for migration only. Do not use current host availability as evidence for other versions. Use native Codex delegation, not a separate exec process. No per-child permission guarantee is assumed or required by default. Preserve any stronger host restrictions. Stop before cutover if independent attribution or validation cannot be supported.

## Risks

- R-1: Policy and constitution divergence could drop human approvals, independent checks or role boundaries (S-2, S-3, S-4).
- R-2: Generalist permissions or migrated profiles could broaden access, silently change model/effort or expose parent-only context (S-4, S-5, S-6, S-9).
- R-3: Removing TOMLs could break trusted prompt delivery, leave an instructed Codex reviewer technically capable of writes or allow a writer to forge approval across Codex v1/v2 (S-7, S-8).
- R-4: CLI cleanup could remove personal files, trust hooks implicitly, corrupt scope or lose settings during failure or rerun (S-9).
- R-5: Generated/native packages may retain removed selectors or silently miss required skills, roles or gate hooks (S-5, S-6, S-7, S-10).

## Deltas

- `MODIFIED agent-delegation` **Root delegates when worthwhile** — Root MUST work directly by default, including web/vendor discovery, delegating for useful parallelism, context isolation, necessary capability, independent judgment or user direction; required gates and explicit limits prevail.
  - GIVEN one documentation lookup; WHEN root has access; THEN no child is required.
- `MODIFIED adaptive-sdd` **Decide classification and owner before the first edit** — Root MUST state classification, resume reason, scope, owner and checks before edits or dispatch, keeping small plans in-session and substantial plans in the sole record; read-only answers need no checkpoint.
  - GIVEN one cohesive visual change; WHEN planning; THEN root may own it regardless of size.
- `MODIFIED adaptive-sdd` **Repair final-verification failures under independent re-verification** — Root MUST log acceptance-linked final failures, keep repair with the owner when useful and require independent bounded re-verification, never treating plan review as final approval.
  - GIVEN a Worker-authored defect; WHEN repaired; THEN its author cannot approve it.
- `MODIFIED multi-harness-agent-pack` **Support exactly four harnesses** — Support MUST remain limited to OpenCode (default), Codex, Claude Code and Pi with native dispatch, skills and truthful capability diagnostics; unsupported targets fail before output.
  - GIVEN Pi; WHEN installed; THEN one ambient root and two shipped children are available.
- `RENAMED multi-harness-agent-pack FROM Preserve the five-role contract` **Use three functional roles** — Canonical responsibilities MUST be orchestrator, Worker and independent read-only Oracle; no built-in Explorer, Designer, librarian, tier aliases or Pi orchestrator child; preserve ownership, memory, effort and result contracts.
  - GIVEN a design task; WHEN delegated; THEN Worker receives relevant design skills.
- `MODIFIED multi-harness-agent-pack` **Publish a native Pi package with runtime-autonomous assets** — The Pi npm package MUST declare one compiled extension and six owned skills, ship Worker and Oracle to the effective scope and inject one ambient root without duplicate APPEND_SYSTEM.md or runtime CLI/network dependencies.
  - GIVEN a clean offline runtime; WHEN loaded; THEN both definitions and packaged skills resolve.
- `MODIFIED multi-harness-agent-pack` **Install the Codex plugin through its native manager** — Assisted Codex setup MUST inspect JSON state, register the official EremesNG/thoth-plugins source if absent, install or enable thoth-agents@thoth-plugins through native commands and verify before migration; fail closed on source mismatch, unreadable state or failure.
  - GIVEN dry-run; WHEN setup is planned; THEN neither manager nor user files change.
- `MODIFIED multi-harness-agent-pack` **Generate the shared plugin from canonical source** — The shared bundle MUST generate Claude agents and separate explicitly referenced manifest, MCP and hook resources from canonical sources with one owned skills tree, no cross-discovered hooks/hooks.json and no Codex role TOMLs in bundle or CLI output.
  - GIVEN a fresh build; WHEN inspected; THEN Claude discovers two specialists and Codex requires no role files.
- `MODIFIED multi-harness-agent-pack` **Distinguish capability gaps from generation failure** — Pi MUST distinguish missing, conflicting, configured, loadable, observed-at-install, unobserved and unavailable evidence, requiring a real subprocess observing expected source, skills, both effective definitions and runtime for observed success.
  - GIVEN an unowned shadow; WHEN probing; THEN preserve it and report the conflict.
- `MODIFIED multi-harness-agent-pack` **Use OpenAI as the only OpenCode built-in profile** — OpenCode MUST keep only openai built in with orchestrator, Worker and Oracle in the chosen scope, preserving user profiles and supported overrides.
  - GIVEN a user profile; WHEN updated; THEN it is not replaced by generated defaults.
- `MODIFIED multi-harness-agent-pack` **Expose routable role contracts** — Root MUST explain direct execution, useful bounded Worker assignments and fresh non-writing Oracle judgment; size, domain and SDD phase alone MUST NOT trigger delegation.
  - GIVEN mixed UI and logic; WHEN one feature is assigned; THEN one owner retains tests and docs.
- `MODIFIED multi-harness-agent-pack` **Expose complementary Pi web tools** — Pi Worker guidance MUST support web_search, fetch_content, get_search_content and source_check subject to configured tools, exclude obsolete web_fetch, web_*_exa and exa_research_* defaults and report missing providers.
  - GIVEN web tools disabled; WHEN research is requested; THEN no fabricated evidence.
- `RENAMED multi-harness-agent-pack FROM Keep discovery roles evidence-only` **Bound discovery assignments** — Discovery-only assignments MUST return bounded evidence, gaps and relevant uncertainties without editing; Worker tool access is not a read-only sandbox.
  - GIVEN a hard no-write boundary; WHEN no constrained execution is available; THEN report the gap rather than offering an unrestricted Worker.
- `MODIFIED multi-harness-agent-pack` **Deliver Codex orchestration through plugin hooks** — Codex MUST inject root via trusted shell-independent SessionStart on startup, resume, clear and compact; provide child instructions through native assignments and packaged resources without named SubagentStart matches, global AGENTS.md or role TOMLs; disclose unavailable delivery. Oracle assignments MUST prohibit mutations and further delegation in the message; inherited permissions do not bar review unless technical isolation is explicitly required. Never claim sandbox enforcement; reject observed writes and unverified provenance.
  - GIVEN a native generic child; WHEN delegated; THEN task scope and relevant skills travel without a custom selector.
- `MODIFIED multi-harness-agent-pack` **Native OpenCode v2 plugin integration** — OpenCode v2 MUST register orchestrator, Worker, Oracle, tools, MCP, /thoth-init and skills via domain APIs with native subagent dispatch and permission boundaries, without per-request prompt/tool/history rewriting except stable appended Oracle verdicts.
  - GIVEN a reloaded completed gate; WHEN delivered; THEN the original verdict remains stable.
- `MODIFIED cli-installation` **Materialize the complete effective roster** — Activation MUST resolve orchestrator, Worker and Oracle by field precedence from the selected profile, config and defaults, preserving operator choices and not merging retired privileges.
  - GIVEN a retired Designer override; WHEN upgrading; THEN it is preserved for manual resolution, not applied to Worker.
- `MODIFIED cli-installation` **Consent-gated Codex hook trust and capacity** — Codex MUST use native capacity by default and write hook trust only with explicit consent; no global config edits are required by basic plugin use and dry-run never mutates.
  - GIVEN no consent; WHEN installing; THEN trust and concurrency remain unchanged.
- `MODIFIED cli-installation` **Codex uninstall and doctor** — Doctor MUST inspect plugin, hook trust, Node, legacy state and capacity without mutation; uninstall MUST use native manager and remove or restore only verifiably owned unchanged settings and artifacts with recovery, preserving unrelated content.
  - GIVEN an edited legacy role; WHEN uninstall runs; THEN it is preserved and reported.
- `MODIFIED external-required-skills` **Preserve harness-native discovery** — Pi MUST discover six owned skills from the package, Worker and Oracle in the selected global or project agent scope, one injected root, and four required external skills from canonical sources in assisted setup; no runtime network/CLI, duplicate root or removal of uncertain legacy files.
  - GIVEN a project install; WHEN opened; THEN project specialists and package skills resolve without global writes.
- `MODIFIED model-catalog` **Apply role-specific specialist effort** — Built-in OpenAI defaults MUST retain Worker gpt-6-luna max and Oracle gpt-6.2-sol xhigh where supported, OpenCode root gpt-6.2-sol high, ambient roots elsewhere and native Claude aliases; advance only previous defaults, preserve operator overrides and never silently downgrade effort.
  - GIVEN an explicit effort; WHEN unsupported; THEN report the gap rather than silently substituting.

- `RENAMED multi-harness-agent-pack FROM Route implementation by decisive difficulty` **Keep cohesive implementation with one owner** — Root or Worker MUST own visual and logic work together unless sizeable independent behaviors have an agreed interface and disjoint edits. Locate unknown causes before repair, retain user/root authority over rules and balance, use available creative capabilities and report gaps without hardcoding tools.
  - GIVEN a timeline combining layout and domain limits; WHEN delegated; THEN Worker owns both with no forced design handoff.
- `MODIFIED multi-harness-agent-pack` **Guard writer shell use and report checks precisely** — Root and Worker MUST verify destructive or broad shell targets, quote paths, dry-run where practical and report changes by file, checks with command or method and outcome including visual/manual checks, and reasons for skipped checks.
  - GIVEN generated-file cleanup; WHEN Worker returns; THEN target confirmation, changed files, check outcomes and omissions are accounted for.
- `RENAMED multi-harness-agent-pack FROM Apply general designer quality guidance` **Apply visual quality guidance to Root and Worker** — Both MUST prioritize project instructions, skills and existing design systems over compact medium-neutral guidance covering hierarchy, readability, consistency of states, accessibility, responsive or resolution behavior, purposeful motion and evidence for UX findings.
  - GIVEN a project design system; WHEN Worker edits a screen; THEN project conventions win and general guidance fills gaps only.
- `MODIFIED external-required-skills` **Require the same four execution skills everywhere** — Assisted Pi installations MUST provide simplify, tdd, progressive-context-router and grill-me from the same canonical repositories required by OpenCode, Codex and Claude.
  - GIVEN an empty isolated home; WHEN applying Pi setup; THEN all four external skills and the two shipped specialists Worker and Oracle are available.
- `MODIFIED external-required-skills` **Keep SDD runtime independent of the CLI** — After setup the native Pi package MUST supply its extension and workflow contracts without invoking the Thoth CLI, npx skills add or network provisioning during SDD.
  - GIVEN an installed package; WHEN a turn starts offline; THEN one ambient root, manifest skills and two attributable specialists resolve without CLI provisioning.
- `MODIFIED multi-harness-agent-pack` **Manage OpenCode subagent tool permissions** — OpenCode ./tui MUST expose /subagents-tools through native dialogs for Worker and Oracle. Preserve ordered allow/ask/deny name and wildcard overrides from global thoth/tools.json then project .opencode/thoth/tools.json, with empty project rules inheriting global. Apply effective resource:* overrides after shipped rules before non-editable subagent denial, preserving Oracle write restrictions. Without overrides keep shipped permissions exactly. Reload after save without affecting Root. Retired entries MUST be preserved and reported, never merged.
  - GIVEN Worker denies webfetch globally and a project librarian wildcard grant; WHEN OpenCode loads or saves; THEN the denial remains, no grant transfers and the retired entry is preserved and reported.
- `RENAMED multi-harness-agent-pack FROM Migrate retired librarian tool customizations` **Preserve retired role settings without transferring permissions** — Pi and OpenCode MUST tolerate retired librarian, explorer and designer settings in definitions, backups, overlays, profiles and permission files. Preserve and report custom settings by file and scope for manual resolution, never replay or union grants, restrictions or models into active roles at setup, startup, reload or save. Leave malformed or unowned files untouched with diagnostics; project operations MUST NOT mutate global state. Only unchanged attributable shipped artifacts qualify for backed-up removal.
  - GIVEN retired custom grants in both scopes; WHEN project setup and refresh repeat; THEN global bytes stay unchanged, project preferences are preserved and reported, and Worker acquires no retired grants.

## Plan

Root owns the record, acceptance, integration and local commits. Order below; stop on an unmet dependency. Keep each contract change and its affected consumers buildable together; stage migration readers and native paths before switching defaults. Root keeps these coupled units to avoid multiple writers changing shared role schemas, generated assets and authority boundaries. Use current installed governance until an authorized amendment; no self-approval. Start each behavior with a failing test, then focused passing tests, review and local commit per verified unit.

- [x] S-1: Establish the offline routing baseline before changing defaults.
  - Owner: root
  - Writes: evals/ contract cases and associated tests only
  - Check: run relevant offline fixtures at baseline and capture observed outcomes here, distinguishing prompt assertions from live behavior.
- [x] S-8: Prove a TOML-free Codex review path before switching the installer.
  - Owner: root
  - Writes: plugin/thoth-hooks/gate-verdict.mjs canonical source or its generator, src/harness/adapters/codex.ts and focused hook tests
  - Check: simulate v1 wait status and v2 unchanged-result fallback, absent/untrusted hooks, identity mismatch, self-review and invalid digests. Test explicit no-write and no-delegation instructions, inherited write permissions allowed, hard isolation requests blocked when unsupported, known writes rejected, and native attribution independent of role claims. V1 uses assigned thread identity, v2 checks returned path and native final sender, never mailbox activity alone. Stop if identity cannot be verified.
- [x] S-2: Amend Principle 3 and the initialization template under explicit user direction.
  - Owner: root
  - Writes: .thoth/constitution.md, skills/thoth-constitution/templates/constitution.md and initialization tests
  - Check: preserve 2026-06-16 ratification, refresh amendment date and Sync Impact Report; node skills/thoth-constitution/scripts/validate.mjs --constitution .thoth/constitution.md --json and existing-governance preservation tests pass.
- [x] S-3: Replace category mandates with direct-first policy while retaining gate and consent requirements.
  - Owner: root
  - Writes: src/harness/core/agent-pack.ts, src/agents/prompt-{sections,dialects}.ts, skills/thoth-sdd/ and prompt tests
  - Check: rendered roots and skills agree for all S-1 cases including no-delegation, failed tools and mandatory independent review.
- [x] S-9: Prepare ownership-aware retired-role migration and preference readers before roster cutover.
  - Owner: root
  - Writes: src/cli/codex-install.ts, src/cli/operations/, src/config/, src/cli/pi-resources.ts, src/opencode/context.ts and migration tests
  - Check: temporary homes cover valid fingerprints, edited, unknown, collisions, symlinks, custom agents, ambiguous overrides, prior capacity values, interrupted replacement and repeat no-op. Exercise existing Librarian migration readers, startup, refresh, tool editor save and backups; no automatic recovery by widening permissions.
- [x] S-4: Consolidate shared contracts and typed consumers, preserving generalist skills, model controls and gate-only approvals.
  - Owner: root
  - Writes: src/agents/, src/config/, src/harness/core/, affected adapter and CLI roster consumers and colocated tests
  - Check: typecheck and role/config/return matrix; exactly three active responsibilities, no deprecated dispatch; ordinary Worker output cannot authorize a gate.
- [x] S-5: Deliver Pi Worker and Oracle using the existing package and static tool controls.
  - Owner: root
  - Writes: src/harness/adapters/pi.ts, Pi resource generation, src/cli/ Pi setup and affected pi-packages/pi-subagents/ tests and role-specific consumers
  - Check: global/project and lean-child fixtures, tool registry and managed overlays, web and design skills, custom profiles, denied tools, no child delegation, no widened Oracle tools.
- [x] S-6: Regenerate Claude plugin roles including the main orchestrator.
  - Owner: root
  - Writes: src/harness/adapters/claude-code.ts, shared generator Claude surfaces and tests
  - Check: native plugin discovery, namespacing, main-thread tools and review hand-back tests pass without global definitions.
- [x] S-6: Align OpenCode v2 registrations and profile/tool controls.
  - Owner: root
  - Writes: src/opencode/, src/tui/ role consumers, evals/opencode/ and associated tests
  - Check: offline host registration, scoped profile precedence, no nested delegation and stable verdict replay pass.
- [x] S-7: Deliver task instructions through Codex plugin resources and native delegation after S-8 proof.
  - Owner: root
  - Writes: src/harness/adapters/codex.ts, src/harness/generate-integration-packages.ts, Codex prompt dialect, plugin resources and tests
  - Check: clean plugin-only home without named agents; startup/resume/clear/compact, unavailable hooks, constrained tools, task handoff, model override handling and review success/failure. No cross-harness hook discovery.
- [x] S-9: Activate assisted install and upgrade behavior without a global role writer.
  - Owner: root
  - Writes: src/cli/ installation, sync, update, status, doctor, uninstall, TUI and tests
  - Check: lifecycle matrix from clean and legacy homes, native manager failure, no trust without opt-in, dry-run byte equality, safe rollback and second-run idempotence. Do not touch real user configuration.
- [x] S-10: Reconcile generated outputs and documentation, rerun baseline and release-input checks.
  - Owner: root
  - Writes: generated plugin/ and package assets through canonical build, README.md, AGENTS.md, docs/agent/, affected operator docs and evals/
  - Check: compare S-1 results including design/logic cases, run touched package typechecks, focused Vitest, pnpm run check:ci, pnpm run typecheck, pnpm run build and triggered packaging tests per docs/agent/testing.md. Inspect clean regeneration and scope, close Sync Impact Report and revalidate constitution. No performance claims without corresponding runs.

## Authorization

**Plan review**: OKAY
**Implementation**: AUTHORIZED

The fresh independent review approved the amended S-8/R-3 under the user's conditional authorization.

## Verification

**Oracle envelope**:

```thoth-result
{
  "schemaVersion": 1,
  "role": "oracle",
  "status": "complete",
  "conclusion": "PASS. The frozen repair diff resolves all three prior blockers and the npm description caution. No blocking repair regressions were found.",
  "evidence": [
    {
      "id": "E1",
      "kind": "record",
      "locator": ".thoth/changes/native-worker-delegation.md",
      "claim": "Verified clean HEAD ecdfceb5bc5c90184d4028177aaf25d6b8b52218, warning-free verify validation, and matching record prefix hashes using the bundled helper and raw bytes.",
      "basis": "observed",
      "uncertainty": ""
    },
    {
      "id": "E2",
      "kind": "offline-probe",
      "locator": "src/cli/pi-resources.ts:262-373; pi-packages/pi-subagents/src/config.ts:672-676,809-822",
      "claim": "Both native definitions retained inherited read-only tools, bash denial, provider/id mappings and high effort across synchronization. The model editor recovered the same selections and repeat synchronization made no changes.",
      "basis": "observed",
      "uncertainty": "In-memory filesystem; no live model invocation."
    },
    {
      "id": "E3",
      "kind": "fault-injection",
      "locator": "src/cli/pi-resources.ts:163-221,675-680",
      "claim": "Injected EBUSY at the second removal. Original bytes were restored, new retirement backups removed, retry succeeded and the next synchronization was unchanged. Competing operator replacements were preserved and diagnosed.",
      "basis": "observed",
      "uncertainty": "Simulated filesystem failures rather than physical file locks."
    },
    {
      "id": "E4",
      "kind": "offline-probe",
      "locator": "src/cli/codex-install.ts:455-479; src/cli/codex-lifecycle.test.ts:742-766",
      "claim": "A changed personal SessionStart declaration retained its slot but changed its hash. Key-only and superseded receipts proposed no edits and reported unverifiable trust; an exact matching receipt permitted removal.",
      "basis": "observed",
      "uncertainty": "Local change planning only; no native manager execution."
    },
    {
      "id": "E6",
      "kind": "diff",
      "locator": "package.json:4",
      "claim": "The npm description now identifies direct execution, Worker and independent Oracle review without advertising five roles.",
      "basis": "observed",
      "uncertainty": ""
    }
  ],
  "verification": [
    {
      "check": "Frozen repair scope and record binding",
      "method": "Inspect 05b5a374..ecdfceb5, Git status and diff checks; run verify validator and independently calculate prefix digest.",
      "outcome": "pass",
      "evidenceIds": ["E1"],
      "reason": "Frozen inputs matched; validator returned no errors or warnings."
    },
    {
      "check": "R-2 / S-4 / S-5 Pi permission and preference preservation",
      "method": "Inspect repair and regression tests; exercise native loader and model editor before and after in-memory synchronization.",
      "outcome": "pass",
      "evidenceIds": ["E2"],
      "reason": "Prior permission widening and preference loss were not reproduced."
    },
    {
      "check": "R-4 / S-9 Pi retirement compensation and retry",
      "method": "Inject second-removal failure with and without competing edits; compare original and backup bytes and repeat synchronization.",
      "outcome": "pass",
      "evidenceIds": ["E3"],
      "reason": "Rollback, operator edit protection and idempotent retry behaved as required."
    },
    {
      "check": "R-4 / S-9 Codex trust ownership",
      "method": "Compare key-only, superseded and matching ownership receipts against a changed personal hook declaration.",
      "outcome": "pass",
      "evidenceIds": ["E4"],
      "reason": "Removal requires original hash evidence and matching current trust."
    },
    {
      "check": "S-10 npm metadata caution",
      "method": "Inspect package description diff.",
      "outcome": "pass",
      "evidenceIds": ["E6"],
      "reason": "Stale role count removed."
    }
  ],
  "risks": [],
  "openQuestions": [],
  "nextAction": "Root: validate the bound verdict and complete archive bookkeeping.",
  "review": {
    "kind": "final-verification",
    "verdict": "PASS",
    "reviewedRecord": ".thoth/changes/native-worker-delegation.md",
    "reviewedRecordSha256": "08fff31e300387c20f974aff25de1aa30fd05bcc0d331b7292fa5ef09411b79e"
  }
}
```

- S-1: PASS | pnpm exec vitest run evals/contracts.test.ts | 77 passed. Eight routing cases × five renderings: local direct, web/vendor mandatory Explorer, cohesive mixed ownership, isolation, parallel independence, single writer, fresh Oracle. JS string lengths: OpenCode 8908, Codex 9532, Codex hook 9455, Claude 8942, Pi 9598. Static evidence only; actual duplicate reads, calls, cost, time and tokens unmeasured.
- S-8: PASS | offline review contract, actual hook and unchanged-result validator fixtures, prompt rendering, bundled skills and baseline | 411 passed. Status keys preserved, structural validation does not identify authors. Native identity and no-mutation checks are Root obligations, not programmatic enforcement. No live delegation: S-7 must still check native v1 mapping and v2 sender availability or block ambiguous deliveries.
- S-2: PASS | constitution validator 14.0.0; bundled-skills.test.ts | 23 passed including initial role policy and byte-preserving reinit. Existing project ratification retained.
- S-3: PASS | root reran contracts, prompt rendering, routing, SDD protocol and bundled skills | 421 passed, diff check clean. Direct web/vendor work and cohesive ownership across roots. Intermediate lengths 8703/9343/9266/8737/9393 in baseline order. Broader offline eval attempts timed out (120s/45s), focused Pi grader cases passed; revisit S-10. No live performance claims.
- S-9: PASS | preparation: root reran six Codex install, Pi resources/scope, OpenCode store and CLI scope suites | 299 passed; worker reports 1066 tests, typecheck and check:ci passed. Retired grants not replayed; extend retirement to Explorer/Designer at cutover. Full lifecycle covered separately below.
- S-4: PASS | root: nine suites covering contracts, routing, prompts, skills, SDD and configuration | 480 tests passed. Worker reported typecheck and 13 integration checks passed. Generated roster reduced to two specialists; host-specific migrations and tests remain below.
- S-5: PASS | root reran Pi resources, installation, adapter, runtime and project scope | 412 passed; Worker reports 599 package tests, typecheck, check:ci and rendered byte parity passed. Existing explicit allowlists retained; customized retired definitions may remain discoverable with warnings. S-10 must update scripts/verify-pi-package.mjs.
- S-6: PASS | Claude Code: root reran adapter, CLI operations, generation and gate hook tests | 83 passed. Isolated Claude Code 2.1.348 validator reported three agents, two hooks and six skills. No live activation test; S-10 document deprecated settings.json agent and explicit --agent thoth-agents:orchestrator fallback. Shell/MCP restrictions remain behavioral.
- S-6: PASS | OpenCode: root reran isolated permissions, agents, override store and adapter | 67 passed. Worker reported 12/12 mock-provider E2E on isolated OpenCode 2.4.4 including Worker dispatch and Oracle verdicts, 467 focused checks and typecheck passed. Locked actions override user grants, not arbitrary shell/MCP isolation.
- S-7: PASS | root reran Codex adapter, gates, generation, prompts and contracts | 401 passed. Plugin-only path without agent TOMLs or named SubagentStart; fresh native attribution required by instructions, not tested live. S-9 must replace obsolete CLI role artifact consumer and trust expectations before installation is usable.
- S-9: PASS | root reran ten CLI Codex and local setup suites | 180 passed after replacing stale local-dev expectations (2 red). Worker reported 358 focused tests and typecheck; broader CLI single timeout passed separately. Local rollback does not reverse third-party manager/provider operations. Preserve unverifiable legacy AGENTS.md and warn; no forced replacements.
- S-10: PASS | pnpm run build, verify:pi-package, test:pi-extensions (20), typecheck, check:ci, integration:verify, contracts, routing, bundled skills and provider boundary | Pi observed one start, six skills and exactly thoth-worker and thoth-oracle, no orchestrator child. Offline evals 515 and packaging 125 passed in focused batches; prior timeouts resolved by allowing slow Windows SDK traces to finish. Final JS lengths in S-1 order: 8445/9424/9347/8529/9157, all smaller. Web/vendor checks now direct by default. No paid trials or full CI matrix; no claims about actual model routing, duplicated reads, speed or cost.
- Source: .thoth/specs/agent-delegation/spec.md | sha256:6792081c230a680e8ad49be0f28818f4c3eafce4c498839221dfba10451249b0
- Source: .thoth/specs/adaptive-sdd/spec.md | sha256:750616305c6040a018630803e2735a691391b149e1b3bf3bce4b5566c1c219e1
- Source: .thoth/specs/multi-harness-agent-pack/spec.md | sha256:8345b666f3b28ad9f140bd8582ced7112db248674ff21d12062fe2e844423400
- Source: .thoth/specs/cli-installation/spec.md | sha256:58d2d236f042450940f5a35fd46ab08f8f89795612d70a061415e9bade5fadf4
- Source: .thoth/specs/external-required-skills/spec.md | sha256:dead31d01a20c6a90c9b45637f509886e10e76c4d057fa41fc3ae4671563d4b3
- Source: .thoth/specs/model-catalog/spec.md | sha256:1c4a7c182f3a908817ff46051f297515161476736dbdcebf29c3029f1155770b

- S-4, S-5, S-9, S-10: PASS | repair checks | Native Pi loader regression tests cover inherited tools, model mappings and effort aliases. Failure injection covers second removal, competing edits and retry. Key-only Codex trust test reproduced deletion then preserved operator hash. Root reran 368 Pi and 181 Codex checks, then typecheck, check:ci, build, integration:verify, verify:pi-package, five focused suites and diff check successfully. Updated npm description; no package version change.

**Archive**: READY
