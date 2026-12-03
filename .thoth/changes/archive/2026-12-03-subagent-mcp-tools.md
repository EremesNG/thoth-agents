# Change: subagent-mcp-tools

**Classification**: substantial
**Scope**: cross-cutting
**Uncertainty**: medium
**Risk**: high

## Log

- Request (verbatim): "Si hay que planificar de la 1 a la 3, pero si me interesa que las tools del mcp llegue como tal, no solo `mcp` generico" — items: (1) pi-subagents must not prematurely drop MCP tools; (2) approved project MCP servers (e.g. Roblox in Hunt And Cook `.mcp.json`) must reach children; (3) Context7: real tools in agents and cleanup of stale aliases.
- Exploration (Explorers, 2026-12-03, static; no live connections): pi-subagents marks configured tools missing from the child's `getAllTools()` as dropped, checked before `session_start` (`pi-subagents/src/runner/sdk-runner.ts:122–153,638–665`); requested names go to `createAgentSession({ tools })` and stay in the SDK allowlist, but MCP globs expand against the parent's current registry (`sdk-runner.ts:91–111`, `tool-patterns.ts:59–82`). Children load their own pi-mcp-adapter (7.0.1 installed) reading `~/.pi/agent/mcp-cache.json`; lean children strip the adapter's `session_start`/shutdown handlers unless passthrough (`config.ts:33–39`, `sdk-runner.ts:287–353`). The adapter registers proxies at factory time only from valid cached metadata; `cacheScope: "private"` (Context7) is always rejected and lazy startup skips rediscovering it; project (file-backed) servers are excluded at factory time and resolved at `session_start` through Pi project trust plus persisted per-server approval (headless children need no UI when both match, otherwise blocked). Pi 1.8 `registerTool()` at runtime refreshes the registry and auto-activates matching model-declarable tools. The adapter emits `pi-mcp-adapter/status/v1` after surface sync and offers the bus contract `pi-mcp-adapter:protocol:v1` with `connect(server)` (trust-aware; requires an active session). Installer accepts adapter `>=2.32.1`, so that API is not guaranteed across the range.
- History: `@upstash/context7-pi` native package (33d8b53a) replaced by lazy MCP Context7 (34ba367c); `mcp__context7__query_docs` / `mcp__context7__resolve_library_id` in the installed explorer came from a migrated custom librarian list; installed oracle has a custom `mcp__context7`. Pi 1.8 native MCP evaluated and deferred: it fixes private-cache registration only, not premature verification, and changes naming/config.
- Resolution (user, 2026-12-03): plan items 1–3 together; children must receive the actual MCP tools (`mcp__<server>` proxies or configured direct tools), not only the generic `mcp` gateway.
- Plan review round 1 (Oracle subtask_thoth-oracle_1796321090974_55d8b639, valid REJECT; S-5 feasible): (1) R-1 adapter `connect` waits for shared initialization that opens all eager/keep-alive and eligible uncached servers and cannot cancel a pending transport — startup is not targeted; (2) R-3 globs expand against the parent before construction and Pi builds its registry matcher at construction, so post-discovery activation cannot admit child-only glob matches and widening exposes denied tools; (3) R-2 under user-global `projectServers: "allow"` headless startup connects trusted projects' servers without per-server approval. Seam exploration (Explorer, static): adapter 7.0.1 `createMcpAdapter({ config })` can scope servers pre-start but skips the adapter's project trust/approval gate, and config path/exclusive overrides are process-global — no supported per-child selective startup that preserves trust. Child teardown emits retained `session_shutdown` (adapter aborts its owner, closes transports, `closeAll()` aborts pending attempts) and waits up to 5 s. Pi 1.8 `createAgentSession({ tools, excludeTools })` accepts exact names and `*` globs; denies apply first on every registry refresh including late registration, and an allow entry starting with `mcp__` restricts unmatched MCP names. SDK exports `VERSION`. Adapter capability probe: emitting `pi-mcp-adapter:protocol:v1` with an empty definition before `session_start` returns synchronously a handle with callable `connect`/`dispose`; missing/invalid means unsupported. Adapter project policies are only `ask` (default; Pi trust + matching persisted approval) and `allow` (Pi trust only); neither prompts headlessly; effective blocked status is published on `pi-mcp-adapter/status/v1`. User's `projectServers` is unset (= `ask`).
- Plan review round 2 (same Oracle, valid REJECT; headless policy and capability probe judged feasible): (1) R-1 full passthrough keeps the adapter input hook, which can wait another 30 s on the first prompt after discovery times out; (2) R-1 generic child shutdown is sequential best effort, so a stalled earlier hook can skip adapter shutdown and leave transports open; (3) R-3 forwarding every overlay removal as a global SDK exclusion (e.g. `ask*`) would remove injected controls, violating "Project subagent tool overlay". Repairs: pass through only the adapter's `session_start` (no input hook); run adapter shutdown once through an independent bounded teardown path; forward only the `mcp__`-namespace part of overlay removals as construction-time exclusions.
- Plan review round 3 (same Oracle, valid REJECT; round-2 repairs confirmed): S-2/R-1 required the first provider request within the same deadline that must expire first, while Pi prompt preflight (preparation, model/auth validation) still runs afterwards. Escalated after three REJECTs; user chose (2026-12-03) "Limitar el descubrimiento MCP, no el primer turno": the deadline bounds MCP discovery; on expiry the child hands off immediately with no further adapter wait.
- Decision (user, 2026-12-03, "Lo mismo que la sesión principal"): children apply exactly the user's adapter project-server policy as a headless root session would (persisted approvals, or `projectServers` policy such as `allow` for Pi-trusted projects), never prompting.

