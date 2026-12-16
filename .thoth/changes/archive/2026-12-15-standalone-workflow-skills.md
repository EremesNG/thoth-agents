# Change: standalone-workflow-skills

**Classification**: substantial
**Scope**: cross-cutting
**Uncertainty**: medium
**Risk**: high

## Log

Por ahora simplemente ayudame a que `Verificación final de Oracle` exista también como skill
También cada skill no debería presuponer la existencia de subagentes, de forma que alguien sin nuestro plugin completo también pueda aprovechar las skills de manera independiente, analizalo.

Si correcto C:\Users\EremesNG\AppData\Local\Temp\orca-paste-1797391016077-f49c6d1e-c7e1-4e54-9f00-1e792fe38f79.png , muchos harnesses como Codex ya soportan invocar subagentes, así que la propia skill podria sugerirlo.

Las skills solo deben ser independientes del plugin y sus subagentes, pero dependientes entre ellas, al final de cuentas son skills de nuestro workflow.

Standalone archive choice: «Permitirlo con autorrevisión documentada».
Current skills require named roles and archive requires a bound Oracle envelope. This change itself follows the full independent workflow.

Plan retry: scoped standalone exceptions, reconciled owned inventory contracts and included Pi package verification following independent REJECT.

## Specs

### Intent

Distribute one cooperating workflow skill set with explicit final verification and truthful standalone fallback.

### Non-goals

No Codex redesign, plugin removal, global installation changes, active constitution amendments, release or standalone copies of each sibling dependency.

### Acceptance

- S-1: Standalone closeout explicitly distinguishes native independent review and documented self-review from plugin Oracle. Require current record binding, passing evidence and existing archive safeguards; default plugin validation cannot accept standalone results.
- S-2: Ship final-verifier with the owned skills and make the complete workflow usable without plugin roles, preferring fresh native reviewers when allowed and available, otherwise direct work and documented self-review. Preserve plugin routing, authorization and independent gates.

## Decisions

- Default to strict validation. Require explicit standalone selection and matching documented mode; do not infer it from a missing hook, missing verdict or failed review. Existing stricter governance prevails. New project templates describe both contexts.
- Skills may depend on siblings. Use the same risk and regression methodology; no self-review presented as independent approval. No separate runtime or orchestration shim.

## Risks

- R-1: Standalone data could impersonate Oracle, bypass stale/failed review checks or silently relax plugin archive (S-1).
- R-2: Installed assets, templates or phase references could require unavailable roles or weaken full-plugin verification (S-2).

## Deltas

- `ADDED adaptive-sdd` **Use workflow skills without plugin roles** — The sibling workflow bundle MUST expose final-verifier and support explicit skills-only use without named agents. In that context only, where governance permits, prefer fresh independent native review or use documented self-review when delegation is unavailable or prohibited. Standalone results MUST remain distinct from plugin Oracle approval and require matching record binding and evidence for archive. Only for that explicit standalone context, this supersedes the Oracle-only and independent-only clauses of `Verify independently and archive declared deltas`, `Bind final review to judged record content`, `Closeout requires the validated Oracle envelope` and `Repair final-verification failures under independent re-verification`: substitute the selected reviewer and distinct matching result, retaining digest invalidation, evidence, retries in the same modality and transactional archive. Plugin gates remain independent.
  - GIVEN a skills-only project allowing direct review; WHEN no independent reviewer is available; THEN a documented passing self-review can close the bound record only in explicit standalone mode.

- `MODIFIED cli-installation` **Provide owned OpenCode workflow skills from the plugin package** — The OpenCode plugin MUST register the six canonical thoth-owned workflow skills from its installed package through the OpenCode skill domain; the OpenCode installer MUST NOT copy them into or delete anything from the OpenCode skills directory, and when legacy same-name copies exist there it MUST move them, only after explicit operator confirmation, into a new no-clobber backup below a hidden (dot-prefixed) directory segment that host skill scanning does not traverse, otherwise (including when a move fails) leaving them untouched with a warning that they shadow the packaged skills.
  - GIVEN a built distribution; WHEN OpenCode registers its packaged skills; THEN all six owned skills including final-verifier are available once without changing specialist counts.
- `MODIFIED multi-harness-agent-pack` **Preserve the five-role contract** — The native Pi package MUST derive one ambient orchestrator root and the four explorer, oracle, designer, and worker specialists from the canonical role contracts, MUST NOT create an orchestrator child definition, and MUST preserve role prompts, model/effort metadata where Pi supports them (including max through @thoth-agents/pi-subagents effort), memory envelopes, ownership, and return contracts. The retired quick/deep writer tier and the retired librarian role MUST NOT remain an active role or alias. Root lifecycle injection MUST provide exactly one current adaptive-root contract without duplicate APPEND_SYSTEM.md persistence. Six owned skills MUST resolve from the package manifest without copied global duplicates. Specialist synchronization MUST make exactly four attributable definitions discoverable for @thoth-agents/pi-subagents, MUST remove a previously thoth-owned librarian definition, and MUST preserve/report unowned canonical conflicts instead of overwriting them. No native child identity marker may be invented.
  - GIVEN a built distribution; WHEN Pi discovers the manifest skills; THEN all six owned skills including final-verifier are available once without changing specialist counts.
