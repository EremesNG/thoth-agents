# Change: pi-image-gen-fork

**Classification**: substantial
**Scope**: coordinated
**Uncertainty**: medium
**Risk**: medium

## Log

Verbatim request:

> Ok, la razón de esto, es porque quiero hacer fork de ese paquete `https://github.com/abhishek944/astack/tree/main/packages/pi-image-gen` para meterlo a nuestros @pi-packages/
> Principalmente para poder aplicarle el estilo correcto de thoth-theme y otra porque quiero mejorar el aspecto de descubrimiento de modelos, por ejemplo, porque en gemini-api no me sale aun el nuevo nano banana 3 [two screenshots: the installed `/image-gen` Gemini picker lists only gemini-3-pro-image, gemini-nano-banana-2.1, gemini-3.1-flash-image, gemini-3.1-flash-lite-image, gemini-2.5-flash-image; AI Studio lists `gemini-nano-banana-3`, released 2026-12-08]

Follow-up scope answers (verbatim):

> Ok, listo, puedes volver a preguntarme, pero de entrada hay cosas que creo son bloated, como lo de search y compare, creo que sería bueno conservar lo que involucra generar imagenes.

> Igual considera que asi como los otros paquetes que nacieron de forks, vamos a estar monitoreando el repo upstream para ir adoptando las actualizaciones que necesitemos sobre las nuestras.

- Existing fork convention (root-checked): `pi-packages/pi-claude-bridge/README.md:9` "Upstream sync policy" lists sync base and skipped/ported upstream commits; `pi-packages/pi-antigravity-bridge/README.md:49` records the upstream sync base and ported commits; `pi-packages/pi-todo/README.md:16,27` pins the upstream source URL at a commit and lists "Differences from upstream"; `docs/agent/harness-packaging.md:867–872` puts new upstream ports under the local Unreleased section.
- Final verification round 1 (Oracle `subtask_thoth-oracle_1796924115164_55481347`): FAIL on R-1/S-1 — `pi-packages/pi-image-gen/package.json` is modified from upstream but carries no in-file modification notice; R-2, R-3, R-4 passed. Open outcome: add a JSON-compatible modification notice that survives packing (owner: U1 Worker), then same-gate retry.
- Kept parts: sprite_generate, skill image-gen, skill sprite-gen, CLI MCP ("Si ya lo tiene, lo podemos conservar, es trabajo ya hecho y que si podria agregar valor."). Durable export and public library: "Quitar los dos". Providers: "Mantener todos". Discovery: "Híbrido: catálogo + descubrimiento en vivo". Install: "Opcional/manual". `@amaster.ai/pi-shared`: "Reemplazarla con pi-core o código propio".

Exploration (accepted Explorer results):

