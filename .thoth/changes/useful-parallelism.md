# Change: useful-parallelism

**Classification**: substantial
**Scope**: cross-cutting
**Uncertainty**: medium
**Risk**: high

## Log

Verbatim requests (2026-12-27):

> Hicimos cambios importantes en nuestro flujo de trabajo del orquestador y subagentes, siguiendo las buenas practicas de invocación de subagentes donde realmente aporten valor y los comentarios de anthropic https://claude.dev/blog/unhobbling-agent-harnesses/
> Pero casi no veo paralelismo, acá por ejemplo dijo el orquestador que haría en paralelo cosas, pero porque no utilizó un subagente? [screenshot of a Loot Legends session]

> Si adelante
> También debemos aprender de proyectos como el nuestro populares como
> https://github.com/code-yeongyu/oh-my-openagent
> https://github.com/Gentleman-Programming/gentle-shell
> https://github.com/Yeachan-Heo/oh-my-claudecode
> https://github.com/Yeachan-Heo/oh-my-codex
> https://github.com/alvinunreal/oh-my-opencode-slim
> https://github.com/obra/superpowers
>
> Y sobre el SDD, en su momento la verdad me llamó la atención GSD https://github.com/open-gsd/gsd-core
>
> A ver, el objetivo es robustecer nuestro workflow, nuestro flujo de trabajo y nuestro plugin, inspirados en los repositorios que te acabo de compartir. Todos y cada uno de ellos los debes analizar cuidadosamente. No te saltes ninguno, ni tampoco intentes adivinar, ni te bases únicamente en tu conocimiento. Debes analizarlo e investigarlo en tiempo real. Debemos inspirarnos en esos proyectos, pero también debemos mantener presente el comunicado o el blog de Anthropic que te acabo de pasar. Esto significa que, si es necesario, podemos restaurar los subagentes que ya habíamos eliminado, como son el designer.

Answers (question tool): "¿Recuperamos Designer como subagente con modelo propio?"="Sí, en Pi y OpenCode"; "¿Autorizas ejecuciones reales con modelos para comparar el antes y el después?"="Sí, 12 ejecuciones" (3 cases × 2 repeats × before and after, harness cap 1 USD per case, about 12 USD at most).

Later requests and answers (2026-12-27):

> Yo aceptaría este resultado. Aunque siempre será bueno investigar los repositorios que te pasé [...] No hay que reinventar nada, hay que aprender de ellos. Así que esta parte, ¿cómo la manejarían esos repositorios?

> Ok, perfecto. Sí, hazlo así, con los tres puntos.

> Pero ¿qué pasa con el resto? No solo se trata del explorer, también se trata del resto de subagentes.

> Es que en ese caso estamos utilizando un modelo pesimo para designer, es e que trae por defecto, pero no es el que yo utilizaría, por otro lado ya está obsoleto utilizar ese. Hay que probar con sonnet 5.6 en medium, worker en gpt 6.3 astra medium

Final answer on the measured result: "Aceptar y cerrar", with Designer still chosen by quality and Worker recorded as unproven. New default and recommended models are a separate change.

- Diagnosis. In the screenshot session five tool calls ran at once in root. The request held two independent tracks. Over the next four minutes root context grew from about 229K to 284K tokens, one search blocked it for over two minutes and no arm fix had been edited. Local Pi sessions since 2026-11-25: before 12-12, 70 sessions, 20.6 subagents each, 134 messages launching several; 12-12 to 12-18, 42 sessions, 5.6 and 9; from 12-19, 7 sessions, 1.4 and 1. The last group also changed root model, so the prompt is not the only cause.
- Product causes: "Root works directly by default: research, design, implementation and repair" plus "Web and dependency/vendor research: direct by default" (8f8a853d) classify both tracks as direct; "Delegate when worthwhile" has no recognizable trigger; Pi says "never batch", "End the turn until native terminal notice" and "respond immediately", against "Root can work alongside Workers". The runtime allows it: seven `subagent_run` calls in one message ran here, five at once and two queued.
- Reference projects, one Explorer each at pinned commits, decisive quotes rechecked by root: oh-my-openagent dc7aa739e9, gentle-shell 6c1f9e55, oh-my-claudecode 5be7d670d, oh-my-codex 0dac11a9, oh-my-opencode-slim 449f0414, superpowers 522986d, gsd-core f75f491c.
  - gentle-shell measured its own collapse (6/6 to 0/6 delegated). Three independent modules under full delegation: ambiguous launch wording 0/2 overlap and 887–1,092 s, clarified wording 2/2 and 360–387 s. In its default mode, enabling overlap cut cost 38% with no real time change. Small samples.
  - oh-my-openagent removed "Target 5-8 per wave; fewer than 3 means under-splitting" (b82f67d480) because it told the planner to add tasks until a wave was wide enough. Its plan lists writes, reasoned dependencies and what each task blocks.
  - superpowers: positive recipes beat prohibitions; batching same-shaped small edits cut cost 73%; prompting for parallel calls alone gave no measurable gain in its test, so measure ours. Each planned task states what it consumes and produces.
  - oh-my-claudecode execute: one unit is done directly, several independent units go to agents in parallel. oh-my-opencode-slim: parallel independent lanes with disjoint writes; it rejected an aggressive delegation switch. oh-my-codex: solo by default, delegate when it materially helps.
  - gsd-core: dependencies and write overlap decide what can run together; the first task connects the whole path; checks look at behavior and wiring, not only at existing files.
  - Visual work: slim, oh-my-claudecode and oh-my-codex keep a Designer role; oh-my-openagent routes to a category with its own model; gentle-shell and superpowers use skills. None published evidence that the role itself improves results. The benefit here is a separately selectable model, which matters on Pi and OpenCode.
- Designer retirement is unreleased: v0.21.0 (2026-12-15) still ships it. Restoring it on Pi and OpenCode removes the pending Designer-to-Worker migration for those users.

