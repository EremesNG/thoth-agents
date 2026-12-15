# Change: pi-sticky-prompt

**Classification**: substantial
**Scope**: coordinated
**Uncertainty**: medium
**Risk**: high

## Log

Quiero explorar agregar a thoth-theme o como un paquete nuevo para Pi, esta funcionalidad de Claude Code, donde al ahcer scroll hacia arriba, en la parte de arriba siempre sale una linea en modo stick, osea pegaba arriba, del siguiente mensaje del usuario C:\Users\EremesNG\AppData\Local\Temp\orca-paste-1797307452267-da87000d-818a-4cf0-8061-7b15c116a961.png
Si hago clic en esa linea me hace scroll hasta ese mensaje del usuario, que en este caso es el inicial C:\Users\EremesNG\AppData\Local\Temp\orca-paste-1797307495016-c184416a-7939-4654-a89d-3529b1565a5a.png

Si, adelante con crear ese paquete.

Porque no partimos de un fork de pi-prompt-jump y lo ajustamos a nuestras necesidades? o si estas haciendo eso?

Prompt Jump 0.3.1 rejects the sidebar HStack where it expects a native VStack. Verified upstream MIT tag 2ea4dab7d5d383992b31869392773573691b08d7. Private viewport integration and fork attribution are not resumable from the last request alone.

## Specs

### Intent

Navigate to the prompt governing the top of the visible chat, in place, with or without Thoth sidebar and theme.

### Non-goals

No remote fork, publish, automatic installation, user configuration changes, regular-mode terminal scrollback control, picker, template scans or extra key bindings.

### Acceptance

- S-1: An optional standalone @thoth-agents/pi-sticky-prompt selective MIT fork displays one themed, width-safe truncated line for the preceding user turn above the fullscreen viewport even when a later prompt is visible lower down. Hide at live bottom and when the original start is visible. Left click scrolls to that original without changing branch, focus or root. Handle sidebar changes, resize, teardown and unsupported modes safely. Include provenance and distributed MIT notice.
- S-2: The package builds and is discoverable through the workspace and normal optional-package checks, documented for manual local use without changing default installs.

## Decisions

- Adapt upstream navigation and strip logic; isolate Pi 1.10 fullscreen internals, use actual chat width and rendered offsets. Fail closed on unknown layouts. Do not take ownership of the layout root or write directly to the terminal.

## Risks

- R-1: Private Pi geometry can target the wrong turn, leak stale text or misroute clicks after reflow or sidebar changes (S-1).
- R-2: UI hooks may displace sidebar, steal input, or leak across reload or shutdown (S-1).
- R-3: A fork could lose its MIT notice or inadvertently load by default (S-1, S-2).

## Deltas

- `ADDED pi-ecosystem` **Optional fullscreen sticky user prompt** — The optional sticky prompt MUST follow the user turn at the top of fullscreen scrollback and jump visually to that prompt without taking the layout root or changing the session.
  - GIVEN a supported chat with or without sidebar; WHEN scrolling away from the bottom past a prompt start; THEN one clickable contextual line follows that turn and disappears at its start or the live bottom.

## Plan

Use a selective fork and test real Pi components before workspace integration. Stop on missing host seams or expanded scope.