- Upstream: Apache-2.0 (`package.json:23`, `LICENSE:89–123`), no package-wide copyright holder (`LICENSE:189` unfilled), ships `THIRD_PARTY_NOTICES.md` attributing derivation from `TGYD-helige/pi`. Pinned source: astack `33a1cf4d512bd15c8da43441da6b87a69ea52b6c` (`packages/pi-image-gen`, npm `0.14.0`, gitHead `5d4d8f0d…`; subtree identical at main `acac1d51…`). 96 TS files / ~15.5k lines, no tests. Runtime deps: `@amaster.ai/pi-shared`, MCP SDK, `sharp`, `upng-js`.
- Upstream registration: `src/extension.ts:97–98,135–262,300–596` (image_generate, image_compare, sprite_generate gated by `pi-image-gen.spriteGeneration.enabled`, `/image-gen` setup/list/doctor/reload/migrate/set/use/generate/compare); search in `src/search/extension.ts:43–106`; MCP CLI `src/mcp-cli.ts`, `src/mcp-server.ts`, `src/mcp-tool-definitions.ts`; durable `src/durable.ts`; library `src/index.ts`, `src/core/index.ts`. No renderCall/renderResult; picker is `ctx.ui.select` (`src/extension.ts:422–455`).
- Model discovery is static: picker rows from `src/config.ts:501–548,584–628`, `src/models.ts:1274–1278`; Gemini rows `src/models.ts:342–435`; bare unknown Gemini IDs fail resolution, qualified `gemini/<id>` passes through (`src/config.ts:697–749`). OpenRouter `/images/models` only enriches the selected model (`src/openrouter-discovery.ts:18–55`). Gemini `GET /v1beta/models` is paginated and reports `supportedGenerationMethods` but no output modality, so image models must be identified by catalog or name heuristic. Adapter sends `responseModalities: ['IMAGE']` (`src/providers/gemini.ts:41–100`). Google documents nano-banana-3 (paid only) with 8K and native alpha support.
- Repo conventions: `pnpm-workspace.yaml:2` already covers `pi-packages/*`; template `pi-packages/pi-openai-fast/package.json:2–51`; build map `scripts/build-pi-extensions.mjs:9–63`; bundle smoke map `scripts/pi-extension-bundles.test.mjs:22–72` (assertions `258–309`); CI lanes `.github/workflows/ci.yml:60–61,143–145,201–203`; optional packages stay out of `PI_PACKAGE_SPECS` (`src/cli/pi-install.ts:100–158`, `docs/agent/harness-packaging.md:171–172`); public inventory `README.md:162–204`; forks ship `LICENSE` + `UPSTREAM-CHANGELOG.md`, local `CHANGELOG.md` with `Unreleased` and a dated release (`docs/agent/harness-packaging.md:857–872`). Styling: render via pi-core `getRenderKit()` with native-theme fallback (`docs/agent/harness-packaging.md:758–787`; exemplars `pi-packages/pi-askcodex/src/ask-tool.ts:98,146–179`, `src/render-tool-card.ts:67–103`; panel `pi-packages/pi-subagents/src/model-profiles/command.ts:1119–1122,1423–1432`). `@thoth-agents/*` tools are already eligible downstream renderers for pi-thoth-theme (`pi-packages/pi-thoth-theme/src/shared/config.ts:18–22`).
- Closeout route: `docs/agent/testing.md:391–399,421–425,480–485`.
- Plan review round 1 (Oracle `subtask_thoth-oracle_1796920962834_e809122d`): REJECT with three findings, repaired in this record: (1) S-1/S-2/R-4 — the shared Pi-alias externals leave `typebox`/`typebox/value` runtime imports in the MCP bin and the packed smoke never starts it; (2) S-5/R-3 — setup persists the selected string and a bare new Gemini id fails resolution while `gemini/<id>` resolves; OpenRouter discovery builds authenticated requests from an overridable base URL; (3) S-6 — canonical spec requires UI-only tool-definition publication with refresh on re-registration and withdrawal on shutdown (`.thoth/specs/pi-ecosystem/spec.md:69–89,129–137`; exemplar `pi-packages/pi-askcodex/src/index.ts:11–28`).

## Specs

### Intent

Add `@thoth-agents/pi-image-gen` under `pi-packages/`: an attributed Apache-2.0 fork of upstream pi-image-gen 0.14.0 trimmed to image generation, with no `@amaster.ai/pi-shared` dependency, hybrid (catalog + live) model discovery that surfaces new models such as `gemini-nano-banana-3`, and thoth-styled tool and command rendering.

### Non-goals

- No image search (`image_search`, `image_search_compare`, `/image-search`, `pi-image-search.*` settings), no `image_compare` tool or `/image-gen compare` subcommand, no `/durable` export, no public library entry (`dist/index.js`, `/core` export).
- Not managed by the thoth-agents CLI installer (`PI_PACKAGE_SPECS` unchanged); no npm publication or release in this change.
- No new generation providers; no pricing tables; no live discovery for providers other than Gemini and OpenRouter.
- No changes to pi-thoth-theme, pi-core public contracts, or other packages beyond registration lists.

### Acceptance