- `MODIFIED multi-harness-agent-pack` **Publish a native Pi package with runtime-autonomous assets** — The published thoth-agents npm artifact MUST identify as a Pi package, MUST declare exactly one compiled native extension and the six packaged thoth-owned workflow skills through supported Pi manifest fields, MUST ship the four canonical specialist resources, and MUST remain usable from its installed package root without invoking the thoth-agents CLI or network during ordinary Pi runtime. Exactly four attributable specialists MUST be discoverable for @thoth-agents/pi-subagents in the install scope (globally in user scope, under `<root>/.pi/agents` in project scope), and the packed-package verifier MUST expect exactly those four. Unowned canonical conflicts MUST be preserved/reported. Root injection MUST remain singular without persistent duplicate APPEND_SYSTEM.md, and manifest skills MUST not acquire global copies. Installation MUST verify the exact first-party package before downstream work, preserve zero-mutation preview, block unowned replacement and all downstream work on first-party failure, and restore/verify receipt-bound prior source and path on failed replacement. Explicit normalized local-package-root installation MUST match executing identity/version, verify Pi canonical source and resolved path, complete downstream packages/skills/ledger, omit provider setup and print separate local provider-install guidance.
  - GIVEN a built distribution; WHEN Pi discovers the manifest skills; THEN all six owned skills including final-verifier are available once without changing specialist counts.
- `MODIFIED multi-harness-agent-pack` **Publish shared plugin bundles** — The repository and npm package MUST contain one versioned shared `plugin/` bundle with Codex and Claude manifests and one copy of the six canonical owned skills. Marketplace catalogs remain in the separately versioned `EremesNG/thoth-plugins` repository; this package MUST NOT generate project-local marketplace files. Generated plugin versions MUST equal the root package version.
  - GIVEN a built distribution; WHEN the shared bundle is inspected; THEN all six owned skills including final-verifier are available once without changing specialist counts.
- `MODIFIED external-required-skills` **Preserve harness-native discovery** — Pi MUST discover the six thoth-owned workflow skills directly from the installed `thoth-agents` package manifest. Pi MUST discover exactly four package-owned specialist definitions (explorer, oracle, designer, worker) from the install scope's agent directory: Pi's global agent directory in user scope, `<root>/.pi/agents` in project scope. Exception: a thoth-owned librarian whose retirement is deferred by a noncanonical global Explorer shadow stays discoverable until it is retired, after which exactly four remain. Setup MUST remove only provably attributable legacy copied skill duplicates and a thoth-owned retired librarian definition. That removal is deferred with a diagnostic while a noncanonical global Explorer shadows the owned one, until its tools are merged into Explorer. Setup MUST install the four external skills from their canonical repositories, and MUST remain independent of CLI/network access during SDD execution. The extension MUST inject exactly one adaptive-root contract without a duplicate `APPEND_SYSTEM.md` block. Unowned canonical conflicts MUST be preserved and reported. A successful user-scope update MUST remove the attributable legacy root block and duplicate owned-skill copies while leaving unrelated operator content unchanged; project scope MUST NOT modify global legacy content. Diagnosis MUST report each layer independently without inferring the last-complete ledger, and MUST return a bounded repair or manual action without falling through to another harness. The packed package MUST contain only thoth-owned extension, agent, prompt, skill and diagnostic assets referencing external runtimes by pinned source. Pi discovery rules MUST NOT change OpenCode, Codex and Claude Code flows.
  - GIVEN a built distribution; WHEN Pi discovers the manifest skills; THEN all six owned skills including final-verifier are available once without changing specialist counts.

## Plan

Separate the opt-in validator boundary from the full plugin result path. Then integrate the public skill, phase guidance, new-project template, packaged inventory and consumer instructions. Verify the assembled workflow and strict default.

- [x] S-1: Test and implement explicit standalone review validation through transactional archive.
  - Owner: worker for validator correctness; root owns acceptance.
  - Writes: skills/thoth-sdd/scripts/, skills/thoth-archive/scripts/, focused standalone tests in src/harness/.
  - Check: positive native/self archive and negative default, malformed, failed, stale and mismatched cases.
- [x] S-2: Test, publish in the local bundle and document role-optional workflow guidance and final-verifier.
  - Owner: worker integrates coupled skill, prompt and distribution contracts against S-1; root verifies the assembled package.
  - Writes: skills/ guidance and templates, src/ skill inventory, prompts and tests, package.json, scripts/verify-pi-package.mjs and associated packaging checks, routed docs and required generated mirrors.
  - Check: owned skill and workflow tests, synchronization, build, packed Pi package verifier (six skills discovered, four specialists preserved),  check:ci and typecheck; independent final review of both risks.

## Authorization

**Plan review**: OKAY
**Implementation**: AUTHORIZED

