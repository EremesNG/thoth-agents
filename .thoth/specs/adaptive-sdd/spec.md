# Spec: Adaptive SDD

## Purpose

Durable behavioral contract for proportional understanding, classification,
implementation, verification, and closeout.

## Requirements

### Requirement: Understand proportionally before classification

Every change MUST explore, resolve uncertainty, then classify; resolving uncertainty covers intended outcome, non-goals, observable acceptance and material human-owned decisions without forcing a document, specialist or interview.

#### Scenario: Understand proportionally before classification

- **GIVEN** a request with an unresolved material human-owned decision
- **WHEN** root resolves uncertainty
- **THEN** classification and implementation stay blocked until it is settled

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

Final verification of substantial work MUST start with a fresh independent Oracle that judges the record's named R-n risks; its blocking findings MUST cite R-n or S-n, at most three per round. Small low-risk work MUST keep focused root verification, and a small change assigned to Oracle MUST keep the recordless mode without citation requirements. Archive MUST move the record to `.thoth/changes/archive/YYYY-MM-DD-<id>.md` and apply only declared deltas.

#### Scenario: Verify independently and archive declared deltas

- **GIVEN** a record-bound final-verification FAIL whose blocking finding cites no R-n or S-n
- **WHEN** root validates the envelope
- **THEN** it is rejected as invalid, not recorded as FAIL, while a recordless small-change FAIL with an uncited blocking finding stays valid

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

Root MUST own understanding and acceptance and MAY gather evidence directly or delegate it when worthwhile. Each substantial-record task row MUST name one independently acceptable outcome with the details relevant to it, and each delegated work unit MUST identify its outcome, concrete upstream inputs and produced result, owned writes and relevant interface boundaries, focused checks with pass evidence, and a meaningful return milestone/stop condition. A delegated phase containing separable outcomes MUST be split before dispatch; cohesive tiny edits MUST NOT be fragmented mechanically. Missing context, ownership conflicts or material scope growth MUST return bounded evidence for root reassessment before expansion. Native lifecycle, operator settings and independent verification remain unchanged.

#### Scenario: Shape independently acceptable work units

- **GIVEN** a planned delegated assignment containing several separately acceptable outcomes
- **WHEN** the root prepares dispatch
- **THEN** it separates the outcomes, records their concrete dependencies, and dispatches only ready conflict-free units with bounded ownership and return conditions

### Requirement: Bind final review to judged record content

The reviewed record digest MUST cover the exact bytes preceding the `## Authorization` heading, a `verify` validator stage MUST check implementation-relevant record structure before final Oracle review, and edits after PASS confined to Authorization or Verification MUST NOT require a new review while any edit before `## Authorization` MUST invalidate the PASS.

#### Scenario: Bind final review to judged record content

- **GIVEN** a substantial record with a final Oracle PASS and matching digest
- **WHEN** root edits only Authorization or Verification lines
- **THEN** archive validation remains valid without a new Oracle round, and any byte change before `## Authorization` makes it stale until a fresh independent review records a new digest

### Requirement: Closeout requires the validated Oracle envelope

The `archive` validator stage and archive MUST require the record's Verification section to contain exactly one unchanged Oracle final-verification `thoth-result` envelope that the bundled validator accepts for this record's path and current prefix SHA-256 with verdict PASS; the envelope is the sole authority for verdict and reviewed digest, and every S-n MUST have evidence in at least one Verification row, where a row MAY cover several S-n. A missing, invalid, non-PASS or mismatched envelope MUST fail the archive stage.

#### Scenario: Closeout requires the validated Oracle envelope

- **GIVEN** a record whose embedded Oracle envelope says FAIL or binds a different prefix digest
- **WHEN** `archive` stage validation runs
- **THEN** it fails and archive is refused, while a PASS envelope bound to the current digest with one evidence row covering S-1 and S-2 passes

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

Before the first implementation edit or writer dispatch, root MUST state its classification with the resume-test reason; for small work it MUST also state a brief in-session plan naming scope, owner and focused verification, without creating a persistent record, where the owner defaults to the specialist matching the decisive difficulty unless the remaining work fits a handful of tool calls or the user directs direct work or no delegation, and root states why when it keeps larger work; substantial work continues through its record and ready decision. Read-only answers and quick lookups need no checkpoint.

#### Scenario: Decide classification and owner before the first edit

- **GIVEN** an authorized multi-file feature whose decisive difficulty is visual quality and that needs more than a handful of tool calls
- **WHEN** root finishes understanding it and prepares to implement
- **THEN** root first states the classification with its reason and a plan naming Designer as owner, and does not edit implementation files itself

### Requirement: Repair final-verification failures under independent re-verification

Plan review and final verification MUST remain distinct gates. When final verification fails, root MUST record the remaining acceptance-linked work (in the substantial record when one exists, otherwise in the brief in-session small plan) and MAY apply repairs itself or route them to the Worker or Designer owning each affected surface when delegation is worthwhile; the writer MUST NOT approve its own repair, and independent verification MUST then be retried under `Bound gate retries`. When a failure reveals a material change in intent, scope or risk, root MUST reopen understanding and planning before further implementation.

#### Scenario: Repair final-verification failures under independent re-verification

- **GIVEN** final verification of a substantial change returns FAIL with implementation findings
- **WHEN** root processes the result
- **THEN** it records remaining work, repairs directly or routes repairs to the owning Worker or Designer, and requests a scoped Oracle retry verification without self-approving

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
