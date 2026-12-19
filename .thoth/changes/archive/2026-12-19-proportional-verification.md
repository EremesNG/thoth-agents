# Change: proportional-verification

**Classification**: substantial
**Scope**: cross-cutting
**Uncertainty**: low
**Risk**: high

## Log

Si estoy de acuerdo, quiero aterrizar que las primeras 2 de comprender y resolver incertidumbres, son un loop, donde se entrevista al usuario al estilo `grill-me` y se hacen investigaciones, tanto del proyecto local como busquedas web, etc.
Una vez superado ese loop, se clasifica.
Ahora si, adelante con atacar lo que ya descubrimos de la auditoria

- Entrevistar solo ante decisiones materiales abiertas. Investigar hechos locales o web según la duda
- Obviamente me interesa toda la hoja de ruta, lo podemos hacer por fases. Necesito comprender mejor a que te refieres con indicador de fase en pi, ese probablemente no me interesa, pero que es?
- Alto riesgo exige registro y Oracle. Trabajo no retomable de bajo riesgo lleva registro y verificaciones de Root
- Confirmo el alcance por fases y la enmienda local
- Baseline 7e1912f7 accepts one understanding round and requires Oracle for every substantial record. This phase changes those contracts and how Workers get their requirements.

## Specs

### Intent

Let a grounded interview converge before classification, preserve exact requirements in delegated work, and separate the need for tracking from the need for independent review on Pi, Codex, Claude Code and OpenCode.

### Non-goals

No phase indicator, model changes, paid evaluations or publishing. Later phases cover exact candidate binding, broader prompt simplification, resumption and the Pi Git viewer.

### Acceptance

- S-1: Accept complete repeated explore/resolve rounds, reject incomplete, contradictory or unresolved understanding and preserve phase order. Research relevant project or web facts and interview only for unresolved material human decisions in dependency-ready rounds.
- S-2: Delegate recorded implementation by record path, task and S-n references. Workers read assigned requirements before editing and report covered IDs and evidence. Preserve exact examples, corrections, bounded ownership, redaction and the verbatim fallback without a record.
- S-3: Keep high risk substantial with a fresh independent Oracle. Non-resumable contained low risk can close with focused root evidence, without an independent verdict. Keep authorization, coverage, reviewed baselines, explicit standalone modes and strict default Oracle validation.
- S-4: Ship consistent prompts, skills, documentation and governance across the four hosts, preserving prompt budgets and amending the local constitution by explicit direction.

## Decisions

- Final review round 1 identified hidden or contradictory authorization and hidden verification (R-2/S-3) plus an unconditional verdict clause in new constitutions (R-3/S-4). Require visible unambiguous proof, condition that clause and redact secrets at Log capture too (R-1/S-2).

- Root owns integration. Use the existing seven phases, one record and native questions. No mandatory interview, external lookup or extra approval for a settled request.
- Root checks are an explicit low-risk full-plugin route decided before review. Do not infer that route from missing or failed review. Existing stricter governance, explicit independent review, high or uncontained risks and standalone requirements remain effective.
- Apply these changes under the installed full plugin with independent final verification. This high-risk change cannot use its new low-risk route.

## Risks

- R-1: An incomplete interview or stale decision could allow premature implementation, or mishandled handoffs could lose a user constraint or expose secrets (S-1, S-2).
- R-2: A missing review or malformed record could bypass independent verification, authorization or evidence checks, including in standalone mode (S-3).
- R-3: Generated instructions, local governance and shipped validators could diverge across hosts (S-4).

## Deltas

- `MODIFIED adaptive-sdd` **Understand proportionally before classification** — Root MUST repeat explore and resolve as needed, investigate local or primary web evidence for material facts and interview only for open human decisions in dependency-ready rounds. Classification requires a complete settled round with intent, non-goals and observable acceptance.
  - GIVEN an answer opens a new factual dependency; WHEN root reassesses uncertainty; THEN investigate and resolve again before classification, without forcing questions for clear work.
- `MODIFIED adaptive-sdd` **Verify independently and archive declared deltas** — Every change requires focused evidence. In the full plugin, explicitly tracked low-risk work without named risks may use root checks. Otherwise substantial work requires a fresh independent Oracle on named risks and affected regressions. Record-bound blockers cite S-n or R-n, at most three per round. Optional small reviews stay recordless. Archive only declared deltas in the dated archive after applicable verification.
  - GIVEN a named high risk even on a resumable change; WHEN root classifies and verifies it; THEN use a substantial record and an independent Oracle.
- `MODIFIED adaptive-sdd` **Closeout requires the validated Oracle envelope** — Outside explicit standalone modes and a declared low-risk root route, archive MUST require one valid independent final PASS bound to the current record path and prefix digest. Root checks MUST NOT claim independent approval. Every route requires authorization, completed tasks, current sources, concrete evidence for every S-n and archive readiness.
  - GIVEN no Oracle result on a substantial record; WHEN archive runs in the full plugin; THEN refuse unless low risk and root verification are unambiguous and all common checks pass.
