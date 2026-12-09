# Change: agy-usage-passthrough

**Classification**: substantial
**Scope**: coordinated
**Uncertainty**: medium
**Risk**: medium

## Log

Verbatim request (2026-12-06):

> Aun tenemos que mejorar como estamos mostrando los datos de los subagentes que utilizan el agy bridge C:\Users\EremesNG\AppData\Local\Temp\orca-paste-1796582889734-046b304d-8d05-4c41-aee7-47571058a8c8.png
> C:\Users\EremesNG\AppData\Local\Temp\orca-paste-1796582928268-d4f61752-446d-424d-b5db-3256c2ddf51a.png
> C:\Users\EremesNG\AppData\Local\Temp\orca-paste-1796582946865-0a0b4af9-1cbc-4fff-9ced-42f8d53782ee.png

Follow-ups (verbatim): "Igual está raro que un agente ACP no de esos datos no?"; "Porque estamos batallando tanto, el ACP deberia proporcionarnos todo lo necesario creo yo"; "Bien, eso en ACP, si el usuario decide cambiar a stream-json hay que investigar ahí también"; "Aunque los modelos no tengan precio en la tabla, quiero mostrar un precio calculado de API, en todos los casos"; "Quiero volver a poner sobre la mesa el uso de https://models.dev/".

Screenshots: `/subagents` Metrics for a thoth-designer child on `antigravity/gemini-4-neon` (attempt 3): Context `1.3M / 1.0M (127%)` at Turns 0, then `809 / 1.0M (0%)` at Turns 1; Input/Output/Cache session-lifetime while Turns attempt-local; Cost `$0.0000`.

Exploration (Explorer, read-only):
- Bridge ACP: driver carries occupancy in `total_tokens` (`src/acp/driver.ts:510–515,910–948`) but `toPiUsage` (`src/stream-events.ts:120–138`) recomputes `totalTokens` from billing fields; overflow guard rewrites input/cacheRead after pricing (`src/provider.ts:1492–1495`). `src/acp/events.ts:30–55` drops `used:0`, `size` and `cost`. The estimate gate (`driver.ts:924–941`) is connection-wide. Thought tokens are not mapped.
- Viewer: tokens/cost from child `getSessionStats()`, context from `getContextUsage()`; Turns counts attempt-local `turn_end` (`pi-subagents/src/runner/snapshot-builder.ts:67–79,117–218`); Metrics labels at `src/ui/subagents-history-panel.ts:905–930`; `task.attempt` available.
- Live ACP probe (agy 1.5.25, gemini-4-neon, 2 prompts; capture `%TEMP%\agy-acp-probe-ht46nvPE\rpc-redacted.jsonl`): `usage_update.used` 0→4691→4743, then 4843; `size` 1048576; no `cost`. `session/prompt` usage per prompt (not cumulative): turn 1 input 6781 / output 177 / thought 126 / cacheRead 2476 / cacheWrite 0 / total 9434; turn 2 2150/18/16/2675/0/4843; `totalTokens = input + output + cacheRead`, thought separate.
- Live stream-json probe (same model, `--effort low`, 2 prompts in one process; capture `%TEMP%\agy-streamjson-neon-probe-1796583937761\stream.ndjson`): per-step usage on `agent_response` DONE (`input_tokens` excludes cache; `total_tokens = input + output`); `result` usage cumulative across prompts in the process; no occupancy, cost or cache-write fields. Bridge overwrites step usage with the next step, drops thinking tokens and never emits result usage (`src/driver.ts:620–641,707–727`).
- Pricing: Pi 1.8 bundled catalog (generated from models.dev) already prices `google/gemini-4-{neon,carbon,hydrogen,argon}` and `anthropic/claude-{opus,sonnet}-5-5`; the zero is a bridge lookup miss in `src/pricing.ts:5–30,48–58`. models.dev `api.json` (~6.8 MB) prices the same rows under `provider.models[id].cost`; Orchestrator slugs (`gemini-pro-orchestrator`, `-neon`, `-argon`) have no entry anywhere. Root CLI `src/cli/model-catalog/` fetches models.dev with ETag but is not a bridge dependency and drops `cost`.