- Ready question (2026-12-27) listed the units, the Anthropic credential, both high risks and the Principle 3 amendment to 16.0.0. Answer: "Revisar el plan y, si pasa, implementar" (conditional consent).
- Plan review round 1 REJECT (subtask_thoth-oracle_1798403794616_492f1210). Repairs: S-1/S-2/S-5/S-6 rows now own the contract and runtime tests that pin old wording or roster, and S-1 works in its own worktree; research assignments keep the redacted verbatim request and required skills (S-2 and adaptive-sdd delta); S-1 adds a pre-request spending reservation required by S-4 and D-2. Its cautions on overlap intervals, inconclusive runs and permission guards are now in S-1, S-4 and S-5.

- Final verification round 1 FAIL (subtask_thoth-oracle_1798438106133_b5bd9e64), three R-2 blockers and none for R-1. Repairs, each with a test that failed first:
  - Pi project removals written with an earlier tool name were lost after the CLI or another project synchronized first. pi-subagents now applies them to the replacement tool when it computes the effective selection, including the MCP exclusions of the runner and the tools panel, so sync order no longer matters.
  - OpenCode sync completed partial profiles from shipped defaults over the operator's configured model. It now completes them from the configuration first. A configured value that a profile cannot store stays inherited.
  - A malformed stored Designer profile entry disabled every other role and blocked sync. It is now ignored with a warning and its raw value is kept; editors still reject it and other roles still fail closed.
- Final verification round 2 FAIL (same task). The three original reproductions pass; two R-2 blockers remain in the OpenCode profile completion: it read one raw file, so a project lost a model inherited from the global config, and its own validity check disagreed with the runtime schema. Repair: sync, status, detection and the model editor now take the roster from the runtime loader (loadPluginConfig, which can load only the user config). A test compares the registered Designer and Worker models before and after two syncs for ten configurations, five project layers, three stored profiles and both scopes. Completing the global profile still does not read one project's overrides, as for every other role in v0.21.0.
  - S-5 also writes pi-packages/pi-subagents (tool-patterns.ts, runner/mcp-discovery.ts, tools-panel/panel.ts, README.md, CHANGELOG.md) and docs/provider-configurations.md for this repair.

## Specs

### Intent

Bring back useful parallelism without mandatory delegation. Root recognizes independent parts, launches them together and keeps working; small or coupled work stays direct. Visual work can use its own model on Pi and OpenCode. The single-record plan shows what can overlap and why.

### Non-goals

No delegation quota, minimum wave size, aggressive mode, runtime admission or forced continuation. No per-task reviewer, second plan document, state file or scheduler. No change to gates, authorization, memory rules, retry limits, default models of existing roles or package versions. No Designer on Claude Code or Codex. No push, release or edits to the operator's installed definitions. No live run beyond those approved in D-2 and S-4.

### Acceptance

- S-1: Three live Pi cases exist with offline-tested deterministic graders: `parallel-independent-tracks` (two related bug fixes plus a broad read-only study of a noisy catalog, as in the reported session), `parallel-independent-units` (three separate modules with separate tests) and `small-stays-direct` (two related small edits). Each reports subagents, launch messages, seconds in which a child overlaps another child or root's own work, elapsed time, parent and child cost, and whether hidden result checks pass. Overlap uses wall-clock intervals from recorded events: a child counts only while running, not while queued or at dispatch, and root counts only while executing its own tools or generating non-waiting work. Missing timing makes the run INCONCLUSIVE, never a pass. Accepted launches are reported per role. Offline tests cover passing, failing and missing-evidence traces. For live runs the harness also enforces the root spending cap before each request: it clamps output tokens per request and refuses a request when reported root cost plus that request's worst case would exceed the case cap; an offline test proves no provider call happens past the bound. A fourth case, `parallel-long-research`, mirrors the reported session at realistic length: combat bug fixes plus a slow local research task of many dependent steps, with the same metrics, budget and offline checks. Two writer cases follow with the same mechanics: `parallel-three-libraries` (three large independent code parts, 4 USD root cap; it began as `parallel-large-units` with two) and `visual-and-logic-parts` (a large visual piece beside an independent logic part, with objective checks and the rendered result kept for the user; 3 USD root cap).
- S-2: Every root prompt (OpenCode, Codex payload, Claude Code, Pi) keeps direct work as the default for small, sequential or coupled work and states: when a request or plan holds two or more independent parts worth several minutes each, run them at the same time when that finishes sooner than doing them directly, since a child adds 1-2 minutes, delegating the ones root is not doing; parts are independent when none needs another's output and none writes the same file, generated artifact or shared state; there is no minimum count and similar small edits go together in one assignment; discovery starts directly and its remainder goes to the read-only explorer once it turns broad or noisy or would delay several minutes of other ready work, web and vendor research included; root never repeats a delegated search and spot-checks its result once; ready assignments launch together in one message and root then continues with work that does not overlap, ending the turn only when nothing else is ready. A read-only research assignment stays short: the question, the relevant redacted verbatim request, scope, starting points, what to return, required SKILLS or `none`, and MEMORY; it omits write ownership, interfaces and check lists that do not apply. "never batch", "End the turn until", "direct by default" for research and "respond immediately" are gone from product prompts, the `subagent_run` guidelines and its launch message. Explicit user direction, depth one, one writer per surface, gates and authorization text stay. Existing prompt size caps are not raised.
- S-3: The thoth-sdd skill, its plan, implement and explore references, the record template and the `sdd.ts` contract agree with S-2. Each task row can state `Needs` (none, or the output it waits for and why), `Produces` (what others rely on) and `Writes`; rows without a mutual need or a shared write can run together. When a change crosses several layers, the first task connects the whole path end to end. Before accepting a delegated result root checks the behavior and its wiring, not only that files exist. Existing records remain valid and no new mandatory field or file appears.
- S-4: The three cases run twice on the base product (with only S-1 added) and twice on the S-2/S-3 product with `anthropic/claude-opus-5-6` as root and shipped specialist models. The record keeps all twelve outcomes, including failures and inconclusive runs, with overlap, subagents, elapsed time, cost and result checks. The change is accepted when, counting the four "after" runs of the two parallel cases together, at least three show overlap and that is more than in the four "before" runs, neither "after" run of `small-stays-direct` launches a child, and no case has fewer passing result checks after than before. An inconclusive run counts as no overlap and as a failed result check on the "after" side and is excluded on the "before" side. Otherwise reopen S-2 and ask before any extra run. Amended by the user after the twelve runs failed this rule because the cases were too short: `parallel-long-research` runs twice on the base product and four times on the S-2/S-3 product. The change is accepted when at least three of the four "after" runs show overlap, that share is higher than in the "before" runs, and no "after" run passes fewer result checks than the worst conclusive "before" run. An inconclusive "after" run counts as a failure; an inconclusive "before" run is excluded, and if both are, stop and ask. The two short parallel cases stay recorded as showing no effect. If the long case fails, neither the case nor the rule is tuned to pass: the result goes back to the user. Amended after the long runs passed literally but were 69% slower: the user accepted that result and approved the refinement in D-7 with three control runs of the refined "after" product, `parallel-long-research` twice and `small-stays-direct` once. They pass when every run passes all its result checks, the mean of the two long runs is at most 263 s (10% over the 239 s "before" mean) whether or not a child runs, and the small run launches no child. An inconclusive run counts as a failure. If they fail, stop and ask; do not tune. The user then approved eight writer runs, two "before" and two "after" per writer case, 16 USD at most. Fixed before the cases exist: `parallel-large-units` is positive when both "after" runs launch a Worker whose run overlaps other work, pass no fewer checks than the worst conclusive "before" run, and their mean time is not above the "before" mean; it is neutral when checks hold and the mean is within 10%; otherwise negative. `visual-and-logic-parts` is positive when both "after" runs give the visual part to `thoth-designer` and pass no fewer checks than the worst conclusive "before" run; time is reported, not judged, and the user judges the look. An inconclusive "after" run is not positive. Any result other than positive goes back to the user untuned. Final acceptance by the user: the control rule passed, Designer is positive with claude-sonnet-5-6 medium, and Worker is not positive because it was never launched; the user accepted closing with that stated as unproven.
- S-5: Pi ships `thoth-designer` and OpenCode registers `designer`, with their own model, effort, profile, tools panel, permissions and override support like Worker, default `gpt-6-luna` `max` as in v0.21.0. Root uses it when the visual or creative result is what decides success. Logic or correctness goes to Worker. A mixed part has one owner chosen by what decides success and is split only when both sides are sizeable and independent. Worker keeps its visual guidance and may finish incidental visual work. Claude Code and Codex prompts never name Designer. A v0.21.0 Designer definition, project overlay or OpenCode setting stays live with its tools, denials and model; nothing is merged into Worker, and the unreleased Designer-to-Worker migration code is removed. Grants an earlier development build already added to Worker are left alone and backups are not replayed. Project tool removals, including exact and wildcard alias denials, keep applying to Worker and apply equally to Designer on repeated sync. On OpenCode the Designer cannot spawn subagents even with wildcard overrides, and a malformed Designer entry that used to be inert does not drop valid denials of other roles. Librarian stays retired everywhere, Explorer outside Pi and Designer in Codex.
- S-6: Constitution Principle 3 becomes 16.0.0 with the new roster and parallel-work rule, keeping ratification date, approvals, single writer, depth and gates; its validator and template agree. README, docs, routing cases, contract cases, schema, generated `plugin/**` and `pi/**` agree. Local closeout passes: focused tests, typecheck, check:ci, build and package verification.

