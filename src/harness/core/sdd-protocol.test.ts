import { describe, expect, test } from 'vitest';
import {
  getSddPhase,
  getSddPhaseProtocol,
  getSddWorkflowContract,
  type SddPhaseId,
} from './sdd';

const instructions = (phase: SddPhaseId) =>
  getSddPhaseProtocol(phase).instructions.join('\n');

describe('proportional SDD phase protocols', () => {
  test('provides a complete protocol for every phase', () => {
    for (const { id } of getSddWorkflowContract().phases) {
      const protocol = getSddPhaseProtocol(id);
      expect(protocol.id).toBe(id);
      expect(protocol.objective).not.toBe('');
      expect(protocol.requiredInputs).not.toEqual([]);
      expect(protocol.instructions).not.toEqual([]);
      expect(protocol.outputSchema).not.toEqual([]);
      expect(protocol.doneWhen).not.toEqual([]);
      expect(protocol.blockingConditions).not.toEqual([]);
    }
  });

  test('exposes the shared phase prerequisites and the substantial-only phases', () => {
    expect(getSddPhase('resolve').prerequisites).toEqual(['explore']);
    expect(getSddPhase('classify').prerequisites).toEqual(['resolve']);
    expect(getSddPhase('plan')).toMatchObject({
      activation: 'conditional',
      prerequisites: ['classify'],
      producesArtifact: true,
    });
    expect(getSddPhase('implement').prerequisites).toEqual(['classify']);
    expect(getSddPhase('verify').prerequisites).toEqual(['implement']);
    expect(getSddPhase('archive')).toMatchObject({
      activation: 'conditional',
      prerequisites: ['verify'],
    });
  });

  test('links recovery and Git freshness to their phases', () => {
    expect(instructions('explore')).toMatch(
      /resume.*scoped memory.*record.*Git.*proof/i,
    );
    expect(instructions('plan')).toMatch(/base tree.*before implementation/i);
    expect(instructions('verify')).toMatch(
      /committed candidate.*before.*accepting/i,
    );
    expect(instructions('archive')).toMatch(/recheck.*candidate/i);
  });

  test('keeps understanding proportional and separates unresolved decisions from classification', () => {
    const explore = instructions('explore');
    expect(explore).toMatch(/repository evidence in proportion/i);
    expect(explore).toMatch(
      /root owns completing understanding and acceptance[\s\S]*start discovery directly/i,
    );
    expect(explore).toMatch(/launch independent questions together/i);
    expect(explore).toMatch(/dependent.*wait.*accepted/i);
    expect(explore).toMatch(/do not duplicate discovery/i);
    for (const phase of ['explore', 'resolve'] as const) {
      expect(instructions(phase)).toMatch(
        /no document, agent, or interview is forced/i,
      );
    }
    const resolve = instructions('resolve');
    expect(resolve).toMatch(
      /intended outcome, non-goals, and observable acceptance/i,
    );
    expect(resolve).toMatch(/safe bounded assumption/i);
    expect(resolve).toMatch(/ask only for a material human-owned decision/i);
    expect(resolve).toMatch(
      /unresolved material decision blocks classification and implementation/i,
    );

    expect(explore).toMatch(/local.*primary web/i);
    expect(resolve).toMatch(/grill-me.*independent.*round/i);
    expect(resolve).toMatch(/dependent.*wait/i);
    expect(resolve).toMatch(/return to explore.*new facts|reopen.*explore/i);
    const classification = instructions('classify');
    expect(classification).toMatch(
      /small only.*original request and git diff alone.*risk is contained/i,
    );
    expect(classification).toMatch(
      /named high risk forces substantial.*file count never/i,
    );
  });

  test('keeps one substantial record and puts task coverage inside plan', () => {
    const plan = instructions('plan');
    expect(plan).toMatch(/Root alone creates, edits, validates and corrects/i);
    expect(plan).toMatch(
      /specialists supply only context within their role scope; never assign them to create, modify or correct SDD files/i,
    );
    expect(plan).toMatch(
      /only substantial work creates the `\.thoth\/changes\/<id>\.md` record/i,
    );
    expect(plan).toMatch(/start Log with the verbatim request/i);
    expect(plan).toMatch(
      /one independently acceptable outcome per Plan task row, citing S-n/i,
    );
    expect(plan).toMatch(
      /concrete inputs, outputs, dependencies, owner, owned writes, interface boundaries, focused checks with PASS evidence/i,
    );
    expect(plan).toMatch(/meaningful return milestone and stop condition/i);
    expect(plan).toMatch(
      /Needs \(none, or the output it waits for and why\), Produces \(what others rely on\) and Writes/i,
    );
    expect(plan).toMatch(
      /rows without a mutual need or a shared write can run together/i,
    );
    expect(plan).toMatch(
      /crosses several layers, the first task connects the whole path end to end/i,
    );
    expect(plan).toMatch(
      /root accepts producer outputs before consumers start/i,
    );
    expect(plan).toMatch(/show.*parallel work and dependencies/i);
    expect(plan).toMatch(
      /validate the complete plan including task rows before reaching ready/i,
    );
  });

  test('uses a single ready decision without inferring authorization', () => {
    const plan = instructions('plan');
    for (const rule of [
      /optional plan review is a gate inside plan, not a phase/i,
      /unless the request or goal already authorizes implementation, ask one ready question: Implement \/ Review plan, then implement if OKAY \/ Stop/i,
      /recommend review when named high risks exist, otherwise Implement/i,
      /explicitly selecting review is conditional consent.*OKAY.*without another question/i,
      /unanswered ready question.*read-only review.*OKAY leaves implementation authorization pending/i,
      /cancellation, denial, and Stop prevail/i,
      /Plan review never replaces final verification/i,
      /OKAY\/REJECT judges the record; root repairs REJECT in the same record/i,
    ])
      expect.soft(plan).toMatch(rule);
    expect(plan).not.toMatch(
      /always offer|Proceed without review|answerless|EXPLICIT_SKIP|separately offer/i,
    );
  });

  test('applies unanswered-question autonomy before classification and at ready', () => {
    for (const phase of ['resolve', 'plan'] as const) {
      const guidance = instructions(phase);
      expect(guidance).toMatch(
        /unanswered.*empty, unavailable, or timed out.*do not repeat mechanically/i,
      );
      expect(guidance).toMatch(
        /technical, reversible, in-scope.*recommendation.*record the assumption/i,
      );
      expect(guidance).toMatch(
        /human-owned.*stay pending and reported while independent work continues/i,
      );
      expect(guidance).toMatch(
        /never claim an explicit user choice that did not occur/i,
      );
    }
  });

  test.each([
    'plan',
    'verify',
  ] as const)('bounds Oracle gate retries within %s', (phase) => {
    const gate = instructions(phase);
    expect(gate).toMatch(
      /prior findings ledger and regressions introduced by the repair diff/i,
    );
    expect(gate).toMatch(/only if the harness supports native continuation/i);
    expect(gate).toMatch(
      /three consecutive REJECT or FAIL rounds on one gate, stop and escalate/i,
    );
  });

  test('implements only authorized bounded units and commits verified substantial work locally', () => {
    const implement = instructions('implement');
    expect(implement).toMatch(
      /for small work, keep the brief plan in session; no record or separate plan phase/i,
    );
    expect(implement).toMatch(
      /writers start only after authorization; never write .thoth\/changes\/ records/i,
    );
    expect(implement).toMatch(/one writer per mutable surface/i);
    expect(implement).toMatch(/record path.*task.*S-n.*evidence/i);
    expect(implement).toMatch(
      /two or more independent parts worth several minutes each: run them at once if that finishes sooner; a child adds 1-2 minutes/i,
    );
    expect(implement).toMatch(
      /delegate read-only discovery to the explorer and bounded design, implementation and verification to Worker/i,
    );
    expect(implement).toMatch(/locate unknown causes first/i);
    expect(implement).toMatch(
      /root integrates the feature.*each worker one testable part, never a whole feature/i,
    );
    expect(implement).toMatch(
      /parallel writers need agreed interfaces and disjoint edits/i,
    );
    expect(implement).toMatch(
      /launch ready independent assignments in one message; keep doing non-overlapping work/i,
    );
    expect(implement).toMatch(
      /before accepting a delegated result, check the behavior and its wiring, not only that files exist/i,
    );
    expect(implement).toMatch(/user\/root spec owns system rules and balance/i);
    expect(implement).toMatch(
      /explicit user delegation or direct-work\/no-delegation direction wins/i,
    );
    expect(implement).toMatch(/preserve operator-selected model and effort/i);
    expect(implement).toMatch(/test-first.*red before green/i);
    expect(implement).toMatch(
      /one local commit per verified task unit; no commit SHA in the record/i,
    );
    expect(implement).toMatch(
      /push, PR creation, and merge require separate explicit authorization/i,
    );
    expect(implement).toMatch(
      /missing interface, ownership conflict, or new independent outcome/i,
    );
    expect(implement).toMatch(
      /bounded progress.*root reassessment before expansion/i,
    );
  });

  test('places ownership decisions before broad discovery and before implementation', () => {
    const explore = instructions('explore');
    for (const rule of [
      /start discovery directly, web\/vendor included/i,
      /broad or noisy, or delays minutes of other ready work, hand the rest to the read-only explorer/i,
      /quick lookups stay direct/i,
      /explicit user delegation or direct-work\/no-delegation direction wins/i,
    ])
      expect.soft(explore).toMatch(rule);
    const implement = instructions('implement');
    for (const rule of [
      /before the first implementation edit or writer dispatch, root states[^.]*classification[^.]*resume-test reason[^.]*scope, owner, focused verification/i,
      /read-only answers and quick lookups need no checkpoint/i,
      /root works directly by default/i,
      /explicit user delegation or direct-work\/no-delegation direction wins/i,
      /size, domain, price or phase alone never decide/i,
      /substantial work[^.]*record and ready decision/i,
    ])
      expect.soft(implement).toMatch(rule);
  });

  test('calibrates SDD delegation without skipping Oracle gates', () => {
    for (const phase of ['explore', 'implement'] as const) {
      const guidance = instructions(phase);
      for (const rule of [
        /root works directly by default on small, sequential or coupled work, in any phase/i,
        /never delegate (?:just|merely) to double-check[^\n]*required Oracle gates/i,
      ])
        expect.soft(guidance, phase).toMatch(rule);
      expect(guidance).not.toMatch(
        /prefer one subagent|both parts are sizeable/i,
      );
    }
  });

  test('focuses independent verification on named risks while keeping recordless checks available', () => {
    const verify = instructions('verify');
    expect(verify).toMatch(
      /focused root verification .* optional recordless Oracle verification; recordless findings do not require citations/i,
    );
    expect(verify).toMatch(
      /first final judgment requires a fresh independent Oracle, even if root wrote the change/i,
    );
    expect(verify).toMatch(
      /only the named R-n risks and regressions in what they touch; prove other S-n outcomes with focused checks/i,
    );
    expect(verify).toMatch(
      /at most three blocking findings per round, each citing an R-n or S-n; uncited issues are nonblocking/i,
    );
    expect(verify).toMatch(
      /no implementation writer may approve its own work/i,
    );
  });

  test('defaults to owner repairs and preserves ledger-scoped independent re-verification', () => {
    const workflow = getSddWorkflowContract().verificationRules.join('\n');
    for (const guidance of [instructions('verify'), workflow]) {
      expect.soft(guidance).toMatch(/root repairs directly by default/i);
      expect
        .soft(guidance)
        .toMatch(/delegate only under the same ownership criteria/i);
      expect.soft(guidance).toMatch(/the writer cannot approve the repair/i);
      expect(guidance).toMatch(/retry independent verification/i);
      expect(guidance).toMatch(
        /report independent review as unavailable only if the user prohibits delegation or review, or no Oracle is available/i,
      );
    }
  });

  test('archives only validated, hash-bound PASS and never asks Oracle to judge root bookkeeping', () => {
    const verify = instructions('verify');
    expect(verify).toMatch(
      /Verification bookkeeping after Authorization and out of the Oracle judgment/i,
    );
    expect(verify).toMatch(/exact bytes before the ## Authorization heading/i);
    expect(verify).toMatch(
      /unchanged PASS envelope.*sole authority for verdict and digest/i,
    );
    expect(verify).toMatch(/evidence for every S-n.*may group/i);
    const archive = getSddPhaseProtocol('archive');
    expect(archive.requiredInputs).toContain(
      'Focused root evidence for declared low risk, otherwise current record-bound Oracle PASS',
    );
    expect(instructions('archive')).toMatch(/fail-closed/i);
    expect(instructions('archive')).toMatch(
      /apply only declared durable deltas transactionally/i,
    );
    expect(instructions('archive')).toMatch(
      /Move `\.thoth\/changes\/<id>\.md` to `\.thoth\/changes\/archive\/YYYY-MM-DD-<id>\.md`/i,
    );
    expect(getSddWorkflowContract().artifactRules.join('\n')).toMatch(
      /no aliases, extra per-change files/i,
    );
  });

  test('keeps classification free of legacy route flags or aliases', () => {
    const workflow = JSON.stringify(getSddWorkflowContract());
    expect(workflow).not.toMatch(
      /--route|requestedRoute|\baccelerated\b|\bfull (?:route|workflow)s?\b/i,
    );
  });
});