Progress: Units committed — C bce764cd (S-5), A 7106fd45 (S-1/S-2/S-3/S-6), B 5be7de82 (S-4).
Final verification round 1 (Oracle subtask_thoth-oracle_1796587415219_83409e1c, record digest d730aa1f…, valid verdict FAIL): R-1 passed. Open outcomes: (1) R-3/S-2 — an escalated park whose original prompt settles before Pi returns the tool result loses the original handle's trailing billing on both engines (ACP 200/300, stream-json 210/310; provider.ts:915–921,1838–1841,2123–2135); repair: claim the original handle's unbilled usage once without reviving/rebinding the stale conversation, test both engines → Unit A owner. (2) R-2/S-4 — models.dev refresh parses/indexes/serializes the ~6.8 MB catalog on Pi's event loop (~24 ms stall); repair: move bulk work off the event loop and persist/publish only a compact rates snapshot → Unit B owner.
Repairs (round 1 FAIL): R-3/S-2 settled escalated-park billing claimed once → a50571f6; R-2/S-4 models.dev fetch/parse/index/write moved to an inline worker thread, compact rates-only cache → b98b63dc. Root checks: bridge typecheck pass, `pnpm run test --maxWorkers=4` 111 files / 2137 passed / 5 skipped; root `pnpm run check:ci` exit 0.
Final verification round 2 (same Oracle, digest a6a3db05…, valid verdict FAIL): round-1 R-2/R-3 repairs passed. Open outcome: R-1/S-6 regression from a50571f6 — deferred settled-park raw input folded into the current message's emitted input (provider.ts:1500–1514) makes Pi's isContextOverflow fire falsely on a later ACP prompt without positive `used` (1.1M deferred + 200 current at a 1M window); repair: price deferred tokens from raw counts but keep them from changing the current prompt's overflow classification; test false-overflow and genuine current overflow → Unit A owner.
Repair (round 2 FAIL): deferred settled-park usage priced once from raw counts; its tokens are emitted only when they cannot change Pi's overflow/gauge, else cost-only → 1dc7d9a8. Worker: full bridge suite --maxWorkers=4 111 files / 2140 passed / 5 skipped; root: typecheck pass, focused usage/cost/stream/late-result suites 92/92.

## Specs

### Intent

`/subagents` (and any Pi surface) shows correct data for Antigravity-backed sessions: context occupancy taken from what the agy wire protocol reports, billing tokens taken per prompt from the wire without loss or double counting, an API-equivalent cost for every message that has tokens, and Metrics labels that state each value's scope.

### Non-goals

- No "unpriced"/provenance marker, no pi-core or pi-thoth-theme footer changes (superseded by the always-priced decision).
- No consumption of ACP `usage_update.cost` (agy does not emit it).
- No change to Turns semantics (stays attempt-local) or to session-lifetime token totals in pi-subagents.
- No change to compaction rotation, tool proxying or other bridge behavior beyond usage mapping and pricing.
- No bridge-owned numeric price table; numeric rates come only from Pi's catalog or models.dev.

### Acceptance