- [x] S-1: Ship the standalone extension from the verified 0.3.1 navigation and click logic with a sidebar-safe adapter.
  - Owner: thoth-worker (rendered row and lifecycle correctness). Inputs: installed MIT sources, Pi 1.10 fullscreen contract and pi-sidebar fullscreen-adapter. Output: default Pi extension src/index.ts and package manifest, README and tests.
  - Writes: pi-packages/pi-sticky-prompt/** only. SKILLS: test-driven-development C:/Users/EremesNG/.agents/skills/test-driven-development/SKILL.md; vitest C:/DEV/Proyectos/Webstorm/thoth-agents/.agents/skills/vitest/SKILL.md; simplify C:/Users/EremesNG/.pi/agent/skills/simplify/SKILL.md.
  - Check: red then green focused navigation, click, sidebar, lifecycle tests and package typecheck. Return at usable package or first missing interface.
- [x] S-2: Register and document the optional package using existing workspace patterns.
  - Owner: root or thoth-worker after S-1 manifest accepted. Input: S-1 extension. Output: workspace build, test and package discovery.
  - Writes: workspace lock, package registries, CI lanes, packaging tests and routed docs as required. SKILLS: vitest C:/DEV/Proyectos/Webstorm/thoth-agents/.agents/skills/vitest/SKILL.md.
  - Check: focused package contracts, build, bundle and license inclusion, typecheck and check:ci. Stop before publishing.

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
  "conclusion": "PASS. No blocking findings for R-1 through R-3 in 55a1a076..c7d2a3f2.",
  "evidence": [
    {
      "id": "E1",
      "kind": "frozen-input",
      "locator": "c7d2a3f2; .thoth/changes/pi-sticky-prompt.md",
      "claim": "HEAD matches the assigned revision, tracked files are clean, verify validation succeeds and the record prefix digest is unchanged.",
      "basis": "observed",
      "uncertainty": ""
    },
    {
      "id": "E2",
      "kind": "test",
      "locator": "pi-packages/pi-sticky-prompt/src/index.test.ts",
      "claim": "All six no-cache Vitest tests passed against Pi 1.9.0; package tsc --noEmit passed.",
      "basis": "observed",
      "uncertainty": ""
    },
    {
      "id": "E3",
      "kind": "runtime",
      "locator": "pi-packages/pi-sticky-prompt/dist/index.ts; installed Pi 1.10.0 createChatViewport, createInteractiveTuiReference and InteractiveMode.showExtensionCustom",
      "claim": "Independent in-memory probe passed with all three scrollbar modes and five widths, including sidebar visibility changes, prompt boundaries, click targets, stale press rejection, focus/root preservation and hook restoration.",
      "basis": "observed",
      "uncertainty": "Simulated terminal and sidebar component; no live terminal session."
    },
    {
      "id": "E4",
      "kind": "inspection",
      "locator": "pi-packages/pi-sticky-prompt/{LICENSE,README.md,package.json}; scripts/pi-extension-bundles.test.mjs:413-427; src/cli/pi-install.ts:100-160",
      "claim": "The full MIT notice is included in package files, provenance is documented, packed-bundle checks assert attribution, and installer-managed packages exclude sticky prompt.",
      "basis": "observed",
      "uncertainty": "Packaging checks inspected rather than rerun to avoid writes."
    },
    {
      "id": "E5",
      "kind": "inspection",
      "locator": "pi-packages/pi-sticky-prompt/src/index.ts:10-22; installed Pi 1.10.0 interactive-mode.js:712-759",
      "claim": "Installation binds to the session-start renderer. Pi can replace that renderer when changing TUI mode mid-session.",
      "basis": "observed",
      "uncertainty": "Live mode switching was not exercised."
    }
  ],
  "verification": [
    {
      "check": "Record binding and frozen implementation",
      "method": "Validate through verify, inspect Git status and calculate SHA-256 twice.",
      "outcome": "pass",
      "evidenceIds": ["E1"],
      "reason": "Assigned inputs remained stable."
    },
    {
      "check": "R-1 and R-2 geometry, interaction and teardown",
      "method": "Run package tests and typecheck; exercise built extension against installed Pi 1.10 fullscreen components.",
      "outcome": "pass",
      "evidenceIds": ["E2", "E3"],
      "reason": "Both supported renderer versions passed focused checks."
    },
    {
      "check": "R-3 attribution and optional installation",
      "method": "Inspect frozen manifest, license, bundle contract and installer registry.",
      "outcome": "pass",
      "evidenceIds": ["E4"],
      "reason": "Notice is distributed and default installation remains unchanged."
    }
  ],
  "risks": [
    {
      "description": "Switching TUI modes mid-session may require a reload to restore the strip on the replacement fullscreen renderer. This is a nonblocking compatibility limitation; automatic mode-switch rebinding was not required.",
      "severity": "low",
      "blocking": false,
      "evidenceIds": ["E5"]
    }
  ],
  "openQuestions": [],
  "nextAction": "root",
  "review": {
    "kind": "final-verification",
    "verdict": "PASS",
    "reviewedRecord": ".thoth/changes/pi-sticky-prompt.md",
    "reviewedRecordSha256": "ab57b1b62051ad484f032a2a3756ad7f33b6b08a5e4494b5ab41f824f019fde9"
  }
}
```

- S-1: PASS | Vitest, tsc and simulated terminal | 6/6 Pi 1.9; 7/7 installed 1.10 including real sidebar adapter and click, wheel and resize. No live TTY.
- S-2: PASS | check:ci, typecheck, build, test:pi-extensions | root commands exited zero; package dry-run includes bundle and LICENSE. Biome has pre-existing warnings.
- Source: .thoth/specs/pi-ecosystem/spec.md | sha256:387ef00ec36aecdabc00fcb3782e87f9ab57da32b50b7d61c7bd8203f5647488

**Archive**: READY