Conditional user authorization satisfied by validated independent plan retry OKAY.

## Verification

**Oracle envelope**:

```thoth-result
{
  "schemaVersion": 1,
  "role": "oracle",
  "status": "complete",
  "conclusion": "PASS. The frozen change preserves the independent Oracle gate and supports explicitly selected, documented standalone review without requiring plugin roles.",
  "evidence": [
    {
      "id": "E1",
      "kind": "binding",
      "locator": ".thoth/changes/standalone-workflow-skills.md",
      "claim": "Independent byte-prefix hashing matched the bundled digest helper. Verify passed with four current source baselines and one scoped overlap warning. HEAD remained 1cf8e2b9 throughout review.",
      "basis": "observed",
      "uncertainty": ""
    },
    {
      "id": "E2",
      "kind": "source",
      "locator": "skills/thoth-sdd/scripts/validate.mjs:819-943,1114-1225; skills/thoth-archive/scripts/archive.mjs:158-172,246-280",
      "claim": "Standalone validation requires explicit matching mode, distinct receipt, current path and digest, and PASS. Default validation retains Oracle envelope requirements. Both transactional validation passes receive the selected mode.",
      "basis": "observed",
      "uncertainty": "Structural validation cannot independently establish reviewer identity or honesty."
    },
    {
      "id": "E3",
      "kind": "tests",
      "locator": "src/harness/sdd-archive.test.ts; src/harness/bundled-skills.test.ts; src/opencode/skills.test.ts; src/agents/prompt-rendering.test.ts",
      "claim": "Independent Vitest rerun passed 340/340 tests across four files, including standalone native/self archive, stale and failed review rejection, rollback, packaged skills-only closeout and plugin prompt contracts.",
      "basis": "observed",
      "uncertainty": ""
    },
    {
      "id": "E4",
      "kind": "distribution",
      "locator": "skills/; plugin/skills/; src/harness/core/owned-skills.ts; src/opencode/skills.ts; package.json",
      "claim": "All six canonical skill directories have matching packaged copies. All 22 canonical files matched byte-for-byte, sibling links resolved and script imports were local or Node builtins. Workflow guidance distinguishes native review, permitted self-review and mandatory plugin Oracle review.",
      "basis": "observed",
      "uncertainty": "No live provider invocation or independent package rebuild performed."
    }
  ],
  "verification": [
    {
      "check": "Record binding and governance",
      "method": "Recomputed SHA-256 independently, reran verify, inspected scoped supersession and checked frozen inputs.",
      "outcome": "pass",
      "evidenceIds": ["E1"],
      "reason": "Current record and reviewed source baselines match; the standalone exception does not extend to plugin approval."
    },
    {
      "check": "R-1: mode separation and archive safeguards",
      "method": "Inspected validator and transaction changes, independently reran focused archive tests and confirmed the pending Oracle record rejects both default archive and standalone reclassification.",
      "outcome": "pass",
      "evidenceIds": ["E2", "E3"],
      "reason": "No implicit downgrade, stale receipt acceptance or weakened default archive gate found."
    },
    {
      "check": "R-2: role-optional installed workflow and plugin preservation",
      "method": "Compared canonical and generated assets, checked sibling references and imports, inspected phase and constitution guidance, and reran bundle, registration and prompt tests.",
      "outcome": "pass",
      "evidenceIds": ["E3", "E4"],
      "reason": "The cooperating skills support direct execution and native review while retaining full-plugin independent verification."
    }
  ],
  "risks": [],
  "openQuestions": [],
  "nextAction": "Root: validate the unchanged result and complete archive closeout.",
  "review": {
    "kind": "final-verification",
    "verdict": "PASS",
    "reviewedRecord": ".thoth/changes/standalone-workflow-skills.md",
    "reviewedRecordSha256": "cfe92a4686e88b444188ff1c4387a4054bf058a7363a49f046c3cc2c1912c556"
  }
}
```

- S-1: PASS | vitest run src/harness/sdd-archive.test.ts -t standalone | 27 checks passed including both modes and strict rejection paths
- S-2: PASS | focused Vitest, check:ci, typecheck, build and verify:pi-package | 340 root rerun tests passed; temporary installed Pi package discovered six skills including final-verifier, four specialists, one session start and no orchestrator child. No live provider invocation.
- Source: .thoth/specs/adaptive-sdd/spec.md | sha256:2fda37401daea2ea1427b1bbea4688d5c923efb8198b85bfd5fca34e26d1dc15

- Source: .thoth/specs/cli-installation/spec.md | sha256:3db6cc715b4c999ab236477497fe4a3c3a93de4e3a838725ab7d6e65af512ec5
- Source: .thoth/specs/multi-harness-agent-pack/spec.md | sha256:22270c533a12584a98d43ff8f763dca7742946f521764c2dc4c33f59660e5656
- Source: .thoth/specs/external-required-skills/spec.md | sha256:b0506f2ccf442d4e42bd10a22f5b5ec7f5d1a95d14f8c768905bd0675c39e988

**Archive**: READY
