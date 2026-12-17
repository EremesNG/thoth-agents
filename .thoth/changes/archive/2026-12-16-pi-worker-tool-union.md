# Change: pi-worker-tool-union

**Classification**: substantial
**Scope**: cross-cutting
**Uncertainty**: medium
**Risk**: high

## Log

A ver, en su momento también fusionamos quick y deep en worker, acá hay que hacer algo similar, debemos de sumarle todas las tools de explorer y designer a worker y luego borrar ambos.
Solo sumar, no quitar, es un movimiento aditivo.
Tambien hay que considerar configuraciones a nivel proyecto, por ejemplo en otro proyecto tengo C:\DEV\Proyectos\Roblox\Build a Loot Store\.pi\subagents.json

Producto Pi y mis dos configuraciones

- Explicit scope selection authorizes Pi product and global plus named project application with backups, retaining Worker denials. Supersedes no-transfer only for these Pi grants. At b879ce06 global Worker lists 15 entries and sources contribute 13 new ones; project Worker already has all three unique globs. Existing code skips customized retired sources. No other repository changes authorized.

- Final review round 1 FAIL, frozen 0ec5ce9e. Repair E3 R-1/S-1: validate native token semantics, inherited Worker tools and final denial guards in both paths. E4 R-1/R-2/S-2: preserve overlays for live or ambiguous sources and unowned destinations. E5 R-2/S-3: prevent compensation from undoing another completed migration. Reproduce in isolated regression tests, no further live writes. Re-review ledger and repair regressions only.

- Final review round 2 FAIL at ef6dea6a. Prior concurrency repair passed. R-1/S-1: validate inline tokens before excluding delegation. R-1/S-1/S-2: check applicable Worker overlay removals during definition union even without retired overlay keys. R-1/R-2/S-2: require native enumeration of the managed destination, including Windows extension casing. Isolated regressions only; no live writes.

- Final review round 3 FAIL at f7b3fc10. Inline validation and native discovery passed. E4b R-1/S-1/S-2: preserve transferred Context7 aliases when subsequent refresh without live sources would defeat project removals. User chose «Corregir el caso pendiente y volver a verificar» after escalation. Test consecutive activations from both migration paths with isolated data only.

## Specs

### Intent

Merge positive tool selections into Worker once per scope before retiring the two former Thoth identities.

### Non-goals

No other harnesses, model/effort migration, inherited restrictions transfer, Oracle edits, unrelated custom agents, backup replay, broad project scans, releases or network installation.

### Acceptance

- S-1: Merge live attributable Pi thoth-explorer and thoth-designer tool entries, including customized allowlists, into same-scope Worker, preserving existing order, exact names, globs, unknown tools, runtime exclusions and denials. Never shrink or materialize a narrower inherited list. Preserve settings or diagnose unresolved ownership or inheritance without unsafe deletion.
- S-2: On project activation merge retired tools.add into Worker tools.add in the current .pi/subagents.json only. Preserve Worker remove and existing overrides, other agents, lifecycle settings and unrelated fields. No source restrictions or models transferred. Retire migrated tool-only entries even when already covered. Preserve and diagnose unrelated data, malformed or ambiguous sources. No cross-scope promotion.
- S-3: Back up before mutation; verify union before removing definitions, protect concurrent edits and compensate failures. Dry-run writes nothing; no-op reruns cannot replay grants from backups or undo later removals. Document upgrade behavior and explicit limits.
- S-4: Apply only to the user's global Pi definitions and the named Build a Loot Store overlay after isolated checks. Confirm 28 unique global Worker entries, identical Worker denials and other settings, three unchanged project patterns, other keys intact, old definitions and overlay entries gone, backup recovery possible and retry inert. Reassess on drift.

## Decisions

- Only positive grants migrate. Existing Worker restrictions win even over incoming patterns. Preserve custom role settings outside tool scope rather than repurpose them. Never read retired backup files as a grant source. No fresh installs require retired assets.
- Use native Pi scope resolution and existing migration entrypoints. Process other projects only when activated. No changes to generic user-created roles merely matching short names. Use isolated fixtures, not real personal data, in tests. Root alone applies live configuration changes.

## Risks