- S-1: `pi-packages/pi-image-gen` is a workspace package `@thoth-agents/pi-image-gen` (initial version `0.1.0`) derived from astack `33a1cf4d512bd15c8da43441da6b87a69ea52b6c`, shipping Apache-2.0 `LICENSE`, retained upstream `THIRD_PARTY_NOTICES.md`, a `NOTICE`/README provenance section naming the upstream commit and stating it was modified, prominent modification notices in modified upstream-derived files, `UPSTREAM-CHANGELOG.md`, and a local `CHANGELOG.md`, and a README "Upstream sync policy" section recording the sync base `33a1cf4d`, the removed upstream surfaces and the "Differences from upstream"; it is registered in the build map, bundle smoke test and CI lanes, listed in the README inventory as optional/manual, and absent from `PI_PACKAGE_SPECS`.
- S-2: The Pi extension registers `image_generate`, `sprite_generate` (still gated by `pi-image-gen.spriteGeneration.enabled`) and `/image-gen` with setup/list/doctor/reload/migrate/set/use/generate; it registers no `image_compare`, `image_search`, `image_search_compare`, `/image-search` or `/image-gen compare`; every upstream generation provider and custom route remains resolvable; the MCP CLI bin is built as a standalone Node bundle that resolves every runtime import without Pi aliases, starts from an isolated packed install on Windows and Linux, and answers MCP `initialize` and `tools/list` with only `image_generate` and (when enabled) `sprite_generate`; no durable or library entry is published.
- S-3: The package has no `@amaster.ai/pi-shared` dependency; its replacement (pi-core or package-local code) preserves trusted-settings resolution, bounded response reads and safe HTTP behavior, covered by unit tests.
- S-4: The static Gemini catalog includes `gemini-nano-banana-3` with its documented capabilities (including 8K output and alpha transparency where the adapter supports them) and it is selectable in `/image-gen setup` without live discovery.
- S-5: With credentials, `/image-gen setup` and `/image-gen list` merge live Gemini (`GET /v1beta/models`, all pages) and OpenRouter (`/images/models`) image models not in the catalog, marked as discovered, using generic capabilities; discovery is cached with a TTL, bounded by a timeout, sends credentials only to the canonical HTTPS provider origins (`https://generativelanguage.googleapis.com`, `https://openrouter.ai`), is skipped when the route's base URL is overridden, rejects redirects, and on missing credentials, skipped origin, error or timeout falls back to the catalog with a diagnostic; selecting a discovered model persists a route-qualified id (e.g. `gemini/gemini-nano-banana-3`) that survives `/image-gen reload` and generates through the existing adapter.
- S-6: `image_generate` and `sprite_generate` render calls and results through the pi-core render kit with native-theme fallback while preserving inline image previews and saved paths; `/image-gen` list/doctor/setup output uses themed UI and visibly distinguishes catalog from discovered models; the package publishes its tool definitions UI-only through the pi-core tool-definition registry, refreshes the publication on re-registration and withdraws it on session shutdown, so subagent viewers render its tools in interactive and headless sessions.
- S-7: Skills `image-gen` and `sprite-gen` ship with the package and contain no guidance for removed tools (`image_compare`, `image_search`, `image_search_compare`).

## Decisions

- Fork source is pinned to astack `33a1cf4d512bd15c8da43441da6b87a69ea52b6c` (`packages/pi-image-gen`, npm 0.14.0).
- Keep upstream tool names (`image_generate`, `sprite_generate`), command `/image-gen` and settings namespace `pi-image-gen.*` so existing user configuration carries over; the upstream npm package must be removed from Pi when the fork is installed (documented in README) to avoid duplicate registration.
- Initial package version `0.1.0`; independent SemVer; upstream versions recorded only in `UPSTREAM-CHANGELOG.md`.
- Optional/manual install like `pi-openai-fast`.
- Live discovery is limited to Gemini (name heuristic over models.list: ids containing `image` or `nano-banana`, excluding catalog ids) and OpenRouter (already exposes `/images/models`); other providers stay catalog-only.
- `sharp` (native) stays an external runtime dependency declared as a per-package bundle exception if it cannot be inlined; other deps are inlined per the bundled-extension contract.
- Upstream will be monitored for ports (same policy as the other forks): retained upstream modules keep their upstream paths and structure; thoth additions (discovery, rendering, pi-shared replacement) live in new files with minimal, clearly marked hook points in upstream files, so future upstream diffs apply with little conflict. Removed upstream surfaces are deleted wholesale (not partially edited) and listed in the README sync section so future ports can skip them.
- Implementation note (U3): the package tsconfig drops upstream `noUncheckedIndexedAccess` and `exactOptionalPropertyTypes` because workspace pi-core sources are type-checked transitively and are not written for them (marked in the file); `sprite_generate` is always registered and published, with only its activation gated by the setting, matching upstream registration.
- Implementation note (U2): `gemini-nano-banana-3` exposes 1K–8K output; native alpha is documented by Google but not exposed because the upstream Gemini adapter does not send a background option (follow-up candidate).
- Implementation is test-first (upstream has no tests); tests are added for retained seams touched by this change, not for all upstream code.

## Risks