- Unit S-5 accepted, commit d22b7336: managed sync replaces the two retired Context7 aliases with `mcp__context7` (dedup, order kept, backup, idempotent, user-owned untouched); root-approved refinement: when explicit `disallowed_tools` deny a retired alias and substitution would widen access, the definition is left unchanged with a diagnostic (denials never rewritten). Root re-ran pi-resources tests (110 passed) and scoped Biome.

- Unit S-1..S-4 accepted, commit 1097e622: `src/runner/mcp-discovery.ts` plus runner/lean/teardown changes; `dropped_tools` stays `string[]` with server outcomes as separate diagnostics. Root requested CI coverage: `pi-mcp-adapter@7.0.1` pinned as pi-subagents devDependency, real-SDK suite fails instead of skipping. Root re-ran `test/runner/mcp-discovery-real-sdk.test.ts` (13 passed). Worker: full pi-subagents vitest 2,846 passed / 1 skipped (`--maxWorkers=4 --testTimeout=15000`; default concurrency hit timing failures in two unchanged suites), typecheck and check:ci passed, suite also passed on Ubuntu WSL.
- Final verification round 1 (fresh Oracle subtask_thoth-oracle_1796332259007_9c2d668c, valid FAIL, record sha256 f93ed49b…): R-1 and R-3 PASS. Blocking: (1) R-2/S-3 `lean-resources.ts:48–57` lets a nested child cwd inherit live parent trust despite its own persisted distrust, while headless Pi resolves false — under `allow` the adapter could start a project server Pi would block; (2) R-4/S-5 `pi-resources.ts:340–350,371–390` checks a denial only against the alias being migrated, but the proxy dispatches both Context7 operations, so migrating `resolve_library_id` can restore a denied `query_docs`. Open: owning workers repair both, then same-gate retry.
- Repairs of final round 1 accepted: 43c02de6 (S-5/R-4: introducing `mcp__context7` is guarded against denials of either retired alias or the proxy, incl. retired-librarian imports; conflict leaves the definition unchanged with a diagnostic and keeps retired sources; root re-ran pi-resources, 114 passed) and f6924843 (S-3/R-2: child trust resolved for the actual child cwd as headless Pi, honoring a nested explicit distrust; trust checked before resource discovery in full mode, so non-MCP children also honor the persisted denial; root re-ran lean-resources-trust + mcp-discovery-real-sdk, 27 passed).
- Final verification round 2 (same Oracle, valid FAIL, sha256 46b35257…): R-2/S-3 repair PASS. Blocking R-4/S-5: `pi-resources.ts:279–299,509–545` compares the generated tools list to itself, so Explorer default advancement on a pre-merge explorer that denies `query_docs` adds `mcp__context7` without a diagnostic and retires the live librarian. Open: installer worker compares actual installed grants with proposed grants before writing or retiring sources; regression test with shipped defaults.
- Repair of final round 2 accepted, commit f3ec42a0 (S-5/R-4): the guard compares installed grants with the final proposal after default advancement, retired-librarian merge and alias migration; on conflict it reports, keeps the installed definition and leaves the live librarian for retry. Shipped-asset regressions added; root re-ran pi-resources (116 passed).