- `ADDED adaptive-sdd` **Delegate recorded implementation by reference** — Root MUST identify the record, task and relevant S-n. Workers read those requirements before editing and report coverage with evidence. Without a record, preserve relevant human wording verbatim subject to secret redaction and exclusion of injected content.
  - GIVEN a corrected literal example in a linked requirement; WHEN a Worker implements the assigned task; THEN use the current example and report the covered ID with its check.

## Plan

Root implements the units in order because they share prompts, protocol and skills. The final bundle consumes the accepted contracts.

- [x] S-1: Implement the understanding loop and test sequence, unresolved decisions and interview guidance.
- [x] S-2: Implement referenced Worker handoffs and test recorded and recordless behavior.
- [x] S-3: Separate review selection and validate focused closeout against malformed records, stale evidence and existing independent and standalone gates.
- [x] S-4: Align constitution, docs, prompts and generated packages. Check Vitest contracts, constitution validation, build, check:ci and typecheck.

## Authorization

**Plan review**: NOT_REQUESTED
**Implementation**: AUTHORIZED

## Verification

**Oracle envelope**:

```thoth-result
{
  "schemaVersion": 1,
  "role": "oracle",
  "status": "complete",
  "conclusion": "PASS. The repairs resolve both blockers and the redaction caution. No regressions found in the repair diff.",
  "evidence": [
    {
      "id": "E1",
      "kind": "binding",
      "locator": "697593ff..4d04d57d, .thoth/changes/proportional-verification.md",
      "claim": "HEAD and reviewed files matched the frozen revision. Independently hashed the updated record prefix and confirmed verify passed.",
      "basis": "observed",
      "uncertainty": ""
    },
    {
      "id": "E2",
      "kind": "validator",
      "locator": "skills/thoth-sdd/scripts/validate.mjs:726-770,1193-1285,1402-1412",
      "claim": "In-memory archive validation accepted LF and CRLF controls. It rejected all 15 negative variants, including hidden or conflicting authorization, review disposition, verification, evidence, source and readiness, plus missing mode and high risk.",
      "basis": "observed",
      "uncertainty": "No archive writes or suite reruns."
    },
    {
      "id": "E3",
      "kind": "inspection",
      "locator": "skills/thoth-constitution/templates/constitution.md:126-127, skills/thoth-sdd/SKILL.md:231-232, skills/thoth-sdd/templates/change.md:10",
      "claim": "Record-bound PASS is conditional on required review. Request and correction capture explicitly redact secrets and exclude injected content. All changed skill files match both generated copies by Git blob.",
      "basis": "observed",
      "uncertainty": ""
    }
  ],
  "verification": [
    {
      "check": "R-2/S-3 closeout repairs",
      "method": "Independent digest, verify CLI logic and in-memory archive validation",
      "outcome": "pass",
      "evidenceIds": ["E1", "E2"],
      "reason": "Prior malformed cases now fail and valid controls still pass."
    },
    {
      "check": "R-3/S-4 governance and R-1/S-2 capture",
      "method": "Inspect repair diff, tests and generated blob parity",
      "outcome": "pass",
      "evidenceIds": ["E3"],
      "reason": "The corrected requirements ship consistently."
    }
  ],
  "risks": [],
  "openQuestions": [],
  "nextAction": "Root validation and archive.",
  "review": {
    "kind": "final-verification",
    "verdict": "PASS",
    "reviewedRecord": ".thoth/changes/proportional-verification.md",
    "reviewedRecordSha256": "16729b912cf2f56c1de76c8466f1f9ab9124792fb906b59a57cf5cc09efd0514"
  }
}
```

- S-1, S-2: PASS | SDD sequencing and prompt rendering | Repeated and partial rounds, four root renderers, worker requirements, recordless fallback and prompt budgets passed.
- S-3: PASS | Core, archive, validator, routing, prompts and evaluation contracts | 720 tests in eight suites including real focused archive, mixed verdicts, failed or missing evidence, high risk and standalone protection.
- S-4: PASS | Constitution validator, build, typecheck, check:ci, installed assets and adapters | Constitution 15.0.0 valid. 292 tests in twelve suites passed at 30s after one esbuild consumer test exceeded 5s. Repository static checks passed with existing warnings. No paid live runs.
- S-2, S-3, S-4: PASS | Round 1 repairs and regression checks | Reproduced 12 failures before repair. All 1,023 tests in 20 suites passed at 30s, including authorization, visibility, template and archive checks. Build, typecheck and check:ci passed.
- Source: .thoth/specs/adaptive-sdd/spec.md | sha256:aa2da54dafabe5964ff01b76c290f21ff69c281340ca5f3c69ce3f1cc046d35e

**Archive**: READY