- S-1: ACP: the assistant message `usage.totalTokens` equals the latest positive `usage_update.used` received for that prompt (a `0` update is ignored because Pi treats `totalTokens: 0` as absent); the driver estimate is used only when that prompt received no positive `used`, decided per prompt (not connection-wide); with the screenshot pattern, the gauge never exceeds the window when `used` is within it.
- S-2: Billing per Pi assistant message comes from wire usage without loss or double counting. ACP: the prompt's `session/prompt` usage (input, output + thought, cacheRead, cacheWrite) is attributed to the Pi message that ends the prompt; Pi messages ending at a parked tool call before the prompt finishes carry occupancy but zero billing tokens. stream-json: each Pi message carries the sum of the model steps completed since the previous emitted message (thinking billed as output); cumulative `result` usage is never added on top. Two consecutive prompts in one process, a parked continuation, and a conversation continuation each bill every wire token exactly once. Cost is computed from these raw billing counts.
- S-3: stream-json: `usage.totalTokens` equals the last completed model step's `input + cacheRead + output`, not a cumulative or summed value.
- S-6: Emitted Pi usage stays overflow-compatible on both engines: when raw `input + cacheRead` exceeds the model window but wire occupancy fits it, the emitted `input`/`cacheRead` are scaled down to the occupancy (the existing ACP clamp, extended to stream-json) after cost is computed from raw counts; otherwise emitted fields stay raw. Two genuine-overflow paths remain intact: (a) silent overflow — raw `input + cacheRead` above the window with occupancy also above it (or absent) is emitted raw, so Pi's `isContextOverflow` fires; (b) threshold compaction — occupancy above the window or the compaction threshold (e.g. output pushing it over) is carried in `totalTokens`, so Pi's threshold-compaction check fires even though `isContextOverflow` does not.
- S-4: No Antigravity slug resolves to "no rates". Rates resolve by: agy slug → Pi bundled catalog (effort suffix stripped; `gemini-*` → `google/`, `claude-*` → `anthropic/`) → models.dev provider catalog from an on-disk cache (bounded fetch with ETag, timeout and size cap, refreshed off the startup and turn path) → Orchestrator proxy to its named model (`-neon` → gemini-4-neon, base → gemini-4-carbon, `-argon` → gemini-4-argon) → terminal proxy: an ordered candidate list per family (unresolved `claude-*`: `anthropic/claude-sonnet-5-5` first; any other slug: `google/gemini-4-carbon` first), taking the first candidate present in the installed Pi bundled catalog, each list ending with a model verified present in the bundled catalog of the bridge's minimum supported Pi (`@earendil-works/pi-ai@1.5.0`), so pricing works offline on every supported Pi. A message whose billing tokens include any priced component carries a non-zero cost; a component whose resolved catalog rate is genuinely zero or omitted (e.g. Neon cache write) stays zero.
- S-5: The `/subagents` Metrics tab labels scope: Turns shows the current attempt (e.g. `Turns (attempt 3)`), token and cost rows state they are session totals, and the header/list remain consistent with those values.

## Decisions