- R-1: Wildcards, denied tools, inherited allowlists or project settings may widen access outside the authorized union (S-1, S-2, S-4).
- R-2: Partial removal, malformed settings, backup collisions or concurrent edits may cause data loss or duplicate grants (S-1, S-2, S-3, S-4).

## Deltas

- `RENAMED multi-harness-agent-pack FROM Preserve retired role settings without transferring permissions` **Merge retired Pi tool grants by scope** — Pi MUST append unique positive tool entries of identifiable live Thoth Explorer and Designer definitions and overlays to Worker in their own scope, preserving Worker restrictions, backing up and verifying the result before retirement. Preserve unrelated settings, ambiguous or invalid inputs with diagnostics, avoid replay and recover from failed removal. No transfer of source denials, models, Librarian or OpenCode permissions. OpenCode MUST continue preserving and reporting retired settings without applying them.
  - GIVEN global and project-specific grants; WHEN a project is activated twice; THEN only its own grants extend the project Worker once without widening global access.
- `MODIFIED cli-installation` **Materialize the complete effective roster** — Activation MUST resolve orchestrator, Worker and Oracle by field precedence from the selected profile, config and defaults, preserving operator choices without transferring retired privileges except the scoped additive Pi Explorer and Designer tool migration.
  - GIVEN a retired Pi Designer model and tool selection; WHEN upgrading; THEN only positive tools merge into Worker without changing its model or overriding denials.

## Plan

Root owns acceptance and local application. Test first with temporary fixtures. Use one cohesive migration path for startup and assisted synchronization; verify installed output before local use. Commit verified product and documentation changes locally; never commit private files or backup contents.

- [x] S-1: Implement scoped definition union including customized tool selections.
  - Owner: root
  - Writes: src/cli/pi-resources.ts, src/cli/pi-retired-tools.ts and their tests
  - Check: temporary native definitions preserve positive union, exclusions, inheritance and other preferences.
- [x] S-2: Migrate current project overlays independently and preserve the remaining JSON.
  - Owner: root
  - Writes: src/pi.ts, src/cli/pi-resources.ts, related Pi helpers and startup tests
  - Check: isolated two-project tests verify disjoint scopes, shared patterns, denials, absent keys and already-covered entries.
- [x] S-3: Prove failure recovery and update installation guidance.
  - Owner: root
  - Writes: Pi migration helpers and tests, docs/installation.md and docs/agent/harness-packaging.md
  - Check: fault injection, collisions, concurrent writes, dry-run, reruns, typecheck, check:ci, build and verify:pi-package.