- R-1: Apache-2.0 compliance — missing license text, upstream notices or prominent modification notices in redistributed derived files would breach the license (S-1).
- R-2: Replacing `@amaster.ai/pi-shared` could weaken trusted-settings scoping, bounded reads or safe HTTP protections against untrusted project settings and oversized/hostile responses (S-3).
- R-3: Live discovery adds outbound requests carrying API keys and new failure modes; credential leakage, unbounded waits or picker failure on network errors would regress safety and usability (S-5).
- R-4: Native `sharp` plus MCP SDK in a single-file bundled extension and a separate standalone MCP bin (no Pi aliases for `typebox`/`typebox/value`) could violate the bundled-extension contract or fail to load/start on Windows/Linux installs (S-1, S-2).

## Deltas

- `ADDED pi-ecosystem` **Thoth Pi image generation extension** — The `@thoth-agents/pi-image-gen` package, an attributed Apache-2.0 fork of upstream pi-image-gen, MUST register `image_generate`, a setting-gated `sprite_generate` and the `/image-gen` command without image search or comparison tools, MUST resolve every retained generation provider, MUST list catalog models merged with live-discovered Gemini and OpenRouter image models marked as discovered, using cached, timeout-bounded requests that send credentials only to the canonical HTTPS provider origins without redirects and fall back to the catalog on failure, MUST persist route-qualified ids for selected discovered models, MUST render its tool calls and results through the pi-core render kit with native-theme fallback while preserving image previews and publish them UI-only through the pi-core tool-definition registry, and MUST ship a standalone MCP bin exposing only its generation tools.
  - GIVEN the fork installed with a Gemini API key and a newly released Gemini image model absent from the catalog; WHEN the user runs `/image-gen setup` and selects that model, then asks for an image; THEN the picker lists the model as discovered next to catalog models, generation succeeds through the Gemini adapter, and when discovery fails the picker still lists the catalog with a diagnostic .

## Plan

Approach: Worker vendors the pinned upstream subtree into `pi-packages/pi-image-gen`, trims removed surfaces, replaces `pi-shared`, and wires packaging (U1). Worker then adds the nano-banana-3 catalog row and a provider discovery seam with Gemini/OpenRouter implementations, cache and timeout, merged into picker/list rows and resolution (U2). Designer then adds render-kit tool renderers and themed `/image-gen` output consuming U2's catalog/discovered marker (U3). Root commits each accepted unit on branch `feat/pi-image-gen`. Verification seams: package vitest, package typecheck, root `pnpm run build`, `pnpm run test:pi-extensions`, `pnpm run check:ci`, `pnpm run typecheck`, pack inspection.

- [x] S-1: Vendor, trim, de-pi-shared and register the package
  - Outcome: buildable, bundled `@thoth-agents/pi-image-gen` with S-1/S-2/S-3/S-7 satisfied and tests passing
  - Known entrypoints: upstream https://github.com/abhishek944/astack/tree/33a1cf4d512bd15c8da43441da6b87a69ea52b6c/packages/pi-image-gen (installed copy C:\Users\EremesNG\.pi\agent\npm\node_modules\@abhishek944\pi-image-gen for reference only); `pi-packages/pi-openai-fast/` template; `scripts/build-pi-extensions.mjs:9–63`; `scripts/pi-extension-bundles.test.mjs:22–72,258–309`; `.github/workflows/ci.yml:60–61,143–145,201–203`; `README.md:162–204`; `docs/agent/harness-packaging.md:171–172,758–787,857–872`; `docs/agent/testing.md:391–399,480–485`
  - SKILLS: tdd C:\Users\EremesNG\.pi\agent\skills\tdd\SKILL.md; simplify C:\Users\EremesNG\.pi\agent\skills\simplify\SKILL.md; vitest C:\DEV\Proyectos\Webstorm\thoth-agents\.agents\skills\vitest\SKILL.md
  - Inputs: Log exploration findings and Decisions
  - Dependencies: none
  - Output: new package directory, registration edits, lockfile update, README inventory row
  - Owner: thoth-worker
  - Writes: `pi-packages/pi-image-gen/**`, `scripts/build-pi-extensions.mjs`, `scripts/pi-extension-bundles.test.mjs`, `.github/workflows/ci.yml`, `pnpm-lock.yaml`, `README.md`, `docs/agent/harness-packaging.md`
  - Interface boundaries: bundled-extension contract (host-provided `@earendil-works/*`, `typebox`); `PI_PACKAGE_SPECS` untouched; settings namespace `pi-image-gen.*`
  - Focused check and PASS evidence: `pnpm --filter @thoth-agents/pi-image-gen test` and `typecheck` green (including tests for removed-tool absence, MCP tool list, pi-shared replacements); `pnpm run build` and `pnpm run test:pi-extensions` green with the new bundle loaded; `npm pack --dry-run` in the package lists LICENSE, THIRD_PARTY_NOTICES.md, NOTICE, UPSTREAM-CHANGELOG.md, CHANGELOG.md, skills, dist bundle and MCP bin; grep shows no `@amaster.ai/pi-shared`, `image_search`, `image_compare`, `durable` references in shipped sources/skills
  - Return milestone: package builds and focused checks pass
  - Stop / reassessment: sharp cannot be externalized under the bundle contract; pi-shared behavior with no safe equivalent; upstream sources not retrievable at the pinned SHA
  - Commit: dbdfba63