- User (2026-12-06): fix occupancy in the bridge, ACP-first passthrough with heuristics only as fallback; cover stream-json too.
- User: always show an API-calculated price, even for models missing from the table (supersedes the earlier "show —" choice and memory fb954771's "hydrogen stays unpriced").
- User: price source = Pi catalog first, models.dev as fallback (cache + ETag, off startup path).
- User: Orchestrator slugs priced by proxy to their named model.
- User: keep tokens session-total and Turns attempt-local, label the scope.
- Root: keep the ACP overflow clamp (spec "rotates its agy conversation after Pi compaction") but apply it only after cost is computed from raw counts; occupancy is the gauge value. Plan-review round 1 (Oracle REJECT) showed Pi 1.8 treats `totalTokens: 0` as absent and detects silent overflow from `input + cacheRead`, so Pi overflow compatibility takes precedence over exact emitted billing fields (S-6); cost always uses raw counts.
- Root: ACP prompt usage arrives only at prompt end, so parked-tool Pi messages carry occupancy and zero billing; the prompt-ending message carries the whole prompt's billing (S-2).
- Root: terminal pricing proxies are ordered lists starting with `anthropic/claude-sonnet-5-5` for unresolved `claude-*` and `google/gemini-4-carbon` for anything else, each ending with a model present in Pi 1.5.0's bundled catalog (round 2 found gemini-4-carbon absent there; the bridge peer floor is Pi >=1.5.0); genuine zero catalog rates stay zero (S-4).
- Root: overflow has two Pi paths — silent overflow uses raw `input + cacheRead`; threshold compaction uses `totalTokens` occupancy (round 2 SDK probe) — S-6 tests both.
- Root: thought tokens are billed as output (Gemini bills thinking at output rate; wire reports them separately).

## Risks

- R-1: Changing `totalTokens`, estimate gating or the clamp can cause false context overflow or suppress a real one, breaking Pi compaction or the compaction-rotation guarantee (S-1, S-3, S-6).
- R-2: models.dev fallback can add startup/turn latency, hang offline, or hold a ~7 MB payload in memory; it must never block a turn or registration (S-4).
- R-3: Per-message billing attribution can double count or drop usage across stream-json cumulative `result`s, multi-step prompts, parked tool round trips or continuations (S-2).

## Deltas

- `MODIFIED pi-ecosystem` **Subscription provider cost and on-demand quota** — the Antigravity bridge MUST report an API-equivalent message cost from raw billing tokens for every message, resolving rates from Pi's bundled catalog, then a cached models.dev provider catalog, then a proxy model for Orchestrator slugs, then an offline-available terminal proxy model, so no slug is unpriced, without a bridge-owned numeric price table; the Junie bridge MUST report per-message cost from Junie usage deltas, the theme MUST treat `antigravity` and `junie` as default subscription providers, and provider quota MUST only be fetched on demand through `/agy quota`, `/claude quota` and `/junie quota`, never periodically, and `/junie quota` MUST NOT spend model inference.
  - GIVEN an Antigravity session on a slug absent from the bridge's former mapping (e.g. gemini-4-neon or gemini-pro-orchestrator-neon) and a Junie session; WHEN turns complete and the user runs `/claude quota` and `/junie quota`; THEN each Antigravity message cost equals catalog rates for its billing tokens (proxy model for Orchestrator), Junie message cost equals its usage delta, the status line marks both `(sub)`, and each quota command prints without sending a model prompt .
- `ADDED pi-ecosystem` **Antigravity bridge maps wire usage to occupancy and billing** — The Antigravity bridge MUST set assistant `usage.totalTokens` to wire-reported context occupancy (ACP latest positive `usage_update.used`; stream-json last step input + cacheRead + output), MUST bill each wire token exactly once across Pi messages (ACP prompt usage on the prompt-ending message; stream-json steps since the previous message) with thought tokens billed as output, MUST keep emitted input/cacheRead overflow-compatible by scaling them to in-window occupancy after pricing from raw counts, and MAY estimate only fields the wire omitted for that prompt.
  - GIVEN an ACP prompt whose usage_update reports used 4743 and whose prompt usage reports input 6781, output 177, thought 126, cacheRead 2476; WHEN the assistant message is emitted; THEN totalTokens is 4743, billing output is 303, and the context gauge does not exceed the window .
- `ADDED pi-ecosystem` **Subagent metrics label their scope** — The `/subagents` Metrics view MUST label Turns with the current attempt and token and cost rows as session totals.
  - GIVEN a continued subagent task on attempt 3; WHEN the user opens its Metrics tab; THEN Turns is labelled with attempt 3 and Input, Output, Cache and Cost are labelled as session totals .

## Plan

Approach: Unit A (bridge usage mapping, rows S-1/S-2/S-3/S-6) and Unit C (pi-subagents Metrics labels, S-5) run in parallel on disjoint surfaces. Unit B (pricing, S-4) starts after root accepts and commits Unit A, because it must update `tests/message-cost.test.ts:123–135` (currently asserts unmapped ids price at zero), which Unit A also edits; B keeps the existing pricing function signature used by `toPiUsage`. After B, root runs the full bridge suite as the A+B integration check, then final Oracle verification. Root commits each accepted unit separately, excluding unrelated pi-thoth-theme edits already in the worktree.

- [x] S-1: Bridge ACP occupancy mapping and per-prompt estimate gate
  - Outcome: assistant usage carries wire occupancy in totalTokens and per-prompt billing counts for ACP and stream-json, cost computed from raw counts before the overflow clamp
  - Known entrypoints: pi-packages/pi-antigravity-bridge/src/acp/events.ts:30–55, src/acp/connection.ts:348–364,590–611, src/acp/driver.ts:418–423,510–515,910–948, src/driver.ts:620–654,707–727, src/stream-events.ts:13–59,79–90,120–138, src/provider.ts:1492–1495
  - SKILLS: tdd C:\Users\EremesNG\.pi\agent\skills\tdd\SKILL.md; simplify C:\Users\EremesNG\.pi\agent\skills\simplify\SKILL.md
  - Inputs: live probe values in Log; spec requirement "Antigravity bridge rotates its agy conversation after Pi compaction" (clamp kept)
  - Dependencies: none
  - Output: code + tests covering S-1 (with rows S-2, S-3, S-6 in the same Worker assignment) and R-1, R-3
  - Owner: thoth-worker
  - Writes: pi-packages/pi-antigravity-bridge/src/{acp/events.ts,acp/connection.ts,acp/driver.ts,driver.ts,stream-events.ts,provider.ts}, tests/{acp-events,acp-driver,message-cost,stream-roundtrip}.test.ts and new usage-mapping tests; not pricing.ts
  - Interface boundaries: existing pricing function signature consumed by toPiUsage; Pi Usage type
  - Focused check and PASS evidence: bridge package tests and typecheck pass; tests assert probe-shaped fixtures (ACP used 0→4691→4743 with prompt usage 6781/177/126/2476 → totalTokens 4743, output 303; a prompt with only `used:0` falls back to the estimate, never `totalTokens: 0`); per-prompt estimate gate (exact usage on prompt 1 does not suppress the estimate for a later prompt lacking usage); a test feeds the emitted usage to Pi 1.8's installed context/overflow functions (as in the plan review's SDK probe) and shows the gauge equals occupancy
  - Return milestone: all bridge mapping tests green with diff summary
  - Stop / reassessment: pricing signature change needed, or Pi overflow semantics conflict with the clamp spec
  - Commit: 7106fd45
