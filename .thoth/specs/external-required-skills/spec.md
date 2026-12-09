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

For Pi, the installer MUST invoke the canonical `skills` CLI with the concrete `pi` selector, explicit skill name, noninteractive confirmation and copied materialization. User scope MUST use global scope into Pi's native global skill root. Project scope MUST omit `--global` and run in the project root. Failure, or a detected `PI_CODING_AGENT_DIR` destination mismatch in user scope, MUST fail or return an explicit manual action rather than claim discovery.

#### Scenario: Install through the skills CLI

- **GIVEN** a user-scope Pi install whose `PI_CODING_AGENT_DIR` differs from the skills CLI destination, or a project-scope Pi install
- **WHEN** the external skills are installed
- **THEN** the user-scope install fails or returns an explicit manual action without claiming discovery, and the project-scope install runs without `--global` in the project root and verifies the project destination 

### Requirement: Keep SDD runtime independent of the CLI

Installation MAY invoke Pi, npm, the skills CLI, and provider setup, but after installation the native Pi package MUST supply its extension and thoth-owned SDD contracts without invoking the thoth-agents CLI, `npx skills add`, or a network fetch during an SDD phase.

#### Scenario: Keep SDD runtime independent of the CLI

- **GIVEN** the native package is installed
- **WHEN** Pi begins an agent turn and the package synchronizer runs
- **THEN** exactly one adaptive-root contract is injected, the workflow skills resolve from the package manifest, and exactly four attributable specialist definitions are discoverable, all without invoking the thoth-agents CLI, `npx skills add` or the network

### Requirement: Preserve harness-native discovery

Pi MUST discover the five thoth-owned workflow skills directly from the installed `thoth-agents` package manifest. Pi MUST discover exactly four package-owned specialist definitions (explorer, oracle, designer, worker) from the install scope's agent directory: Pi's global agent directory in user scope, `<root>/.pi/agents` in project scope. Exception: a thoth-owned librarian whose retirement is deferred by a noncanonical global Explorer shadow stays discoverable until it is retired, after which exactly four remain. Setup MUST remove only provably attributable legacy copied skill duplicates and a thoth-owned retired librarian definition. That removal is deferred with a diagnostic while a noncanonical global Explorer shadows the owned one, until its tools are merged into Explorer. Setup MUST install the four external skills from their canonical repositories, and MUST remain independent of CLI/network access during SDD execution. The extension MUST inject exactly one adaptive-root contract without a duplicate `APPEND_SYSTEM.md` block. Unowned canonical conflicts MUST be preserved and reported. A successful user-scope update MUST remove the attributable legacy root block and duplicate owned-skill copies while leaving unrelated operator content unchanged; project scope MUST NOT modify global legacy content. Diagnosis MUST report each layer independently without inferring the last-complete ledger, and MUST return a bounded repair or manual action without falling through to another harness. The packed package MUST contain only thoth-owned extension, agent, prompt, skill and diagnostic assets referencing external runtimes by pinned source. Pi discovery rules MUST NOT change OpenCode, Codex and Claude Code flows.

#### Scenario: Preserve harness-native discovery

- **GIVEN** a complete Pi setup from the prior release with a thoth-owned unedited `thoth-librarian.md` and no unowned canonical conflict or Explorer shadow
- **WHEN** a user-scope Update succeeds, or a project-scope install completes in `<root>`
- **THEN** exactly four package-owned specialist definitions are discoverable from that scope's agent directory, the user-scope update retires the owned librarian after merging its tools into Explorer, and the project-scope install leaves global definitions unchanged 

### Requirement: Leave QA tooling to the project

thoth-agents MUST NOT require or install `playwright-cli`, Playwright, or another
browser/QA executable. Projects remain responsible for their own visual,
integration, and end-to-end QA tooling.

### Requirement: Project-scoped external skills

Project-scope installs MUST install the four mandatory external skills with `npx skills add` without `--global` in the project root and MUST verify the project destinations.

#### Scenario: Project-scoped external skills

- **GIVEN** a project-scope install for Claude Code, OpenCode or Pi
- **WHEN** mandatory skills are installed
- **THEN** `npx skills add` runs in the project root without `--global` and verification checks the project skill destinations 
