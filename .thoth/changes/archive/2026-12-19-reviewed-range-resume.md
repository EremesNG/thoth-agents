# Change: reviewed-range-resume

**Classification**: substantial
**Scope**: cross-cutting
**Uncertainty**: low
**Risk**: high

## Log

Si adelante, continua con P1

- Creo que debemos volver a revisar los 2 repos de gentleman, como lo hacen ellos?
- Si acepto tu recomendación.
- Si acepto tu recomendación
- Confirmo P1 con ese alcance.
- Gentle AI and Shell share committed slice review and scoped task recovery. Adapt those rules to one final Oracle gate, one Thoth record and provider-neutral memory. Preserve the existing high-risk requirement.

## Specs

### Intent

Tie the record-bound Oracle PASS to the reviewed Git change, resume authorized work from current evidence and reduce always-on instructions on all four hosts.

### Non-goals

No per-commit gate, new memory provider, document mirror, phase indicator, Git viewer, release, live evaluation, model change or new delivery permission.

### Acceptance

- S-1: Bind one final Oracle PASS to the committed change from a frozen base tree through HEAD. Reject drift in committed content and pending changes in reviewed paths, including deletions and the index. Permit unrelated local work and record bookkeeping. Preserve non-Git source checks, archives and other review modes.
- S-2: Resolve the requested change using a scoped memory reference, the single active file, Git and evidence. Resume the first unfinished authorized unit or verification. Avoid stale approval, repeated work and guesses from ambiguous, hidden or conflicting state.
- S-3: Shorten default root prompts across all four hosts by moving conditional detail to skills. Keep permissions, review gates and native differences. Update guidance and generated assets.

## Decisions

**Review base tree**: 95c04282d8acfe0304336b82fa6a70596119ed05
**Review candidate**: sha256:e9a24d6a5b6238c769ca7febbddaafb2f88f67fc0d0f386a65733772fbe3e9c9

- Oracle round 1 (R-1/S-1): distinguish an actual restored file from a committed directory successor or a case-only rename. Cover real Git changes and retain restoration rejection. Clarify read-only reviewer checks versus Root's record ownership (R-3/S-3).
- Use a Git tree ID instead of commit SHAs in records. Commit all intended work before verification. Exclude the exact active record from the Git candidate. Bind its Decisions via the existing prefix digest. No new result format.
- Use the installed plugin for this change and exercise the updated validator on this record too. Recordless, root-focused and explicit standalone routes retain their gates.

## Risks

- R-1: A stale or incomplete candidate could archive under an earlier PASS, or unrelated edits could be included in the review (S-1).
- R-2: A stale handoff or misleading record might select the wrong task or authorize a write without consent (S-2).
- R-3: Prompt simplification or packaging could remove a required guard or break a host-specific contract (S-3).

## Deltas

- `MODIFIED adaptive-sdd` **Bind final review to judged record content** — Hash the exact record bytes before `## Authorization`. For active Git changes requiring Oracle, bind the base tree and committed candidate in that prefix. Verify before review and recheck at archive. Changes to that prefix, committed content outside the active record or pending changes on reviewed paths invalidate approval. Authorization and Verification bookkeeping alone requires no new review.
  - GIVEN a matching record-bound Oracle PASS; WHEN a reviewed file changes before archive; THEN reject the stale candidate even if the record is unchanged.
- `ADDED adaptive-sdd` **Resume from current work evidence** — Resolve the intended change from the current request, scoped memory references when available and the active record. Reconcile the plan, authorization, Git and proof before continuing the first unfinished authorized unit or verification. Never infer permission from a handoff or replay completed work.
  - GIVEN a stale memory pointer and multiple open changes; WHEN the user requests continuation without identifying the change; THEN settle the ambiguity before editing.

## Plan

Root owns all three units. Resume uses the validator and final prompts point to the accepted procedures. Test behavior first and run focused checks before each local commit.

- [x] S-1: Add candidate verification and Git regression coverage to validation and archive.
- [x] S-2: Add resume guidance and a read-only plan summary with tested task and authorization handling.
- [x] S-3: Simplify instructions, update contracts and docs, generate packages and run the local checks.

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
  "conclusion": "PASS. La corrección resuelve ambos falsos positivos y conserva el rechazo de archivos restaurados. Root mantiene la aceptación.",
  "evidence": [
    {"id":"E1","kind":"command","locator":"7b8a6669 / .thoth/changes/reviewed-range-resume.md","claim":"verify válido, candidato e9a24d6a…fbe3e9c9. El cálculo independiente del prefijo coincide con recordPrefixSha256.","basis":"observed","uncertainty":""},
    {"id":"E2","kind":"probe","locator":"skills/thoth-sdd/scripts/review-candidate.mjs:17-35,129-133","claim":"Ambas reproducciones de la ronda anterior pasan. Se conserva el rechazo de una restauración exacta. Inspeccioné las dos pruebas nuevas con Git real.","basis":"observed","uncertainty":"Repetí los casos en memoria simulando diff-tree, sin ejecutar las pruebas que escriben archivos."},
    {"id":"E3","kind":"inspection","locator":"skills/final-verifier/SKILL.md:28-30 y skills/thoth-sdd/SKILL.md:127-129","claim":"Oracle puede repetir verify en lectura. Root conserva la decisión. Ambos árboles coinciden con sus copias empaquetadas.","basis":"observed","uncertainty":""}
  ],
  "verification": [
    {"check":"R-1/S-1","method":"verify, prefijo y reproducción de ambos casos","outcome":"pass","evidenceIds":["E1","E2"],"reason":"El rango coincide y la corrección distingue las sustituciones de las restauraciones."},
    {"check":"R-3/S-3","method":"Diff de la reparación y árboles Git","outcome":"pass","evidenceIds":["E3"],"reason":"Se aclaran las responsabilidades sin cambiar la aprobación."}
  ],
  "risks": [],
  "openQuestions": [],
  "nextAction": null,
  "review": {"kind":"final-verification","verdict":"PASS","reviewedRecord":".thoth/changes/reviewed-range-resume.md","reviewedRecordSha256":"5aa95fbee81a165623f3d0ff9cca93a7ad5a2945f867c08b7d4e199181d1fa11"}
}
```

- S-1: PASS | Validator and archive Vitest suites | Four new Git cases failed before implementation. All 280 cases passed, including bookkeeping, deleted files, unrelated edits, index and committed drift.
- S-2: PASS | Resume regression tests and live plan read | Seven new cases failed before implementation. All 222 validator tests passed. The active plan identified task 2 and S-2 before completion.
- S-3: PASS | Prompt, adapter, skill, validator, archive and evaluation contracts | 1,040 tests in 20 suites passed. Root text shrank by 667 characters on all four hosts. Updated the failing offline Pi fixture to commit the reviewed range. Both focused fixture tests passed. Build, typecheck and check:ci passed with existing lint warnings.
- S-1, S-2, S-3: PASS | Round 1 repairs | Both new real Git cases failed before the repair. All 1,042 tests in 20 suites passed after repair, including deletion, case-only rename, file-to-directory and bundle checks. Build, typecheck and check:ci passed. The separate offline Pi rerun passed all 255 cases.
- Source: .thoth/specs/adaptive-sdd/spec.md | sha256:d5aafe95c572ef311d836a89bb3f99829a76950bb8838e650f66f1c92c145b8c

**Archive**: READY