- [x] S-2: Per-prompt billing tokens for ACP and stream-json without double counting
  - Outcome: billing counts per assistant message equal that prompt's wire usage (ACP prompt usage with thought as output; stream-json summed step usage), cumulative result never re-added
  - Known entrypoints: same as the S-1 row, especially src/driver.ts:620–654,707–727 and src/stream-events.ts:120–138
  - SKILLS: tdd C:\Users\EremesNG\.pi\agent\skills\tdd\SKILL.md; simplify C:\Users\EremesNG\.pi\agent\skills\simplify\SKILL.md
  - Inputs: live probe values in Log
  - Dependencies: none; same Worker assignment as the S-1 row (shared files)
  - Output: code + tests covering S-2 and R-3
  - Owner: thoth-worker
  - Writes: same as the S-1 row
  - Interface boundaries: same as the S-1 row
  - Focused check and PASS evidence: tests with the probe's stream-json steps (14499/182/122/0, 2455/26/17/12274, then 2158/39/30/12680) and no Pi park give prompt 1 billing 16954 input / 347 output / 12274 cacheRead and prompt 2 2158 / 69 / 12680 despite cumulative results; an ACP prompt with one parked Pi tool call yields a first message with occupancy and zero billing and a final message with the full prompt billing (sum over both = wire usage once); a stream-json park splits steps across the two messages with the same total
  - Return milestone: with the S-1 row
  - Stop / reassessment: as the S-1 row
  - Commit: 7106fd45, a50571f6, 1dc7d9a8
