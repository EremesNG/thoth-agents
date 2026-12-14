# Change: oracle-consult

**Classification**: substantial
**Scope**: cross-cutting
**Uncertainty**: medium
**Risk**: medium

## Log

Verbatim request:

> Quiero que aprendamos de esta documentación https://code.claude.com/docs/en/advisor
> Para nuestro oracle, analiza la documentación y dame tus comentarios

Follow-up (verbatim), after root proposed points 1–5 (1: explicit Oracle consult mode separate from gates; 2: consult timing heuristics; 3: reconciliation rule when advice and evidence conflict; 4: consult packet; 5: Oracle model not weaker than the models it judges):

> Sí, estoy de acuerdo. Vamos a hacer del uno al cuatro y el cinco en realidad quedaría documentado en nuestro README, pero pues no, yo creo que no pondríamos nada que, o sea, no atenderíamos el cinco más que solo documentarlo y que quede claro en el README.

- Explore (Explorer subtask_thoth-explorer_1797274629444_b781bd6b): the Claude Code advisor is a model-driven second opinion, never an approval gate; it reads the full transcript, has no tools, fails open. Anthropic's suggested coding prompt: consult after orientation and before committing to an approach/first substantive write, when stuck or changing approach, and (hard tasks) before declaring done; ~2–3 calls per task; stronger prompting over-calls. "Give the advice serious weight. If you follow a step and it fails empirically, or you have primary-source evidence that contradicts a specific claim …, adapt." If evidence and advice conflict, one reconciliation consult instead of switching silently. The advisor must rank at least as high as the executor.
- Explore (root): Oracle role contract `src/harness/core/agent-pack.ts:157` (scope "diagnosis, advice, independent gate judgment"), routing line `:307`, delegation criteria `:246`, Oracle rules `src/agents/prompt-sections.ts:156,252`, return contract `renderSpecialistResultContract` (oracle non-gate = "Markdown; no approval"). Roots today only name Oracle for gates, persistent bugs, architecture/security and conflicting evidence; no consult timing, packet or reconciliation rule. README `:395` already advises an Oracle model from a different family than the Orchestrator.
- Prompt budgets measured before change: OpenCode root 8,304 (cap 14,385 index test, 9,000 rendering test), Codex root 8,928, Claude Code root 8,338, Pi root 8,994 (cap 9,000 each); OpenCode Oracle 5,398 (cap <5,400); shared specialist cap <5,317.
- Classify: substantial — changes shipped root and Oracle policy on every harness plus two canonical specs; the delta and cap trade-offs are needed to resume. Named high risks below.
- Plan validation: passes; ADDED-overlap warnings reviewed — `Root delegates when worthwhile` covers general delegation and gates, `Oracle rechecks reported evidence` and `Structured specialist results` cover gate judgment and envelopes; neither defines consult timing, packet, reconciliation or consult output, so the ADDED requirements do not overlap.
- Authorization: the follow-up authorizes implementing points 1–4 and documenting 5 in README only.
- Implementation S-1..S-5 (Worker subtask_thoth-worker_1797275634124_f7fbd65a): first pass fit the 9,000 cap by compressing unrelated rules; after D-6 the repair restored HEAD wording and wrappers. Accepted cf1568c5: three source additions only (two root consult lines inside `<routing>`, one Oracle consult rule), implement.md "Consult Oracle for advice" section, caps root ≤9,600, OpenCode specialists <5,550, shared specialists <5,400. Sizes: roots OpenCode 8,908 / Codex 9,532 (hook 9,455) / Claude 8,942 / Pi 9,598; shared Oracle 5,341–5,399.
- S-6 (root) bdd3d99b: README consult-vs-gate paragraph and Oracle model-strength guidance (no runtime check); docs/agent/agents-and-delegation.md consult paragraph, model guidance, cap 9,600; integration:sync, typecheck, check:ci, build exit 0; focused vitest (src/agents, src/harness/core, src/harness/adapters, bundled-skills, provider-boundary, generate-integration-packages, evals/contracts) 694/694.

## Specs

### Intent

Give Oracle an explicit advisory consult mode, distinct from gates, with clear timing, a consult packet, and a reconciliation rule for conflicting advice and evidence; document in README that the Oracle model should be at least as capable as the models it judges or advises.

### Non-goals

