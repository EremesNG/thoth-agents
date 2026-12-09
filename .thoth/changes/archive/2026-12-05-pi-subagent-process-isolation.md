# Change: pi-subagent-process-isolation

**Classification**: substantial
**Scope**: coordinated
**Uncertainty**: medium
**Risk**: high

## Log

Verbatim request: "Si adelante con el SDD"

Context (verbatim, prior turns): "A veces Pi se congela unos segundos y quiero investigar porque, me acaba de pasar en otra sesion" … "En realidad quisiera explorar el punto 3 y tomar como referencia https://github.com/Gentleman-Programming/gentle-shell"

- 2026-12-05 diagnosis: `PI_LAG_DEBUG` (commit 51bcffbe) captured a 6092 ms parent stall exactly overlapping a child explorer's `fetch_content` (pi-web-access 0.48.0, readable mode: Linkedom/Readability/Turndown/Defuddle synchronous on the main thread). Children run in-process (`runner/sdk-runner.ts` `createAgentSession`), so any heavy synchronous child tool freezes the parent TUI. Reproduced 1.4–2.9 s on the same URLs; raw mode 7 ms.
- Reference: gentle-shell (MIT) runs each agent as `pi --mode rpc` over JSONL pipes plus Node IPC for orchestrator questions; Windows kills only the direct child.
- Spike (uncommitted: `src/process-host/{host,client,protocol,fixture}.ts`, `scripts/process-host-spike.ts`, `test/runner/process-host.test.ts`, shared lean construction in `sdk-runner.ts`), Windows: child blocked 3003 ms → parent max timer drift 10.85 ms; MDN readable fetch 6.75 ms drift; host ready 1.8–2.3 s cold, first text 3.0–5.5 s; `openai-codex/gpt-6-luna` and `claude-bridge/claude-opus-5-5` both answered from the child; cooperative abort ack 1–2 ms; pi-core Windows Job API killed host + descendant in 2 ms and nothing survived parent kill.
- Integration seam (explorer): `SubagentRunner` (`src/types.ts:548–583`) injected at `src/manager.ts:598`, invoked per attempt at `:2223`. Runner publishes `onActivity`, registers a versioned `steer()` bridge and consumption signal, uses the supplied interaction channel (ask/notify/pending/close, `types.ts:430–434,485–492`), returns the final envelope; manager owns deadline/cancel, runner owns tool-aware inactivity. Fallback needs a parent-side `SubagentStructuredError` (`model-fallback.ts:27–38`). Renderer functions are process-local (`thread-view.ts:410–422,874–885`). Provider-limit attribution uses child session identity + same-process observations (`ui/provider-limit-cache.ts:24–34`). Config: `src/config.ts:249–265,505–560` (global `subagents.json`, project `.pi/subagents.json`, project keys win).
- Decisions settled with the user via question tool (see Decisions).
- 2026-12-05 plan review round 1 (Oracle subtask_thoth-oracle_1796502331535_fbefecc4): REJECT with 3 blockers — (1) spike host runs via tsx and the package build emits only dist/index.ts without host entry or consumer-local Windows launcher assets, so installs could silently fall back inline (S-1/S-8, R-4); (2) POSIX host-group signalling misses detached descendants (e.g. Antigravity `owned-process.ts:105–108`) and host-side parent-death handlers cannot run while the host is synchronously blocked (S-5, R-1); (3) the start payload lacks the live parent project-trust decision that `runner/lean-resources.ts:17–64` honors ahead of saved allows (S-3, R-3). Caution: R-5 needs a large-payload IPC check. Repairs: added S-9 + packaging unit and R-6; S-5 now requires a supervisor independent of the host event loop with descendant census covering detached subprocesses; S-3 now carries live trust input with approved/live-denied MCP parity tests; S-1 unit adds a large-payload IPC check.
- 2026-12-05 plan review round 2 (same Oracle): REJECT, 1 blocker — periodic census cannot retain ownership of a descendant that detaches and is reparented between scans before host exit; approach/task heading still said host-side watch (S-5, R-1). No portable Node mechanism guarantees this on POSIX (no job object; subreaper/cgroups non-portable, absent on macOS), so S-5 was reopened with the user, who chose a deterministic pi-core ownership ledger for in-repo detached launchers plus best-effort census with a documented residual window. S-5 text, approach, task heading/output/writes and the delta were aligned; deterministic late-detach test added.
- 2026-12-05 plan review round 3 (same Oracle): REJECT, 2 blockers — host can die after OS spawn but before the synchronous ledger append (S-5, R-1); in-repo detached launches beyond the named helpers (e.g. Antigravity version probe) bypass the ledger (S-5, R-1). Three consecutive REJECTs: stopped and asked the user, who chose to continue with a deterministic launch protocol. Explorer inventory: 9 POSIX detached spawn statements / 13 paths (listed in S-5); pi-core has no shared POSIX launcher; all sites use fd 0–2 only; exec-in-place preserves pid/pgid and existing negative-pgid termination; `process.execve` is available on the Node floor. Repairs: S-5 now requires a pi-core gated launcher (register before exec, self-terminate without release, exec-failure parity) used by every inventoried site; S-5 split into a launcher unit and a migration/containment unit; R-8 added.
- 2026-12-05 plan review round 4 (same Oracle; continuation authorized by the user's choice to continue): REJECT, 1 blocker — Node `process.execve` aborts on failure at the 22.19 floor (throws only since Node 26.1, experimental), so exec failures would appear as wrapper aborts, not direct-spawn errors (S-5, R-8). Repair (root technical decision): the gate is a `/bin/sh` script with a dedicated status pipe reporting `execvp`-resolution/permission errno before `exec`; the launcher re-emits direct-spawn-shaped errors; post-check exec failures (TOCTOU, ENOEXEC, E2BIG) are a documented 126/127 residual under R-8; tests compare against direct `spawn` error objects on the Node floor.
- 2026-12-05 plan review round 5 (same Oracle): REJECT, 1 blocker — the /bin/sh gate turns a stable missing-shebang-interpreter ENOENT into exit 127, observable in background-tasks one-shot results (S-5, R-8). Root proposed and the user chose a different mechanism: unique per-host environment ownership marker + exact-marker start-time-verified sweep by an independent POSIX supervisor; no wrapper, so spawn errors are unchanged. S-5 acceptance, R-8, the delta, approach and both S-5 units were rewritten; the gate/ledger design is withdrawn.
- 2026-12-05 plan review round 6 (same Oracle): REJECT, 2 blockers — macOS `ps` flattens argv and environment so the marker text is not proof of ownership; Linux processes can retain the marker yet deny `/proc/<pid>/environ` (PR_SET_DUMPABLE=0), so a sweep could falsely report completion (S-5, R-8). The user chose to narrow POSIX explicitly (best-effort, honest reporting) after an ecosystem survey (see Decisions). S-5 now separates guaranteed (Windows all; POSIX host + group) from best-effort (POSIX marker sweep) behavior, requires structured/unambiguous matching, start-time recheck and `unverified` reporting; R-8, delta, approach and both S-5 units updated.
- 2026-12-05 plan review round 7 (same Oracle): REJECT, 1 blocker — removing the `ps -o args` prefix does not restore macOS environment-entry boundaries (`NOTE=x` + marker renders like one `NOTE` value containing the marker), so the macOS matcher cannot prove ownership (S-5, R-8). Repair within the user's "best-effort honesto" narrowing, using the Oracle's offered option: macOS cleanup is group-only; the sweep is report-only there (candidates `unverified`, never signaled); Linux keeps the structured `/proc` sweep. S-5, delta, approach, R-8 and S-5 unit checks updated.
- Implementation S-5 containment unit: root approved three worker-requested write-scope extensions (S-5 reporting needs): pi-subagents `src/manager.ts` (persist diagnostic activity after stopping/terminal), `src/history.ts` + `src/types.ts` (optional bounded `cleanup_diagnostics` per task/attempt, backward-compatible reads), `src/tools/result-details.ts` (expose optional `cleanup_diagnostics` in `subagent_result` details). Marker preservation needed only in Antigravity `owned-process.ts`/`gemini-dir-probe.ts`, background-tasks `process.ts`, AskCodex `app-server-client.ts`; other inventoried launchers inherit env unchanged. Evidence: Windows containment 4/4 (abrupt Pi death, normal exit, concurrent isolation, session switch, blocked host); WSL standalone Linux smoke incl. setsid grandchild; macOS not run locally.
- Implementation S-6: root reproduced a non-exiting Vitest shard; the worker found (a) a test-only import bypassing the mocked runner in history-pruning tests and (b) a real product leak: idle prewarmed host pipes kept the parent event loop alive (would block Pi exit). Fix unrefs idle transport handles (incl. POSIX supervisor/IPC) and re-refs on lease/cleanup; regression subprocess test proves natural exit with no surviving host. Root re-verified shard 2 clean exit (881 passed) and prewarm tests (8). Windows bench: 1,648 ms cold → 82 ms warm to child session-start.
- Implementation S-1: default flipped to process. TDD red reproduced 3,210 ms parent drift under inline default; process default keeps drift <100 ms during a 3 s sync child tool (distinct PID). R-5 IPC-seam test passes (>2 MiB snapshot, ordering/fidelity, <100 ms). Manager-level large-payload test once measured 218.57 ms under shard load (not instrumented); diagnostic rerun 51.95 ms process vs 322.67 ms inline, IPC parses 2.88–8.81 ms, stall overlapped a 41.2 ms parent SQLite upsert — points to pre-existing parent persistence, unproven. Legacy fixtures needing parent-local providers pinned to inline; approved test-only change: history-compaction test deadline 30 s + guaranteed spy restore. Built-dist live smoke: openai-codex/gpt-6-luna 49580→45012 OK 18.31 ms; claude-bridge/claude-opus-5-5 49580→38024 OK 10.20 ms; no inline fallback. Shards 700+1skip/858/1,353 exit clean (--maxWorkers=4). Cold/warm 1,589/80 ms.
- Final verification round 1 (Oracle subtask_thoth-oracle_1796519821812_6e790161, validated FAIL, digest 96d46004…): open outcomes — (F1, R-5) cumulative thread snapshot can exceed the IPC frame limit (8×~2.3 MB results → 18.8 MB frame rejected → fatal host abort, result lost): send byte-bounded ordered snapshot updates + cumulative multi-result fidelity/latency test; (F2, R-4/S-8) readiness-timeout fallback awaits POSIX close that waits for supervisor exit/IPC disconnect without deadline: bound startup cleanup with containment-preserving escalation + test a supervisor that never acknowledges stop; (F3, R-1/R-8) no native macOS containment evidence and no macOS CI lane.
- Repair round 1: F1 — host sends ordered snapshot item deltas and splits oversized JSON into independently parsed ≤4 MiB part frames (snapshot-wire.ts, framing.ts); real-IPC regression red on frame limit, green for 8×~2.3 MB and 1×~18.8 MB results with inline-equal payload/order and parent delay <100 ms. F2 — POSIX host+supervisor share one process group; close escalates to group SIGKILL after 5 s with 1 s exit-confirmation bound, unconfirmed teardown reported unverified; Linux/WSL never-acknowledging-supervisor regression red (missed 8 s bound) → green (inline fallback + diagnostics, no fixture survivors). Windows close already bounded. F3 — user chose "Agregar job macOS a CI y empujar a una rama": CI job packages-macos (macos-latest, required by ci-ok) runs process-host containment/control/fallback, pi-core marker-sweep unit+integration, build:pi-extensions and packed smoke; evidence pending a branch run. Root re-verified: tsc, process-host suite 46 passed/1 skipped.
- CI run 47596279944 (branch feat/pi-subagent-process-isolation @ d354556b, user-authorized push + workflow_dispatch): packages-macos PASS (native Darwin containment/control/fallback, marker sweep, packed smoke); packages-linux (subagents) PASS; packages-windows (subagents) PASS. Regressions found: static — pi-claude-bridge typecheck TS7030 in pi-core/src/process-marker-sweep.ts:85,98 (stricter noImplicitReturns consumer); root-tests — evals/pi harness.test.ts (3), live-graders.test.ts (3), skills.test.ts (1), child-catalog.test.ts (1) fail under the new process default.
- CI repair: TS7030 fixed with explicit undefined returns (no behavior change). evals/pi child-catalog, skills, harness (background follow-up, $0.02 cost, cap) and live-graders fixtures depend on parent-registered synthetic provider closures/callbacks unavailable in a child process → pinned inline with per-fixture reasons; no product IPC/accounting change. Additional real regression: Windows persistent job helper inherited and locked the first workspace cwd (EPERM removing workspace) → pi-core windows-job/client.ts starts helper at the drive root; jobs keep requested cwd; native regression red→green. Linux idle "unverified" PIDs = S-5 conservative reporting of unreadable same-UID /proc environments (errors: []), not a host leak. Root re-verified: pi-claude-bridge typecheck, evals/pi 175 passed.
- CI run 47599097671 @ 0067d13b: success — all jobs green incl. packages-macos, packages-linux/windows (subagents), static, root-tests 1–3, bundles (ubuntu/windows), ci-ok.
- Build-identity repair: build-pi-extensions.mjs generates one UUID per pi-subagents build, injected into parent and native host (define) and stamped into supervisor/launcher assets; source runs share identity "source". The first frame stays the version-agnostic pi-host-v1 JSON ready line, now carrying buildId. Missing/different ID → cold or prewarmed host reaped, attempt runs inline, cleanup_diagnostics names both IDs and asks to restart Pi; known prewarm mismatch suppresses cold retry. Unknown frame after readiness fails only that attempt with PROCESS_HOST_UNKNOWN_FRAME. Red→green tests; shards 2,917 passed; evals/pi 175. Root re-verified: build, packed smoke, tsc, fallback/prewarm/framing 21 passed/1 skip.
- Final verification round 2 (same Oracle task, validated FAIL, digest 4281ee3a…): F2 and F3 closed (native Darwin CI evidence; bounded POSIX cleanup). Open: (F4, R-5) the new frame writer FIFO (framing.ts:52–85) has no byte budget — a stalled reader let ≥57 MiB queue; bound queued bytes with flow control preserving ordered large-result delivery, slow-reader test. (F5, R-6/S-8) host never checks the launching parent identity before ready (host.ts:255–279); a pre-handshake parent accepts ready then fails on new frames — pass parent identity at launch and reject missing/mismatched identity before ready with a legacy-readable restart diagnostic; test old parent vs new host.
- CI run 47601009780 @ dc302538: only packages-linux (subagents) failed — 2 fallback tests asserted cleanup_diagnostics as an exact array while Linux also reports best-effort unverified candidates; behavior correct (ran inline with restart diagnostic). Repair round 2: F4 — host frame writer pauses the SDK producer at 4 MiB pending via an optional host-only hook awaited at the public Agent.subscribe boundary, 32 MiB hard cap incl. in-flight record → PROCESS_HOST_OUTPUT_QUEUE_LIMIT; FIFO order kept; only real pipe waits excluded from inactivity; a never-draining parent still hits the task deadline; inline registers no hook (approved scope extensions runner/sdk-runner.ts:981–984,1164 and runner/event-processing.ts:1,346,638–674,706–717,976). Stalled-pipe test resumes 12 multi-MiB results in order with matching hashes. F5 — parent passes its build ID at launch; host rejects missing/mismatched ID before ready with a legacy v1 fatal frame telling to restart Pi; historical clients (6d5c02aa, d383e7c0) reject readiness on it and run inline. Fallback assertions made platform-tolerant. Shards 2,925 passed; evals/pi 175. Root re-verified: tsc; process-host + runner suites 56 passed/1 skip.
- CI run 47603253751 @ aacf62eb: success — all jobs green (packages-macos, packages-linux/windows all lanes, static, root-tests 1–3, bundles, ci-ok).
- Additional finding (R-6/S-8), user-confirmed in another project: "Subagent thoth-oracle failed: Unknown process host frame" — a running Pi parent with an older in-memory bundle spawned the rebuilt dist/process-host.mjs (new part frames from 4a8ad491). User accepted: "Si correcto, otro proyecto me marco ese error justo ahora. Acepto tu propuesta" — parent and host must verify a matching build/protocol identity at readiness; mismatch is a readiness failure that falls back inline with a visible diagnostic (restart Pi), never a task failure.

## Specs

### Intent

Pi subagent children run in a separate OS process by default, so synchronous work inside a child (tools, extraction, extension hooks) cannot block the parent Pi event loop or TUI, while subagent behavior observed by the parent (activity, thread view, usage, steering, questions, cancellation, continuation, history, fallbacks) stays equivalent to the in-process runner.

### Non-goals

- Fixing pi-web-access or any third-party tool internals.
- Sandboxing or permission isolation (process isolation is not a security boundary).
- Reducing parent startup cost, session-list scanning, or other parent-side blocking found during diagnosis.
- A multi-host pool beyond one prewarmed host; remote/distributed execution.
- Removing the in-process runner (it stays as the `inline` mode).

### Acceptance

- S-1: With default configuration, every subagent attempt runs its child session in a separate OS process; an automated test in which a child tool blocks synchronously for 3 s observes parent event-loop delay below 100 ms during that tool.
- S-2: `isolation: "process" | "inline"` is accepted in global `subagents.json` and project `.pi/subagents.json` (project wins); default is `process`; `inline` selects the existing in-process runner unchanged; invalid values are rejected with the existing config diagnostics.
- S-3: The process runner implements the `SubagentRunner` contract with parity: activity (output, transcript, boundary-built thread snapshots including tool args/results, usage and context usage, interactions, assistant accounting, startup metadata), final envelope (result, model/effort/fallback, usage/metrics, error metadata, dropped tools, nested session path), structured errors rehydrated parent-side so model fallback chains work, nested session file create/reopen for continuation, model profiles/effort, tool allowlists, MCP selectors, lean extension resolution and lifecycle passthrough for provider bridges, provider-limit observations attributed to the child task, and the parent's live project-trust decision for the child scope passed into the existing lean resource/MCP trust decision so a live same-project denial is honored ahead of a saved allow (approved and live-denied MCP parity tests).
- S-4: Live steering (queued/handled disposition and consumption signal), `ask_orchestrator` round-trip with timeout, abort and pending-state parity, `notify_orchestrator`, tool-aware inactivity watchdog, and cancellation (cooperative abort, then hard termination after a bounded grace) behave as in `inline` mode across the process boundary.
- S-5: Process cleanup with explicit per-platform guarantees. Windows (guaranteed): every host (including the prewarmed one) and all its descendants terminate on task settle/cancel, session shutdown/switch, normal Pi exit and abrupt parent death, via the pi-core kill-on-close job object launcher with parent watch. POSIX (guaranteed part): a small supervisor process, independent of the host event loop, always terminates the host and the host's process group (TERM then KILL after a bounded grace) on the same events, including abrupt parent death and a synchronously blocked host; the prewarmed host is covered the same way. POSIX (best-effort part, documented): descendants that left the host's process group are found by a sweep for a unique random per-host environment marker `PI_SUBAGENT_HOST=<uuid>` set by the supervisor; on Linux only a structured NUL-separated `/proc/<pid>/environ` entry exactly equal to the marker counts; on macOS no structured environment source is available without native code (`ps` flattens argv and environment entries into one space-separated string), so macOS cleanup is group-only: the sweep never signals outside-group processes there and reports any candidate whose `ps eww` text contains the marker as `unverified`; each candidate's start time is rechecked immediately before signaling (non-atomic, documented); processes whose environment cannot be read, that cleared or rewrote their environment, or whose match is ambiguous are never signaled and are reported as `unverified` in the task's cleanup diagnostics, never as cleaned. Spawn calls stay unchanged (no wrapper), so spawn errors are exactly those of a direct spawn. In-repo launchers that build an explicit child environment preserve the marker: pi-antigravity-bridge `src/owned-process.ts:105–108`, `src/models.ts:131`, `src/agy-version.ts:96`, `src/gemini-dir-probe.ts:45`, `src/tasks.ts:124`, `extensions/index.ts:1802,1833`; pi-background-tasks `src/process.ts:338–345`; pi-askcodex `src/app-server-client.ts:183–184`. Tests cover: abrupt parent death with a synchronously blocked host (host and group gone on both platforms); Windows detached descendant gone; Linux in-repo detached descendant and `setsid` grandchild with readable environment killed; macOS outside-group candidates never signaled and reported `unverified` (parser fixtures include two entries `NOTE=x` + marker vs one `NOTE` value containing the marker text); two concurrent hosts where only the matching marker's processes are signaled; marker present only in argv or inside another variable's value is not signaled; start-time mismatch not signaled; an unreadable-environment marked process reported `unverified`, not cleaned; every inventoried launcher preserves the marker; normal task end/cancel/session shutdown.
- S-6: One prewarmed host is kept ready per Pi process when `isolation` is `process`; the next subagent attempt consumes it and a replacement is launched in the background; a warm start reaches the child session-start event measurably faster than a cold start; the prewarmed host is disposed with the session and never outlives Pi (S-5).
- S-7: The parent thread view renders child tool calls and results with the parent's registered tool renderers resolved by tool name, falling back to the generic renderer when the parent has no renderer for that tool.
- S-9: The installed package runs the process host without development tooling: the build emits a host entry runnable by the Pi Node runtime (no `tsx`), the runtime resolves it from the installed package, and Windows job launcher assets are available to pi-subagents as a consumer; a packed-install smoke test observes the subagent running in a distinct child PID with no inline fallback.
- S-8: If a host fails to launch or become ready within a bounded timeout, the attempt runs inline instead and records a visible diagnostic on the task; the failure does not crash the parent.

## Decisions

- User (2026-12-05): default mode is `process` at the end of this change; `inline` remains available via config.
- User (2026-12-05): include one prewarmed host; it must die when Pi or the session closes — no leaks (captured in S-5/S-6).
- User (2026-12-05, after plan review round 6): "Acotar POSIX explícitamente (best-effort honesto)" — Windows keeps the full guarantee; POSIX guarantees only host + process group (+ prewarm) termination by the independent supervisor, while the marker sweep is best-effort with safe matching (Linux structured environ, macOS env-portion exact token, ambiguity rejected, start-time recheck) and unreadable/ambiguous candidates reported `unverified`, never claimed cleaned. The user also asked to research other Pi packages: none guarantees POSIX descendant cleanup after abrupt parent death; the closest precedent, pi-mcp-adapter, uses a detached group + UUID env marker + bounded `ps axeww` sweep without start-time checks or an independent watcher; Pi 1.8.0 bash, nicobailon/pi-subagents, LukasParke/pi-subagent and others use group or direct-child signals; oh-my-pi uses native pidfd/NOTE_EXIT tracking of observed descendants only; Linux cgroup v2 is the only stronger mechanism but needs cgroup placement/permissions. Narrows the previous marker decision.
- User (2026-12-05, after plan review round 5): "Marca por variable de entorno" — POSIX containment uses a unique per-host environment ownership marker inherited by all descendants and an exact-marker, start-time-verified sweep by an independent supervisor; no launch wrapper, spawn errors unchanged; processes that deliberately clear their environment are a documented accepted limitation. Supersedes the ledger/census and gated-launcher decisions below. The user confirmed concurrency concerns are addressed by per-host random markers (other hosts, sessions and projects never match).
- Superseded — User (2026-12-05, after plan review round 2): POSIX containment = deterministic ownership ledger for in-repo detached launchers + best-effort census for third-party detached processes, with the residual window documented; Windows keeps the full job-object guarantee. Context: gentle-shell does not solve this either — it signals the POSIX process group and on Windows kills only the direct child, with no descendant guarantee or abrupt-parent-death cleanup (lib/agents-runner.ts:1288–1408).
- Superseded — User (2026-12-05, after plan review round 3, three consecutive REJECTs): "Continuar con protocolo de lanzamiento determinista" — close the spawn-to-registration gap with a gated launcher that registers before exec and self-terminates without release, and inventory/migrate all in-repo detached launches.
- User (2026-12-05): commit the `PI_LAG_DEBUG` monitor separately before the SDD (done: 51bcffbe); spike code is absorbed or replaced by this change.
- Architecture: custom Node host process that runs the existing SDK runner (`sdkSubagentRunner`, lean resources, event processing, watchdogs) inside the child and proxies the `SubagentRunner` contract over JSONL/IPC, rather than stock `pi --mode rpc`, because RPC cannot carry lean resource policy, ask/notify closures, provider-bridge lifecycle passthrough or structured errors. The child loads its own extensions and registers its own providers; credentials come from persisted auth like a normal Pi process.
- Live Pi `ctx` objects are not transferred; the host builds its own model runtime. Parent-only runtime provider registrations not reproducible from extensions/config are out of parity and surface as a provider error (covered by S-8 fallback only for launch/readiness failures, not provider errors).
- Isolation is configured globally/per project, not per agent definition, in this change.
- Launch-failure fallback to inline is a safe assumption preserving work (S-8); provider/model errors keep existing fallback-chain behavior.

## Risks

- R-1: Orphaned host or descendant processes (including the prewarmed host) after task end, session switch, Pi exit or parent crash, especially on POSIX where no job object exists (S-5, S-6).
- R-2: Manager-contract parity regressions across the process boundary — lost or reordered activity, broken steering/ask/notify semantics, missing structured errors breaking fallback chains, continuation reopening the wrong nested session, watchdog misfires (S-3, S-4).
- R-3: Provider/bridge behavior differs in the child (claude/antigravity lifecycle passthrough, MCP adapter connections, auth only present in the parent runtime), making some models fail only in process mode (S-3, S-8).
- R-4: Startup latency and concurrency — cold ~2 s per host, several simultaneous subagents, prewarm replenishment racing consumption or cwd mismatch (S-6, S-1).
- R-5: IPC backpressure or large payloads (thread snapshots, tool results, images) stalling the parent's own event loop or truncating data (S-1, S-3).
- R-6: Packaging/runtime resolution — host entry or Windows launcher assets missing or unresolvable in an installed package, making process mode silently fall back to inline everywhere (S-9, S-8, S-1).
- R-8: Marker sweep errors — signaling a process not owned by the host (marker in argv or another variable, PID reuse between recheck and signal, any macOS outside-group signal), claiming cleanup for marked processes it could not read, launchers dropping the marker, or a sweep that never converges (S-5).
- R-7: Trust/authorization drift — the child loads project resources or MCP servers the live parent denied, or refuses ones the parent approved (S-3).

## Deltas

- `ADDED pi-ecosystem` **Process-isolated Pi subagent execution** — `@thoth-agents/pi-subagents` MUST, unless `isolation` is set to `inline`, run each subagent attempt's child session in a separate OS process host that proxies the subagent runner contract, so that synchronous work inside the child cannot block the parent Pi event loop; it MUST keep one prewarmed host per Pi process, MUST terminate every host and its descendants on Windows, and on POSIX MUST terminate the host and its process group and on Linux SHOULD terminate other descendants found by an exact, start-time-verified per-host environment-marker sweep over structured `/proc` environments, while never signaling outside-group processes on macOS and reporting unreadable, macOS or ambiguous candidates as unverified, when the task settles or is cancelled, the session shuts down, or the parent Pi process exits or dies, and MUST fall back to the in-process runner with a visible diagnostic when a host cannot launch or become ready.
  - GIVEN default subagent configuration and a child whose tool blocks synchronously for 3 s; WHEN the subagent runs and the parent Pi is then killed; THEN parent event-loop delay stays below 100 ms during the tool, the task's activity, usage and result match the in-process runner, and no host process or process-group member survives the parent .

## Plan

Approach: promote the spike into a production `process` runner. The host (`src/process-host/host.ts`) receives a serializable start payload (runner input minus live objects: definition, task/context, cwd, config, profile, continuation, nested session path, tool selection, extensions, MCP selectors), chdirs, builds its own runtime and runs the existing `sdkSubagentRunner` with local adapters: `onActivity` → `activity` events, steer bridge ↔ `steer` commands/acks and consumption events, interaction channel ↔ `ask`/`notify`/`answer`/`cancel` messages, abort signal ↔ `abort` command, final envelope/structured error → `result` message. The parent `processSubagentRunner` (`src/process-host/runner.ts`) implements `SubagentRunner` by acquiring a host (prewarmed or new), forwarding the contract, rehydrating `SubagentStructuredError`, attaching renderers by tool name, and releasing/terminating the host. Protocol v1 is versioned, newline-delimited JSON over stdio with size-bounded framing; large fields are bounded the same way history bounds snapshots. Process lifetime uses the pi-core Windows job client (interactive stdio) on Windows; on POSIX a small supervisor process, independent of the host event loop, launches the host with a unique `PI_SUBAGENT_HOST` environment marker, watches parent death, always kills the host's process group, then runs the best-effort exact-marker sweep (Linux structured `/proc` environ with start-time recheck; macOS report-only) and reports unreadable/ambiguous candidates as `unverified`. Manager selects the runner from `config.isolation` (default `process`) at the existing injection seam. Focused seams: host/client protocol tests with child-local fixtures, manager-contract tests parameterized over both runners where portable, a responsiveness test (3 s busy tool, parent drift < 100 ms), an orphan test (kill parent → no surviving pids), and live smoke via the spike script kept as `scripts/process-host-bench.ts`.

- [x] S-2: `isolation` config option parsed, typed, validated and selecting the runner at the manager injection seam (default temporarily `inline` until S-1 flips it)
  - Outcome: config `isolation` honored; `inline` path byte-for-byte unchanged in behavior
  - Known entrypoints: pi-packages/pi-subagents/src/config.ts:249–265,505–560; src/types.ts:102; src/manager.ts:598; src/extension/subagents-extension.ts (manager construction)
  - SKILLS: tdd — C:\Users\EremesNG\.pi\agent\skills\tdd\SKILL.md; vitest — C:\DEV\Proyectos\Webstorm\thoth-agents\.agents\skills\vitest\SKILL.md
  - Inputs: Specs S-2; Decisions
  - Dependencies: none
  - Output: config parsing + runner selection with tests
  - Owner: thoth-worker
  - Writes: pi-packages/pi-subagents/src/config.ts, src/types.ts, src/manager.ts or extension wiring, test/config*.test.ts, README section
  - Interface boundaries: `SubagentRunner` type; existing config diagnostics
  - Focused check and PASS evidence: new config tests pass; pi-subagents tsc --noEmit clean; existing config/manager tests green
  - Return milestone: tests + typecheck green
  - Stop / reassessment: config schema conflicts with existing keys
  - Commit: 8c5f699b
- [x] S-3: Protocol v1 and host running the existing SDK runner with activity/result/structured-error proxying, plus parent `processSubagentRunner` implementing `SubagentRunner` (activity, final envelope, continuation, profiles, MCP selectors, lifecycle passthrough, provider-limit observations)
  - Outcome: process runner passes contract-parity tests for activity, final envelope, structured errors/fallback and continuation
  - Known entrypoints: pi-packages/pi-subagents/src/process-host/{host,client,protocol,fixture}.ts (spike); src/runner/sdk-runner.ts; src/runner/event-processing.ts; src/types.ts:182–205,430–434,485–492,548–583; src/manager.ts:2223,2264–2351; src/model-fallback.ts:27–38; src/ui/provider-limit-cache.ts:24–34; test/manager.test.ts (injected runners); test/runner/process-host.test.ts
  - SKILLS: tdd — C:\Users\EremesNG\.pi\agent\skills\tdd\SKILL.md; vitest — C:\DEV\Proyectos\Webstorm\thoth-agents\.agents\skills\vitest\SKILL.md; systematic-debugging — C:\Users\EremesNG\.pi\agent\skills\systematic-debugging\SKILL.md
  - Inputs: spike findings in Log; accepted S-2 unit
  - Dependencies: S-2 unit committed
  - Output: production host + parent runner + parity tests, including live project-trust input with approved and live-denied MCP parity tests (`runner/lean-resources.ts:17–64`, `test/runner/lean-resources-trust.test.ts`, `test/runner/mcp-discovery-real-sdk.test.ts`)
  - Owner: thoth-worker
  - Writes: pi-packages/pi-subagents/src/process-host/**, src/runner/sdk-runner.ts (shared construction only), test/runner/process-host*.test.ts, test/** parity parameterization
  - Interface boundaries: `SubagentRunner` contract unchanged; inline runner behavior unchanged; boundary-driven event processing requirement preserved
  - Focused check and PASS evidence: parity tests green in both runners; pi-subagents full vitest green; tsc clean
  - Return milestone: parity suite green
  - Stop / reassessment: a contract field that cannot be serialized or reconstructed parent-side
  - Commit: 3c6c3fd5
- [x] S-4: Steering, ask/notify with timeout/abort/pending parity, inactivity watchdog and cooperative-then-hard cancellation across the boundary
  - Outcome: steer/ask/notify/cancel tests pass identically for both runners
  - Known entrypoints: src/manager.ts:748–930,1224–1615,1853,2029–2052,2367–2403; src/runner/orchestrator-tool.ts:12–49; src/runner/sdk-runner.ts:856–911; src/interaction-channel.ts; src/process-host/**
  - SKILLS: tdd — C:\Users\EremesNG\.pi\agent\skills\tdd\SKILL.md; vitest — C:\DEV\Proyectos\Webstorm\thoth-agents\.agents\skills\vitest\SKILL.md
  - Inputs: accepted S-3 unit
  - Dependencies: S-3 unit committed
  - Output: control-plane parity + tests
  - Owner: thoth-worker
  - Writes: pi-packages/pi-subagents/src/process-host/**, related tests
  - Interface boundaries: steer bridge disposition/consumption semantics; interaction channel contract
  - Focused check and PASS evidence: steer/ask/notify/cancel tests green in both runners
  - Return milestone: control-plane tests green
  - Stop / reassessment: semantics that require shared memory between parent and child
  - Commit: 7e91cc23
- [x] S-5: pi-core POSIX ownership-marker sweep (marker generation; Linux structured `/proc/<pid>/environ` exact-entry match; macOS report-only candidate detection (never signals); start-time recheck before signal; `unverified` reporting for unreadable/ambiguous candidates; convergence loop) as a reusable module with deterministic tests
  - Outcome: sweep module exported from pi-core; tests prove only exact-marker processes die and start-time mismatches survive (POSIX in CI; Windows unaffected)
  - Known entrypoints: pi-packages/pi-core/src/index.ts; pi-packages/pi-core/src/windows-job/client.ts (existing launch API shape); pi-packages/pi-background-tasks/src/process-termination.ts:1 (existing POSIX termination style)
  - SKILLS: tdd — C:\Users\EremesNG\.pi\agent\skills\tdd\SKILL.md; vitest — C:\DEV\Proyectos\Webstorm\thoth-agents\.agents\skills\vitest\SKILL.md; systematic-debugging — C:\Users\EremesNG\.pi\agent\skills\systematic-debugging\SKILL.md
  - Inputs: accepted S-4 unit; S-5 acceptance
  - Dependencies: S-4 unit committed
  - Output: pi-core marker-sweep module + tests
  - Owner: thoth-worker
  - Writes: pi-packages/pi-core/src/ (new sweep module + export), pi-packages/pi-core/test/** for it
  - Interface boundaries: pi-core public API; Windows paths unchanged
  - Focused check and PASS evidence: pi-core tests green: exact marker vs other marker vs no marker; marker only in argv or inside another variable's value not matched; macOS fixtures prove report-only behavior, including two entries `NOTE=x` + marker vs one `NOTE` value containing the marker text (neither signaled, both `unverified`); detached `setsid` grandchild found on Linux; start-time mismatch skipped; unreadable environment reported `unverified`; convergence after a process spawns during the sweep; tsc clean
  - Return milestone: sweep tests green
  - Stop / reassessment: per-user environment enumeration unavailable on a supported POSIX platform
  - Commit: dd4bb9ba
- [x] S-5: Host containment (Windows job object with interactive stdio; POSIX independent supervisor that sets the marker, watches parent death and runs the sweep) with cleanup on task end, cancel, session shutdown, Pi exit and abrupt parent death, plus marker preservation in every inventoried in-repo launcher
  - Outcome: orphan tests prove host and process group never survive (abrupt parent death with a blocked host, session shutdown) on both platforms, Windows descendants never survive, Linux readable marked descendants (in-repo detached, `setsid` grandchild) are killed, unreadable ones and all macOS outside-group candidates are reported `unverified`; concurrent-host test proves isolation; inventoried launchers preserve the marker
  - Known entrypoints: pi-packages/pi-core/src/windows-job/{client.ts,launcher.cs}; pi-packages/pi-subagents/src/process-host/client.ts; pi-packages/pi-subagents/src/extension/subagents-extension.ts (session lifecycle); inventoried launcher sites listed in S-5 acceptance
  - SKILLS: tdd — C:\Users\EremesNG\.pi\agent\skills\tdd\SKILL.md; vitest — C:\DEV\Proyectos\Webstorm\thoth-agents\.agents\skills\vitest\SKILL.md; systematic-debugging — C:\Users\EremesNG\.pi\agent\skills\systematic-debugging\SKILL.md
  - Inputs: accepted marker-sweep unit; spike Windows Job evidence
  - Dependencies: marker-sweep S-5 unit committed
  - Output: Windows job containment; POSIX supervisor (group kill + best-effort sweep with `unverified` diagnostics on the task); marker preservation in inventoried launchers with their existing package tests green; orphan/concurrency tests (Windows locally; POSIX in CI); README documents the per-platform guarantees and POSIX limitations
  - Owner: thoth-worker
  - Writes: pi-packages/pi-subagents/src/process-host/**, pi-packages/pi-subagents/src/extension/subagents-extension.ts, pi-packages/pi-core/src/windows-job/** only if interactive stdio support is missing, the inventoried files in pi-packages/pi-antigravity-bridge/{src,extensions}, pi-packages/pi-background-tasks/src/process.ts, pi-packages/pi-askcodex/src/app-server-client.ts (environment marker preservation only), related tests
  - Interface boundaries: pi-core windows-job and sweep APIs; launcher spawn behavior otherwise unchanged
  - Focused check and PASS evidence: orphan + concurrency tests green on Windows locally and POSIX in CI; pi-antigravity-bridge, pi-background-tasks, pi-askcodex test suites green
  - Return milestone: orphan tests green
  - Stop / reassessment: pi-core job API cannot carry interactive stdio without a launcher change
  - Commit: b3b9471d
- [x] S-9: Packaged host entry, runtime resolution without tsx, and consumer-local Windows launcher assets, with packed-install smoke
  - Outcome: `npm pack` of pi-subagents installed into a temp dir runs a subagent in a distinct child PID with no inline fallback (Windows locally; POSIX in CI)
  - Known entrypoints: scripts/build-pi-extensions.mjs:9,68–85; pi-packages/pi-subagents/package.json:25–40; pi-packages/pi-subagents/src/process-host/client.ts:31–45; pi-packages/pi-core/src/windows-job/client.ts:90–98; pi-antigravity-bridge/pi-junie-bridge packaging of windows-job assets (existing consumer precedent)
  - SKILLS: tdd — C:\Users\EremesNG\.pi\agent\skills\tdd\SKILL.md; vitest — C:\DEV\Proyectos\Webstorm\thoth-agents\.agents\skills\vitest\SKILL.md
  - Inputs: accepted S-5 unit
  - Dependencies: S-5 unit committed
  - Output: build emits host (and POSIX supervisor) entries + assets; runtime resolver; packed-install smoke test/script
  - Owner: thoth-worker
  - Writes: scripts/build-pi-extensions.mjs, pi-packages/pi-subagents/package.json (files/exports), pi-packages/pi-subagents/src/process-host/**, smoke test under pi-packages/pi-subagents/test/ or scripts/
  - Interface boundaries: package build/release tooling (release tooling tests required when inputs change, per docs/agent/testing.md); other Pi packages' bundles unchanged
  - Focused check and PASS evidence: `pnpm run build:pi-extensions` then packed-install smoke prints child PID ≠ parent PID and no fallback diagnostic; release/packaging tooling tests green
  - Return milestone: smoke green on Windows
  - Stop / reassessment: Pi extension loading cannot resolve sibling package files at runtime
  - Commit: 98daec73
- [x] S-6: One prewarmed host per Pi process, consumed on next attempt and replenished in background, disposed with the session
  - Outcome: warm start faster than cold (measured in test/bench); prewarmed host covered by orphan tests
  - Known entrypoints: src/process-host/**; src/extension/subagents-extension.ts
  - SKILLS: tdd — C:\Users\EremesNG\.pi\agent\skills\tdd\SKILL.md; vitest — C:\DEV\Proyectos\Webstorm\thoth-agents\.agents\skills\vitest\SKILL.md
  - Inputs: accepted S-9 unit
  - Dependencies: S-9 unit committed
  - Output: prewarm manager + tests
  - Owner: thoth-worker
  - Writes: pi-packages/pi-subagents/src/process-host/**, src/extension/subagents-extension.ts, related tests
  - Interface boundaries: host launch/ready API; session lifecycle hooks
  - Focused check and PASS evidence: prewarm tests green; bench shows warm < cold to session-start
  - Return milestone: tests + bench numbers
  - Stop / reassessment: cwd or config changes that invalidate a prewarmed host
  - Commit: 3d1e872d
- [x] S-7: Parent thread view resolves child tool renderers by tool name with generic fallback
  - Outcome: process-mode thread view renders known tools with parent renderers and unknown tools generically
  - Known entrypoints: src/thread-view.ts:410–422,874–885; src/runner/event-processing.ts:201–217,505–511; src/process-host/runner.ts
  - SKILLS: tdd — C:\Users\EremesNG\.pi\agent\skills\tdd\SKILL.md; vitest — C:\DEV\Proyectos\Webstorm\thoth-agents\.agents\skills\vitest\SKILL.md
  - Inputs: accepted S-3 unit
  - Dependencies: S-3 unit committed
  - Output: renderer resolution + tests
  - Owner: thoth-worker
  - Writes: pi-packages/pi-subagents/src/process-host/runner.ts, src/thread-view.ts (if needed), related tests
  - Interface boundaries: thread-view rendering contract
  - Focused check and PASS evidence: renderer tests green
  - Return milestone: tests green
  - Stop / reassessment: renderers needing child-only runtime state
  - Commit: 49da0be6
- [x] S-8: Launch/readiness failure falls back to inline with a visible task diagnostic
  - Outcome: simulated spawn failure and ready timeout run the attempt inline and record the diagnostic
  - Known entrypoints: src/process-host/runner.ts; src/manager.ts (task metadata/diagnostics)
  - SKILLS: tdd — C:\Users\EremesNG\.pi\agent\skills\tdd\SKILL.md; vitest — C:\DEV\Proyectos\Webstorm\thoth-agents\.agents\skills\vitest\SKILL.md
  - Inputs: accepted S-6 unit
  - Dependencies: S-6 unit committed
  - Output: fallback + tests
  - Owner: thoth-worker
  - Writes: pi-packages/pi-subagents/src/process-host/**, related tests
  - Interface boundaries: task diagnostics surface
  - Focused check and PASS evidence: fallback tests green
  - Return milestone: tests green
  - Stop / reassessment: diagnostics surface absent for this case
  - Commit: d383e7c0
- [x] S-1: Default flipped to `process`; responsiveness test (3 s sync child tool → parent drift < 100 ms); spike script kept as `scripts/process-host-bench.ts`; README/docs updated; live smoke with Codex and claude-bridge models
  - Outcome: default process mode verified responsive and live models work
  - Known entrypoints: src/config.ts default; scripts/process-host-spike.ts; pi-packages/pi-subagents/README.md
  - SKILLS: tdd — C:\Users\EremesNG\.pi\agent\skills\tdd\SKILL.md; vitest — C:\DEV\Proyectos\Webstorm\thoth-agents\.agents\skills\vitest\SKILL.md
  - Inputs: accepted S-7 and S-8 units
  - Dependencies: S-7 and S-8 units committed
  - Output: default flip, responsiveness test, large-payload IPC test (multi-MB tool result/snapshot: ordering, fidelity, parent delay < 100 ms), bench script, docs, live smoke evidence
  - Owner: thoth-worker
  - Writes: pi-packages/pi-subagents/src/config.ts, scripts/process-host-bench.ts (renamed from spike), test/runner/process-host-responsiveness.test.ts, README.md
  - Interface boundaries: user-facing config docs
  - Focused check and PASS evidence: responsiveness test green; full pi-subagents vitest green; root check:ci + typecheck; `pnpm run build:pi-extensions`; live bench output
  - Return milestone: all checks + live smoke
  - Stop / reassessment: any live provider failing only in process mode
  - Commit: 5f3770d4

## Authorization

Accepted values: Plan review: `OKAY | SKIPPED`; Plan review selection:
`EXPLICIT_REVIEW | EXPLICIT_SKIP | DEFAULT_REVIEW_AFTER_3`; Implementation:
`AUTHORIZED`. Put notes on separate lines below the fields, never on field lines.

**Plan review**: OKAY
**Plan review selection**: EXPLICIT_REVIEW
Plan review: Oracle subtask_thoth-oracle_1796502331535_fbefecc4, round 8 OKAY (validated thoth-gate-verdict valid:true, kind plan-review, record bound) after rounds 1–7 REJECT repaired in this record; user explicitly chose to continue after round 3.
**Implementation**: AUTHORIZED
Implementation: user selected "Implement (Recommended)" on 2026-12-05 after plan review OKAY; local commits per verified unit, no push.

## Verification

Accepted values: Reviewer: `oracle`; Independent from implementer: `Yes`;
Verdict: `PASS`; Reviewed record SHA-256: 64 lowercase hex characters hashing
exact UTF-8 bytes before the case-sensitive `## Authorization` heading. Use
exactly one SHA field line; put notes on separate lines below the fields.

**Reviewer**: oracle
**Independent from implementer**: Yes
**Verdict**: PASS
**Reviewed record SHA-256**: edb4fb289c6a1ada196b0afe1a174bee347fd21b7af831a95ef7d1265d2e3e7b
Final verification: Oracle subtask_thoth-oracle_1796519821812_6e790161, round 3 PASS (validated thoth-gate-verdict valid:true, recordDigest match) after rounds 1–2 FAIL repaired (F1–F5 in Log).

**Oracle envelope**:

```thoth-result
{
  "schemaVersion": 1,
  "role": "oracle",
  "status": "complete",
  "conclusion": "PASS. F4 and F5 are closed. The repaired writer bounds queued output and preserves large-result ordering; legacy launches receive the restart diagnostic before readiness and fall back inline. No regression found in F1–F3.",
  "review": {
    "kind": "final-verification",
    "verdict": "PASS",
    "reviewedRecord": ".thoth/changes/pi-subagent-process-isolation.md",
    "reviewedRecordSha256": "edb4fb289c6a1ada196b0afe1a174bee347fd21b7af831a95ef7d1265d2e3e7b"
  },
  "evidence": [
    {"id":"E1","kind":"git and digest","locator":"2a333975; aacf62eb; .thoth/changes/pi-subagent-process-isolation.md","claim":"Exact record-prefix digest matches. Only the record changed after aacf62eb.","basis":"observed","uncertainty":"None."},
    {"id":"E2","kind":"focused tests and code trace","locator":"process-host/framing.ts:85–126; runner/event-processing.ts:638–717; manager.ts:2136–2154; process-host/runner.ts:231–240","claim":"51 tests passed, with one POSIX-only skip on Windows. A stalled reader paused the real SDK producer and then received 12 results in order with matching hashes. The writer counts in-flight bytes toward its 32 MiB cap; pipe waits do not disable the parent deadline or hard stop.","basis":"observed","uncertainty":"The never-draining deadline was traced in code, not exercised end to end."},
    {"id":"E3","kind":"native smoke and legacy code trace","locator":"process-host/host.ts:266–281; historical client.ts at 6d5c02aa and d383e7c0","claim":"Packed and local hosts passed. Eight legacy Windows job launches received the restart fatal frame before exit or EOF. Both historical clients reject readiness on that frame, then select inline fallback.","basis":"observed","uncertainty":"Historical fallback traced in source; current fallback exercised in tests."},
    {"id":"E4","kind":"CI","locator":"GitHub Actions 47603253751 @ aacf62eb","claim":"All jobs succeeded, including native macOS, Linux and Windows subagent lanes, packed bundles, and ci-ok.","basis":"observed","uncertainty":"None."}
  ],
  "verification": [
    {"check":"F4 queue bounds, ordering and timeout path","method":"Focused Vitest and control-flow inspection","outcome":"pass","evidenceIds":["E2"],"reason":"The producer pauses at 4 MiB pending, overflow is explicit, and the parent deadline remains independent."},
    {"check":"F5 mixed-build fallback","method":"Native legacy launches, historical client inspection and packed smoke","outcome":"pass","evidenceIds":["E3"],"reason":"Legacy and mismatched launches are refused before ready; matching builds run out of process."},
    {"check":"F1–F3 regression checks","method":"Focused large-payload tests and frozen-implementation CI","outcome":"pass","evidenceIds":["E1","E2","E4"],"reason":"Large payload fidelity and native containment checks remain green."}
  ],
  "risks": [],
  "openQuestions": [],
  "nextAction": "Root → gate validation and archive."
}
```

After PASS, root pastes the Oracle's unchanged final-verification envelope here.

- S-1: PASS | focused tests + CI | process-host-responsiveness.test.ts (3 s sync child tool, parent drift <100 ms, distinct PID; inline baseline 3,210 ms); live built-dist smoke Codex 18.31 ms / Claude 10.20 ms; default isolation=process (5f3770d4)
- S-2: PASS | focused tests + CI | config + per-attempt runner tests; inline escape hatch (8c5f699b)
- S-3: PASS | focused tests + CI | process-host-parity.test.ts activity/usage/result/errors parity, live trust + MCP (3c6c3fd5); CI 47603253751 all lanes green
- S-4: PASS | focused tests + CI | process-host-control.test.ts steer/ask/notify/watchdog/cancel (7e91cc23); native macOS/Linux/Windows CI
- S-5: PASS | focused tests + CI | process-marker-sweep unit+integration, process-host-containment.test.ts native on Windows, Linux and macOS (CI packages-macos 47596279944, 47603253751); bounded POSIX close (4a8ad491)
- S-6: PASS | focused tests + CI | process-host-prewarm.test.ts; idle host never keeps Pi alive; cold 1,589 ms → warm 80 ms (3d1e872d)
- S-7: PASS | focused tests + CI | process-host-rendering.test.ts inline/process parity + generic fallback (49da0be6)
- S-8: PASS | focused tests + CI | process-host-fallback.test.ts spawn failure, readiness timeout, build mismatch and legacy parent → inline with visible diagnostic (d383e7c0, dc302538, aacf62eb)
- S-9: PASS | focused tests + CI | test/packed-process-host.mjs packed + local dist smoke with build identity; bundles jobs green on ubuntu/windows (98daec73)
- Source: .thoth/specs/pi-ecosystem/spec.md | sha256:d2b3c1342504c359bd5d2f0e77a8267bb6bdf6fe30a5cd3bf5be00cf6cf53ad6

**Archive**: READY