## Specs

### Intent

Pi subagent children receive the real MCP tools their selection names (global or approved project servers, including servers whose metadata cannot be cached), and "dropped" is reported only for tools still unavailable after bounded MCP discovery; managed agent lists stop carrying unusable Context7 aliases.

### Non-goals

- Migrating to Pi 1.8 native MCP or changing the global lazy default for unrelated sessions.
- Patching or forking the third-party pi-mcp-adapter.
- Approving project servers on the user's behalf or bypassing Pi project trust / adapter approvals.
- Granting the generic `mcp` gateway to roles that do not already have it.
- Antigravity's MCP configuration.

### Acceptance

- S-1: For a child whose resolved selection references MCP tools (literal `mcp__<server>` / `mcp__<server>__*` names or `mcp__`-prefixed globs), pi-subagents passes the raw MCP selectors to the child's construction-time allowlist (not parent-expanded) and, as construction-time `excludeTools`, `disallowed_tools`, native exclusions and only the `mcp__`-namespace part of overlay `remove` patterns (non-MCP overlay removals keep today's post-expansion subtraction, so injected controls are never affected), keeps the stock file-backed pi-mcp-adapter active in the lean child with only its `session_start` handler passed through (its input/prompt hooks are not), runs the child's `session_start`, and calls the adapter `pi-mcp-adapter:protocol:v1` `connect(server)` for each referenced server under one deadline that covers adapter startup, connect and status sync, all before the first model turn; a referenced server whose metadata is private (Context7) yields its real `mcp__<server>` tool in the child. Adapter startup in such a child may also open other servers exactly as the user's configuration makes a headless root session do (eager/keep-alive or uncached lazy); this is accepted and bounded by the same deadline.
- S-2: "dropped" warnings are emitted only for selected tools still missing after that bounded discovery, naming the server outcome from the adapter status (blocked/not approved, failed, timed out) when known; the deadline bounds MCP discovery (adapter startup, connects, status sync); on expiry the child hands off immediately to its first prompt with the tools already registered and incurs no further adapter wait before the first provider request (only ordinary Pi prompt preflight), and child teardown runs the adapter shutdown once through an independent bounded path (not behind other shutdown hooks) that aborts pending connections and closes transports; a child whose selection references no MCP tools starts exactly as before, with no added discovery, wait or passthrough.
- S-3: A project server admitted by the user's adapter policy for a headless session (Pi-trusted project and, under the default `ask`, a matching persisted approval; under `allow`, Pi trust alone) and referenced by the child selection or project overlay is available in the child as its real tool (e.g. `mcp__robloxstudio_mcp`); a server the policy blocks is not connected and is reported from the adapter's blocked status, and no child ever prompts.
- S-4: When the SDK `VERSION` is below 1.8.0 (no construction-time `excludeTools`/late-registration guarantees) or the adapter capability probe before `session_start` returns no valid `connect`/`dispose` handle (installer range `>=2.32.1`), the child keeps today's selection, startup order and pre-start verification with a single diagnostic, never failing a dispatch that succeeds today.
- S-5: Managed Pi agent definitions use real Context7 tool names: writer defaults grant `mcp__context7` to the explorer (unchanged) and the installer sync migrates installed managed lists by replacing `mcp__context7__query_docs` and `mcp__context7__resolve_library_id` with `mcp__context7` (deduplicated), preserving every other user customization and keeping a backup per existing sync convention.

## Decisions