- [x] S-3: stream-json occupancy from the last model step
  - Outcome: stream-json assistant usage.totalTokens equals last step input + cacheRead + output
  - Known entrypoints: src/driver.ts:620–654, src/stream-events.ts:13–59,120–138
  - SKILLS: tdd C:\Users\EremesNG\.pi\agent\skills\tdd\SKILL.md
  - Inputs: stream-json probe values in Log
  - Dependencies: none; same Worker assignment as the S-1 row
  - Output: code + tests covering S-3 and R-1
  - Owner: thoth-worker
  - Writes: same as the S-1 row
  - Interface boundaries: same as the S-1 row
  - Focused check and PASS evidence: test asserts prompt 1 totalTokens 14755 (2455 + 12274 + 26) and prompt 2 14877 (2158 + 12680 + 39)
  - Return milestone: with the S-1 row
  - Stop / reassessment: as the S-1 row
  - Commit: 7106fd45
- [x] S-6: Overflow-compatible emitted usage on both engines
  - Outcome: emitted input/cacheRead scaled to in-window occupancy after raw-count pricing (ACP clamp kept, extended to stream-json); genuine overflow left raw
  - Known entrypoints: src/stream-events.ts:120–138, src/provider.ts:1423–1442,1492–1495; Pi 1.8 dist/core/compaction/compaction.js:65–79 and pi-ai dist/utils/overflow.js:156–169 (read-only reference)
  - SKILLS: tdd C:\Users\EremesNG\.pi\agent\skills\tdd\SKILL.md
  - Inputs: plan-review round 1 SDK probe findings in Decisions; canonical clamp requirement
  - Dependencies: none; same Worker assignment as the S-1 row
  - Output: code + tests covering S-6 and R-1
  - Owner: thoth-worker
  - Writes: same as the S-1 row
  - Interface boundaries: same as the S-1 row
  - Focused check and PASS evidence: tests run Pi 1.8's installed functions on emitted usage (1M window): raw input+cacheRead 1.3M with occupancy 14755 → `isContextOverflow` false, gauge 14755, cost equals raw-count price; raw input+cacheRead 1.1M with occupancy 1.1M → `isContextOverflow` true; input 980000 + output 40000 (occupancy 1020000) → `isContextOverflow` false but threshold compaction true; same for a stream-json multi-step sum; existing compaction-rotation tests still pass
  - Return milestone: with the S-1 row
  - Stop / reassessment: Pi overflow semantics cannot be satisfied by scaling emitted fields
  - Commit: 7106fd45, 1dc7d9a8
- [x] S-4: Pricing resolver with Pi catalog, models.dev cache fallback and proxies
  - Outcome: every slug resolves to catalog rates (exact, models.dev, Orchestrator proxy or terminal proxy); models.dev fallback cached on disk and refreshed without blocking; genuine zero component rates preserved
  - Known entrypoints: pi-packages/pi-antigravity-bridge/src/pricing.ts:5–58, src/models.ts (slug parsing, models-cache.json pattern), reference only src/cli/model-catalog/index.ts:70–149
  - SKILLS: tdd C:\Users\EremesNG\.pi\agent\skills\tdd\SKILL.md; simplify C:\Users\EremesNG\.pi\agent\skills\simplify\SKILL.md
  - Inputs: models.dev mapping table and endpoint shape in Log; user decisions; terminal-proxy and genuine-zero decisions
  - Dependencies: Unit A rows (S-1, S-2, S-3, S-6) accepted and committed by root
  - Output: code + tests covering S-4 and R-2
  - Owner: thoth-worker
  - Writes: pi-packages/pi-antigravity-bridge/src/pricing.ts, new src/models-dev-pricing.ts (or similar), their tests, tests/message-cost.test.ts (only the unmapped-price assertions, currently ~123–135, as left by Unit A); README/CHANGELOG pricing note in the package
  - Interface boundaries: keep the pricing function signature used by stream-events.ts toPiUsage
  - Focused check and PASS evidence: tests show neon/hydrogen/carbon/argon/claude-5-5 effort slugs priced from Pi catalog, Orchestrator proxies, unknown `claude-*` and unknown non-claude slugs priced by terminal proxies with no cache and no network, including a test where the installed catalog lacks the first candidates and the floor candidate is used; the Worker verifies each list's floor candidate exists in `@earendil-works/pi-ai@1.5.0`'s bundled catalog (npm pack/inspect in a %TEMP% dir, evidence in the return) and stops if none qualifies, models.dev fallback from a fixture cache, background refresh never awaited by registration or a turn, timeout/size cap honored, Neon cache-write component stays zero; full bridge suite (A+B integration) and package typecheck pass
  - Return milestone: resolver tests green with diff summary
  - Stop / reassessment: Pi catalog API unavailable in bridge, or fetch must run on the startup path
  - Commit: 5be7de82, b98b63dc
