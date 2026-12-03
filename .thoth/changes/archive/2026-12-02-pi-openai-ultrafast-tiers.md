# Change: pi-openai-ultrafast-tiers

**Classification**: substantial
**Scope**: local
**Uncertainty**: medium
**Risk**: medium

## Log

Verbatim request: "Y para agregar las variantes ultrafast en el plugin de pi, es posible?" followed by "Si hay que implementarlo y buscar la manera de poner los costos correctos, investiga".

- Explore (explorer ses_dc63ce64dffev8YKqtb1Y3VNOk): OpenCode `-ultrafast` = base model ID + `service_tier: "ultrafast"`, reasoning effort unchanged. OpenAI documents Ultrafast for Responses and Codex (HTTP + WebSocket) on gpt-6.2-astra, gpt-6.2-sol, gpt-6-astra, gpt-6.1-sol. Pi 1.7.0 applies `onPayload` before sending on both adapters and has no batched virtual-model API.
- Explore (explorer ses_dc6384fe2ffeQGy58Sts8qxACY): official API pricing. Fast/Priority = 2x Standard for the four models. Ultrafast: gpt-6.2-astra/sol 3x until 2027-02-28 and 6x from 2027-03-01 (Pacific time); gpt-6-astra and gpt-6.1-sol 6x. Above 272,000 input tokens input/cache double and output is 1.5x the same tier's short rate. The response `service_tier` reports the tier actually applied; Pi 1.7.0 exposes it only via `provider_stream_event`, not on `AssistantMessage`. Current `pricing.ts:8–36` rescales Pi's Standard cost using the requested tier only, and the existing gpt-5.5 2.5x multiplier matches the API.
- Resolve (user, question tool): subscription providers (openai-codex) show the API-equivalent cost, consistent with Pi's existing `(sub)` display. Cost uses the actual response tier; when the response carries none, it falls back to the requested tier. The same rule applies to `-fast`.
- Plan review round 1 (oracle ses_dc632f8d2ffegUNG68KaWHGsOF): REJECT, 2 findings (Codex `default` conflict; request-scoped fallback attribution). Root repaired Decisions, S-2, S-4 and the S-4 task row.
- Implementation (worker ses_dc62fa39bffe7ZxlR6Dx8pa7SB): S-1..S-4 implemented test-first; root re-ran pi-openai-fast tests 88/88, typecheck exit 0, check:ci exit 0; committed a95e0c56.
- Final verification round 1 (oracle ses_dc625969bffeIUX3gtd6oZ5nrK): FAIL, valid verdict. F1 (R-2/S-2): an interposed same-ID foreign payload consumes the armed token (payload.ts:33–43). F2 (R-1/S-4): a direct route between foreground patch and message_end erases the bound tier (index.ts:26–36). Routed to worker for repair / S-2 feasibility.
- Repair: F2 fixed with regression test (direct route after foreground patch keeps the bound tier); F1 accepted by user as documented Pi 1.7.0 limitation (README). Root re-ran tests 88/88, typecheck 0, check:ci 0; committed 27461fc2.
- Plan review round 2: REJECT, finding 1 closed; finding 2 open (background cache-warm terminal events can arrive during a foreground request). Root moved binding consumption to the matching foreground message_end with a responseId-keyed reported-tier map.

## Specs

### Intent

`pi-openai-fast` offers `<id>-ultrafast` virtual variants that send the physical model with `service_tier: "ultrafast"`, only for models that support Ultrafast. Displayed cost for `-fast` and `-ultrafast` turns reflects official API pricing for the tier OpenAI actually applied.

### Non-goals

- No Codex credit or quota accounting; costs stay API-equivalent.
- No change to reasoning effort, transport, retry, or compaction behavior; direct and compaction requests stay Standard as today.
- No new Pi batched registration API; registration-storm mitigation is out of scope beyond registering only eligible models.
- No splitting of aggregated cache-write TTL costs Pi does not expose.
- No unverified tiers or models (e.g. gpt-5.6-sol Ultrafast) and no version bump.

### Acceptance