- Stock file-backed adapter in MCP-referencing children (preserves project trust/approval); no in-memory `createMcpAdapter({ config })` (it bypasses the trust gate). Non-targeted adapter startup in those children is accepted, equal to a headless root session, bounded by the deadline; unrelated sessions and non-MCP children are untouched.
- Discovery uses the adapter bus contract `pi-mcp-adapter:protocol:v1` `connect(server)` on the child's event bus, not the generic `mcp` tool; one deadline (default 15 s, configurable in `subagents.json`) covers startup, connects in parallel and status sync; cleanup relies on the retained adapter `session_shutdown` in child teardown.
- Permission boundary at construction: raw MCP selectors in `tools`; `excludeTools` = `disallowed_tools` + native exclusions + the `mcp__`-namespace intersection of overlay `remove` patterns; non-MCP overlay removals stay post-expansion; injected controls are never excluded by overlays; no post-construction widening.
- Lifecycle in MCP children: only the adapter's `session_start` handler is passed through; its input/prompt hooks are omitted; adapter shutdown is invoked once by pi-subagents teardown through an independent bounded path.
- Project policy: children follow the user's adapter policy as a headless root session (user decision); never prompt.
- Capability criteria: SDK `VERSION` >= 1.8.0 and a valid synchronous adapter protocol handle from a pre-`session_start` probe.
- The adapter package is added to the child's lifecycle passthrough only for children whose selection references MCP tools.
- Selector→server resolution uses the adapter's configured server names with its normalization (`robloxstudio-mcp` → `robloxstudio_mcp`); ambiguous matches are reported, not guessed.
- Context7 aliases are migrated to the proxy `mcp__context7`; the generic `mcp` stays wherever it already is.
- Version-aware fallback instead of raising the adapter floor.

## Risks

- R-1: Discovery delays or blocks child startup (slow/failed or unrelated cold servers opened by adapter startup, deadline handling, connections left open after timeout or child disposal), regressing dispatch latency or reliability (S-1, S-2, S-4).
- R-2: Trust bypass: a child connects a project server its user's adapter policy would block for a headless session, or prompts (S-3).
- R-3: Selection widening: post-discovery glob expansion or late registration exposes tools the selection, project overlay `remove`, `disallowed_tools` or native exclusions should exclude (S-1, S-3).
- R-4: The installer migration rewrites user customizations beyond the two stale Context7 aliases or loses backups (S-5).

## Deltas

- `ADDED pi-ecosystem` **Subagent MCP tools reach children** — When a subagent's resolved tool selection references MCP tools, `@thoth-agents/pi-subagents` MUST keep the pi-mcp-adapter lifecycle active in that child, MUST pass raw MCP selectors in the child's construction-time allowlist and `disallowed_tools`, native exclusions and the MCP-namespace part of overlay removals as construction-time exclusions without letting overlays affect injected controls, MUST keep only the adapter's startup handler (not its prompt hooks) in the child and stop the adapter through an independent bounded teardown path, MUST connect the referenced servers through the adapter's runtime protocol under one deadline covering adapter startup, connection and status sync before the first model turn, and MUST report dropped tools only for selected tools still unavailable after discovery with the server outcome; project servers MUST connect only when the user's adapter project-server policy admits them for a headless session, never prompting in a child; children whose selection references no MCP tools MUST start without discovery, and when the SDK is older than 1.8.0 or the adapter runtime protocol probe fails the child MUST keep today's selection and pre-start verification with one diagnostic.
  - GIVEN a trusted project with an approved `robloxstudio-mcp` server, global lazy `context7` whose metadata is private, and a worker selection `mcp__robloxstudio_mcp, mcp__context7, read`; WHEN the worker is dispatched; THEN before its first model turn the child has `mcp__robloxstudio_mcp` and `mcp__context7` active, no dropped warning is emitted, and a sibling explorer dispatch selecting only `read` starts without connecting any server.
- `ADDED cli-installation` **Migrate stale Context7 tool grants** — Pi managed agent sync MUST replace the retired Context7 grants `mcp__context7__query_docs` and `mcp__context7__resolve_library_id` in installed managed agent tool lists with `mcp__context7`, without duplicating it and without altering any other entry, keeping a backup of the previous file per the existing sync convention.
  - GIVEN an installed managed explorer with tools `read, mcp__context7__query_docs, mcp__context7__resolve_library_id, mcp__context7, mcp, custom_tool`; WHEN Pi install sync runs; THEN the tools become `read, mcp__context7, mcp, custom_tool` and a backup of the previous file exists.

## Plan