- [x] S-2: Trim runtime surfaces to generation (no compare/search/durable/library) with MCP CLI limited to generation tools
  - Outcome: registration and MCP tool list match S-2; all upstream providers still resolve
  - Known entrypoints: upstream `src/extension.ts:97–98,135–262,300–596`, `src/search/**`, `src/compare.ts`, `src/durable.ts`, `src/index.ts`, `src/core/index.ts`, `src/mcp-cli.ts`, `src/mcp-server.ts`, `src/mcp-tool-definitions.ts:143–186`, `src/providers/index.ts:22–45`
  - SKILLS: tdd C:\Users\EremesNG\.pi\agent\skills\tdd\SKILL.md; simplify C:\Users\EremesNG\.pi\agent\skills\simplify\SKILL.md; vitest C:\DEV\Proyectos\Webstorm\thoth-agents\.agents\skills\vitest\SKILL.md
  - Inputs: Decisions (kept parts, providers retained)
  - Dependencies: none (same Worker dispatch as the S-1 vendor unit)
  - Output: trimmed sources plus registration/MCP/provider-resolution tests
  - Owner: thoth-worker
  - Writes: `pi-packages/pi-image-gen/**`, `scripts/build-pi-extensions.mjs`, `scripts/pi-extension-bundles.test.mjs`
  - Interface boundaries: tool names, `/image-gen` subcommands, `pi-image-gen.*` settings
  - Focused check and PASS evidence: package tests asserting registered tools/commands (no compare/search), MCP tool list = generation tools, every upstream provider id resolves; grep of shipped sources shows no search/compare/durable modules; the MCP bin has its own Node build entry (not the Pi-alias externals) whose output contains no unresolvable `typebox`/`typebox/value` imports, and a packed-install smoke (added to `scripts/pi-extension-bundles.test.mjs`, run by the existing Windows+Linux bundle matrix) spawns the bin from an isolated install and gets MCP `initialize` plus a `tools/list` equal to the generation tools
  - Return milestone: with S-1 vendor unit
  - Stop / reassessment: a retained module depends on removed search/compare code in a non-trivial way
  - Commit: dbdfba63
- [x] S-3: Replace @amaster.ai/pi-shared with pi-core or package-local code
  - Outcome: no pi-shared dependency; equivalent trusted-settings, bounded-read and safe-HTTP behavior tested
  - Known entrypoints: upstream `src/config.ts:3`, `src/desktop/host.ts:1`, `src/openrouter-discovery.ts:2`; pi-core sources under `pi-packages/pi-core/`; pi-shared published source (`TGYD-helige/pi/packages/shared`)
  - SKILLS: tdd C:\Users\EremesNG\.pi\agent\skills\tdd\SKILL.md; simplify C:\Users\EremesNG\.pi\agent\skills\simplify\SKILL.md; vitest C:\DEV\Proyectos\Webstorm\thoth-agents\.agents\skills\vitest\SKILL.md
  - Inputs: Decisions; R-2
  - Dependencies: none (same Worker dispatch as the S-1 vendor unit)
  - Output: replacement module(s) in new files plus tests
  - Owner: thoth-worker
  - Writes: `pi-packages/pi-image-gen/**`
  - Interface boundaries: settings trust scope (global vs project), response size caps, HTTP safety rules of the original helpers
  - Focused check and PASS evidence: tests proving untrusted project settings cannot supply credentials/endpoints where pi-shared forbade it, oversized responses are cut at the cap, and unsafe URLs/redirects are rejected as before; package manifest and lockfile contain no `@amaster.ai/pi-shared`
  - Return milestone: with S-1 vendor unit
  - Stop / reassessment: a pi-shared protection cannot be reproduced without pi-core contract changes
  - Commit: dbdfba63