- [x] S-5: /subagents Metrics scope labels
  - Outcome: Metrics tab labels Turns with attempt and token/cost rows as session totals
  - Known entrypoints: pi-packages/pi-subagents/src/ui/subagents-history-panel.ts:900–930, types.ts:522
  - SKILLS: tdd C:\Users\EremesNG\.pi\agent\skills\tdd\SKILL.md
  - Inputs: screenshot layout; user decision "Etiquetar el alcance"
  - Dependencies: none
  - Output: label changes + panel test updates
  - Owner: thoth-designer
  - Writes: pi-packages/pi-subagents/src/ui/subagents-history-panel.ts and its panel tests
  - Interface boundaries: runtime metrics data unchanged
  - Focused check and PASS evidence: pi-subagents panel tests and typecheck pass with new labels asserted
  - Return milestone: tests green with rendered label sample
  - Stop / reassessment: label change requires runtime metric changes
  - Commit: bce764cd

## Authorization

Accepted values: Plan review: `OKAY | SKIPPED`; Plan review selection:
`EXPLICIT_REVIEW | EXPLICIT_SKIP | DEFAULT_REVIEW_AFTER_3`; Implementation:
`AUTHORIZED`. Put notes on separate lines below the fields, never on field lines.

**Plan review**: OKAY
**Plan review selection**: EXPLICIT_REVIEW
**Implementation**: AUTHORIZED

Plan review: Oracle task subtask_thoth-oracle_1796584575005_be73d8d7; round 1 REJECT, round 2 REJECT, round 3 OKAY (validated thoth-gate-verdict, plan-review, record bound). Oracle notes viable floor proxies google/gemini-3.1-pro-preview and anthropic/claude-sonnet-4-6 (present in pi-ai 1.5.0 and 1.8.0).

## Verification

Accepted values: Reviewer: `oracle`; Independent from implementer: `Yes`;
Verdict: `PASS`; Reviewed record SHA-256: 64 lowercase hex characters hashing
exact UTF-8 bytes before the case-sensitive `## Authorization` heading. Use
exactly one SHA field line; put notes on separate lines below the fields.

**Reviewer**: oracle
**Independent from implementer**: Yes
**Verdict**: PASS
**Reviewed record SHA-256**: 31d1c5630a1e4053967d7e23d20fea808dcb5ea5470c22578c9892d68db8da82

Final verification: Oracle subtask_thoth-oracle_1796587415219_83409e1c; round 1 FAIL (R-2, R-3), round 2 FAIL (R-1 regression), round 3 PASS; validated thoth-gate-verdict recordDigest match.

**Oracle envelope**:

