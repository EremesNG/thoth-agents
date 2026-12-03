# Spec: Mandatory External Skills

## Requirements

### Requirement: Require the same four execution skills everywhere

Pi installations MUST provide `simplify`, `tdd`, `progressive-context-router`, and `grill-me` from the same canonical repositories required by OpenCode, Codex, and Claude.

#### Scenario: Require the same four execution skills everywhere

- **GIVEN** an empty isolated Pi home
- **WHEN** `thoth-agents install --agent=pi` is applied
- **THEN** `simplify`, `tdd`, `progressive-context-router` and `grill-me` are installed from their canonical repositories together with the four canonical specialist definitions

### Requirement: Preserve one canonical source

The thoth-agents repository and generated plugin packages MUST NOT vendor the
four external skill trees. Their canonical repositories MUST remain the single
source of truth so a skill update does not require synchronized copies here.

### Requirement: Install through the skills CLI

For Pi, the installer MUST invoke the canonical `skills` CLI with the concrete `pi` selector, global scope, explicit skill name, noninteractive confirmation, and copied materialization into Pi's native global skill root; failure or a detected `PI_CODING_AGENT_DIR` destination mismatch MUST fail or return an explicit manual action rather than claim discovery.

#### Scenario: Install through the skills CLI

- **GIVEN** a Pi install whose `PI_CODING_AGENT_DIR` differs from the skills CLI destination
- **WHEN** the external skills are installed
- **THEN** the installer fails or returns an explicit manual action and does not claim the skills are discoverable

### Requirement: Keep SDD runtime independent of the CLI

Installation MAY invoke Pi, npm, the skills CLI, and provider setup, but after installation the native Pi package MUST supply its extension and thoth-owned SDD contracts without invoking the thoth-agents CLI, `npx skills add`, or a network fetch during an SDD phase.

#### Scenario: Keep SDD runtime independent of the CLI

- **GIVEN** the native package is installed
- **WHEN** Pi begins an agent turn and the package synchronizer runs
- **THEN** exactly one adaptive-root contract is injected, the workflow skills resolve from the package manifest, and exactly four attributable specialist definitions are discoverable, all without invoking the thoth-agents CLI, `npx skills add` or the network

### Requirement: Preserve harness-native discovery

Pi MUST discover the five thoth-owned workflow skills directly from the installed `thoth-agents` package manifest and MUST discover exactly four package-owned specialist definitions (explorer, oracle, designer, worker) from Pi's global agent directory, except that a thoth-owned librarian whose retirement is deferred by a noncanonical global Explorer shadow stays discoverable until it is retired, after which exactly four remain; setup MUST remove only provably attributable legacy copied skill duplicates and a thoth-owned retired librarian definition (deferred with a diagnostic while a noncanonical global Explorer shadows the owned one, until its tools are merged into Explorer), MUST install the four external skills from their canonical repositories, and MUST remain independent of CLI/network access during SDD execution. The extension MUST inject exactly one adaptive-root contract without a duplicate `APPEND_SYSTEM.md` block; unowned canonical conflicts MUST be preserved and reported; a successful update MUST remove the attributable legacy root block and duplicate owned-skill copies while leaving unrelated operator content unchanged; diagnosis MUST report each layer independently without inferring the last-complete ledger and MUST return a bounded repair or manual action without falling through to another harness; the packed package MUST contain only thoth-owned extension, agent, prompt, skill and diagnostic assets referencing external runtimes by pinned source; and OpenCode, Codex and Claude Code flows MUST remain unchanged except for shared truthful documentation.

#### Scenario: Preserve harness-native discovery

- **GIVEN** a complete Pi setup from the prior release with a thoth-owned unedited `thoth-librarian.md` and no unowned canonical conflict or Explorer shadow
- **WHEN** Update succeeds
- **THEN** exactly four package-owned specialist definitions are discoverable, the librarian's tools are merged into Explorer, the owned librarian definition is removed, and unrelated operator content is unchanged (an unowned canonical conflict instead blocks synchronization without mutation and is reported)

### Requirement: Leave QA tooling to the project

thoth-agents MUST NOT require or install `playwright-cli`, Playwright, or another
browser/QA executable. Projects remain responsible for their own visual,
integration, and end-to-end QA tooling.