- [x] S-7: Ship image-gen and sprite-gen skills without removed-tool guidance
  - Outcome: both skills packaged and discoverable by Pi; no compare/search guidance
  - Known entrypoints: upstream `skills/image-gen/SKILL.md`, `skills/sprite-gen/SKILL.md`, `package.json:73–79`
  - SKILLS: none
  - Inputs: Decisions (evals.json dropped)
  - Dependencies: none (same Worker dispatch as the S-1 vendor unit)
  - Output: edited skill files and `pi.skills` manifest entry
  - Owner: thoth-worker
  - Writes: `pi-packages/pi-image-gen/skills/**`, `pi-packages/pi-image-gen/package.json`
  - Interface boundaries: Pi skill discovery manifest
  - Focused check and PASS evidence: grep of `skills/` shows no `image_compare`, `image_search`; `npm pack --dry-run` lists both SKILL.md files
  - Return milestone: with S-1 vendor unit
  - Stop / reassessment: none expected
  - Commit: dbdfba63
- [x] S-4: Add gemini-nano-banana-3 to the static catalog
  - Outcome: catalog row with documented capabilities, selectable offline
  - Known entrypoints: `pi-packages/pi-image-gen/src/models.ts` (Gemini rows, upstream 342–435), `src/providers/gemini.ts`; Google Gemini changelog 2026-12-08 and model docs
  - SKILLS: tdd C:\Users\EremesNG\.pi\agent\skills\tdd\SKILL.md; simplify C:\Users\EremesNG\.pi\agent\skills\simplify\SKILL.md; vitest C:\DEV\Proyectos\Webstorm\thoth-agents\.agents\skills\vitest\SKILL.md
  - Inputs: accepted S-1 unit
  - Dependencies: S-1 vendor unit
  - Output: catalog entry plus tests
  - Owner: thoth-worker (same dispatch as the S-5 unit)
  - Writes: `pi-packages/pi-image-gen/src/**`, `pi-packages/pi-image-gen/CHANGELOG.md`
  - Interface boundaries: model capability schema; Gemini adapter request shape
  - Focused check and PASS evidence: package test asserting `gemini-nano-banana-3` is listed for Gemini, resolves bare and qualified, and validates 8K/alpha options per documented capability
  - Return milestone: together with S-5 unit
  - Stop / reassessment: documented capabilities unavailable or contradict adapter support
  - Commit: fcbf9715
- [x] S-5: Hybrid live discovery for Gemini and OpenRouter
  - Outcome: discovery seam merged into picker/list rows and resolution, cached and bounded
  - Known entrypoints: `pi-packages/pi-image-gen/src/config.ts` (upstream 501–548,584–628,697–749), `src/models.ts` (1274–1278), `src/extension.ts` (setup/list, upstream 422–455,586–623), `src/openrouter-discovery.ts`
  - SKILLS: tdd C:\Users\EremesNG\.pi\agent\skills\tdd\SKILL.md; simplify C:\Users\EremesNG\.pi\agent\skills\simplify\SKILL.md; vitest C:\DEV\Proyectos\Webstorm\thoth-agents\.agents\skills\vitest\SKILL.md
  - Inputs: accepted S-1 unit; Decisions on heuristics and providers
  - Dependencies: S-1 vendor unit
  - Output: discovery module(s), row model exposing a `source: 'catalog' | 'discovered'` marker for U3, tests
  - Owner: thoth-worker
  - Writes: `pi-packages/pi-image-gen/src/**`, `pi-packages/pi-image-gen/CHANGELOG.md`, `pi-packages/pi-image-gen/README.md`
  - Interface boundaries: existing safe HTTP helper from S-1; settings namespace; adapter resolution; credential origin policy: only `https://generativelanguage.googleapis.com` and `https://openrouter.ai`, discovery skipped when the route base URL is overridden, redirects rejected; selection persists route-qualified ids
  - Focused check and PASS evidence: mocked-fetch tests for pagination, heuristic filtering, catalog dedupe, discovered marker, TTL cache hit, timeout and error fallback with diagnostic, missing-credential catalog fallback, overridden-base-URL skip (no request issued), redirect rejection, key sent only to the canonical origin; an end-to-end test drives `/image-gen setup` selection of a discovered Gemini model, asserts the persisted value is `gemini/<id>`, runs `/image-gen reload`, then a mocked `image_generate` call reaches the Gemini adapter with that model
  - Return milestone: package tests and typecheck green
  - Stop / reassessment: discovered model cannot be generated through existing adapter without capability contract changes
  - Commit: fcbf9715
