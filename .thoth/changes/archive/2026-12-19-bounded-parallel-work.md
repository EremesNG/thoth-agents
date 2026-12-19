# Change: bounded-parallel-work

**Classification**: substantial
**Scope**: cross-cutting
**Uncertainty**: low
**Risk**: high

## Log

Vamos a seguir mejorando nuestro plugin thoth-agents,  el objetivo sigue siendo el mismo, lograr algo como&#x20;

- [https://github.com/Gentleman-Programming/gentle-shell](https://github.com/Gentleman-Programming/gentle-shell)
- [https://github.com/Gentleman-Programming/gentle-ai](https://github.com/Gentleman-Programming/gentle-ai)



Pero, siguiendo las pautas de anthropic [https://claude.dev/blog/unhobbling-agent-harnesses/](https://claude.dev/blog/unhobbling-agent-harnesses/)



Nuestro fuerte debe ser nuestro workflow SDD simplificado, donde lo pequeño sigue siendo pequeño, siempre se explora y clasifica la intención, ofreciendo un plan de trabajo para cambios grandes mediante SDD.



Siempre apoyado del paralelismo, pero no se trata de delegar por delegar, tampoco se trata de delegar toda una feature a worker, la delegación es para aprovechar el paralelismo y realizar implementaciones pequeñas el paralelo, por ejemplo, nunca se debería de encargar de implementar toda la pasarela de pagos en un proyecto, pero esa feature podria tener varios pasos que se pueden hacer en paralelo y ahí el root puede desplegar N workers para realizar trabajo paralelo.&#x20;



Como dije al inicio, el objetivo sigue siendo el mismo, lograr algo como&#x20;

- [https://github.com/Gentleman-Programming/gentle-shell](https://github.com/Gentleman-Programming/gentle-shell)
- [https://github.com/Gentleman-Programming/gentle-ai](https://github.com/Gentleman-Programming/gentle-ai)



Pero, siguiendo las pautas de anthropic [https://claude.dev/blog/unhobbling-agent-harnesses/](https://claude.dev/blog/unhobbling-agent-harnesses/)

- Exploration found the resume test, one ready decision and independent outputs already in place. A fixed preference for one subagent, a size threshold for splitting and instructions to fill capacity disagree. Worker lacks a clear response to an oversized initial assignment.
- Resolution follows the cited examples of proportional work and Anthropic's guidance against compulsory delegation. The request and diff alone cannot recover the coordination decisions for the shared prompts, independent skill and packaged copies.
- The original prompts failed the whole-feature, plan visibility and parallel work checks. Root updated the shared contract while a Worker updated the skill and observed the skill test fail before its change. After accepting those results root built and checked the packages together. No live model benchmark or deployment was run.

## Specs

### Intent

Keep small work lightweight. Make useful parallel implementation easy to identify in a substantial plan while root owns the whole feature and its integration.

### Non-goals

No payment code, scheduler, quotas, new record fields, model changes, review or authorization changes, installation, release or push. These are instructions and offline contracts, without performance claims.

### Acceptance

- S-1: Shared root and Worker prompts across Claude Code, Codex, Pi and OpenCode keep cohesive work direct by default. Root owns feature integration. Each Worker gets one independently testable part and returns a whole-feature assignment for narrowing before edits. Useful ready parts may run concurrently within native capacity with agreed interfaces and disjoint writes. No fixed preference for one child, size threshold or capacity-filling mandate.
- S-2: The standalone and bundled SDD guidance keeps proportional exploration and resolution before classification, a brief in-session small plan, and one substantial plan showing what can overlap and what must wait. Preserve explicit user constraints, root acceptance of dependencies and serial fallback. Illustrate the payment example without a new phase or artifact.
- S-3: Public and routed guidance, generated plugin assets and deterministic checks agree with the shared policy. Cover a small edit, parallel parts and blocked or overlapping work, and preserve existing prompt budgets and verification gates.

## Decisions

- Apply the requested improvement in the current workflow. Use the existing host-native dispatch and user direction rules. A Worker may own a coherent cross-file slice with its tests and docs. Root can work alongside Workers or work alone.
- The SDD guide and rendered prompts have independent acceptance checks against the same settled behavior. Regeneration and integration follow both. Full plugin final verification applies.

## Risks

- R-1: Conflicting host or skill instructions could lead to delegating an entire feature, starting a dependent or overlapping writer, or imposing extra work on small changes across all harnesses (S-1, S-2, S-3).

## Deltas

- `ADDED agent-delegation` **Delegate parts of a feature** — Root MUST retain feature integration and acceptance. A Worker MUST take one independently verifiable part and return a whole-feature assignment for narrowing before edits. Root SHOULD run worthwhile independent parts in parallel within native capacity when inputs are accepted, interfaces agreed and writes disjoint. Capacity alone MUST NOT cause delegation.
  - GIVEN a payment feature with accepted contracts and two independent parts; WHEN the plan is implemented; THEN root can run bounded writers alongside its own work and waits for accepted outputs before integration.

## Plan

Replace contradictory instructions where each role receives them. Develop the renderer and the skill against the same examples in parallel, then verify their packaged output together. The new delta governs assignment scope and integration after the existing delegation decision.

- [x] S-1: Align the shared roles, prompts and SDD phase contract around root integration and bounded parallel work.
  - Owner: root. Writes in src/agents, src/harness/core, docs/agent/routing-cases.json and evals/contracts.{json,test.ts}. Checked rendered roots and Workers, phase contracts, routing and scenarios with focused Vitest runs.
- [x] S-2: Make the canonical skill explain the same split and dependency decisions on demand.
  - Owner: Worker. Inputs are the accepted S-2 behavior and existing task rows. Writes only skills/thoth-sdd/SKILL.md, skills/thoth-sdd/references/phases/{plan,implement}.md, skills/thoth-sdd/templates/change.md as needed and src/harness/bundled-skills.test.ts. SKILLS vitest C:/DEV/Proyectos/Webstorm/thoth-agents/.agents/skills/vitest/SKILL.md. MEMORY none.
  - Return the focused skill diff and passing canonical skill test evidence. Stop before generated output, broader contracts, or any interface conflict. No dependency on the renderer.
- [x] S-3: Integrate accepted prompts and skill, refresh packaged assets and explain the contract.
  - Owner: root. Writes in README.md, docs/agent, docs/sdd-pipeline.md and generated plugin and Pi assets. Check build, focused Vitest, packaging inputs, repository static checks, typecheck and staged diff.

## Authorization

**Plan review**: NOT_REQUESTED
**Implementation**: AUTHORIZED

The user requested a concrete improvement to how thoth-agents handles SDD and parallel implementation.

## Verification

**Oracle envelope**:

```thoth-result
{
  "schemaVersion": 1,
  "role": "oracle",
  "status": "complete",
  "conclusion": "PASS. No blocking conflict found for R-1 across the shared prompts, shipped roles and SDD guidance.",
  "evidence": [
    {
      "id": "E1",
      "kind": "diff",
      "locator": "24cb0619..1c2d4939, src/harness/core/agent-pack.ts:191-220,279-281 and sdd.ts:288-294,324-341",
      "claim": "Root integrates and accepts dependencies. Workers return whole features before edits. Selected parallel units require agreed interfaces and disjoint edits. Small work retains its brief plan.",
      "basis": "observed",
      "uncertainty": "Instruction-level behavior only."
    },
    {
      "id": "E2",
      "kind": "artifacts",
      "locator": "plugin/agents, plugin/codex-hooks/payloads, pi/agents/thoth-worker.md, skills/thoth-sdd/references/phases/{plan,implement}.md",
      "claim": "Shipped roles agree with the shared policy. Both plugin skill copies match canonical Git blobs. The payment example waits for both accepted parts.",
      "basis": "observed",
      "uncertainty": "No live model evaluation."
    },
    {
      "id": "E3",
      "kind": "tests",
      "locator": "src/agents/prompt-rendering.test.ts:584-589,787-800, src/harness/core/agent-routing.test.ts:253-290, src/harness/bundled-skills.test.ts:631-691",
      "claim": "Assertions cover narrowing, small work, parallel parts, overlap, dependencies and serial fallback.",
      "basis": "observed",
      "uncertainty": "Inspected tests without rerunning Vitest."
    }
  ],
  "verification": [
    {
      "check": "R-1 (S-1 through S-3)",
      "method": "Inspected frozen diff and decisive assertions, compared skill blobs, checked record prefix and canonical source hashes, ran git diff --check.",
      "outcome": "pass",
      "evidenceIds": ["E1", "E2", "E3"],
      "reason": "No contradictory dispatch mandate or additional small-change gate found."
    }
  ],
  "risks": [],
  "openQuestions": [],
  "nextAction": "Root validates the gate and handles archive.",
  "review": {
    "kind": "final-verification",
    "verdict": "PASS",
    "reviewedRecord": ".thoth/changes/bounded-parallel-work.md",
    "reviewedRecordSha256": "9a5aca25708f11dfbd16fa1d918d2b82c2fe023ff74c3ade565f71272858ec03"
  }
}
```

- S-1, S-2: PASS | Vitest prompt, routing, agent-pack, SDD phase, bundled skill and eval contracts | Four hosts and Codex hook preserve the small route, feature boundaries, concurrent work and dependency checks. The payment case, overlap and unaccepted input cases are covered.
- S-3: PASS | pnpm run build, focused Vitest (1066 + 36 tests across 26 files), pnpm run test:pi-extensions (20 tests), pnpm run verify:pi-package | Generated copies match. The installed Pi archive exposed six skills and three specialists.
- S-3: PASS | pnpm run check:ci, pnpm run typecheck and git diff --check | Repository checks passed with existing Biome warnings. No package version or tool configuration changed.
- Source: .thoth/specs/agent-delegation/spec.md | sha256:39ea2daba0604edc1463c1cb0fbe3f80fabc02fb093807c937bc29d312f79f10

**Archive**: READY
