# Change: prompt-audit-model-family

**Classification**: substantial
**Scope**: cross-cutting
**Uncertainty**: medium
**Risk**: high

## Log

Si estaría bien que nuestros prompts se adapten al modelo también.

Si, adelante con el cambio B

Answers to root questions (2026-12-17, change A planning): model adaptation «Por familia, Pi y OpenCode»; fallback chains «Fuera de alcance».
Answers to root questions (2026-12-17, change B): depth «Capa corta por familia»; detection «Por el modelo que realmente se usa»; audit scope «Compartido + Pi/OpenCode»; evidence «Offline + prueba corta en vivo».

- Change B of four (A archived 2026-12-17; C Codex hookless entry and hook-trust doctor; D migration sunset). Baseline 392143b8. Classification: substantial; the request alone cannot resume shared prompt edits across four harnesses plus runtime hooks in two packages, and the audit risks dropping spec-required rules (seen in prompts/offered-delegation-slim-root final FAIL round 1).
- Existing family support: `src/agents/prompt-sections.ts` detects only `openai` (id contains `gpt` or `openai/`) and renders `<model-profile family="openai">` with one generic line plus one role line that repeats role rules. It is baked at render time: OpenCode agent configs (from configured model, wrong after fallback retries or session model switches) and Pi specialist files (from configured model; `inherit` and pi-subagents profiles or fallbacks change the real model). The Pi root has no model and gets none.
- Runtime seams: Pi `before_agent_start` handlers receive `ctx.model` (`provider`, `id`, `api`); `src/pi.ts` appends the root block to `systemPromptOptions.appendSystemPrompt` and skips when already included. pi-subagents resolves the effective child model per attempt (`attempt(model)` in pi-packages/pi-subagents/src/runner/sdk-runner.ts, including fallbacks and process hosts, deferred `virtualModel`) and sends `definition.instructions` as system prompt; Thoth hooks do not run in lean children. OpenCode v2 `ctx.session.hook('context', …)` receives `agent`, `model` (`id`, `providerID`) and mutable `system: SystemPart[]` per request; Thoth already registers a context hook for Oracle gate verdicts.
- Pi bridge model ids carry family names: `claude-bridge` (claude-opus-5-5…, claude-sonnet-5-5…), `antigravity` (gemini-3.x, claude-*), `junie` (mixed); `openai-codex` (gpt-6-luna, gpt-6.2-sol, gpt-6.3-astra).
- Baseline sizes (characters, rendered with defaults): Pi root 9,295; Pi thoth-explorer.md 7,539, thoth-oracle.md 7,271, thoth-worker.md 8,294; OpenCode orchestrator 8,594, oracle 5,519, worker 5,580 (prompts include the static OpenAI profile). Bytes: plugin/agents orchestrator 8,910, oracle 6,458, worker 6,935; Codex payloads root 9,541, oracle 5,911, worker 5,955.
- Audit findings in shared or Pi/OpenCode text (to fix in canonical sources):
  - F-1: Child bodies repeat root-facing routing (`<routing-contract>` Use when / Do not use when, `<mode>` Dispatch line) already carried by the frontmatter description and the root directory.
  - F-2: Duplicates in children: "Do not delegate further" twice (shared child rules and Pi operational contract); user-dialog/openQuestions handling twice (`<questions>` and Pi operational contract); untrusted research data twice for Explorer; Explorer evidence-only stated three times (`<evidence-only>`, `<questions>`, operational contract).
  - F-3: Mode-blind child rules: "Use focused edit checks. Freeze relevant inputs…" reaches read-only Explorer and Oracle; "Keep operator-selected model/effort" reaches children, which cannot choose models.
  - F-4: Return style stated twice with mixed framing: `<return-contract>` "Markdown: …" plus a separate "For root LLM: terse key: value…" line.
  - F-5: Pi operational contract renders with blank lines between bullets and tells the child it is "selected only through the public single-agent `agent` field" (root-facing).
  - F-6: The family profile role line repeats role rules ("Verify visual intent and edge cases", "Challenge assumptions…").
  - F-7: OpenCode sets `temperature: 0.1` on orchestrator, Worker and Oracle; current vendor guidance says to omit sampling temperature (below).
  - Root text is audited during S-2 with the same criteria; further findings are appended here before editing.
  - F-8 (root): "Honor explicit delegation requests. User-directed direct work/no delegation wins." repeats one rule in two sentences; merged to "Explicit user delegation or direct-work/no-delegation direction wins." (the thoth-sdd skill text is unchanged).
  - S-2 implementation note: F-1 keeps the child-relevant `Mode` and `Do not use when` lines (Worker's "reviewed commits", Oracle's "Never implement, persist, or self-review" are prohibitions for the child) and removes only `Use when`, `Dispatch` and the separate responsibility/routing wrappers; the `You are <role>.` sentence stays because Pi eval fixtures identify children by it. A rewording of the web/local-lookup checkpoint was reverted because it saved little and broke eval pins. S-1 pins and audit tests live in src/agents/prompt-audit.test.ts.