- S-1: For each provider using openai-responses/openai-codex-responses, a `<id>-ultrafast` virtual model is registered exactly for physical models in the Ultrafast eligibility table (gpt-6.2-astra, gpt-6.2-sol, gpt-6-astra, gpt-6.1-sol); existing `-fast` registration is unchanged; ineligible models get no ultrafast variant.
- S-2: A user, continuation, or retry request on a `-ultrafast` variant sends the physical model ID with `service_tier: "ultrafast"`, `-fast` keeps `"priority"`, and direct, compaction, and other-package requests remain unpatched (one-shot token carries the tier and is cleared on agent end, abort and error). Accepted limitation: a same-model foreign payload interleaved while a foreground route is armed cannot be distinguished in Pi 1.7.0 and is documented in the package README, not prevented.
- S-3: Tier multipliers come from one per-model, date-aware table: Fast 2x for the four models (gpt-5.5 2.5x retained), Ultrafast gpt-6.2-astra/sol 3x before 2027-03-01T00:00 America/Los_Angeles and 6x from then, gpt-6-astra/gpt-6.1-sol 6x; the long-context rule stays derived from Pi's Standard cost (scaling preserves it).
- S-4: The final message cost is computed from the tier OpenAI reported in the response (`priority`/`fast` → Fast, `ultrafast` → Ultrafast, explicit `default` or any other value → Standard, including Codex `-fast` with explicit `default`), correlated to that response via `provider_stream_event` and `responseId`; when no tier is reported, the requested tier bound to that patched request is used. Two sequential same-model requests with different requested tiers and absent reports each get their own tier; a background cache-warm terminal response never consumes the foreground requested tier; a same-model foreign request after a route aborted before its payload is neither patched nor surcharged. Surcharge is never applied twice, `totalFromProvider` totals stay unchanged, and the existing tolerance guard keeps working.
- S-5: Tests cover S-1..S-4 (variants, payload, index, pricing incl. date boundary and downgrade/absent tier) and the package's focused tests, `pnpm run check:ci` and `pnpm run typecheck` pass.

## Decisions

- Subscription providers show the API-equivalent cost (user, 2026-12-02).
- Accepted risk (user, 2026-12-02, after final verification round 1 F1): Pi 1.7.0 exposes only the payload to before_provider_request, with no request-specific identity (model-runtime.js:757–770, agent-loop.js:128–146, sdk.js:224–228, runner.js:1080–1090). A same-model foreign payload interleaved while a foreground route is armed can take the tier; this pre-existed for `-fast`. It is documented in the README rather than prevented, pending an upstream request-scoped hook.
- Actual response tier with requested-tier fallback, applied to both `-fast` and `-ultrafast` (user, 2026-12-02).
- Ultrafast eligibility is a static table matching the OpenAI pricing table and models.dev v2; Pi's catalog exposes no capability field.
- Promotion boundary uses Pacific time per OpenAI's text (OpenCode uses UTC days; we follow the official source).
- Extension pricing does not reuse Pi 1.7.0's Codex `default` exception (that exception keys on the adapter's `requestServiceTier` option, which onPayload body replacement never sets). An explicitly reported `default` (or any non-priority/fast/ultrafast tier) means Standard; only an absent tier falls back to the requested tier. Authoritative provider totals (`totalFromProvider`) are preserved unchanged. (Plan review REJECT round 1, finding 1.)
- Requested-tier attribution is foreground-scoped: the requested tier is bound when `before_provider_request` actually patches a payload, not when the route arms the token. Raw reported tiers from terminal `provider_stream_event`s are stored keyed by `responseId` and never consume the binding. The binding is consumed only at the matching foreground assistant `message_end`, which looks up its own `responseId` for a reported tier and otherwise uses the bound requested tier. Pi 1.7.0 rejects a second foreground run (pi-agent-core agent.js:346–359), so one foreground binding is outstanding per extension instance; background cache-warm responses (pi-coding-agent cache-warmer.js:144–185) may emit terminal events at any time and only populate the reported-tier map. Reported-tier entries are pruned after their message_end or on agent end. The armed route token is cleared on agent end, abort and error so an aborted route can never patch a later foreign same-model payload. (Plan review REJECT rounds 1–2, finding 2.)

## Risks