- No runtime check, warning or CLI change for Oracle model strength (point 5 is documentation only).
- No change to gate semantics, envelopes, validators, verdict hooks, retry bounds, or the ready decision.
- No integration of the Anthropic `advisor` API tool; no transcript forwarding to Oracle.
- No paid live eval; no version bump.
- No rewording of rules unrelated to the consult policy (D-6).

### Acceptance

- S-1: Every rendered root (OpenCode, Codex root and hook payload, Claude Code, Pi) states an Oracle consult: advisory only (never approval, never satisfies or replaces a gate, and a consulted Oracle is not the gate's fresh first judge); worthwhile on hard or high-risk work after orientation and before the first substantive write, and when stuck or changing approach; not for small or trivial work; about three consults per task at most; an explicit user no-delegation/no-review instruction wins; if Oracle is unavailable root proceeds and reports it (gates stay fail-closed).
- S-2: Root consult dispatches carry a consult packet: goal, current approach, anchored evidence, failed attempts, and one decision question.
- S-3: Root weighs consult advice and departs from it only with a cited empirical failure or primary-source contradiction; when existing evidence and advice conflict, root runs one reconciliation round on the same consult (native continuation, else a fresh Oracle given the advice and the conflicting evidence) instead of switching silently.
- S-4: Oracle instructions on every harness state that a consult answers the decision question first with a recommendation, the decisive risks and what evidence would change it, as compact markdown without a gate envelope or approval; gate instructions and the envelope contract are unchanged.
- S-5: Existing root and specialist rules, their wording and section wrappers stay unchanged outside the consult additions (D-6); prompt caps are raised only by what the consult text needs (root rendering cap ≈9,600; specialist caps raised just enough), and every existing assertion passes unchanged except cap values.
- S-6: thoth-sdd implement phase describes consult timing, packet and reconciliation; README explains consult vs gate and advises an Oracle model at least as capable as the models it judges or advises (no runtime check); docs/agent/agents-and-delegation.md agrees; generated plugin assets are synced; typecheck, check:ci and build pass.
- S-7: The declared deltas match the implemented wording, preflight against unchanged baselines, and are applied by thoth-archive after PASS.

## Decisions

- D-1: Consult and gate are separate Oracle modes; only gates use envelopes and approve. Each consult is a fresh independent judgment; the same-assignment continuation exception covers only its reconciliation round.
- D-2: Consult is fail-open (proceed and report); gates remain fail-closed.
- D-3: Superseded by D-6.
- D-4: Detail (packet, reconciliation, timing) lives in thoth-sdd implement phase; roots carry a compact trigger/advisory/reconciliation line.
- D-5: Point 5 is README-only per the user's follow-up.
- D-6: The first Worker pass fit the 9,000 cap by compressing ~25 unrelated rules and removing `<execution>`, `<routing>`, `<memory>` wrappers. User choice (verbatim, question tool): "Subir el tope y restaurar" — revert unrelated compressions and wrappers; raise root cap 9,000 → ~9,600 and specialist caps just enough; diff limited to the consult policy.

## Risks

- R-1: Consult wording blurs gates: consult advice treated as approval, a consult satisfying or replacing a required gate, or a consulted Oracle reused as a gate's fresh first judge (S-1, S-4).
- R-2: Consult triggers over-reach: read as mandatory on small or trivial work, uncapped per task, or overriding an explicit user no-delegation/no-review instruction (S-1).
- R-3: Compression to keep prompt caps removes or weakens an existing root or Oracle rule (S-5).

## Deltas

- `ADDED agent-delegation` **Root consults Oracle for advice** — Shipped root instructions on every harness MUST offer an advisory Oracle consult distinct from gates: worthwhile on hard or high-risk work after orientation and before the first substantive write, and when stuck or changing approach, not for small or trivial work, at most about three per task; the consult dispatch MUST carry the goal, current approach, anchored evidence, failed attempts and one decision question; consult advice MUST NOT approve, satisfy or replace a gate, and a consulted Oracle MUST NOT serve as a gate's fresh first judge; root MUST depart from advice only with a cited empirical failure or primary-source contradiction and, when existing evidence and advice conflict, MUST run one reconciliation round on the same consult instead of switching silently; an unavailable Oracle leaves root to proceed and report it, while gates stay fail-closed; an explicit user no-delegation or no-review instruction wins.
  - GIVEN a high-risk change after orientation with Oracle available and no no-delegation instruction; WHEN root is about to make its first substantive write; THEN it may consult a fresh Oracle with the consult packet, treats the answer as advice only, and still obtains a fresh Oracle for each gate's first judgment .
- `ADDED multi-harness-agent-pack` **Oracle consults return advice, not approval** — Oracle instructions on every harness MUST state that a consult answers the decision question first with a recommendation, the decisive risks and what evidence would change it, as compact markdown without a `thoth-result` envelope, and that consult advice never approves; gate instructions, the envelope schema, citation limits and retry bounds stay unchanged.
  - GIVEN an Oracle consult asking which of two approaches to take; WHEN the Oracle answers; THEN it leads with a recommendation, decisive risks and what would change it, and emits no gate envelope .

## Plan

Approach: test-first. One Worker owns shared policy text and its tests (S-1..S-5) because the decisive difficulty is policy correctness across five rendered roots and four Oracle renderings under tight character caps. Root then writes docs, syncs, builds (S-6) and closes deltas (S-7).

- [x] S-1: Oracle consult policy in shared root text, Oracle prompt, thoth-sdd skill and tests (one Worker unit delivering S-1..S-5)
  - Owner: thoth-worker — decisive difficulty is policy correctness under prompt caps, no visual quality
  - SKILLS: tdd — C:\Users\EremesNG\.pi\agent\skills\tdd\SKILL.md
  - Inputs: this record (S-1..S-5, D-1..D-4, R-1..R-3, deltas)
  - Writes: src/harness/core/agent-pack.ts, src/harness/core/sdd.ts, src/agents/prompt-sections.ts, src/harness/adapters/*.ts only if they duplicate the text, skills/thoth-sdd/SKILL.md, skills/thoth-sdd/references/phases/implement.md, tests under src/agents, src/harness/core, src/harness/adapters, src/harness/bundled-skills.test.ts, evals/contracts.json + evals/contracts.test.ts if they assert affected text
  - Check: `pnpm vitest run src/agents src/harness/core src/harness/adapters evals/contracts.test.ts --maxWorkers=3` and `pnpm vitest run src/harness/bundled-skills.test.ts --maxWorkers=2` (generated parity deferred to S-6); assertions cover consult advisory-only, triggers, cap, user precedence, fail-open, packet, reconciliation and Oracle consult output on every harness; all caps unchanged; typecheck and check:ci pass
  - Return/stop: changed files, rendered sizes per harness, compressions made, check results; stop and return if the text cannot fit caps without dropping an existing rule
- [x] S-2: Consult packet in root text and thoth-sdd implement phase, with tests (same Worker unit as S-1)
- [x] S-3: Reconciliation rule in root text and thoth-sdd implement phase, with tests (same Worker unit as S-1)
- [x] S-4: Oracle consult output guidance on every harness, gate contract unchanged, with tests (same Worker unit as S-1)
- [x] S-5: Unrelated rules unchanged; caps raised only for the consult text (same Worker unit as S-1)
- [x] S-6: README, docs/agent/agents-and-delegation.md, integration:sync, build (root)
  - Check: `pnpm run integration:sync`, `pnpm run typecheck`, `pnpm run check:ci`, `pnpm run build`; focused tests green after sync
- [x] S-7: Delta readiness, final verification (fresh Oracle on R-1..R-3), archive after PASS (root)

## Authorization

Accepted values: Plan review: `OKAY` or `NOT_REQUESTED`; Implementation:
`AUTHORIZED`. Put notes on separate lines below the fields.

**Plan review**: NOT_REQUESTED
**Implementation**: AUTHORIZED

Implementation authorized by the user's follow-up ("Vamos a hacer del uno al cuatro …"); point 5 limited to README.

## Verification

After PASS, root pastes exactly one unchanged final-verification envelope bound to
this record's path and the SHA-256 of the exact UTF-8 bytes before the
case-sensitive `## Authorization` heading.

**Oracle envelope**:

```thoth-result
{
  "schemaVersion": 1,
  "role": "oracle",
  "status": "complete",
  "conclusion": "PASS: R-1, R-2 and R-3 are addressed. Consults remain bounded, advisory and independent of gate judgments. Existing prompt rules and wrappers are preserved.",
  "evidence": [
    {
      "id": "E1",
      "kind": "render",
      "locator": "src/agents/prompt-sections.ts:209-213,255-256; skills/thoth-sdd/references/phases/implement.md:16-32",
      "claim": "All five rendered roots distinguish optional consults from approval and gate credit, prohibit consultant reuse as first gate judge, exclude small/trivial work, honor user prohibitions and bound consults to about three per task. All four Oracle renderings require compact advice without approval or envelope and retain the gate contract.",
      "basis": "observed",
      "uncertainty": "Instruction-level verification, not a live model evaluation."
    },
    {
      "id": "E2",
      "kind": "comparison",
      "locator": "git diff e4734598..bdd3d99b; src/agents/prompt-rendering.test.ts:1408-1477",
      "claim": "Removing only the two root consult lines and one Oracle consult line reproduced all 18 original snapshot hashes: 15 role prompts and three configured prompt sets. All five roots retain execution, routing, memory and gates wrappers. Longest root was Pi at 9,598 characters.",
      "basis": "observed",
      "uncertainty": ""
    },
    {
      "id": "E3",
      "kind": "test",
      "locator": "src/agents; src/harness/core; src/harness/adapters; src/harness/bundled-skills.test.ts",
      "claim": "Independent focused Vitest run passed 647 tests across 16 files, with zero failures.",
      "basis": "observed",
      "uncertainty": ""
    },
    {
      "id": "E4",
      "kind": "record",
      "locator": ".thoth/changes/oracle-consult.md",
      "claim": "Verify-stage validator returned valid:true with no errors. Independently hashed the 12,708-byte record prefix before Authorization and confirmed unchanged implementation inputs against bdd3d99b.",
      "basis": "observed",
      "uncertainty": "Two nonblocking ADDED-overlap review warnings; delta closure belongs to root."
    }
  ],
  "verification": [
    {
      "check": "R-1: advisory and gate separation",
      "method": "Rendered all five roots and four Oracle instructions via tsx; inspected implementation guidance and generated artifacts.",
      "outcome": "pass",
      "evidenceIds": ["E1", "E3"],
      "reason": "Consult advice cannot approve, replace a gate or supply its fresh first judgment."
    },
    {
      "check": "R-2: bounded optional triggers",
      "method": "Compared rendered routing rules with the canonical implement phase and focused tests.",
      "outcome": "pass",
      "evidenceIds": ["E1", "E3"],
      "reason": "Optionality, scope exclusions, approximate cap and explicit user precedence are present."
    },
    {
      "check": "R-3: preservation of existing instructions",
      "method": "Inspected committed diff and independently recomputed pre-change SHA-256 prompt snapshots after excluding only consult additions.",
      "outcome": "pass",
      "evidenceIds": ["E2", "E3", "E4"],
      "reason": "All baseline hashes matched; no unrelated policy compression or wrapper removal."
    }
  ],
  "risks": [],
  "openQuestions": [],
  "nextAction": "Root: validate verdict and complete remaining acceptance and archive checks.",
  "review": {
    "kind": "final-verification",
    "verdict": "PASS",
    "reviewedRecord": ".thoth/changes/oracle-consult.md",
    "reviewedRecordSha256": "de7a5b502d4ef41205f9a2e47793ea554e4633c28eb7802aebb5e976b653b351"
  }
}
```

- S-1, S-2, S-3: PASS | Oracle E1/E3 render of five roots + implement.md; focused vitest 694/694 (root) and 647/647 (Oracle) | consult triggers, cap, user precedence, fail-open, packet and reconciliation on every root
- S-4: PASS | Oracle E1 render of four Oracle instructions; gate contract tests unchanged | consult answers decision first, no envelope/approval
- S-5: PASS | Oracle E2 snapshot-hash reproduction; cf1568c5 diff | only consult additions + cap numbers; wrappers intact; Pi root 9,598 ≤ 9,600
- S-6: PASS | root: integration:sync, typecheck, check:ci, build exit 0; provider-boundary + generate-integration-packages tests green (bdd3d99b) | README consult/gate + model-strength guidance; docs updated; plugin/pi synced
- S-7: PASS | plan/verify validation; delta wording compared with rendered roots, Oracle rule and implement.md; Source digests current | deltas match implementation
- Source: .thoth/specs/agent-delegation/spec.md | sha256:16e2e1b97e4c6da14714aba43472927d990cc14501c2fe468ce716454870dc13
- Source: .thoth/specs/multi-harness-agent-pack/spec.md | sha256:d01fd88894c21a219d9800262150b9abbb466839b3187f11d7246c9238005977

**Archive**: READY