- Vendor guidance (Explorer task subtask_thoth-explorer_1797555112214_24a52854; vendor-owned sources, dates not visible):
  - OpenAI: “Parallelize discovery and stop as soon as you can act.” (developers.openai.com/cookbook/examples/gpt-5/gpt-5_prompting_guide); “change your approach within the task scope and continue” and “have the model finish the rest and explain what it couldn’t complete and why.” and “If nothing changes while the model waits, it can skip routine updates.” (developers.openai.com/api/docs/guides/latest-model#prompting-best-practices); avoid “think step by step” prompting (reasoning-best-practices); “overly specific guidance can now hinder results” and blanket reread-before-edit burns context (developers.openai.com/blog/rethinking-skills-and-prompts-for-gpt-6-astra). GPT-6: remove `temperature`, `top_p` with non-`none` effort (latest-model/gpt-6-astra).
  - Anthropic: “make all of the independent tool calls in parallel.”; “Never use placeholders or guess missing parameters”; “Avoid over-engineering. Only make changes that are directly requested or clearly…”; subagents for parallel, isolated or independent work, otherwise “work directly rather than delegating.” (platform.claude.com/docs/en/build-with-claude/prompt-engineering/claude-prompting-best-practices); background work: “wait for it to finish and return its output”; progress: “what it just found and what it’s doing next.” (prompting-claude-opus-5-5). Opus 5.5: “Omit `temperature`, `top_p`, and `top_k`.” (models/opus-5-5/migration-guide).
  - Google: “Prefer calling the tool with the available information over asking the user”; “you must change your strategy or arguments, not repeat the same failed call.”; “it's generally not necessary to have the model outline, plan, or detail reasoning steps in the returned response itself.”; “Review your output against the user's task.”; one consistent format (ai.google.dev/gemini-api/docs/prompting-strategies). Gemini 3.5 Flash onward deprecates `temperature/top_p/top_k` (ai.google.dev/gemini-api/docs/gemini-3, whats-new-gemini-3.8).
  - No vendor establishes universal guidance for unknown models; generic gets no overlay.

- Plan review round 1 REJECT (subtask_thoth-oracle_1797555410084_4676ad39): (1) R-2/S-7 per-request OpenCode system part conflicts with "Native OpenCode v2 plugin integration" (no per-request prompt rewriting except stable appended verdicts) → added a MODIFIED delta narrowly permitting one deterministic Thoth family system part; (2) R-2/S-6 process-host children start with deferred references that physical bridge providers resolve child-locally before the first request → selection now happens in the child after resolution, before the first model request, with a child-local bridge fixture; only virtual or still-unresolved models get none; (3) R-2/S-4 provider fallback would give Google Gemma the Gemini overlay → detection uses model-id evidence only, with frozen negative cases. Cautions adopted: S-4 case table and detector/selector signatures are accepted before the Worker starts; S-6 emits marked blocks only when the running pi-subagents advertises the selection capability (older accepted runtimes would forward all blocks); OpenCode v2 registration does not forward operator temperature overrides today (src/opencode/agents.ts), a pre-existing gap left out of scope, so S-7 no longer claims overrides apply. Retry limited to these findings and repair regressions.

- Plan review round 2 REJECT (same task): the three round-1 blockers are repaired, but the capability guard cannot protect shared on-disk definitions from an older pi-subagents process reloading them, and sync reads packaged files (src/cli/pi-resources.ts, src/cli/pi-install.ts) outside the declared writes. Repair: family overlays move to optional frontmatter fields `model_family_openai`, `model_family_claude` and `model_family_gemini` (JSON string scalars); current pi-subagents ignores unknown frontmatter keys (pi-packages/pi-subagents/src/config.ts definition loading keeps only known fields), so legacy readers send the unchanged body (generic behavior) while capable readers append the matching overlay. The capability guard is dropped; sync code joins S-6 writes.
- Plan review round 3 OKAY (same task): frontmatter fields resolve the mixed-version blocker; no cautions.
- S-6 Worker (subtask_thoth-worker_1797559134787_677f13d3) implemented pi-subagents selection uncommitted; root review moved the prompt report for definitions without overlays back before the first attempt (unchanged behavior) and kept the overlay report after child-local resolution. Stale prompt/transcript are cleared before a fallback attempt for overlay-carrying definitions. pi-subagents suite 2961 passed, 2 skipped.
- S-9 live smoke (user confirmed «Sí, las tres familias», 2026-12-17): one `pi -p` session per family in scratch projects under %TEMP%/thoth-smoke, each pinning thoth-explorer through a project profile and calling it once in task mode to read a marker file; a temporary `-e` probe logged `ctx.getSystemPrompt()` at each turn_start and the pi-subagents history DB supplied the child system prompt. antigravity no longer lists gemini-3.1-pro, so antigravity/gemini-4-neon was used. Results: openai-codex/gpt-6-luna root turns 0-1 `[openai]`, child `system_prompt` `[openai]`, reply `ibis-openai`; claude-bridge/claude-sonnet-5-5 root `[claude]`, child `[claude]`, reply `ibis-claude`; antigravity/gemini-4-neon root `[gemini]`, child `[gemini]`, reply `ibis-gemini`. Each prompt held exactly one overlay. Evidence is Pi's system prompt; bridge wire payloads were not captured.
- Final verification round 1 FAIL (subtask_thoth-oracle_1797561391118_0902ae11), repaired: (1) R-2/S-7 the OpenCode hook removed any host part starting with `<model-profile family="` and spliced the host array → it now removes only parts byte-identical to a Thoth overlay and assigns a new `request.system` projection (the verdict hook's pattern); cache-stability test covers a colliding host part, no host-array mutation, a model switch on the same request and a generic model. (2) R-1/S-1/S-2 the Gemini bullet "Keep plans and reasoning steps out of replies" contradicted the mandatory classification-and-plan checkpoint → "Beyond plans your instructions require, keep reasoning steps out of replies; return results."; audit test requires any overlay bullet naming plans to carve out required plans and both roots to keep the checkpoint. (3) R-1/S-1/S-2 the Pi child contract lost registry-filtering vs instruction-level wording and Worker's no-requesting-other-agents and concise-question rules → restored compactly ("Tools are runtime registry-filtered; behavioral role limits are instruction-level, not an OS or credential sandbox."; "…to delegate or to request other agents. Keep questions concise.") with pi.test.ts and audit assertions; prompts stay below baseline. Explorer's facts-only boundary was already intact in `<evidence-only>`. The S-9 smoke predates the Gemini wording change; overlay selection is unchanged.

## Specs

### Intent

Make every Pi and OpenCode prompt shorter and free of duplicates, contradictions and root-facing noise, improving shared text for all harnesses, and add a short vendor-grounded overlay for the OpenAI, Claude or Gemini family of the model that actually serves each Pi or OpenCode request.

### Non-goals

No full per-family prompt variants; no overlays for Claude Code or Codex; no fallback model chains or default model changes; no Codex hookless entry (C) or migration sunset (D); no thoth-sdd skill rewrite beyond text the audit must keep consistent; no version bumps, release or publication.

### Acceptance

- S-1: Before trimming, focused tests pin every spec-required prompt rule touched by the audit across the four harnesses, and a size check records baseline lengths for every Pi and OpenCode root and specialist plus Claude Code and Codex roots and children.
- S-2: Findings F-1 to F-7 and any logged root findings are fixed in canonical sources. Each Pi and OpenCode root and specialist (overlay excluded) is shorter than its baseline; Claude Code and Codex outputs are not longer than baseline and stay within existing budgets; every S-1 pin still passes.
- S-3: Canonical OpenAI, Claude and Gemini overlays of at most four bullets each paraphrase the Log vendor guidance, repeat no shared rule and contradict none; the generic family has no overlay; the old role line is gone.
- S-4: One family detector maps a model id to openai, claude, gemini or generic using id evidence only, covering native providers and Pi bridges (openai-codex, claude-bridge, antigravity, junie) and OpenCode providers (openai, anthropic, google, github-copilot, opencode), with negative cases (Google Gemma, Copilot Grok over an OpenAI API, gpt-oss, unknown ids) resolving to generic; thoth-agents and pi-subagents pass the same frozen case table.
- S-5: The Pi root block carries the overlay for `ctx.model` at each run; after a model switch the next run holds exactly one overlay for the new family and no stale block; with no model it holds none; the legacy forced-prompt path behaves the same.
- S-6: Thoth Pi specialist definitions carry the three overlays only in optional frontmatter fields `model_family_openai`, `model_family_claude` and `model_family_gemini`, never in the body, and Thoth sync refreshes those fields like other managed header fields. pi-subagents appends the field matching the model each attempt actually serves, after any child-local resolution (process hosts, bridge providers registered in the child) and before the first model request, including fallback attempts; it appends nothing for generic, virtual or still-unresolved models or definitions without the fields; the sent prompt equals the transcript's system prompt. A legacy reader of the same file sends the unchanged body.
- S-7: OpenCode agent prompts carry no static overlay; the single session context hook adds exactly one deterministic overlay system part after the host system parts for Thoth agents from the request model, none for other agents or generic models, leaving host prefix, tools, history and frozen Oracle verdicts unchanged and request prefixes stable for a given model; generated agents set no default temperature.
- S-8: Generated plugin and Pi assets, docs and evals agree; local closeout passes per docs/agent/testing.md.
- S-9: After the user confirms model consumption, one short Pi live smoke per family (openai-codex, claude-bridge, antigravity Gemini) shows the matching overlay in the root system prompt and in one specialist transcript and completes a trivial assignment; outcomes logged without cost claims.

## Decisions

- Overlay, not variants: one shared canonical prompt plus `<model-profile family="…">` with at most four bullets (user choice).
- Runtime selection by the serving model everywhere in scope: Pi root per run, Pi children per attempt in pi-subagents, OpenCode per request (user choice). Static render-time overlays are removed.
- Pi child overlay format: optional frontmatter fields `model_family_openai`, `model_family_claude`, `model_family_gemini` holding the overlay text as JSON string scalars; the body never contains overlays. Root defines the fields and detector table; pi-subagents implements selection generically for any definition.
- Detection uses model-id evidence only (no provider or API fallback, which mislabels Gemma and Copilot-hosted models): ids with a `gpt-<digit>`, o-series (`o<digit>`) or `codex` token → openai (`gpt-oss` stays generic); ids containing `claude` → claude; ids containing `gemini` → gemini; else generic. Provider prefixes such as `openai/` are stripped before matching. Each package owns its implementation; a root test imports pi-subagents' detector and runs the frozen case table src/agents/model-family-cases.json. Signatures: `detectModelFamily(modelId: string | undefined): 'openai' | 'claude' | 'gemini' | 'generic'` and pi-subagents `appendModelFamilyInstructions(instructions: string, overlays: Partial<Record<'openai' | 'claude' | 'gemini', string>>, modelId: string | undefined): string`.
- Legacy safety: older pi-subagents ignore unknown frontmatter fields, so shared on-disk definitions stay valid for capable and legacy readers alike; no runtime capability probe.
- Temperature: remove the generated `temperature: 0.1` for all OpenCode agents (all three families say omit it). The operator `temperature` config field stays as is; forwarding it through v2 registration is a pre-existing gap outside this change.
- Audit scope covers shared canonical text, so Claude Code and Codex outputs change through shared sections (user choice); their budgets and pins still apply.
- Live smoke consumption requires explicit user confirmation at S-9.

## Risks

- R-1: The audit drops or weakens spec-required or test-pinned rules, or regresses Claude Code or Codex through shared text (S-1, S-2).
- R-2: Runtime overlays mis-detect, duplicate, persist after a model change, reach Claude Code, Codex or non-Thoth agents, strip the wrong text in pi-subagents, or disturb the root block, gate-verdict or context hooks (S-4, S-5, S-6, S-7).

## Deltas

- `ADDED multi-harness-agent-pack` **Adapt Pi and OpenCode prompts to the serving model family** — Pi and OpenCode MUST add exactly one short overlay for the OpenAI, Claude or Gemini family of the model serving each request (Pi root per run, Pi children per attempt, OpenCode per request, including fallbacks), MUST add none for other models, MUST keep overlays free of rules that repeat or contradict shared text, and Claude Code and Codex MUST NOT receive overlays.
  - GIVEN a Pi root switched from an OpenAI to a Claude model; WHEN the next run starts; THEN its system prompt holds one Claude overlay and no OpenAI overlay.
- `ADDED pi-ecosystem` **Select model-family instruction blocks per child attempt** — pi-subagents MUST read optional `model_family_openai`, `model_family_claude` and `model_family_gemini` definition fields and append only the one matching the model family each attempt actually serves, selecting after any child-local model resolution and before the first model request, append none when the family is generic, the model is virtual or unresolved, or the field is absent, and leave the definition body otherwise unchanged.
  - GIVEN a definition with OpenAI and Claude fields; WHEN the first attempt fails over to a Claude model; THEN the retry's system prompt is the body plus only the Claude overlay.
- `MODIFIED multi-harness-agent-pack` **Use OpenAI as the only OpenCode built-in profile** — OpenCode MUST keep only openai built in with orchestrator, Worker and Oracle in the chosen scope, preserving user profiles and supported overrides; generated agents MUST NOT set a default sampling temperature.
  - GIVEN a user profile; WHEN agents render; THEN the profile is not replaced by generated defaults and no generated agent sets temperature.

- `MODIFIED multi-harness-agent-pack` **Native OpenCode v2 plugin integration** — OpenCode v2 MUST register orchestrator, Worker, Oracle, tools, MCP, /thoth-init and skills via domain APIs with native subagent dispatch and permission boundaries, without per-request prompt/tool/history rewriting except stable appended Oracle verdicts and one deterministic model-family system part appended for Thoth agents, which leaves host system parts, tools and history unchanged.
  - GIVEN a reloaded completed gate on a Claude-served Thoth agent; WHEN delivered; THEN the original verdict remains stable and the request carries exactly one Claude family part after the host system parts.

## Plan

Root owns the record, shared prompt sources, OpenCode and Pi root integration, regeneration and commits. Start each behavior with a failing test, run focused checks, commit per verified unit. The pi-subagents selection (S-6, second unit) is independent at the frontmatter-field and detector interface, so one Worker implements it in parallel in its own package while root works on shared text; root reviews and commits it.

- [x] S-1: Pin spec-required prompt rules and record baseline sizes.
  - Owner: root
  - Writes: src/agents/prompt-rendering.test.ts, src/harness/core/agent-routing.test.ts, src/harness/adapters/*.test.ts
  - Check: new pins pass on baseline; a size test fails until each Pi and OpenCode prompt shrinks below the Log baseline.
- [x] S-2: Fix audit findings in canonical prompt sources.
  - Owner: root
  - Writes: src/agents/prompt-sections.ts, src/agents/prompt-dialects.ts, src/harness/core/agent-pack.ts, src/harness/core/sdd.ts, src/harness/core/memory-governance.ts, src/harness/adapters/{pi,opencode,claude-code,codex}.ts, src/agents/{orchestrator,worker,oracle,index}.ts and colocated tests
  - Check: S-1 pins and size test pass; Claude and Codex budgets hold; byte digests and snapshots updated only for intended text.
- [x] S-3: Write the three canonical family overlays.
  - Owner: root
  - Writes: src/agents/prompt-sections.ts, src/agents/configured-role-prompt.ts, src/agents/prompt-utils.ts and tests
  - Check: overlays ≤4 bullets, no sentence shared with base prompts and no role line (test).
- [x] S-4: Add the family detector and shared case table.
  - Owner: root
  - Writes: src/agents/model-family.ts (new), src/agents/model-family.test.ts, src/agents/model-family-cases.json (new)
  - Check: frozen case table covers every provider and bridge named in S-4 plus the negative cases; committed before the S-6 Worker starts.
- [x] S-6: Implement per-attempt family block selection in pi-subagents.
  - Owner: Worker (dispatched after S-4 is committed; skills: tdd; returns on green tests without committing)
  - Writes: pi-packages/pi-subagents/src/ (runner and a new model-family module), pi-packages/pi-subagents/test/
  - Check: pi-subagents typecheck and Vitest cover field parsing, selection, fallback attempt, a process-host child whose bridge provider registers child-locally (sent prompt equals transcript system prompt), virtual and unresolved models and definitions without fields; its detector passes src/agents/model-family-cases.json.
- [x] S-5: Render the Pi root overlay at runtime.
  - Owner: root
  - Writes: src/pi.ts, src/harness/adapters/pi.ts and tests
  - Check: before_agent_start tests for model switch, missing model and legacy path.
- [x] S-6: Emit family frontmatter fields in Pi specialist definitions and refresh them on sync.
  - Owner: root
  - Writes: src/harness/adapters/pi.ts, src/harness/writers/pi-agent.ts, src/cli/pi-resources.ts, src/cli/pi-install.ts, pi/ generated assets and tests
  - Check: rendered files carry three fields and no overlay or static profile in the body; sync refreshes changed fields while preserving operator header fields; a root test loads one rendered file through the pi-subagents loader and selection (capable reader) and confirms the body alone is the legacy reader's prompt.
- [x] S-7: Apply OpenCode overlays per request and drop default temperature.
  - Owner: root
  - Writes: src/opencode/session-hooks.ts, src/opencode/model-family-hook.ts (new), src/agents/{orchestrator,worker,oracle,index}.ts, src/opencode tests
  - Check: one context registration handles verdicts and the family part; tests cover Thoth and non-Thoth agents, fallback model, idempotence, part order after host parts, frozen-verdict stability and request-prefix stability (src/opencode/cache-stability.test.ts); generated configs omit temperature.
- [x] S-8: Regenerate outputs, update docs and evals, run closeout.
  - Owner: root
  - Writes: plugin/, pi/, docs/agent/, README.md, evals/
  - Check: pnpm run integration:sync, pnpm run check:ci, pnpm run typecheck, pnpm run build, pnpm run verify:pi-package, pi-subagents tests, pnpm test.
- [x] S-9: Live smoke per family after user confirmation.
  - Owner: root
  - Writes: none (Log entry only)
  - Check: Pi sessions on openai-codex, claude-bridge and antigravity Gemini show the matching overlay in root and child prompts and finish a trivial assignment.

## Authorization

Accepted values: Plan review: `OKAY` or `NOT_REQUESTED`; Implementation:
`AUTHORIZED`. In explicit skills-only work with direct authorization, use
`NOT_REQUESTED` for the formal gate; plan advice is not Oracle OKAY and cannot
satisfy conditional Oracle consent. Put notes on separate lines below the fields.

**Plan review**: OKAY
**Implementation**: AUTHORIZED

User chose «Revisar plan, luego implementar si OKAY» (2026-12-17); Oracle subtask_thoth-oracle_1797555410084_4676ad39 returned a valid OKAY on round 3 after two REJECT repairs.

## Verification

In the full plugin, after PASS root pastes exactly one unchanged final-verification
envelope bound to this record's path and the SHA-256 of the exact UTF-8 bytes
before the case-sensitive `## Authorization` heading. In explicit skills-only work,
record only the matching standalone review receipt after a current PASS.

**Oracle envelope**:

```thoth-result
{
  "schemaVersion": 1,
  "role": "oracle",
  "status": "complete",
  "conclusion": "PASS. All three round-1 blockers are resolved. No blocking regressions were found in the repair diff.",
  "evidence": [
    {
      "id": "E1",
      "kind": "binding",
      "locator": "53e22676..0203dd11; .thoth/changes/prompt-audit-model-family.md",
      "claim": "HEAD matches the assigned repair commit. Independent raw-byte hashing and the bundled digest helper returned the assigned new prefix digest. Both specification source hashes remain unchanged.",
      "basis": "observed",
      "uncertainty": "None for the inspected binding."
    },
    {
      "id": "E2",
      "kind": "runtime-probe",
      "locator": "src/opencode/model-family-hook.ts:7-40; src/opencode/cache-stability.test.ts:374-405",
      "claim": "The repaired hook preserved host-owned lookalike parts, including trailing instructions, and left a frozen original array untouched. Repeated and switched requests produced the expected single overlay or none; ordinary host tools, frozen verdicts and non-Thoth requests remained unchanged.",
      "basis": "observed",
      "uncertainty": "Tested directly against the hook and verdict components, not a live OpenCode provider."
    },
    {
      "id": "E3",
      "kind": "rendered-prompt",
      "locator": "src/agents/model-family.ts:45-48; src/agents/prompt-audit.test.ts:317-329",
      "claim": "Both rendered Gemini roots retain the mandatory pre-edit classification and plan checkpoint. The overlay explicitly preserves required plans and no longer prohibits them.",
      "basis": "observed",
      "uncertainty": "Prompt compatibility verified offline."
    },
    {
      "id": "E4",
      "kind": "generated-assets",
      "locator": "src/harness/adapters/pi.ts:115-118; src/harness/adapters/pi.test.ts:111-123; pi/agents/",
      "claim": "All three generated definitions restore registry-filtering versus instruction-level boundaries. Worker and Explorer restore concise questions and the prohibition on requesting other agents; Oracle remains without ask_orchestrator. Generated bytes and manifest hashes match. Overlay-excluded sizes are Explorer 6049, Oracle 6387 and Worker 7103 characters, all below baseline.",
      "basis": "observed",
      "uncertainty": "Checked generated assets through the actual definition loader."
    }
  ],
  "verification": [
    {
      "check": "Repair scope and record binding",
      "method": "Git diff and diff --check; independent SHA-256 calculations",
      "outcome": "pass",
      "evidenceIds": ["E1"],
      "reason": "The assigned repair and record binding match."
    },
    {
      "check": "R-2/S-7 host preservation",
      "method": "Direct composed-hook probes with colliding host text, frozen input, repeated execution, family transitions and persisted verdict",
      "outcome": "pass",
      "evidenceIds": ["E2"],
      "reason": "The original collision and mutation reproductions no longer fail."
    },
    {
      "check": "R-1/S-1/S-2 mandatory planning and Pi specialist boundaries",
      "method": "Rendered both Gemini roots; loaded and compared all regenerated Pi definitions, contracts, hashes and size limits",
      "outcome": "pass",
      "evidenceIds": ["E3", "E4"],
      "reason": "Both prompt regressions are repaired without exceeding the established budgets. Full suites and live smoke were not repeated."
    }
  ],
  "risks": [],
  "openQuestions": [],
  "nextAction": "Root: validate the gate and proceed with archive checks.",
  "review": {
    "kind": "final-verification",
    "verdict": "PASS",
    "reviewedRecord": ".thoth/changes/prompt-audit-model-family.md",
    "reviewedRecordSha256": "f68815b04ac53d0fac9715615fb31943f07a9a4e12ca5c9c62ceff3972cd5284"
  }
}
```

Record concrete PASS evidence for every S-n; a row can cover multiple outcomes,
for example `- S-1, S-2: PASS | check | evidence`.

- S-1, S-2: PASS | src/agents/prompt-audit.test.ts pins spec rules and per-surface baselines | 875b6343, repair 0203dd11; Pi/OpenCode prompts shorter, Claude Code/Codex not longer
- S-3, S-4: PASS | src/agents/model-family.test.ts runs model-family-cases.json against both detectors; audit test rejects shared sentences in overlays | acb58171, da5d50b4, 60a3f7be
- S-5: PASS | src/pi.test.ts model switch, no model and legacy forced-prompt cases | d4cd916b
- S-6: PASS | pi-subagents suite 2961 passed; src/harness/writers/pi-agent.test.ts capable/legacy reader; src/cli/pi-resources.test.ts field refresh | b8481998, 60a3f7be
- S-7: PASS | src/opencode/cache-stability.test.ts family part, lookalike host part kept, stable prefixes; src/index.test.ts no default temperature | 3a9eef0c, repair 0203dd11
- S-8: PASS | integration:sync clean, check:ci, typecheck, build, verify:pi-package (3 specialists), pnpm test 4013/4013, test:pi-extensions 20/20 | d2c026d5
- S-9: PASS | live Pi smoke per family, Log entry | root and child each held exactly one matching overlay; all three returned the marker
- Source: .thoth/specs/multi-harness-agent-pack/spec.md | sha256:1727d29e88f385800f518e43ff89cd17e9789848aa7633bf96b7993af07841e0
- Source: .thoth/specs/pi-ecosystem/spec.md | sha256:321ebfb1128a8a549d7d48b4b1201fce6fc6b73ae4eeb92fed5422162e9c51e2

Set Archive to `READY` after recording the final PASS and evidence for every S-n.

**Archive**: PENDING
