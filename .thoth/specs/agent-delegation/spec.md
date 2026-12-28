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

Root MUST do small, sequential or tightly coupled work directly. When a request or plan holds two or more independent parts worth several minutes each, root SHOULD run them at the same time by delegating the parts it is not doing, provided the whole finishes sooner than direct work including the child's start-up and hand-off. Parts are independent only when none needs another's output and none writes the same file, generated artifact or shared state. Discovery, including web and vendor research, starts with root and its remainder SHOULD go to the harness's read-only explorer once it turns broad or noisy or would delay several minutes of other ready work. Root MUST NOT repeat a delegated search and SHOULD limit itself to one spot check of its result. No minimum child count, size, price, domain or phase MUST force delegation; similar small edits stay in one assignment. User direction, required gates and explicit limits prevail.

#### Scenario: Root delegates when worthwhile

- **GIVEN** a request with bug fixes worth several minutes and a broad catalog study
- **WHEN** root starts
- **THEN** the study runs in a read-only explorer while root fixes the bugs, and neither a quick fix beside slow research nor a single documentation lookup needs a child

### Requirement: Planning authorship stays with root on every harness

Shipped root instructions on every harness MUST present change-record authorship and plan-review repair as root work, MUST present specialists during planning only as context sources within their role scope, and write-capable specialist instructions MUST exclude `.thoth/changes/` records from assignable surfaces.

#### Scenario: Planning authorship stays with root on every harness

- **GIVEN** a root prompt rendered for any supported harness and a plan review that returned REJECT
- **WHEN** root needs the record corrected
- **THEN** the prompt directs root to edit the record itself and Worker or Designer instructions refuse `.thoth/changes/` writes

### Requirement: Root consults Oracle for advice

Shipped root instructions on every harness MUST offer an advisory Oracle consult distinct from gates: worthwhile on hard or high-risk work after orientation and before the first substantive write, and when stuck or changing approach, not for small or trivial work, at most about three per task; the consult dispatch MUST carry the goal, current approach, anchored evidence, failed attempts and one decision question; consult advice MUST NOT approve, satisfy or replace a gate, and a consulted Oracle MUST NOT serve as a gate's fresh first judge; root MUST depart from advice only with a cited empirical failure or primary-source contradiction and, when existing evidence and advice conflict, MUST run one reconciliation round on the same consult instead of switching silently; an unavailable Oracle leaves root to proceed and report it, while gates stay fail-closed; an explicit user no-delegation or no-review instruction wins.

#### Scenario: Root consults Oracle for advice

- **GIVEN** a high-risk change after orientation with Oracle available and no no-delegation instruction
- **WHEN** root is about to make its first substantive write
- **THEN** it may consult a fresh Oracle with the consult packet, treats the answer as advice only, and still obtains a fresh Oracle for each gate's first judgment

### Requirement: Delegate parts of a feature

Root MUST retain feature integration and acceptance. A Worker MUST take one independently verifiable part and return a whole-feature assignment for narrowing before edits. Root SHOULD run worthwhile independent parts in parallel within native capacity when inputs are accepted, interfaces agreed and writes disjoint. Capacity alone MUST NOT cause delegation.

#### Scenario: Delegate parts of a feature

- **GIVEN** a payment feature with accepted contracts and two independent parts
- **WHEN** the plan is implemented
- **THEN** root can run bounded writers alongside its own work and waits for accepted outputs before integration

### Requirement: Launch together and keep working

Root MUST launch ready independent assignments in one message where the harness allows it, continue with work that does not overlap them, and end its turn only when nothing else is ready, without polling. Shipped prompts and tool guidance MUST NOT instruct root to launch one child per message or stop merely because a child is running.

#### Scenario: Launch together and keep working

- **GIVEN** three ready independent parts
- **WHEN** root delegates two
- **THEN** both launches share one message and root works on the third before waiting for native completion