```thoth-result
{
  "schemaVersion": 1,
  "role": "oracle",
  "status": "complete",
  "conclusion": "PASS: <REDACTED> billing no longer changes the current prompt’s overflow classification or context gauge. Full deferred cost is retained and charged once.",
  "evidence": [
    {"id":"record","kind":"digest","locator":".thoth/changes/agy-usage-passthrough.md","claim":"Independently verified the record-prefix digest and reviewed the repair diff through 1dc7d9a8.","basis":"observed","uncertainty":""},
    {"id":"focused","kind":"test","locator":"pi-packages/pi-antigravity-bridge/tests/usage-mapping.test.ts:262-365","claim":"Four focused suites passed (119 tests). The round-2 case kept gauge 202 without overflow and collected the full deferred charge. Genuine overflow still fired with absent or over-window occupancy; both engines retained exact settled-park totals without duplicate billing.","basis":"observed","uncertainty":"Full bridge suite and live model calls were not rerun."},
    {"id":"boundary","kind":"reproduction","locator":"pi-packages/pi-antigravity-bridge/src/provider.ts:1500-1523","claim":"Independent provider probes confirmed that deferred cost does not invent a gauge for a message without usage, does not prevent threshold compaction at 990,000 of 1M tokens, and preserves the current prompt’s clamp and the retired prompt’s original model price.","basis":"observed","uncertainty":"Deterministic driver fixtures using the installed Pi SDK."}
  ],
  "verification": [
    {"check":"Record binding","method":"SHA-256 of exact bytes before Authorization","outcome":"pass","evidenceIds":["record"],"reason":""},
    {"check":"Round-2 R-1/S-6 finding and repair regressions","method":"Focused Vitest rerun and independent provider probes","outcome":"pass","evidenceIds":["focused","boundary"],"reason":"False overflow is prevented without masking genuine overflow or threshold compaction."}
  ],
  "risks": [],
  "openQuestions": [],
  "nextAction": "Root → archive-stage validation.",
  "review": {
    "kind": "final-verification",
    "verdict": "PASS",
    "reviewedRecord": ".thoth/changes/agy-usage-passthrough.md",
    "reviewedRecordSha256": "31d1c5630a1e4053967d7e23d20fea808dcb5ea5470c22578c9892d68db8da82"
  }
}
```

After PASS, root pastes the Oracle's unchanged final-verification envelope here.

- S-1: PASS | tests/usage-mapping.test.ts ACP fixtures + bridge suite | used 0→4691→4743 gives totalTokens 4743; only-zero prompt uses estimate; per-prompt gate (7106fd45); suite 111 files / 2140 passed
- S-2: PASS | tests/usage-mapping.test.ts billing fixtures | stream-json 16954/347/12274 and 2158/69/12680 despite cumulative results; ACP output 303; parked and settled-park totals 300/300, 310/310 exactly once (7106fd45, a50571f6, 1dc7d9a8); Oracle R-3 PASS
- S-3: PASS | tests/usage-mapping.test.ts stream-json occupancy | totalTokens 14755 and 14877 (7106fd45)
- S-4: PASS | tests/pricing.test.ts, tests/models-dev-pricing.test.ts, message-cost/stream-roundtrip | Pi catalog, models.dev worker cache, Orchestrator and terminal proxies (floors gemini-3.1-pro-preview, claude-sonnet-4-6 verified in pi-ai 1.5.0); refresh off main thread (5be7de82, b98b63dc); Oracle R-2 PASS
- S-5: PASS | pi-subagents vitest test/ui (282/282) | Turns (attempt N) and (session) labels asserted for attempts 1 and 3 (bce764cd)
- S-6: PASS | tests/usage-mapping.test.ts with Pi 1.8 isContextOverflow/threshold compaction | 1.3M raw/14755 no overflow; 1.1M/1.1M overflow; 980000+40000 threshold only; deferred billing cannot change classification (7106fd45, 1dc7d9a8); Oracle R-1 PASS
- Source: .thoth/specs/pi-ecosystem/spec.md | sha256:07f1dfea06e11a9112c2afb64b21fc346b24f42e646e86243f8b25a91c03023b

Set Archive to `READY` after recording the final PASS and evidence for every S-n.

**Archive**: READY