- [x] S-4: Apply verified migration to the two authorized scopes with backups.
  - Owner: root
  - Writes: global Pi Worker, Explorer and Designer definitions under ~/.pi/agent/agents, Build a Loot Store/.pi/subagents.json and dedicated backups only
  - Check: compare pre/post bytes and parsed selections to S-4, confirm recovery copies and no-op second pass. Do not claim current in-memory session reload.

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
  "conclusion": "PASS. E4b queda corregido en ambas rutas de migración. Las activaciones posteriores conservan los alias y las restricciones aplicables sin introducir el proxy Context7. No encontré regresiones bloqueantes en el diff revisado.",
  "evidence": [
    {
      "id": "E1",
      "kind": "frozen-inputs",
      "locator": "f7b3fc10e7c78ce0d3621b700cadff7e2c8c2637..5daba399eed243a39c69e6e06e579f561939daff",
      "claim": "HEAD confirmado, árbol limpio, diff check correcto y verify válido sin errores ni advertencias. Digest confirmado mediante el helper oficial y SHA-256 directo sobre los 7817 bytes del prefijo.",
      "basis": "observed",
      "uncertainty": ""
    },
    {
      "id": "E2",
      "kind": "inspection",
      "locator": "src/cli/pi-resources.ts:640-695,915-920; src/cli/pi-resources.test.ts:290-371",
      "claim": "refreshManagedRole comprueba las eliminaciones aplicables al Worker antes de convertir alias, incluso sin fuentes pendientes. El diff añade ocho casos de activaciones sucesivas y controles.",
      "basis": "observed",
      "uncertainty": ""
    },
    {
      "id": "E3",
      "kind": "native-regression",
      "locator": "src/cli/pi-resources.ts; pi-packages/pi-subagents/src/config.ts; pi-packages/pi-subagents/src/tool-patterns.ts",
      "claim": "Ejecuté 60 escenarios aislados con 120 refrescos posteriores, ambas rutas iniciales, ambos alias Context7 y ámbitos local y global. Pasaron 40 casos de restricciones de proyecto, 8 de denegaciones de definición y 12 controles de conversión permitida. Se conservaron los JSON y respaldos, las selecciones efectivas esperadas y la estabilidad del Worker en el segundo refresco.",
      "basis": "observed",
      "uncertainty": "Sistema de archivos virtual con escritura física deshabilitada. Sin acceso a configuraciones personales ni ejecución de servicios externos."
    }
  ],
  "verification": [
    {
      "check": "Vigencia del registro y del diff",
      "method": "Git, validate.mjs --through verify y doble cálculo independiente del digest",
      "outcome": "pass",
      "evidenceIds": ["E1"],
      "reason": "Las entradas revisadas permanecieron estables."
    },
    {
      "check": "E4b R-1/S-1/S-2: denegaciones durante activaciones sucesivas",
      "method": "Inspección del diff y reproducción con migración real sobre datos virtuales y resolución nativa de permisos",
      "outcome": "pass",
      "evidenceIds": ["E2", "E3"],
      "reason": "El contraejemplo anterior conserva [read] como selección efectiva tras ambos refrescos desde ambas rutas. Las conversiones sin conflicto siguen funcionando."
    }
  ],
  "risks": [],
  "openQuestions": [],
  "nextAction": "Root: validar el resultado y proceder al cierre y archivo del registro.",
  "review": {
    "kind": "final-verification",
    "verdict": "PASS",
    "reviewedRecord": ".thoth/changes/pi-worker-tool-union.md",
    "reviewedRecordSha256": "f7976ac8c3bc6d6326a45667ed877299c373a1a4e131c15611a79393ffcd512c"
  }
}
```

- S-1, S-2, S-3: PASS | Pi resources, startup and project scope, typecheck, check:ci, build and verify:pi-package | 188 root tests passed including direct-first 8f8a853d Explorer body, 563 initial focused tests reported by Worker. Package materialized two children, six skills, one start. Failure, concurrency and no-replay fixtures passed.
- S-4: PASS | selective product helpers on authorized scopes after preflight | 15 → 28 exact ordered unique global entries. Worker text outside tools and Oracle bytes unchanged, only two active definitions. Retired backups and new Worker and project backups compared equal to preimages. Project JSON equals prior object minus two retired keys, all three Worker patterns and unrelated settings intact. Both real second passes returned success and no changes or conflicts. No session reload claimed.
- Source: .thoth/specs/multi-harness-agent-pack/spec.md | sha256:34cc8005488746cc78e80f58ae51219ed90b6ea4e2e7b3b587d11afff7034445
- Source: .thoth/specs/cli-installation/spec.md | sha256:2dd611e2d6673ca94aada8dc544c73d2bebc15dd2f29e7652dd3073b3b5b1b22

- S-1, S-2, S-3: PASS | repair tests | 218 root tests passed across resources, project scope and startup; Worker reported 594 focused. Native tool interpretation, inheritance, proxy denial, unresolved live definitions and concurrent migration lock covered. typecheck, check:ci, build, verify:pi-package and diff check passed. A lock left after process termination requires manual review. No further personal writes.

- Round 2 repairs (S-1/S-2, R-1/R-2): validate inline tokens before filtering, check applicable project removals against installed Worker grants and require native discovery of the managed destination. Worker reported 607 tests passing including 13 new cases; Root reran 231 on Windows. Typecheck, check:ci, build, verify:pi-package (two specialists, six skills, one session start) and diff check passed. No further personal writes. Linux not run locally.

- E4b (R-1/S-1/S-2): Worker refresh checks applicable project removals before alias conversion even after retirement. Eight isolated regression cases cover repeated activations and controls. Worker reported 615 passing; Root repeated 239 on Windows. Typecheck, check:ci, build, verify:pi-package and diff check passed. No further personal writes.

**Archive**: READY