- [x] S-6: Thoth-styled tool rendering and /image-gen UI
  - Outcome: render-kit renderers for both tools and themed command output with catalog/discovered distinction
  - Known entrypoints: `pi-packages/pi-image-gen/src/extension.ts`; exemplars `pi-packages/pi-askcodex/src/ask-tool.ts:98,146–179`, `pi-packages/pi-askcodex/src/render-tool-card.ts:67–103`, `pi-packages/pi-subagents/src/model-profiles/command.ts:1119–1122,1423–1432`; `docs/agent/harness-packaging.md:758–787`
  - SKILLS: tdd C:\Users\EremesNG\.pi\agent\skills\tdd\SKILL.md; simplify C:\Users\EremesNG\.pi\agent\skills\simplify\SKILL.md; vitest C:\DEV\Proyectos\Webstorm\thoth-agents\.agents\skills\vitest\SKILL.md
  - Inputs: accepted S-1 and S-5 units (row `source` marker)
  - Dependencies: S-1 vendor unit, S-5 discovery unit
  - Output: renderer module(s), themed command UI, UI-only tool-definition publication lifecycle, render and lifecycle tests
  - Owner: thoth-designer
  - Writes: `pi-packages/pi-image-gen/src/**` (rendering/UI/publication files and the extension registration hook), `pi-packages/pi-image-gen/CHANGELOG.md`
  - Interface boundaries: pi-core render kit API, `renderShell: 'self'` stability, native-theme fallback; pi-core tool-definition registry (`pi-packages/pi-core/src/tool-registry.ts`, exemplar `pi-packages/pi-askcodex/src/index.ts:11–28`; spec `.thoth/specs/pi-ecosystem/spec.md:69–89,129–137`); tool result content (text + image blocks) unchanged
  - Focused check and PASS evidence: render tests with and without an active render kit showing call/result lines, saved path and preserved image content; list/setup rendering test showing discovered marker; lifecycle tests showing UI-only publication of both tools, refreshed publication after re-registration, withdrawal on session shutdown, and headless (no UI) registration without failure; package typecheck; `pnpm run build` + `pnpm run test:pi-extensions` green
  - Return milestone: renderers wired and checks green
  - Stop / reassessment: picker styling requires pi-core contract changes
  - Commit: 243620c7

## Authorization

Accepted values: Plan review: `OKAY | SKIPPED`; Plan review selection:
`EXPLICIT_REVIEW | EXPLICIT_SKIP | DEFAULT_REVIEW_AFTER_3`; Implementation:
`AUTHORIZED`. Put notes on separate lines below the fields, never on field lines.

**Plan review**: OKAY
**Plan review selection**: EXPLICIT_REVIEW
**Implementation**: AUTHORIZED

## Verification

Accepted values: Reviewer: `oracle`; Independent from implementer: `Yes`;
Verdict: `PASS`; Reviewed record SHA-256: 64 lowercase hex characters hashing
exact UTF-8 bytes before the case-sensitive `## Authorization` heading. Use
exactly one SHA field line; put notes on separate lines below the fields.

**Reviewer**: oracle
**Independent from implementer**: Yes
**Verdict**: PASS
**Reviewed record SHA-256**: 8b8fee728fb7e69925027dabacab8d321872de8da5b62c1e4026d59d93ea3920

**Oracle envelope**:

