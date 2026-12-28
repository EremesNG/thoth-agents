# Spec: Adaptive SDD

## Purpose

Durable behavioral contract for proportional understanding, classification,
implementation, verification, and closeout.

## Requirements

### Requirement: Understand proportionally before classification

Root MUST repeat explore and resolve as needed, investigate local or primary web evidence for material facts and interview only for open human decisions in dependency-ready rounds. Classification requires a complete settled round with intent, non-goals and observable acceptance.

#### Scenario: Understand proportionally before classification

- **GIVEN** an answer opens a new factual dependency
- **WHEN** root reassesses uncertainty
- **THEN** investigate and resolve again before classification, without forcing questions for clear work

### Requirement: Classify by coordination, uncertainty, and risk

Work MUST be small only when resumable from the original request and `git diff` alone with contained risk; otherwise substantial; any high named risk MUST force substantial; file count MUST NOT classify.

#### Scenario: Classify by coordination, uncertainty, and risk

- **GIVEN** multi-file work resumable from request and diff with no high risk
- **WHEN** classified
- **THEN** it is small and has no record

### Requirement: Persist one stable record only for substantial work

Substantial work MUST use exactly one `.thoth/changes/<id>.md` with Log, Specs, Decisions, Risks, Deltas, Plan, Authorization and Verification; Log MUST start with the verbatim request.

#### Scenario: Persist one stable record only for substantial work

- **GIVEN** substantial work
- **WHEN** root creates the record
- **THEN** only `.thoth/changes/<id>.md` exists for that change

### Requirement: Single ready decision and autonomous unanswered questions

Substantial work MUST have a ready plan with task rows. Unless the request or goal already authorizes implementation, root MUST ask one ready question offering Implement, Review plan then implement if OKAY (recommended when named high risks exist) and Stop; explicitly selecting the review option is conditional implementation consent, so its OKAY proceeds without another question, whereas a review run without an answer never authorizes implementation; REJECT is repaired under `Bound gate retries`, and review never replaces final verification. Every orchestrator choice MUST present a meaningful recommendation. When a question gets no answer (empty, unavailable or timed out), root MUST NOT repeat it mechanically: it proceeds with the recommendation for technical, reversible, in-scope choices and records the assumption; it MUST NOT choose human-owned decisions (unsettled intent or scope, destructive or irreversible actions, security, push/PR/merge/release, spending, implementation authorization of substantial work), which stay pending and reported while independent work continues. Cancellation, denial and Stop always prevail, and missing facts or secrets MUST NOT be fabricated.

#### Scenario: Single ready decision and autonomous unanswered questions

- **GIVEN** a ready plan with a named high risk and no prior implementation authorization
- **WHEN** the ready question returns empty
- **THEN** root may run the read-only plan review, does not implement even after its OKAY, reports the pending authorization and does not repeat the question without new information

### Requirement: Verify independently and archive declared deltas

Every change requires focused evidence. In the full plugin, explicitly tracked low-risk work without named risks may use root checks. Otherwise substantial work requires a fresh independent Oracle on named risks and affected regressions. Record-bound blockers cite S-n or R-n, at most three per round. Optional small reviews stay recordless. Archive only declared deltas in the dated archive after applicable verification.

#### Scenario: Verify independently and archive declared deltas

- **GIVEN** a named high risk even on a resumable change
- **WHEN** root classifies and verifies it
- **THEN** use a substantial record and an independent Oracle

### Requirement: Keep active governance in `.thoth`

The active constitution MUST reside at `.thoth/constitution.md`, and durable
specifications MUST reside under `.thoth/specs/`. Initialization MUST create
only missing minimum `.thoth/` paths and preserve existing project-owned content.
It MUST refuse an active legacy OpenSpec tree rather than creating a duplicate
active store. Historical material under `.thoth/history/openspec/` MUST remain
preserved but MUST NOT become an active workflow dependency.

#### Scenario: Initialize a new project

- **GIVEN** no project governance exists
- **WHEN** `thoth-init` runs
- **THEN** it creates minimum `.thoth/` paths without creating an active OpenSpec tree

#### Scenario: Preserve existing governance

- **GIVEN** an existing project constitution, specification, or historical record
- **WHEN** `thoth-init` runs
- **THEN** existing content remains byte-for-byte unchanged

### Requirement: Shape independently acceptable work units

Root MUST own understanding and acceptance and MAY gather evidence directly or delegate it when worthwhile. Each substantial-record task row MUST name one independently acceptable outcome with the details relevant to it, stating what it needs, produces and writes when other rows depend on it or could run with it. Rows without a mutual need or shared write MAY run together. When a change crosses several layers, the first task SHOULD connect the whole path end to end. Each delegated work unit MUST identify its outcome, concrete upstream inputs and produced result, owned writes and relevant interface boundaries, focused checks with pass evidence, and a meaningful return milestone/stop condition; a read-only research unit needs its question, the relevant redacted verbatim request, scope, starting points, return, required skills or none, and memory authorization. A delegated phase containing separable outcomes MUST be split before dispatch; cohesive tiny edits MUST NOT be fragmented mechanically. Missing context, ownership conflicts or material scope growth MUST return bounded evidence for root reassessment before expansion. Native lifecycle, operator settings and independent verification remain unchanged.

#### Scenario: Shape independently acceptable work units

- **GIVEN** a planned delegated assignment containing several separately acceptable outcomes
- **WHEN** the root prepares dispatch
- **THEN** it separates the outcomes, records their concrete dependencies, and dispatches only ready conflict-free units with bounded ownership and return conditions

### Requirement: Bind final review to judged record content