- R-1: Wrong cost from misattributing a response's tier to another request (concurrent children, retries) or applying the surcharge twice (S-3, S-4).
- R-2: Patching requests that must stay Standard (direct, compaction, other packages' models) or sending `ultrafast` to an ineligible model (S-1, S-2). The interleaved same-model foreign payload case is an accepted, documented Pi 1.7.0 limitation (see Decisions).

## Deltas

- None.

## Plan

Approach: generalize `pi-packages/pi-openai-fast` from a single fast variant to a variant table `{ suffix, serviceTier, eligible(modelId) }`. The one-shot token stores the requested tier; `before_provider_request` sets that tier when `payload.model` matches. A `provider_stream_event` listener records the terminal `response.service_tier` keyed to the in-flight response; message-end cost rewrite uses actual tier → requested tier fallback and a per-model date-aware multiplier table in `pricing.ts`. Test first per `tdd`.

- [x] S-1: Ultrafast variant registration for eligible models only
  - Outcome: `<id>-ultrafast` virtual variants registered for the four eligible models per eligible provider, `-fast` unchanged
  - Known entrypoints: pi-packages/pi-openai-fast/src/variants.ts, pi-packages/pi-openai-fast/src/index.ts, pi-packages/pi-openai-fast/src/variants.test.ts, pi-packages/pi-openai-fast/src/index.test.ts
  - SKILLS: tdd C:\Users\EremesNG\.agents\skills\tdd\SKILL.md
  - Inputs: Log explore findings; S-1
  - Dependencies: none
  - Output: variant table + registration code and tests
  - Owner: worker
  - Writes: pi-packages/pi-openai-fast/src/**
  - Interface boundaries: pi.registerVirtualModel; pi-subagents child runtime passthrough (pi-packages/pi-subagents/src/runner/sdk-runner.ts:571–578, read-only)
  - Focused check and PASS evidence: package vitest for variants/index pass, including ineligible-model negative case
  - Return milestone: after S-1 through S-4 tests pass (single worker unit for the cohesive package change)
  - Stop / reassessment: Pi API missing or registration count regression beyond eligible models
  - Commit: a95e0c56, 27461fc2
- [x] S-2: Tier-carrying one-shot token and payload patch
  - Outcome: `-ultrafast` sends `service_tier: "ultrafast"`, `-fast` `"priority"`, unpatched routes untouched
  - Known entrypoints: pi-packages/pi-openai-fast/src/index.ts, pi-packages/pi-openai-fast/src/payload.ts, pi-packages/pi-openai-fast/src/payload.test.ts, pi-packages/pi-subagents/test/runner/providers-real-sdk.test.ts:1074
  - SKILLS: tdd (as above)
  - Inputs: S-2
  - Dependencies: S-1 variant table
  - Output: payload code and tests
  - Owner: worker
  - Writes: pi-packages/pi-openai-fast/src/**, pi-packages/pi-subagents/test/runner/providers-real-sdk.test.ts
  - Interface boundaries: before_provider_request; direct/compaction exclusions
  - Focused check and PASS evidence: payload/index tests for user/continuation/retry/direct/compaction/foreign model pass
  - Return milestone: same unit as S-1
  - Stop / reassessment: route kinds not distinguishable in Pi 1.7.0
  - Commit: a95e0c56, 27461fc2
- [x] S-3: Per-model date-aware tier multiplier table
  - Outcome: pricing table per S-3 with Pacific-time boundary
  - Known entrypoints: pi-packages/pi-openai-fast/src/pricing.ts and its tests
  - SKILLS: tdd (as above)
  - Inputs: Log pricing findings; S-3
  - Dependencies: none
  - Output: pricing code and tests (boundary just before/after 2027-03-01T08:00Z)
  - Owner: worker
  - Writes: pi-packages/pi-openai-fast/src/**
  - Interface boundaries: existing `totalFromProvider` provenance and 1e-12 tolerance
  - Focused check and PASS evidence: pricing tests pass for each model/tier and the boundary
  - Return milestone: same unit as S-1
  - Stop / reassessment: Pi base cost not Standard for a model
  - Commit: a95e0c56, 27461fc2
- [x] S-4: Actual-tier cost correction with requested-tier fallback
  - Outcome: cost uses the response-reported tier, fallback requested tier, no double surcharge
  - Known entrypoints: pi-packages/pi-openai-fast/src/index.ts, pi-packages/pi-openai-fast/src/pricing.ts, tests
  - SKILLS: tdd (as above)
  - Inputs: S-4; Pi provider_stream_event docs (pi v1.7.0 docs/extensions.md:899–910)
  - Dependencies: S-2, S-3
  - Output: stream-event tier capture, correlation, and tests for upgrade/downgrade/absent tier and concurrency
  - Owner: worker
  - Writes: pi-packages/pi-openai-fast/src/**
  - Interface boundaries: provider_stream_event, message-end cost rewrite
  - Focused check and PASS evidence: tests pass for actual=ultrafast, Codex -fast with explicit default = Standard vs absent tier = Fast, two sequential same-model requests with different requested tiers and absent reports, aborted route followed by a same-model foreign request (unpatched, no surcharge), and a provider-reported total left unchanged, and an intervening same-model cache-warm terminal response followed by a foreground response with no reported tier (foreground still gets its requested tier; warm response does not consume it)
  - Return milestone: same unit as S-1
  - Stop / reassessment: no reliable `responseId` on the foreground assistant message or terminal stream event in Pi 1.7.0
  - Commit: a95e0c56, 27461fc2
- [x] S-5: Closeout checks
  - Outcome: focused package tests, `pnpm run check:ci`, `pnpm run typecheck` pass
  - Known entrypoints: repository root
  - SKILLS: simplify C:\Users\EremesNG\.agents\skills\simplify\SKILL.md
  - Inputs: S-1..S-4 outputs
  - Dependencies: S-1..S-4
  - Output: passing command output
  - Owner: worker (checks), root (re-run + commit)
  - Writes: none beyond simplify cleanups in pi-packages/pi-openai-fast/src/**
  - Interface boundaries: none
  - Focused check and PASS evidence: commands exit 0
  - Return milestone: worker final report
  - Stop / reassessment: unrelated environment failure reported with evidence
  - Commit: a95e0c56, 27461fc2

## Authorization

Accepted values: Plan review: `OKAY | SKIPPED`; Plan review selection:
`EXPLICIT_REVIEW | EXPLICIT_SKIP | DEFAULT_REVIEW_AFTER_3`; Implementation:
`AUTHORIZED`. Put notes on separate lines below the fields, never on field lines.

**Plan review**: OKAY
**Plan review selection**: EXPLICIT_REVIEW

Plan review OKAY in round 3 (oracle ses_dc632f8d2ffegUNG68KaWHGsOF, validated verdict valid:true kind plan-review mode record).
**Implementation**: AUTHORIZED

User selected "Implementar (Recommended)" on 2026-12-02 after plan review OKAY.

## Verification

Accepted values: Reviewer: `oracle`; Independent from implementer: `Yes`;
Verdict: `PASS`; Reviewed record SHA-256: 64 lowercase hex characters hashing
exact UTF-8 bytes before the case-sensitive `## Authorization` heading. Use
exactly one SHA field line; put notes on separate lines below the fields.

**Reviewer**: oracle
**Independent from implementer**: Yes
**Verdict**: PASS
**Reviewed record SHA-256**: d28449bd847dd9905896ba8270a110efdd8663f5b351e82d95f3ac81def213e5

**Oracle envelope**:

```thoth-result
{
  "schemaVersion": 1,
  "role": "oracle",
  "status": "complete",
  "conclusion": "PASS against the amended record. The direct-route pricing regression is fixed. The same-model interleaving remains possible and is documented as required by the revised S-2.",
  "evidence": [
    {"id":"E1","kind":"repair diff","locator":"27461fc2, pi-packages/pi-openai-fast/src/index.ts:26–36","claim":"A direct route disarms the pending payload token without clearing the pricing binding for a foreground request already sent.","basis":"observed","uncertainty":""},
    {"id":"E2","kind":"focused test run","locator":"pi-packages/pi-openai-fast/src/index.test.ts:603–639","claim":"Both selected tests passed: the direct request remained unpatched and unpriced, and a foreground Ultrafast request retained its $30 fallback cost across an intervening direct route.","basis":"observed","uncertainty":"Callback-level tests; no live provider request."},
    {"id":"E3","kind":"contract and documentation","locator":".thoth/changes/pi-openai-ultrafast-tiers.md:38,46,56; pi-packages/pi-openai-fast/README.md:59–64","claim":"The revised S-2 and R-2 explicitly except an interposed same-model foreign payload while the token is armed. The README names both affected variants and explains which request can receive the tier instead.","basis":"observed","uncertainty":""}
  ],
  "verification":[
    {"check":"F1 — R-2/S-2 amended acceptance","method":"Compare the exception against the prior counterexample and the published README wording.","outcome":"pass","evidenceIds":["E3"],"reason":"The documented exception matches the counterexample; prevention is no longer claimed for it."},
    {"check":"F2 — R-1/S-4 foreground fallback","method":"Inspect the repair diff and run both affected direct-route tests.","outcome":"pass","evidenceIds":["E1","E2"],"reason":"The foreground binding survives the direct route without granting that direct request a premium tier."}
  ],
  "risks":[{"description":"Pi 1.7.0 can still apply the premium to an interposed same-model foreign request and leave the foreground request at Standard. This is the accepted S-2 exception, not a repaired behavior.","severity":"medium","blocking":false,"evidenceIds":["E3"]}],
  "openQuestions":[],
  "nextAction":"Root → archive validation.",
  "review":{"kind":"final-verification","verdict":"PASS","reviewedRecord":".thoth/changes/pi-openai-ultrafast-tiers.md","reviewedRecordSha256":"d28449bd847dd9905896ba8270a110efdd8663f5b351e82d95f3ac81def213e5"}
}
```

After PASS, root pastes the Oracle's unchanged final-verification envelope here.

- S-1: PASS | variants.test.ts + index.test.ts (pi-openai-fast suite 88/88) | ultrafast registered only for the four eligible models; -fast unchanged
- S-2: PASS | payload.test.ts + index.test.ts | ultrafast/priority per variant; direct, compaction, foreign unpatched; token cleared on end/abort/error; accepted interleaving limitation documented in README
- S-3: PASS | pricing.test.ts | per-model multipliers and 2027-03-01T08:00Z boundary
- S-4: PASS | index.test.ts | reported/explicit-default/absent tier, sequential, cache-warm, direct-route-after-patch, provider totals; Oracle round 2 PASS
- S-5: PASS | root: package tests 88/88, pnpm run typecheck exit 0, pnpm run check:ci exit 0 | commits a95e0c56, 27461fc2
- Source: pi-packages/pi-openai-fast/src/index.test.ts | sha256:0651be52d3159c65a5a92a58eca7176d5730cbcf16a38582c5be29d406f13a9d
- Source: pi-packages/pi-openai-fast/src/index.ts | sha256:ac34e690244869b48a97702d14354cab7403acd7890495b853f5621480cf12a1
- Source: pi-packages/pi-openai-fast/src/payload.test.ts | sha256:047f66eb2e1532ca4159c7eb43118516b7a627a57216e0f868d39e22e89ac011
- Source: pi-packages/pi-openai-fast/src/payload.ts | sha256:0bc915a87f48d98fa515575675d8f25f398f78194b9fef60f8c6daf276e56dd3
- Source: pi-packages/pi-openai-fast/src/pricing.test.ts | sha256:7887d944dbee8de54d6ca617ff7a025605f3edf8f893eb350ab0421133f8d13f
- Source: pi-packages/pi-openai-fast/src/pricing.ts | sha256:9a0946f5db8d606ee386b95e20261e9f870b369c96a12f133eca4cfab193e1c3
- Source: pi-packages/pi-openai-fast/src/variants.test.ts | sha256:e67df002d43429d75625b82fe248e322a2952439ab2fc4c4159ae1b855ab1c52
- Source: pi-packages/pi-openai-fast/src/variants.ts | sha256:00db711d0d0629be4d9a1f22ab6eb85f218afe284c867be5a859cb0a09401fc2
- Source: pi-packages/pi-openai-fast/README.md | sha256:4f61a53b0ae8bdf004bf2b1a8873e2bca2b78672d59f421b54f7529135d5b2cc
**Archive**: READY
