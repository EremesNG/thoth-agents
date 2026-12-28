# Spec: Mandatory External Skills

## Requirements

### Requirement: Require the same four execution skills everywhere

Assisted Pi installations MUST provide simplify, tdd, progressive-context-router and grill-me from the same canonical repositories required by OpenCode, Codex and Claude.

#### Scenario: Require the same four execution skills everywhere

- **GIVEN** an empty isolated home
- **WHEN** applying Pi setup
- **THEN** all four external skills and the four shipped specialists Explorer, Designer, Worker and Oracle are available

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

After setup the native Pi package MUST supply its extension and workflow contracts without invoking the Thoth CLI, npx skills add or network provisioning during SDD.

#### Scenario: Keep SDD runtime independent of the CLI

- **GIVEN** an installed package
- **WHEN** a turn starts offline
- **THEN** one ambient root, manifest skills and three attributable specialists resolve without CLI provisioning

### Requirement: Preserve harness-native discovery

Pi MUST discover six owned skills from the package, Explorer, Designer, Worker and Oracle in the selected global or project agent scope, one injected root, and four required external skills from canonical sources in assisted setup; no runtime network/CLI, duplicate root or removal of uncertain legacy files.

#### Scenario: Preserve harness-native discovery

- **GIVEN** a project install
- **WHEN** opened
- **THEN** project specialists and package skills resolve without global writes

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