Hash the exact record bytes before `## Authorization`. For active Git changes requiring Oracle, bind the base tree and committed candidate in that prefix. Verify before review and recheck at archive. Changes to that prefix, committed content outside the active record or pending changes on reviewed paths invalidate approval. Authorization and Verification bookkeeping alone requires no new review.

#### Scenario: Bind final review to judged record content

- **GIVEN** a matching record-bound Oracle PASS
- **WHEN** a reviewed file changes before archive
- **THEN** reject the stale candidate even if the record is unchanged

### Requirement: Closeout requires the validated Oracle envelope

Outside explicit standalone modes and a declared low-risk root route, archive MUST require one valid independent final PASS bound to the current record path and prefix digest. Root checks MUST NOT claim independent approval. Every route requires authorization, completed tasks, current sources, concrete evidence for every S-n and archive readiness.

#### Scenario: Closeout requires the validated Oracle envelope

- **GIVEN** no Oracle result on a substantial record
- **WHEN** archive runs in the full plugin
- **THEN** refuse unless low risk and root verification are unambiguous and all common checks pass

### Requirement: Validate recordless small-change final verification

The bundled result validator MUST accept an explicit no-record mode for final verification of a recordless small change assigned to Oracle, in which the envelope omits record binding, MUST reject binding fields in that mode, and MUST keep requiring record binding for final verification when the mode is not selected.

#### Scenario: Validate recordless small-change final verification

- **GIVEN** a small change without a record that root assigned to Oracle and an Oracle PASS envelope without record binding
- **WHEN** root validates it with the no-record mode and, separately, without it
- **THEN** the first validation succeeds and the second fails for missing record binding

### Requirement: Root authors the change record

Root MUST be the sole author of the substantial change record through every stage: it creates, edits, validates and corrects it. During planning root MAY obtain context from any specialist within that specialist's role scope but MUST NOT assign a specialist to create, modify or correct SDD files. When a selected plan review returns REJECT, root MUST repair the same record, rerun the affected gates and request a retry review under `Bound gate retries`, until OKAY, a human-owned material blocker, or the three-round escalation stops the round. Implementation writers MUST start only after implementation authorization.

#### Scenario: Root authors the change record

- **GIVEN** a selected plan review that returns REJECT with same-intent blockers
- **WHEN** root processes the result
- **THEN** root edits the record itself, reruns the affected gates and requests a scoped retry review, and no Worker or Designer is assigned to change the record

### Requirement: Decide classification and owner before the first edit

Root MUST state classification, resume reason, scope, owner and checks before edits or dispatch, keeping small plans in-session and substantial plans in the sole record; read-only answers need no checkpoint.

#### Scenario: Decide classification and owner before the first edit

- **GIVEN** one cohesive visual change
- **WHEN** planning
- **THEN** root may own it regardless of size

### Requirement: Repair final-verification failures under independent re-verification

Root MUST log acceptance-linked final failures, keep repair with the owner when useful and require independent bounded re-verification, never treating plan review as final approval.

#### Scenario: Repair final-verification failures under independent re-verification

- **GIVEN** a Worker-authored defect
- **WHEN** repaired
- **THEN** its author cannot approve it

### Requirement: Bound gate retries

Gate retries MUST be scoped to the prior findings ledger and repair-diff regressions, MAY continue the same Oracle when natively supported, and MUST stop and escalate to the user after three consecutive REJECT or FAIL rounds on one gate.

#### Scenario: Bound gate retries

- **GIVEN** three consecutive final FAILs
- **WHEN** a fourth round would start
- **THEN** root stops and asks the user to amend, split, accept risk or continue

### Requirement: Commit verified work units

Root MUST make one local commit per verified substantial task unit; the record MUST NOT require commit SHAs; push, PR and merge MUST require separate authorization.

#### Scenario: Commit verified work units

- **GIVEN** a verified task unit
- **WHEN** root accepts it
- **THEN** a local commit exists, the task row is checked without a SHA field, and nothing is pushed

### Requirement: Use workflow skills without plugin roles

The sibling workflow bundle MUST expose final-verifier and support explicit skills-only use without named agents. In that context only, where governance permits, prefer fresh independent native review or use documented self-review when delegation is unavailable or prohibited. Standalone results MUST remain distinct from plugin Oracle approval and require matching record binding and evidence for archive. Only for that explicit standalone context, this supersedes the Oracle-only and independent-only clauses of `Verify independently and archive declared deltas`, `Bind final review to judged record content`, `Closeout requires the validated Oracle envelope` and `Repair final-verification failures under independent re-verification`: substitute the selected reviewer and distinct matching result, retaining digest invalidation, evidence, retries in the same modality and transactional archive. Plugin gates remain independent.

#### Scenario: Use workflow skills without plugin roles

- **GIVEN** a skills-only project allowing direct review
- **WHEN** no independent reviewer is available
- **THEN** a documented passing self-review can close the bound record only in explicit standalone mode

### Requirement: Delegate recorded implementation by reference

Root MUST identify the record, task and relevant S-n. Workers read those requirements before editing and report coverage with evidence. Without a record, preserve relevant human wording verbatim subject to secret redaction and exclusion of injected content.

#### Scenario: Delegate recorded implementation by reference

- **GIVEN** a corrected literal example in a linked requirement
- **WHEN** a Worker implements the assigned task
- **THEN** use the current example and report the covered ID with its check

### Requirement: Resume from current work evidence

Resolve the intended change from the current request, scoped memory references when available and the active record. Reconcile the plan, authorization, Git and proof before continuing the first unfinished authorized unit or verification. Never infer permission from a handoff or replay completed work.

#### Scenario: Resume from current work evidence

- **GIVEN** a stale memory pointer and multiple open changes
- **WHEN** the user requests continuation without identifying the change
- **THEN** settle the ambiguity before editing
