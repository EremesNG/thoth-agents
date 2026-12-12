# Agent Delegation Specification

## Purpose

Durable behavioral contract for `agent-delegation`.

## Requirements

### Requirement: Delegated memory authorization

Every canonical dispatch MUST support `none`, `recall`, or `observe` authorization with bounded project, stable root session identity or `unavailable`, and context; that authorization MUST be independent of workspace mutation mode and MUST never delegate root lifecycle.

#### Scenario: US2 - Bounded agent memory usage 1

- **GIVEN** a resume request or durable decision, root cause, convention, discovery, compaction, or semantic completion boundary
- **WHEN** the root needs persistent memory
- **THEN** it loads and follows the installed thoth-mem skill rather than prescribing provider calls itself

#### Scenario: US2 - Bounded agent memory usage 2

- **GIVEN** a child dispatch
- **WHEN** memory is relevant
- **THEN** the envelope carries provider, project, stable root session identity or an explicit unavailable state, authorization, and bounded context

#### Scenario: US2 - Bounded agent memory usage 3

- **GIVEN** a read-only workspace role such as explorer or oracle
- **WHEN** the parent explicitly grants `observe`
- **THEN** the role may persist a durable provider observation without gaining workspace mutation or root lifecycle authority

#### Scenario: US2 - Bounded agent memory usage 4

- **GIVEN** a project change record, durable specification, or historical artifact
- **WHEN** memory is used
- **THEN** `.thoth/` remains canonical and thoth-mem is not used as a mirror of project work

### Requirement: Root delegates when worthwhile

Shipped root instructions on every harness MUST present specialist delegation as available rather than mandatory except for Explorer's research categories below, MUST state when it is worthwhile (parallel independent work, isolating noisy or large context, independent judgment and gates, a separate writer for a distinct surface), MUST state that delegation multiplies cost and time so root does directly work it can finish in a handful of tool calls, prefers one subagent over several and never delegates merely to double-check its own work, MUST route web or external research and discovery in dependency or vendor code (such as node_modules or package stores) to Explorer by category regardless of expected size while quick lookups in the local repository stay direct, an explicit user direct-work or no-delegation instruction wins, and root reports and proceeds directly only when Explorer is unavailable, MUST prefer Explorer before discovery that would walk unfamiliar repository code beyond a handful of reads, MUST let root read, search, implement and repair directly otherwise, and MUST keep a fresh independent Oracle for each gate's first judgment, including mandatory substantial final verification even when root wrote the change, with repairs re-verified by an independent ledger-scoped retry under `Bound gate retries`; selected plan review remains optional.

#### Scenario: Root delegates when worthwhile

- **GIVEN** a user request to research a topic on the web or in remote repositories, with Explorer available and no direct-work instruction
- **WHEN** root expects only a few searches
- **THEN** root dispatches Explorer instead of calling web research tools itself 

### Requirement: Planning authorship stays with root on every harness

Shipped root instructions on every harness MUST present change-record authorship and plan-review repair as root work, MUST present specialists during planning only as context sources within their role scope, and write-capable specialist instructions MUST exclude `.thoth/changes/` records from assignable surfaces.

#### Scenario: Planning authorship stays with root on every harness

- **GIVEN** a root prompt rendered for any supported harness and a plan review that returned REJECT
- **WHEN** root needs the record corrected
- **THEN** the prompt directs root to edit the record itself and Worker or Designer instructions refuse `.thoth/changes/` writes