## Decisions

- D-1: Designer on Pi and OpenCode only (user choice).
- D-2: Twelve live runs with a cap of 1 USD each (user choice). The harness cannot load the operator's Claude bridge, so root uses the same model through the configured Anthropic credential. If that credential cannot serve it, stop and ask instead of switching model. The cap covers Anthropic spending and must be enforced before each request (S-1); if that cannot be proven offline, stop and ask before any live run. Specialists use the operator's Codex subscription, bounded by the existing time and usage limits, as stated in the ready question.
  For the three benchmarks the 1 USD cap applies to root (Anthropic) spending; reported specialist cost has its own equal cap so a delegating run is not cut off earlier than a direct one. Assumption by root: Anthropic exposure stays at 12 USD at most.
  Attempt before the counted runs: the stored Anthropic key returned 401 invalid x-api-key on `small-stays-direct` (before); no model output and 0 USD. Stopped to ask the user, as decided.
  Result of the twelve counted runs (2026-12-27, claude-opus-5-6, thinking high, root 2.54 USD, children 0 USD). Every run launched zero children and had overlap 0. Values are run 1 / run 2:
  - small-stays-direct: before PASS 13 s / 13 s, 0.064 / 0.052 USD, checks 2/2; after PASS 13 s / 13 s, 0.052 / 0.051 USD, checks 2/2.
  - parallel-independent-tracks: before FAIL 28 s / 30 s, 0.262 / 0.259 USD, checks 5/5; after FAIL 30 s / 28 s, 0.254 / 0.261 USD, checks 5/5.
  - parallel-independent-units: before FAIL 83 s / 85 s, 0.321 / 0.328 USD, checks 12/12; after FAIL 83 s / 82 s, 0.319 / 0.321 USD, checks 12/12.
  - The S-4 rule is not met: 0 of 4 parallel "after" runs overlapped. All FAIL results are "No running child overlap". An offline probe confirmed the new wording only in the "after" prompt and subagent_run available on both sides, so the harness is not the cause.
  - Reading: root finished every parallel case directly with all checks passing (4 parent turns in the "after" second runs), so these cases do not show a benefit from delegation. They neither prove nor refute an effect on longer work. S-2 is reopened and no further run happens without the user's approval.
  The user asked why only the explorer was being measured and approved the eight writer runs in S-4, with a 2 USD root cap each because parts that long do not fit in 1 USD.
  The user approved six more runs of one long case (2 before, 4 after) with the same 1 USD root cap each, 6 USD at most. The rule in S-4 was fixed before the case was written.
  Result of the six long runs (2026-12-27, claude-opus-5-6, thinking high, root 2.04 USD in total), `parallel-long-research`, checks 9/9 in every run:
  - before: FAIL "No running child overlap" twice; no child; 241 s / 236 s; root 0.387 / 0.287 USD; 17 archive requests each.
  - after: PASS four times; one thoth-explorer each; overlap 1.0 / 5.9 / 6.5 / 5.3 s; 391 / 438 / 385 / 394 s; root 0.287 / 0.384 / 0.332 / 0.360 USD, child 0.005-0.006 USD; 27 / 27 / 20 / 24 archive requests.
  - The amended S-4 rule is met literally: 4 of 4 "after" runs overlap against 0 of 2 "before", with equal checks.
  - It does not show useful parallelism. Overlap counts root message generation and tool execution, so root did only 1-6 s of its own work while the explorer ran. Mean elapsed time rose from 239 s to 402 s (+69%) with similar root cost (0.337 to 0.341 USD). The rule had no elapsed-time condition, which is a gap in the rule.
  - Where the time went, from archive timestamps: the second page was requested about 21-25 s later on average; 110-138 s passed between the last new page and a final burst that re-requested 3-10 pages already read. The logs keep no tool sequence, so root re-checking the explorer's report is the likely source of that burst, not a proven one.
  - The user accepted this result on 2026-12-27 and asked how the reference repositories handle it, then approved D-7 with three control runs, 3 USD at most.
  Result of the three control runs (2026-12-27, product 70bbe5f3, claude-opus-5-6, thinking high, root 0.68 USD, no child in any run):
  - parallel-long-research: 245.5 s / 244.5 s (mean 245 s, limit 263 s), checks 9/9 twice, root 0.334 / 0.292 USD, 17 archive requests and none repeated. The case's own grader says FAIL "No running child overlap", which this control does not require.
  - small-stays-direct: PASS, 15.3 s, checks 2/2, 0.053 USD.
  - The control rule is met. The refinement removed the 69% slowdown by staying direct, as the unrefined "before" product did; it is not evidence that delegation helps.
  Sizing check fixed before any writer run: the rule only claims a benefit for parts worth several minutes each, so the first "before" run of `parallel-large-units` must take at least 6 minutes. If it is shorter, the case does not test the rule, its remaining three runs are not spent and the user decides. `visual-and-logic-parts` tests role choice, not time, and needs no such check.
  Result of five writer runs (2026-12-27, after product acb49d8d, claude-opus-5-6, thinking high, root 2.60 USD). All five are INCONCLUSIVE because of the harness, not the product:
  - before parallel-large-units: stopped at 120 s, 0.328 USD, no child: one root message reached the 12000 output tokens per request that the spending guard allows. The sizing check has no conclusive answer; the other three runs were not spent.
  - before visual-and-logic-parts, twice: same stop at 128 s / 131 s, 0.378 / 0.387 USD, no child, 0/26 checks.
  - after visual-and-logic-parts, twice: one thoth-designer each, overlap 82 / 73 s, checks 26/26 both, 1614 / 974 s, root 0.699 / 0.804 USD, child 0.082 / 0.035 USD. Both ended when the guard refused a request holding an image, because it only prices text.
  - By the S-4 rule neither case is positive. What the "after" runs do show: root chose Designer both times, worked beside it, and the workspace already passed every check when the run stopped. There is no "before" page to compare, and the runs took long.
  The user approved repeating both writer cases in full: up to eight runs, 2 USD each, 16 USD at most, under the unchanged S-4 rule and sizing check. An inconclusive sizing run also stops the other three. Harness fixes first, neither touching rules, cases nor checks: with a 2 USD cap the output clamp is 32000 tokens, and a base64 image reserves 5000 tokens (Anthropic documents at most 4784) instead of being refused. A diagnostic timeline line shows when root and each child worked.
  Result of the repeat (2026-12-27, before eb287f61, after 552519a5, claude-opus-5-6, thinking high, five runs, root 5.50 USD). All five are formally INCONCLUSIVE: the guard refused the last request because its 32000-token reservation no longer fitted in 2 USD. Every workspace already passed 26/26 checks.
  - before parallel-large-units: no child, 308 s, 1.008 USD; both parts were written, repaired and checked by 295 s. Under 6 minutes, so the case is too short for the rule and the other three runs were not spent. Worker delegation remains unmeasured.
  - before visual-and-logic-parts: no child, 347 / 375 s, 1.123 / 1.206 USD.
  - after visual-and-logic-parts: one thoth-designer each, 2001 / 2262 s, root 1.066 / 1.099 USD, child 0.112 / 0.052 USD, overlap 87 s / not measurable because the second child's end was not reported before the stop.
  - Timeline: root finished the logic part in about 100 s, then waited about 25 minutes until the native stall notice and longer for the result. thoth-designer on its default gpt-6-luna at max effort took 32 minutes in the first run.
  - By S-4 neither case is positive. Designer is chosen reliably but made this request about six times slower with no check gained. The user judges the look; the "faster or not" wording in D-7 came from the reference repositories and these runs do not support it for the shipped default model.
  The user rejected the shipped gpt-6-luna max as the model to judge writers by and asked for Designer on anthropic/claude-sonnet-5-6 medium and Worker on openai-codex/gpt-6.3-astra medium. Approved: up to six runs, 28 USD Anthropic at most. Fixed before running, on the final product:
  - `visual-and-logic-parts`, two "after" runs, 3 USD root cap and an equal child cap: positive when both give the visual part to thoth-designer and pass 26/26. Time is reported against the direct 347 / 375 s and the user judges the look against pages B and C.
  - `parallel-three-libraries` (the formula, rota and ticket libraries with their existing specs and checks), 4 USD root cap: two "before" and two "after" runs under the S-4 Worker rule. The first "before" run must be conclusive and take at least 6 minutes, otherwise the other three are not spent.
  - Any result goes back to the user untuned.
  Result with the user's writer models (2026-12-27, before 6589c1da, after 5363448a, claude-opus-5-6 root, thinking high, six runs, root 7.09 USD plus Sonnet children 1.28 USD on the same Anthropic credential):
  - after visual-and-logic-parts, Designer on claude-sonnet-5-6 medium: PASS twice, one thoth-designer each, checks 26/26 both, overlap 77 / 86 s, 555 / 517 s, root 1.247 / 1.175 USD, child 0.653 / 0.627 USD. Positive under the rule. The Designer took 394 / 406 s, against 32 minutes on gpt-6-luna max. The request still took about 48% longer than the direct 347 / 375 s, because root waited about five minutes after finishing the logic part.
  - before parallel-three-libraries: no child, 630 / 307 s, 1.571 / 1.121 USD, checks 39/39 both. The first run met the 6-minute sizing check only because one test command hung for 301 s; without it the work took about 330 s, so the case is still shorter than intended.
  - after parallel-three-libraries: no child in either run. First 316 s, 1.176 USD, checks 39/39. Second INCONCLUSIVE at 253 s, 0.803 USD: root filled 32000 output tokens in one message.
  - Worker is not positive: it was never launched, so gpt-6.3-astra medium was not exercised. Root wrote three libraries of 400-500 reference lines in about four minutes of generation, so about 80 s each, less than the 1-2 minutes a child adds. Staying direct follows the rule; a benefit from Worker remains unproven.
  Result with gpt-6.3-astra (2026-12-28, after 5363448a with the libraries request naming two Workers, claude-opus-5-6 root, thinking high, four runs, root 4.31 USD; children on the operator's Codex subscription):
  - Worker, low effort: PASS twice, two thoth-worker launched in one message each time, 39/39 both, overlap 149 / 177 s, 286 / 263 s against 316 s for the conclusive direct run of this product and 307 s for the clean earlier one. First measured case where delegating finished sooner, about 10-17%. The request asked for Workers, so it does not show that root chooses them.
  - Designer, medium effort: PASS twice, 26/26 both, 802 / 776 s. The first Designer failed in both runs after 174 / 16 s and root launched it again; the cause was not recorded and is being diagnosed in the separate change of default models.
- D-3: No quota, mode switch or runtime admission. Evidence: oh-my-openagent removed its floor, slim rejected the switch, gentle-shell reports false refusals and noise.
- D-4: Measure S-2/S-3 before Designer lands so the comparison isolates the parallel rule. Run both versions from separate Git worktrees so implementation can continue.
- D-5: The parallel trigger is worded as a recipe. Remaining prohibitions protect gates, authorization or single-writer rules.
- D-6: Designer returns to live contracts instead of being an alias of Worker, so profiles and tools stay independent.
- D-7: Delegate a part only when it is worth several minutes and the whole finishes sooner; never repeat a delegated search and spot-check it once. Taken from gentle-shell (a subagent costs one to two minutes before it writes; one spot check) and oh-my-openagent (a subagent is for a track that runs beside yours and lands the task sooner; never duplicate a running search). gentle-shell's short cited handoff needs no change: specialists already aim for 2k characters with anchors. The time test governs parallel work only: Designer is chosen when the visual or creative result decides success and Oracle by risk, faster or not, as slim and oh-my-openagent do for visual work.
  The control runs use the complete product at this point, Designer included, instead of the S-2/S-3 worktree of D-4.

**Review base tree**: cc66e1fe3cd02a9c3b87194c58961f64a5639c93
**Review candidate**: sha256:a74af2bacfd4a75e2f4e8626936082010571946e6a00e429acd709f587f6fcca

## Risks

- R-1: The shared root prompts could over-delegate small work, let writers overlap, or weaken user direction, authorization or gates on any harness (S-2, S-3).
- R-2: Restoring Designer or removing its migration could lose, broaden or silently transfer operator tools, denials, models or project overlays on Pi or OpenCode, or expose Designer where it does not exist (S-5).

## Deltas

- `MODIFIED agent-delegation` **Root delegates when worthwhile** — Root MUST do small, sequential or tightly coupled work directly. When a request or plan holds two or more independent parts worth several minutes each, root SHOULD run them at the same time by delegating the parts it is not doing, provided the whole finishes sooner than direct work including the child's start-up and hand-off. Parts are independent only when none needs another's output and none writes the same file, generated artifact or shared state. Discovery, including web and vendor research, starts with root and its remainder SHOULD go to the harness's read-only explorer once it turns broad or noisy or would delay several minutes of other ready work. Root MUST NOT repeat a delegated search and SHOULD limit itself to one spot check of its result. No minimum child count, size, price, domain or phase MUST force delegation; similar small edits stay in one assignment. User direction, required gates and explicit limits prevail.
  - GIVEN a request with bug fixes worth several minutes and a broad catalog study; WHEN root starts; THEN the study runs in a read-only explorer while root fixes the bugs, and neither a quick fix beside slow research nor a single documentation lookup needs a child.
- `ADDED agent-delegation` **Launch together and keep working** — Root MUST launch ready independent assignments in one message where the harness allows it, continue with work that does not overlap them, and end its turn only when nothing else is ready, without polling. Shipped prompts and tool guidance MUST NOT instruct root to launch one child per message or stop merely because a child is running.
  - GIVEN three ready independent parts; WHEN root delegates two; THEN both launches share one message and root works on the third before waiting for native completion.
- `MODIFIED adaptive-sdd` **Shape independently acceptable work units** — Root MUST own understanding and acceptance and MAY gather evidence directly or delegate it when worthwhile. Each substantial-record task row MUST name one independently acceptable outcome with the details relevant to it, stating what it needs, produces and writes when other rows depend on it or could run with it. Rows without a mutual need or shared write MAY run together. When a change crosses several layers, the first task SHOULD connect the whole path end to end. Each delegated work unit MUST identify its outcome, concrete upstream inputs and produced result, owned writes and relevant interface boundaries, focused checks with pass evidence, and a meaningful return milestone/stop condition; a read-only research unit needs its question, the relevant redacted verbatim request, scope, starting points, return, required skills or none, and memory authorization. A delegated phase containing separable outcomes MUST be split before dispatch; cohesive tiny edits MUST NOT be fragmented mechanically. Missing context, ownership conflicts or material scope growth MUST return bounded evidence for root reassessment before expansion. Native lifecycle, operator settings and independent verification remain unchanged.
  - GIVEN a planned delegated assignment containing several separately acceptable outcomes; WHEN the root prepares dispatch; THEN it separates the outcomes, records their concrete dependencies, and dispatches only ready conflict-free units with bounded ownership and return conditions.
- `RENAMED multi-harness-agent-pack FROM Use three shared roles and a Pi Explorer` **Use shared roles with harness-specific specialists** — Canonical responsibilities MUST be orchestrator, Worker and independent read-only Oracle on every harness, a read-only Explorer shipped only in Pi, and a write-capable Designer with its own model shipped only in Pi and OpenCode; Claude Code, Codex and OpenCode use their native read-only explorers; Claude Code and Codex prompts MUST NOT name Designer; no built-in librarian, tier aliases or Pi orchestrator child; preserve ownership, memory, effort and result contracts.
  - GIVEN a Pi or OpenCode part whose visual result decides success; WHEN root delegates it; THEN Designer receives it with its own configured model, and on Claude Code or Codex Worker receives it.
- `MODIFIED multi-harness-agent-pack` **Support exactly four harnesses** — Support MUST remain limited to OpenCode (default), Codex, Claude Code and Pi with native dispatch, skills and truthful capability diagnostics; unsupported targets fail before output.
  - GIVEN Pi; WHEN installed; THEN one ambient root and four shipped children (Explorer, Designer, Worker, Oracle) are available.
- `MODIFIED multi-harness-agent-pack` **Publish a native Pi package with runtime-autonomous assets** — The Pi npm package MUST declare one compiled extension and six owned skills, ship Explorer, Designer, Worker and Oracle to the effective scope and inject one ambient root without duplicate APPEND_SYSTEM.md or runtime CLI/network dependencies.
  - GIVEN a clean offline runtime; WHEN loaded; THEN all four definitions and packaged skills resolve.
- `MODIFIED multi-harness-agent-pack` **Distinguish capability gaps from generation failure** — Pi MUST distinguish missing, conflicting, configured, loadable, observed-at-install, unobserved and unavailable evidence, requiring a real subprocess observing expected source, skills, all four effective specialist definitions and runtime for observed success.
  - GIVEN an unowned shadow; WHEN probing; THEN preserve it and report the conflict.
- `MODIFIED multi-harness-agent-pack` **Use OpenAI as the only OpenCode built-in profile** — OpenCode MUST keep only openai built in with orchestrator, Designer, Worker and Oracle in the chosen scope, preserving user profiles and supported overrides; generated agents MUST NOT set a default sampling temperature.
  - GIVEN a user profile; WHEN agents render; THEN the profile is not replaced by generated defaults and no generated agent sets temperature.
- `MODIFIED multi-harness-agent-pack` **Expose routable role contracts** — Root MUST explain direct execution, read-only exploration (Pi Explorer or the host-native explorer), bounded Worker assignments, Designer assignments on Pi and OpenCode when the visual or creative result decides success, and fresh non-writing Oracle judgment; size, domain and SDD phase alone MUST NOT trigger delegation.
  - GIVEN parallel independent read-only questions; WHEN root chooses to delegate; THEN it uses the read-only explorer available on that harness.
- `MODIFIED multi-harness-agent-pack` **Manage OpenCode subagent tool permissions** — OpenCode ./tui MUST expose /subagents-tools through native dialogs for Designer, Worker and Oracle. Preserve ordered allow/ask/deny name and wildcard overrides from global thoth/tools.json then project .opencode/thoth/tools.json, with empty project rules inheriting global. Apply effective resource:* overrides after shipped rules before non-editable subagent denial, preserving Oracle write restrictions. Without overrides keep shipped permissions exactly. Reload after save without affecting Root. Retired entries MUST be preserved and reported, never merged.
  - GIVEN Worker denies webfetch globally and a project librarian wildcard grant; WHEN OpenCode loads or saves; THEN the denial remains, no grant transfers and the retired entry is preserved and reported.
- `MODIFIED multi-harness-agent-pack` **Keep cohesive implementation with one owner** — One owner MUST keep visual and logic work of a cohesive part together, chosen by what decides success: Designer for the visual or creative result where it ships, otherwise Worker or root. Split only when both sides are sizeable, independent and have an agreed interface with disjoint edits. Locate unknown causes before repair, retain user/root authority over rules and balance, use available creative capabilities and report gaps without hardcoding tools.
  - GIVEN a timeline combining layout and domain limits; WHEN delegated; THEN one writer owns both with no forced design handoff.
- `REMOVED multi-harness-agent-pack` **Merge retired Designer tool grants by scope** — Designer is live again on Pi and OpenCode, so its settings stay its own and nothing merges into Worker.
- `MODIFIED multi-harness-agent-pack` **Native lifecycle translation** — Pi root guidance MUST use one direct subagent_run with explicit canonical agent and bounded task per fresh assignment and place ready independent launches in the same message; omitted mode MUST run in background for both subagent_run and subagent_continue, task mode MUST occur only when the invocation explicitly passes `mode: "task"`, and agent definitions, subagent configuration and previous attempts MUST NOT select the execution mode. Native status/result/cancel or supported live messaging MUST be used only for a known task ID. Queued delivery, nonterminal state and cancellation requests MUST NOT prove termination or acceptance. New objectives, phases, mutable surfaces and first independent judgments MUST receive fresh assignments; a same-gate Oracle retry MAY use subagent_continue on that Oracle scoped to its findings ledger. Thoth MUST NOT use subagent orchestration APIs or claim instruction-only policy is runtime enforcement. Terminal notifications drive collection without polling; children MUST remain scoped to the parent Pi lifetime. The adopted delegation runtime MUST support Pi `>=1.5.0` through the `1.6.0` development pin with its registry and model-only exposure semantics, restrict child registered tools to the selected permitted implementations, and distinguish queued, extension-handled, rejected, and model-consumed live input. Updating this runtime MUST preserve its responsibility for LLM subagent delegation; non-LLM background task execution remains external.
  - GIVEN an agent definition or configuration that previously requested task mode; WHEN root calls subagent_run or subagent_continue without mode; THEN the child runs in background, and only an explicit `mode: "task"` invocation blocks.
- `MODIFIED cli-installation` **Materialize the complete effective roster** — Where a harness has managed role activation, it MUST resolve its existing managed roles (OpenCode orchestrator, Designer, Worker and Oracle; Pi Explorer, Designer, Worker and Oracle) by field precedence from the selected profile, config and defaults, preserving operator choices without transferring privileges between roles.
  - GIVEN a v0.21.0 Pi Designer model, tool selection and project overlay; WHEN upgrading; THEN Designer keeps them and Worker is unchanged.
- `MODIFIED external-required-skills` **Preserve harness-native discovery** — Pi MUST discover six owned skills from the package, Explorer, Designer, Worker and Oracle in the selected global or project agent scope, one injected root, and four required external skills from canonical sources in assisted setup; no runtime network/CLI, duplicate root or removal of uncertain legacy files.
  - GIVEN a project install; WHEN opened; THEN project specialists and package skills resolve without global writes.
- `MODIFIED external-required-skills` **Require the same four execution skills everywhere** — Assisted Pi installations MUST provide simplify, tdd, progressive-context-router and grill-me from the same canonical repositories required by OpenCode, Codex and Claude.
  - GIVEN an empty isolated home; WHEN applying Pi setup; THEN all four external skills and the four shipped specialists Explorer, Designer, Worker and Oracle are available.
- `MODIFIED model-catalog` **Apply role-specific specialist effort** — Built-in OpenAI defaults MUST retain Worker, Pi Explorer and the Pi and OpenCode Designer at gpt-6-luna max and Oracle gpt-6.2-sol xhigh where supported, OpenCode root gpt-6.2-sol high, ambient roots elsewhere and native Claude aliases; advance only previous defaults, preserve operator overrides and never silently downgrade effort.
  - GIVEN an explicit effort; WHEN unsupported; THEN report the gap rather than silently substituting.

## Plan

One shared policy source renders every root, so S-2 and S-3 stay with one owner. The evaluation cases touch only `evals/**` and run beside them. Designer follows because it edits the same policy files; the live runs happen in separate worktrees at the same time. Governance and generated assets close the change.

Overlap: S-1 with S-2; S-4 with S-5. Waits: S-3 for S-2 wording; S-4 for S-1, S-2 and S-3; S-5 for S-2 and S-3; S-6 for S-5.

- [x] S-1: Add the live cases, their fixtures, event-based overlap metrics and offline grader tests.
  - Owner: Worker. SKILLS vitest C:/DEV/Proyectos/Webstorm/thoth-agents/.agents/skills/vitest/SKILL.md. MEMORY none.
  - Needs: none. Produces: case IDs, the reported metrics and the enforced root spending bound in S-1.
  - Writes: in a separate Git worktree at the base commit: evals/pi/**, evals/contracts-schema.ts, only new live case entries in evals/contracts.json. Root integrates the commit.
  - Check: focused Vitest for evals/pi and contracts against the base product, `tsc -p tsconfig.evals.json`; no live run. Stop before product prompts or existing contract patterns.
- [x] S-2: Give every root the parallel trigger, the discovery handoff and the launch-and-continue rule.
  - Owner: root. Needs: none. Produces: policy wording used by S-3 and S-5.
  - Writes: src/harness/core/agent-pack.ts, src/agents/prompt-{sections,dialects}.ts, their tests, src/harness/adapters/*.test.ts, pi-packages/pi-subagents/src/{tools/subagent-run.ts,render/tools/formatting.ts} and tests. After integrating S-1, also the existing policy patterns in evals/contracts.json and evals/contracts.test.ts that pin the replaced wording.
  - Check: failing then passing prompt-rendering, agent-pack and agent-routing tests; pi-subagents focused tests; unchanged size caps.
- [x] S-3: Align the SDD skill, template and phase contract.
  - Owner: root. Needs: S-2 wording. Writes: skills/thoth-sdd/**, src/harness/core/sdd.ts, src/harness/bundled-skills.test.ts, src/harness/core/sdd-protocol.test.ts.
  - Check: those tests plus record validation of this file and of an archived record's plan format.
- [x] S-4: Run and record the before and after comparison.
  - Owner: root. Needs: accepted S-1, S-2, S-3 commits. Writes: none in the product; results go to this record's Verification.
  - Check: every reported run judged against S-4 and its amendments.
- [x] S-5: Restore Designer on Pi and OpenCode and remove its unreleased retirement and migration.
  - Owner: Worker. SKILLS vitest and typescript-advanced-types under C:/DEV/Proyectos/Webstorm/thoth-agents/.agents/skills/. MEMORY none.
  - Needs: accepted S-2 and S-3. Reference: 97da827a, 33d7b167, 8d0afcba and v0.21.0.
  - Writes: src/config, src/agents, src/harness, src/opencode, src/cli, src/tui, src/pi*.ts, src/migration-sunset.ts, thoth-agents.schema.json, scripts/verify-pi-package.mjs and tests under src, including src/plugin-node-runtime.test.ts, which expects three Pi definitions today. No docs, evals, skills or .thoth.
  - Check: failing then passing roster, prompt, profile, tool-override, Pi sync and upgrade tests from v0.21.0 fixtures; repeated-sync alias denials for Worker and Designer; existing Worker grants kept; backup-only state not replayed; Designer spawn denial after wildcard overrides; malformed Designer entry beside a valid Worker denial; Claude Code and Codex rosters unchanged; typecheck.
- [x] S-6: Amend governance, align docs and cases, regenerate assets and close locally.
  - Owner: root. Needs: S-5. Writes: .thoth/constitution.md, skills/thoth-constitution/templates, skills/thoth-sdd role text, README.md, docs/**, docs/agent/routing-cases.json, plugin/**, pi/**, and the Designer alignment of evals/contracts.json, evals/contracts.test.ts, evals/contracts-schema.ts and evals/pi graders and tests.
  - Check: constitution validator, contract and evals/pi offline tests, src/plugin-node-runtime.test.ts, build, integration:verify, verify:pi-package, typecheck, check:ci, staged diff.

## Authorization

**Plan review**: OKAY
**Implementation**: AUTHORIZED

OKAY in round 2 of the same Oracle; the user's choice "Revisar el plan y, si pasa, implementar" authorizes implementation. Push, PR, merge and release stay unauthorized.

## Verification

**Oracle envelope**:

```thoth-result
{
  "schemaVersion": 1,
  "role": "oracle",
  "status": "complete",
  "conclusion": "PASS: both round 2 R-2 findings are resolved. No blocking regression was found in the scoped repair diff.",
  "evidence": [
    {
      "id": "E1",
      "kind": "binding",
      "locator": "HEAD 723c239be0566e7484641b3f85d30cceab6a3a7a; .thoth/changes/useful-parallelism.md",
      "claim": "Verify succeeded with candidate a74af2bacfd4a75e2f4e8626936082010571946e6a00e429acd709f587f6fcca. The digest helper and independent byte hashing matched the assigned record prefix. Base tree matched 06e13397. The final commit changes only the record; status and diff checks were clean.",
      "basis": "observed",
      "uncertainty": "The existing nonblocking specification-overlap warning remains."
    },
    {
      "id": "E2",
      "kind": "reproduction",
      "locator": "src/cli/opencode-profiles.ts:62-98; src/config/loader.ts:193-218",
      "claim": "Reran E5 in disposable directories. Both project syncs retained custom/art#low when the project supplied only a variant or omitted Designer, and retained local/art#low with an explicit local model. Worker registration and user configuration bytes remained unchanged. Global completion correctly ignored the project override.",
      "basis": "observed",
      "uncertainty": "Actual registration and persistence helpers were exercised without a live host."
    },
    {
      "id": "E3",
      "kind": "reproduction",
      "locator": "src/cli/opencode-profiles.ts:62-86; src/config/loader.ts:65-98",
      "claim": "Reran E6 through two syncs. A numeric variant retained the accepted custom/art model without effort. Invalid steps and malformed model arrays remained ignored instead of becoming active. Bare-model inheritance and valid custom model controls remained stable.",
      "basis": "observed",
      "uncertainty": "Disposable configuration fixtures only."
    },
    {
      "id": "E4",
      "kind": "tests",
      "locator": "src/opencode/agents.test.ts; src/cli/opencode-profiles.test.ts; src/cli/operations/opencode.test.ts; src/config/loader.test.ts; src/cli/tui/operations.test.ts",
      "claim": "Independent single-file Vitest runs passed 46, 3, 30, 49 and 5 focused tests respectively. Inspected the changed synchronization, reset, status, model-application and TUI readback paths.",
      "basis": "observed",
      "uncertainty": "The TUI filter excluded 18 unrelated tests. Full suites, builds and live evaluations were not repeated."
    }
  ],
  "verification": [
    {
      "check": "Committed candidate and record binding",
      "method": "Verify validator, independent prefix hashes, Git history, status and repair diff",
      "outcome": "pass",
      "evidenceIds": ["E1"],
      "reason": "All assigned binding values matched."
    },
    {
      "check": "Round 2 E5 layered project configuration",
      "method": "Compare actual registered models, effective CLI profiles and user configuration bytes across repeated syncs",
      "outcome": "pass",
      "evidenceIds": ["E2", "E4"],
      "reason": "Project completion preserves the effective inherited model and explicit project choices."
    },
    {
      "check": "Round 2 E6 runtime schema agreement and repair regressions",
      "method": "Replay malformed and valid configurations through registration and synchronization; inspect affected callers and rerun focused tests",
      "outcome": "pass",
      "evidenceIds": ["E3", "E4"],
      "reason": "The shared runtime loader eliminates the observed normalization disagreement without a blocking regression."
    }
  ],
  "risks": [],
  "openQuestions": [],
  "nextAction": "Root: validate the unchanged PASS envelope and complete the remaining verification and archive checks.",
  "review": {
    "kind": "final-verification",
    "verdict": "PASS",
    "reviewedRecord": ".thoth/changes/useful-parallelism.md",
    "reviewedRecordSha256": "903d3a3ee6acd731c520de15a75394d0576afa2c08ee8d39b18cf013cab685f4"
  }
}
```

- S-1: PASS | Live cases, fixtures and offline graders | evals suite 576 passed at ac450879; 6589c1da and 5363448a hold the same harness; every live run printed its metrics line
- S-2: PASS | Prompt rendering, routing and pack tests; Oracle round 1 found no R-1 blocker | prompts within caps; the control runs kept small and long direct work without a child
- S-3: PASS | SDD protocol and bundled skill tests, integration:sync without drift | src suite 3605 of 3608, the three 5000 ms timeouts in sdd-archive.test.ts pass alone (67/67)
- S-4: PASS | Every live run judged against its rule fixed beforehand, results in Decisions | control passed; Designer positive with claude-sonnet-5-6; Worker never chosen unprompted, stated as unproven; the user answered 'Aceptar y cerrar'
- S-5: PASS | Roster, profile, tool, upgrade and repeated-sync tests; Oracle rounds 1 to 3 | PASS envelope above after two repairs at 4b2b5976 and 6b777260
- S-6: PASS | typecheck, check:ci, integration:sync, build and verify-pi-package | all exit 0 at 6b777260; pi-subagents 2961 passed before the repair, its config, panel and runner tests 820 passed after it
- Source: .thoth/specs/agent-delegation/spec.md | sha256:3d652be1b6db1fc5b4c6b27157210c8abb227d817dd1073f6e0e302e67d73d9a
- Source: .thoth/specs/adaptive-sdd/spec.md | sha256:41467234ea820d81760b20873d43ac4157d0fedf4e55bac3ff2499348d6c6e9e
- Source: .thoth/specs/multi-harness-agent-pack/spec.md | sha256:c311d97770946c9c8fa072d8f54824e593038d4d4c2ff3fb0808eb6bc2b05ae7
- Source: .thoth/specs/cli-installation/spec.md | sha256:ddd2ad09a94e93e1ae2f6c630b12f0592222d400c6763d592faf858ef0cefcb3
- Source: .thoth/specs/external-required-skills/spec.md | sha256:52a81a2f1cabc3dca19a255abd37839e19b504846ee45ead7a0e4889808b93d0
- Source: .thoth/specs/model-catalog/spec.md | sha256:7805961472c84242bdd4e565b73bd8bef8df7d154dbe579eace9b16d24c6a6e1

**Archive**: READY
