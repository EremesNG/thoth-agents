# Change: specialist-model-defaults

**Classification**: substantial
**Scope**: coordinated
**Uncertainty**: low
**Risk**: low

## Log

Verbatim requests and answers (2026-12-27 and 2026-12-28):

> Podemos poner "recomendados", para designer recomendados serian claude-opus-5-6, claude-sonnet-5-6 y gemini-4-neon, el valor por defecto seria gpt-6.3-astra (medium). Para worker si cambiamos el por defecto a gpt-6.3-astra (low) y recomendados ese mismo y claude-sonnet-5-6. Para oracle, si cambiamos el por defecto a gpt-6.3-astra (high) y recomendados ese mismo y claude-opus-5-6, y la nota que ya debemos de tener, oracle debe ser un modelo de diferente familia que el orquestador/root. Para explorer el por defecto cambia a gpt-6.2-sol (low), recomendados ese, claude-sonnet-5-6 y gemini-helium

Given as a note on the chosen option "Tu Pi y los valores de fábrica".

> Puedes medir astra como worker y designer sin problema.

- Tracked because it changes a canonical requirement. Low risk: package constants, documentation and the existing upgrade rule that advances only an exact previous default pair.
- Measurements are in the archived useful-parallelism record: gpt-6.3-astra low as Worker 286 / 263 s against 307-316 s direct, 39/39. As Designer, medium, 802 / 776 / 722 s, 26/26 in all, but 2 of 5 Designer attempts failed and root launched them again. The cause is unknown: the harness did not keep it and the operator's session history shows none.
- The operator's own Pi needs no edit. Its active profile already runs Designer and Worker on gpt-6.3-astra medium.

## Specs

### Intent

New installations and untouched defaults use the models the user chose, and people choosing a model see which ones we recommend for each role.

### Non-goals

- No change to the OpenCode orchestrator default, ambient roots or Claude Code's native aliases.
- No runtime check of model family, no fallback model and no change to saved operator choices.
- No recommendations inside the Pi and OpenCode /subagents-model panels.

### Acceptance

- S-1: Shipped defaults are Designer gpt-6.3-astra medium, Worker gpt-6.3-astra low, Oracle gpt-6.3-astra high and, on Pi, Explorer gpt-6.2-sol low. Installed exact previous defaults advance on sync; any other model or effort stays.
- S-2: Recommended models per role are shown in the documentation and in the CLI model editor, with the note that Oracle should use a different model family from the orchestrator. The Codex role skill recommends the same families and efforts.
- S-3: The live evaluation prints the result of each subagent root reads, so a failed child leaves its reason.

## Decisions

**Final review mode**: root-focused

- D-1: Recommendations are advice only, listed by model name without provider because each account differs.
- D-2: Codex recommendations follow the new defaults by family: Explorer sol low, Worker astra low, Oracle astra high.

## Risks

- None.

## Deltas

- `MODIFIED model-catalog` **Apply role-specific specialist effort** — Built-in OpenAI defaults MUST be gpt-6.3-astra medium for the Pi and OpenCode Designer, gpt-6.3-astra low for Worker, gpt-6.3-astra high for Oracle and gpt-6.2-sol low for the Pi Explorer where supported, OpenCode root gpt-6.2-sol high, ambient roots elsewhere and native Claude aliases; advance only exact previous defaults, preserve operator overrides and never silently downgrade effort. The documentation and the CLI model editor MUST list recommended models per role and advise an Oracle from a different model family than the orchestrator.
  - GIVEN an installed role on an exact previous default model and effort, another role with an operator choice and an explicit unsupported effort; WHEN the package synchronizes or a plan is built; THEN only the previous default advances, the operator choice stays and the unsupported effort is reported rather than substituted.

## Plan

One constant holds the defaults and one the recommendations; every harness and the CLI read them. The upgrade list gains each default being replaced, so untouched installations advance and operator choices stay.

- [x] S-1: Change the defaults and the previous-pair upgrade list.
  - Owner: root
  - Writes: src/config/constants.ts, src/cli/codex-install.ts, tests that pin defaults, generated pi and plugin assets
  - Check: tests failing first; config, cli, opencode and harness tests pass
- [x] S-2: Show recommendations.
  - Owner: root
  - Writes: src/config/constants.ts, src/cli/tui, README.md, docs, codex-skills/thoth-codex-agents
  - Check: TUI and Codex skill tests; integration:sync without drift
- [x] S-3: Print child results in the live evaluation.
  - Owner: root
  - Writes: evals/pi/contracts.live.ts
  - Check: typecheck and offline evals

## Authorization

**Plan review**: NOT_REQUESTED
**Implementation**: AUTHORIZED

## Verification

- S-1: PASS | src suite with new default, upgrade and preserved-override cases failing first | 3617 of 3621 at first pass; the fixture was aligned and the three 5000 ms timeouts pass alone (75/75); commit 3d3ad56c
- S-2: PASS | TUI recommendation tests, Codex skill tests, integration:sync, check:ci, build, verify-pi-package | all exit 0; docs/provider-configurations.md#recommended-models
- S-3: PASS | typecheck and offline evals; the same print ran in the live diagnostic of 2026-12-28 | 22 files pass, commit a479b1c5; no failed child has been captured with it yet
- Source: .thoth/specs/model-catalog/spec.md | sha256:dc06ddf947815226f6df8cc96257e48436631f601a3b9c0e2c218d38c740e735

**Archive**: READY