```thoth-result
{
  "schemaVersion": 1,
  "role": "oracle",
  "status": "complete",
  "conclusion": "PASS: The shipped manifest now carries a prominent modification notice. The prior R-1/S-1 blocker is closed, and no regression was found in the repair diff.",
  "evidence": [
    {
      "id": "E1",
      "kind": "manifest comparison",
      "locator": "87fc604e:pi-packages/pi-image-gen/package.json:2",
      "claim": "The first field names thoth-agents as the modifier and gives the exact upstream commit. Every preexisting manifest field is unchanged.",
      "basis": "observed",
      "uncertainty": "None."
    },
    {
      "id": "E2",
      "kind": "pack inspection",
      "locator": "pi-packages/pi-image-gen npm pack dry-run; Worker tarball extraction",
      "claim": "The independent dry-run listed 12 files, including the 2,022-byte manifest, both bundles, LICENSE, NOTICE, and THIRD_PARTY_NOTICES.md. The Worker confirmed the notice in the extracted manifest.",
      "basis": "observed",
      "uncertainty": "Tarball extraction was verified by the Worker, not repeated independently."
    }
  ],
  "verification": [
    {
      "check": "R-1/S-1 manifest notice and repair regressions",
      "method": "Parse and compare manifests, inspect the offline pack listing, and review the repair diff. Record validation and git diff --check passed.",
      "outcome": "pass",
      "evidenceIds": ["E1", "E2"],
      "reason": "The notice is present in the packed manifest without changing existing package metadata or removing packed assets."
    }
  ],
  "risks": [],
  "openQuestions": [],
  "nextAction": "Root → record verdict and run archive-stage validation.",
  "review": {
    "kind": "final-verification",
    "verdict": "PASS",
    "reviewedRecord": ".thoth/changes/pi-image-gen-fork.md",
    "reviewedRecordSha256": "8b8fee728fb7e69925027dabacab8d321872de8da5b62c1e4026d59d93ea3920"
  }
}
```

After PASS, root pastes the Oracle's unchanged final-verification envelope here.

- S-1: PASS | `npm pack --dry-run` (12 files incl. LICENSE, NOTICE, THIRD_PARTY_NOTICES.md, UPSTREAM-CHANGELOG.md, CHANGELOG.md), `pnpm run build`, `pnpm run test:pi-extensions` | 19/19 incl. packed bundle activation; Oracle round 2 PASS on R-1 manifest notice (87fc604e); PI_PACKAGE_SPECS untouched
- S-2: PASS | package vitest + `test:pi-extensions` | registration tests (no compare/search); 'packed image MCP starts without Pi aliases and lists generation tools' pass; forbidden-reference grep empty; Oracle R-4 pass
- S-3: PASS | package vitest + grep | settings/safe-http tests pass; no `@amaster.ai/pi-shared` in manifest/lockfile/sources; Oracle R-2 pass vs pi-shared 0.1.15
- S-4: PASS | `src/thoth/nano-banana-3.test.ts` | listed offline, resolves bare and qualified, 1K–8K options validated (alpha not exposed: adapter lacks background option)
- S-5: PASS | `src/thoth/model-discovery.test.ts`, `model-discovery-command.test.ts` | pagination, filter, dedupe, cache, timeout/error/no-key fallback, override skip, redirect rejection, canonical origin, setup→`gemini/<id>`→reload→mocked generation; Oracle R-3 pass
- S-6: PASS | `src/thoth/render.test.ts`, `publication.test.ts`, build + `test:pi-extensions` | kit and native-fallback cards, preserved image content, discovered marker, UI-only publication/refresh/withdrawal/headless; live TUI not exercised
- S-7: PASS | grep `skills/` + pack listing | no image_compare/image_search guidance; both SKILL.md packed
- Source: pi-packages/pi-image-gen/package.json | sha256:3ef8b66bf7b8d69588b27e7a72a21cf3850b8a885f71fa043e643b95e6bbb2fd
- Source: pi-packages/pi-image-gen/src/extension.ts | sha256:4ec545cd853750caca26ffc489f5bd277b94f60cd03414e7989951e2162b8ba4
- Source: pi-packages/pi-image-gen/src/thoth/model-discovery.ts | sha256:9b4d9b3b55eb72c9575f629d7d7ace9ceb0c1042a39bd28064540c3593c47f4b
- Source: pi-packages/pi-image-gen/src/thoth/render.ts | sha256:83be7461cf4c66073212e097a581b7bac0dfc619920aece9f8593838051a785c
- Source: .thoth/specs/pi-ecosystem/spec.md | sha256:169949fee078d4ee8ec42a09798516870b8bd611ff22a02dfbe79853a61b1f56

Set Archive to `READY` after recording the final PASS and evidence for every S-n.

**Archive**: READY