Approach: in pi-subagents runner, after resolving the selection, detect MCP references (literal `mcp__…` names and `mcp__`-prefixed globs) and map them to configured adapter server names. Only for such children and when capability criteria hold: keep raw MCP selectors (unexpanded) in `createAgentSession({ tools })` and pass every deny as `excludeTools`, pass through only the stock pi-mcp-adapter's `session_start` handler (no input hook), probe the adapter protocol before `session_start`, emit the child `session_start`, `connect()` each referenced server in parallel under one deadline that also covers startup and the `pi-mcp-adapter/status/v1` sync, then run `verifyChildToolSelection` against the child registry with server outcomes from the adapter status; all before the first prompt. On discovery timeout hand off immediately (no further adapter wait before the first provider request); child teardown invokes the adapter shutdown once on an independent bounded path before the generic shutdown sequence, aborting pending connections and closing transports. Overlay `remove` patterns are split: their `mcp__`-namespace intersection goes to `excludeTools`; the rest keeps today's post-expansion subtraction. Children without MCP references and environments without the protocol keep the current path. In the installer, extend managed sync to rewrite the two Context7 aliases. Real-SDK tests with a fake stdio MCP server (private-scope catalog) and a fake project server cover the paths.

- [x] S-1: Child-local bounded MCP discovery yields real MCP tools before the first turn
  - Outcome: children referencing MCP tools get real proxy/direct tools from referenced servers, including private-metadata servers
  - Known entrypoints: pi-packages/pi-subagents/src/runner/sdk-runner.ts, src/runner/lean-resources.ts, src/config.ts, src/tool-patterns.ts
  - SKILLS: tdd C:\Users\EremesNG\.pi\agent\skills\tdd\SKILL.md; simplify C:\Users\EremesNG\.pi\agent\skills\simplify\SKILL.md
  - Inputs: Log exploration facts; adapter 7.0.1 docs `docs/protocol-extensions.md`, `docs/extension-api.md`
  - Dependencies: none
  - Output: runner implementation, real-SDK tests with fake stdio MCP servers (selected private-scope server plus an unrelated cold server; child-only glob match; denied MCP sibling via overlay remove/disallowed_tools; overlay `remove: ["ask*"]` with ask enabled keeps `ask_orchestrator`), CHANGELOG `[Unreleased]`
  - Owner: thoth-worker
  - Writes: pi-packages/pi-subagents/**
  - Interface boundaries: `subagents.json` (new optional discovery deadline key), lifecycle passthrough semantics, tool overlay, `disallowed_tools`
  - Focused check and PASS evidence: real-SDK test shows `mcp__<server>` active in the child before the first turn for a private-scope fake server; non-MCP child starts with zero connections; package typecheck and vitest pass
  - Return milestone: tests green with timing assertions
  - Stop / reassessment: protocol contract unusable from a lean child, or activation requires adapter patching
  - Commit: 1097e622
- [x] S-2: Dropped reported only after discovery, with server outcome; no change for non-MCP children
  - Outcome: accurate dropped warnings and unchanged non-MCP startup
  - Known entrypoints: pi-packages/pi-subagents/src/runner/sdk-runner.ts, src/manager.ts, src/render/tool-selection-warning.ts, src/ui/work-panel-provider.ts
  - SKILLS: tdd C:\Users\EremesNG\.pi\agent\skills\tdd\SKILL.md
  - Inputs: S-1 design
  - Dependencies: none (same assignment as S-1)
  - Output: verification/diagnostic changes and tests (hung fake server: discovery returns at the deadline and the first provider request follows with no adapter wait (controlled test allows ordinary Pi preflight); failed server; blocked server; transports closed after child teardown even with a preceding stalled shutdown hook)
  - Owner: thoth-worker (same assignment as S-1)
  - Writes: pi-packages/pi-subagents/**
  - Interface boundaries: `dropped_tools` event shape consumers (sidebar/work panel)
  - Focused check and PASS evidence: tests assert warnings only for still-missing tools with outcome text; deadline bound respected; no open connections after dispose
  - Return milestone: with S-1
  - Stop / reassessment: `dropped_tools` consumers need a contract change
  - Commit: 1097e622
- [x] S-3: Approved project servers reach children; unapproved never connect or prompt
  - Outcome: project servers honored per Pi trust + persisted approval in headless children
  - Known entrypoints: pi-packages/pi-subagents/src/runner/lean-resources.ts, src/runner/sdk-runner.ts
  - SKILLS: tdd C:\Users\EremesNG\.pi\agent\skills\tdd\SKILL.md
  - Inputs: Log (trust propagation lean-resources.ts:25–78; adapter project-server-trust)
  - Dependencies: none (same assignment as S-1)
  - Output: tests with a fake project `.mcp.json` server under `ask` with matching approval, `ask` without approval, `allow` in a trusted project, and an untrusted project; diagnostics from the adapter blocked status; no UI call
  - Owner: thoth-worker (same assignment as S-1)
  - Writes: pi-packages/pi-subagents/**
  - Interface boundaries: adapter approvals file is read-only for us
  - Focused check and PASS evidence: approved → real tool active; unapproved/untrusted → not connected, reported not approved, no UI call; removed/disallowed tools absent
  - Return milestone: with S-1
  - Stop / reassessment: approval requires UI or adapter patch
  - Commit: 1097e622
- [x] S-4: Version-aware fallback
  - Outcome: without the protocol contract or runtime registration, today's behavior plus one diagnostic
  - Known entrypoints: pi-packages/pi-subagents/src/runner/sdk-runner.ts
  - SKILLS: tdd C:\Users\EremesNG\.pi\agent\skills\tdd\SKILL.md
  - Inputs: Decisions (no floor raise)
  - Dependencies: none (same assignment as S-1)
  - Output: fallback tests for SDK VERSION < 1.8.0 and for a failed adapter protocol probe, both keeping the original selection and startup order
  - Owner: thoth-worker (same assignment as S-1)
  - Writes: pi-packages/pi-subagents/**
  - Interface boundaries: peer ranges unchanged
  - Focused check and PASS evidence: test with no protocol handle shows pre-start verification path and a single diagnostic, dispatch not failed
  - Return milestone: with S-1
  - Stop / reassessment: none expected
  - Commit: 1097e622
- [x] S-5: Installer migrates stale Context7 grants
  - Outcome: installed managed lists carry `mcp__context7` instead of the two retired aliases; other entries intact; backup kept
  - Known entrypoints: src/cli/pi-resources.ts (268–337, 457–476), src/harness/writers/pi-agent.ts, src/cli/pi-resources.test.ts
  - SKILLS: tdd C:\Users\EremesNG\.pi\agent\skills\tdd\SKILL.md; simplify C:\Users\EremesNG\.pi\agent\skills\simplify\SKILL.md
  - Inputs: Log history; Decisions
  - Dependencies: none (independent of S-1..S-4; different writer surface)
  - Output: sync migration and tests; docs/agent update if it documents Context7 tool names
  - Owner: thoth-worker
  - Writes: src/cli/pi-resources.ts, src/cli/pi-resources.test.ts, src/harness/writers/pi-agent.ts (only if needed), docs/agent/** (Context7 mentions only)
  - Interface boundaries: existing override preservation and backup conventions
  - Focused check and PASS evidence: pi-resources tests: aliases replaced, dedup, other entries and order preserved, backup created, idempotent second run
  - Return milestone: tests green
  - Stop / reassessment: migration conflicts with override preservation rules
  - Commit: d22b7336

## Authorization

Accepted values: Plan review: `OKAY | SKIPPED`; Plan review selection:
`EXPLICIT_REVIEW | EXPLICIT_SKIP | DEFAULT_REVIEW_AFTER_3`; Implementation:
`AUTHORIZED`. Put notes on separate lines below the fields, never on field lines.

**Plan review**: OKAY
**Plan review selection**: EXPLICIT_REVIEW
User selected "Revisar el plan con Oracle". Rounds 1–3 REJECT (valid verdicts); after escalation the user chose "Limitar el descubrimiento MCP, no el primer turno"; round 4 OKAY, task subtask_thoth-oracle_1796321090974_55d8b639, valid plan-review verdict.
**Implementation**: AUTHORIZED
User selected "Implementar" on 2026-12-03 after plan-review OKAY.

## Verification

Accepted values: Reviewer: `oracle`; Independent from implementer: `Yes`;
Verdict: `PASS`; Reviewed record SHA-256: 64 lowercase hex characters hashing
exact UTF-8 bytes before the case-sensitive `## Authorization` heading. Use
exactly one SHA field line; put notes on separate lines below the fields.

**Reviewer**: oracle
**Independent from implementer**: Yes
**Verdict**: PASS
**Reviewed record SHA-256**: a8d4b71d54ba0d70ae5331818d885761ec299af8d5af70e6acc8d934fb82db93
Rounds 1–2 FAIL repaired (f6924843, 43c02de6, f3ec42a0); round 3 PASS by the same Oracle task subtask_thoth-oracle_1796332259007_9c2d668c. R-1 and R-3 passed in round 1, R-2 in round 2, R-4 in round 3.

**Oracle envelope**:

```thoth-result
{
  "schemaVersion": 1,
  "role": "oracle",
  "status": "complete",
  "conclusion": "PASS: the R-4/S-5 blocker is resolved. The shipped defaults no longer introduce a Context7 proxy that bypasses an explicit denial.",
  "evidence": [
    {"id":"E1","kind":"source","locator":"f3ec42a0; src/cli/pi-resources.ts:339–350,507–557","claim":"The guard compares installed grants with the final proposal after default advancement, Librarian merge, and alias migration, before queuing writes or retirements.","basis":"observed","uncertainty":""},
    {"id":"E2","kind":"countercheck","locator":"src/cli/pi-resources.ts; shipped pi/agents assets","claim":"The original countercheck added no proxy, emitted the denial diagnostic, and left Explorer and the live Librarian byte-for-byte unchanged. Removing the denial allowed migration and retained the Librarian backup.","basis":"observed","uncertainty":"Used a temporary Pi root; no live MCP calls."},
    {"id":"E3","kind":"test","locator":"src/cli/pi-resources.test.ts","claim":"All 116 tests passed.","basis":"observed","uncertainty":"Focused installer suite only; unchanged runner suites were not rerun."}
  ],
  "verification": [
    {"check":"R-4/S-5 round-2 blocker and repair regressions","method":"Review the repair diff, rerun the shipped-asset countercheck with a no-denial control, and run the installer suite","outcome":"pass","evidenceIds":["E1","E2","E3"],"reason":"Conflicts preserve the installed definition and live source; ordinary migration and backup still work."}
  ],
  "risks": [],
  "openQuestions": [],
  "nextAction": "Root → archive-stage validation",
  "review": {
    "kind": "final-verification",
    "verdict": "PASS",
    "reviewedRecord": ".thoth/changes/subagent-mcp-tools.md",
    "reviewedRecordSha256": "a8d4b71d54ba0d70ae5331818d885761ec299af8d5af70e6acc8d934fb82db93"
  }
}
```

After PASS, root pastes the Oracle's unchanged final-verification envelope here.

- S-1: PASS | pi-subagents mcp-discovery-real-sdk (stock adapter 7.0.1, real SDK) | private-scope server proxy active before first turn; child-only glob; denied MCP sibling; ask_orchestrator kept with remove ask* (1097e622)
- S-2: PASS | mcp-discovery-real-sdk timing/teardown cases | dropped only after discovery with outcomes; deadline handoff without adapter wait; transports closed with stalled hook; non-MCP unchanged (1097e622)
- S-3: PASS | mcp-discovery-real-sdk trust cases + lean-resources-trust | ask+approval, ask without approval, allow+trusted, untrusted, nested explicit distrust blocked (1097e622, f6924843)
- S-4: PASS | mcp-discovery-real-sdk fallback cases | SDK < 1.8.0 and failed probe keep selection/order with one diagnostic (1097e622)
- S-5: PASS | src/cli/pi-resources.test.ts (116) + Oracle shipped-asset countercheck | aliases → mcp__context7, dedup/order/backup/idempotent; no widening against denials of either alias or proxy (d22b7336, 43c02de6, f3ec42a0)
- Source: .thoth/specs/pi-ecosystem/spec.md | sha256:ce74c8b18e85010e51a037b16ddb88254cb079235f0f30d0badc0c60e453937c
- Source: .thoth/specs/cli-installation/spec.md | sha256:ee3942d40a6b3d8cb621a57aa66c9cf27fc2b790051d69d65086416f7b086c3e

Set Archive to `READY` after recording the final PASS and evidence for every S-n.

**Archive**: READY
