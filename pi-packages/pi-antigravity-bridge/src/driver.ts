// Persistent agy stream-json driver.
//
// One long-lived `agy --input-format stream-json --output-format stream-json`
// process per provider instance. Turns are serialized through the driver
// queue; a turn that parks mid-flight (pi toolUse round-trip) keeps the agy
// process running and is re-entered via reentry() instead of spawning again.
//
// Recycle semantics: the child is killed and respawned when the next turn's
// process profile (model / effort / mode / cwd / conversation) drifts from the
// running one. Stats and a bounded
// lifecycle log feed /agy doctor.
//
// The driver never talks to the MCP bridge directly: the provider owns the
// toolUse round-trips and injects bridge_call activities via
// handle.pushExternal(). This keeps the driver testable with a fake child.

import { DEFAULT_WAIT_TIMEOUT_MS, waitWithDeadline } from "./waits.js";
import { TurnQueue } from "./turn-queue.js";
import { resolveAgyCommand } from "./agy-runtime.js";
import { removeStagedAgyHome } from "./acp/home.js";
import { onOwnedProcessSettled, spawnOwnedProcess, type OwnedProcess } from "./owned-process.js";
import { randomUUID } from "node:crypto";
import { addBilling, parseAgyLine, type AgyStepUpdate } from "./stream-events.js";
import { isKnownNoiseLine, MAX_FRAME_BYTES, stripGluedNoise } from "./frame-guard.js";
import { bridgeMcpConfigDir, bridgeMcpConfigExists } from "./mcp-server.js";
import { gateHooksStaged } from "./approval-hook.js";
import { parkedTurnAnswer } from "./parked-turn.js";
import { redactText } from "./redact.js";
import { terminateProcessTree } from "./process-termination.js";
import { emitLifecycle } from "./lifecycle.js";
import { buildImageNote, stagePromptImages } from "./prompt-images.js";
import type {
	AgyUsage,
	DriverActivity,
	DriverProfile,
	DriverSnapshot,
	DriverState,
	DriverTurnRequest,
	TurnDriver,
	TurnHandle,
	TurnOutcome,
} from "./driver-types.js";

export type {
	DriverActivity,
	DriverProfile,
	DriverSnapshot,
	DriverState,
	DriverTurnRequest,
	TurnHandle,
	TurnOutcome,
} from "./driver-types.js";

const LIFECYCLE_LIMIT = 24;
const THINKING_TOKEN_FLOOR = 64;

interface ActiveTurn {
	id: string;
	request: DriverTurnRequest;
	/** Activities not yet pulled by a consumer. */
	buffer: DriverActivity[];
	/** Wake waiting next() callers. */
	wake: (() => void)[];
	closed: boolean;
	resolve: (o: TurnOutcome) => void;
	outcome: Promise<TurnOutcome>;
	overallTimer?: NodeJS.Timeout;
	/** Overall-cap deadline while running; null while parked or disabled. */
	overallDeadline: number | null;
	/** Budget captured at the first park; null while running or disabled. */
	overallRemainingMs: number | null;
	idleTimer?: NodeJS.Timeout;
	onAbort?: () => void;
	response: string;
	usage?: AgyUsage;
	billedStepIds: Set<number>;
	conversationId?: string;
	/** Wall clock at turn creation; the parked-turn probe filters
	 *  transcript steps to those written after this. */
	startedAt: number;
	sawResult: boolean;
	/** An agent_response or tool step arrived this turn. Distinguishes a
	 *  real (if terse) turn from agy's silent over-cap drop, which settles
	 *  SUCCESS with no model step at all (issue #2). */
	sawModelStep: boolean;
	/** Text-dedupe guard state (delta vs cumulative response_text). */
	cumulativeText: boolean | undefined;
	/** Open bridge parks. Suspend idle and overall timers until all resolve:
	 *  agy is blocked waiting on the MCP HTTP response, not doing model work. */
	parks: number;
	/** Native step identities live only for this turn. */
	nativeTools: Set<number | undefined>;
	/** Repeated unidentified starts could be distinct tools, so retain until settle. */
	ambiguousUnidentifiedTool: boolean;
}

/** Plan never auto-approves permissions: the CLI does not gate plan writes
 *  (#1181), so even a no-skip run is not guaranteed read-only. #start (argv
 *  + profile) and #recycleCause must share the effective value to avoid
 *  recycling on every plan turn. */
function effectiveSkipPermissions(mode: DriverTurnRequest["mode"], skipPermissions: boolean): boolean {
	return mode !== "plan" && skipPermissions;
}

function emit(turn: ActiveTurn, activity: DriverActivity): void {
	if (turn.closed) return;
	if (turn.wake.length > 0) turn.wake.shift()!();
	turn.buffer.push(activity);
}

async function nextActivity(turn: ActiveTurn): Promise<DriverActivity | null> {
	for (;;) {
		if (turn.buffer.length > 0) return turn.buffer.shift()!;
		if (turn.closed) return null;
		await new Promise<void>((r) => turn.wake.push(r));
	}
}

function makeHandle(turn: ActiveTurn): TurnHandle {
	return {
		id: turn.id,
		bindingOrigin: turn.request.bindingOrigin,
		get conversationId() { return turn.conversationId; },
		outcome: turn.outcome,
		next: () => nextActivity(turn),
		pushExternal: (activity) => {
			if (activity.type === "bridge_call") {
				turn.parks += 1;
				if (turn.overallTimer) {
					clearTimeout(turn.overallTimer);
					turn.overallTimer = undefined;
				}
				if (turn.overallDeadline !== null) {
					turn.overallRemainingMs = Math.max(0, turn.overallDeadline - Date.now());
					turn.overallDeadline = null;
				}
				if (turn.idleTimer) {
					clearTimeout(turn.idleTimer);
					turn.idleTimer = undefined;
				}
			}
			emit(turn, activity);
		},
	};
}

function nowIso(): string {
	return new Date().toISOString().slice(11, 19);
}

/** True when `next` is a cumulative resend of `accumulated` (it repeats every
 *  byte already streamed) rather than a fresh delta. Exported for tests. */
export function isCumulativeResend(accumulated: string, next: string): boolean {
	// Nothing accumulated yet: no resend is possible (first chunk).
	return accumulated.length > 0 && next.length > accumulated.length && next.startsWith(accumulated);
}

/** Flip threshold for the same guard: short accumulations ("**", "#", "\n")
 *  are trivially extended by ordinary markdown deltas, and flipping on them
 *  corrupts every remaining frame of the turn. Require a respectable
 *  accumulation before believing a resend. Exported for tests. */
export const CUMULATIVE_FLIP_MIN_CHARS = 32;

/** Mode decision for the text-dedupe guard. Extracted for tests. */
export function shouldFlipToCumulative(accumulated: string, next: string): boolean {
	return accumulated.length >= CUMULATIVE_FLIP_MIN_CHARS && isCumulativeResend(accumulated, next);
}

export class StreamDriver implements TurnDriver {
	#state: DriverState = "idle";
	#child: OwnedProcess | undefined;
	#launchTimer: NodeJS.Timeout | undefined;
	#termination: Promise<void> = Promise.resolve();
	#generation = 0;
	#profile: DriverProfile | undefined;
	#boundConversation: string | undefined;
	#active: ActiveTurn | undefined;
	#queue = new TurnQueue();
	#stderrTail = "";
	// Frames can split across pipe chunks; the trailing partial line lives here
	// until its newline arrives (same scheme as JsonRpcSession.feed). Dropping
	// it ate large tool frames and could hide the result frame of a turn.
	#stdoutBuf = "";
	#lifecycle: string[] = [];
	/** Optional external lifecycle sink (the extension's daily file log).
	 *  Fire-and-forget: the ring buffer stays the source for /agy doctor. */
	log?: (msg: string, data?: unknown) => void;
	#onTurnEnd: ((outcome: TurnOutcome) => void) | undefined;
	#stats = {
		spawns: 0,
		turns: 0,
		reused: 0,
		recycles: 0,
		lastRecycleReason: undefined as string | undefined,
		recycleReasons: {} as Record<string, number>,
	};

	/** Restaged for each owned process, never shared across instances. */
	stageHome?: () => string | undefined;
	/** Resource owners can observe the carrier's actual close, not bounded shutdown. */
	onProcessStarted?: (child: OwnedProcess) => void;

	/** Pre-dispatch delivery check (approval gate): runs before every turn is
	 *  created. Throwing refuses the turn with the thrown message. */
	verifyDelivery?: () => void;

	constructor(private readonly bridgeDir: string = bridgeMcpConfigDir()) {}

	get state(): DriverState {
		return this.#state;
	}

	get activeHandle(): TurnHandle | null {
		return this.#active && !this.#active.closed ? makeHandle(this.#active) : null;
	}

	/** Called when a parked bridge call resolves or fails. Resumes turn timers
	 *  once no parks remain, preserving the remaining overall budget. */
	kickIdle(): void {
		const turn = this.#active;
		if (!turn || turn.closed) return;
		if (turn.parks > 0) turn.parks -= 1;
		if (turn.parks !== 0) return;
		if (turn.overallRemainingMs !== null) {
			const remaining = turn.overallRemainingMs;
			turn.overallRemainingMs = null;
			this.#startOverallTimer(turn, remaining);
		}
		this.#armIdle(turn);
	}

	/** Hook: invoked with the outcome whenever a turn settles. The provider
	 *  uses it to fail round-trips parked against a dead turn. */
	set onTurnEnd(fn: ((outcome: TurnOutcome) => void) | undefined) {
		this.#onTurnEnd = fn;
	}

	snapshot(): DriverSnapshot {
		return {
			state: this.#state,
			pid: this.#child?.pid,
			conversationId: this.#boundConversation,
			stats: { ...this.#stats, recycleReasons: { ...this.#stats.recycleReasons } },
			lifecycle: [...this.#lifecycle],
		};
	}

	/** Run one turn. Turn LIFETIMES are serialized: release fires only when
	 *  the dispatched turn settles, so a second run() can never overlap an
	 *  open turn (which would orphan the first). A turn parked on a pi toolUse
	 *  round-trip stays open; the continuation path uses reentry(), which does
	 *  not queue, so parking cannot deadlock the queue. */
	run(request: DriverTurnRequest): Promise<TurnHandle> {
		return this.#queue.run(request, () => this.#runExclusive(request));
	}

	/** Re-attach to the active turn (pi toolUse continuation). */
	reentry(): TurnHandle | null {
		return this.activeHandle;
	}

	async #runExclusive(request: DriverTurnRequest): Promise<TurnHandle> {
		// No shutdown latch: pi fires session_shutdown on /new, /resume and
		// /fork (not only process exit), so a closed driver must respawn on the
		// next turn instead of rejecting forever. Parity with the ACP driver
		// fix (regression 2026-09-07).
		await waitWithDeadline(this.#termination, request.startupTimeoutMs ?? DEFAULT_WAIT_TIMEOUT_MS, "exclusive termination");
		request.assertCurrent?.();
		if (request.signal?.aborted) throw new Error("aborted before start");
		this.verifyDelivery?.();

		const cause = this.#recycleCause(request);
		if (cause) await waitWithDeadline(this.close("recycle", cause), request.startupTimeoutMs ?? DEFAULT_WAIT_TIMEOUT_MS, "exclusive recycling");
		else if (this.#child) this.#stats.reused += 1;
		request.assertCurrent?.();

		const turn = this.#createTurn(request);
		this.#active = turn;
		this.#stats.turns += 1;
		const previousChild = this.#child;
		try {
			if (!this.#child) this.#start(request);
			this.#state = "running";
			this.#wireAbort(turn);
			const sinkFailure = this.#log("turn-start", {
				model: request.model,
				effort: request.effort,
				mode: request.mode,
				conversation: request.conversationId ?? null,
				images: request.images?.length ?? 0,
			});
			// Only synchronous startup may turn a sink failure into a turn error:
			// the catch below owns the unpublished handle and its rollback.
			if (sinkFailure) throw sinkFailure.error;
			this.#armTimers(turn);

			// Recovery groups are already reserved by the provider. Staging never
			// changes claims; frame-write confirmation lets the provider commit.
			let prompt = request.prompt;
			if (request.images?.length) {
				const staged = stagePromptImages(request.images);
				if (staged) prompt += `\n\n${buildImageNote(staged.paths)}`;
				else {
					this.#log("image-staging-failed", { count: request.images.length });
					prompt += `\n\n[${request.images.length} image(s) could not be delivered to this turn; ask the user to re-attach or re-read the original path.]`;
				}
			}
			const line = `${JSON.stringify({
				event: "user",
				message: { role: "user", content: prompt },
			})}\n`;
			const child = this.#child;
			if (!child?.stdin) throw new Error("agy driver stdin unavailable");
			let removeLaunchListener = () => {};
			const dispatched = (async () => {
				// Windows returns a facade before Job launch. Confirm both launch
				// and the target pipe write before publishing this turn's handle.
				if (!child.pid) await new Promise<void>(resolve => {
					child.once("spawn", resolve);
					removeLaunchListener = () => { child.removeListener("spawn", resolve); };
				});
				request.assertCurrent?.();
				if (turn.closed) throw new Error("agy turn ended before prompt dispatch");
				// Async startup above can outlive the pre-start read-back: recheck the
				// owned groups and handlers at the write boundary; a throw refuses visibly.
				this.verifyDelivery?.();
				request.assertPromptCurrent?.();
				await new Promise<void>((resolve, reject) => {
					child.stdin!.write(line, err => err ? reject(err) : resolve());
				});
			})();
			try {
				await waitWithDeadline(Promise.race([
					dispatched,
					turn.outcome.then(outcome => { throw new Error(outcome.error ?? "agy turn ended before prompt dispatch"); }),
				]), request.startupTimeoutMs ?? DEFAULT_WAIT_TIMEOUT_MS, "prompt dispatch");
			} catch (err) {
				// A pipe error may have settled the turn already. Still retire this
				// captured transport before a later boundary can reuse it.
				if (this.#child === child) await this.#killChild();
				throw new Error(`failed to write to agy driver: ${err instanceof Error ? err.message : String(err)}`, { cause: err });
			} finally {
				removeLaunchListener();
			}
			return makeHandle(turn);
		} catch (err) {
			// Before dispatch confirmation, only the driver can roll back ownership.
			// Fence cleanup to this turn and child, never a replacement or park.
			try {
				if (this.#active === turn && this.#child !== previousChild) this.#killChild();
			} finally {
				this.#failTurn(turn, `agy startup failed: ${err instanceof Error ? err.message : String(err)}`);
			}
			await turn.outcome;
			throw err;
		}
	}

	#createTurn(request: DriverTurnRequest): ActiveTurn {
		let resolve!: (o: TurnOutcome) => void;
		const outcome = new Promise<TurnOutcome>((r) => (resolve = r));
		const turn: ActiveTurn = {
			id: randomUUID().slice(0, 8),
			request,
			buffer: [],
			wake: [],
			closed: false,
			resolve,
			outcome,
			response: "",
			overallDeadline: null,
			overallRemainingMs: null,
			sawResult: false,
			sawModelStep: false,
			billedStepIds: new Set(),
			cumulativeText: undefined,
			parks: 0,
			nativeTools: new Set(),
			ambiguousUnidentifiedTool: false,
			startedAt: Date.now(),
		};
		return turn;
	}

	#wireAbort(turn: ActiveTurn): void {
		const { request } = turn;
		if (request.signal) {
			turn.onAbort = async () => {
				if (turn.closed || this.#active !== turn) return;
				this.#log(`abort:${turn.id}`);
				const termination = this.#killChild();
				this.#settle(turn, {
					conversationId: turn.conversationId,
					status: "ERROR",
					response: turn.response,
					error: "aborted",
					usage: turn.usage,
					finished: true,
					aborted: true,
				});
				await termination;
			};
			request.signal.addEventListener("abort", turn.onAbort, { once: true });
		}
	}

	#armTimers(turn: ActiveTurn): void {
		// 0 disables a cap (config turnTimeoutMin / inactivityTimeoutMin: 0):
		// setTimeout(fn, 0) would fire instantly and kill every turn.
		const totalMin = turn.request.timeoutMin ?? 10;
		if (totalMin > 0) this.#startOverallTimer(turn, totalMin * 60_000);
		this.#armIdle(turn);
	}

	#armIdle(turn: ActiveTurn): void {
		if (turn.closed || turn.idleTimer || turn.parks > 0 || turn.nativeTools.size > 0) return;
		const idleMin = turn.request.inactivityMin ?? 3;
		if (idleMin > 0) {
			turn.idleTimer = setTimeout(() => {
				void this.#turnDeadlineGuard(turn, "stall", `agy activity inactivity wait stalled for ${idleMin}m with no recognized frame`);
			}, idleMin * 60_000);
		}
	}

	/** A spent (0ms) remainder fires on the next tick; unlike a disabled cap,
	 *  it must still end the turn after unpark. */
	#startOverallTimer(turn: ActiveTurn, ms: number): void {
		const totalMin = turn.request.timeoutMin ?? 10;
		turn.overallDeadline = Date.now() + ms;
		turn.overallTimer = setTimeout(() => {
			void this.#turnDeadlineGuard(turn, "timeout", `agy exceeded the ${totalMin}m turn timeout`);
		}, ms);
	}

	#start(request: DriverTurnRequest): void {
		this.#state = "starting";
		this.#generation += 1;
		const generation = this.#generation;
		// Store the effective value so recycling compares what argv actually
		// carries. Plan runs never auto-approve, but are not read-only (#1181).
		const skipPermissions = effectiveSkipPermissions(request.mode, request.skipPermissions);
		this.#profile = {
			cwd: request.cwd,
			model: request.model,
			effort: request.effort,
			mode: request.mode,
			skipPermissions,
			agent: request.agent,
		};
		this.#boundConversation = request.conversationId ?? undefined;
		this.#stderrTail = "";

		const home = this.stageHome?.();
		const args: string[] = ["--add-dir", request.cwd];
		if (home) args.push("--gemini_dir", home);
		// The bridge dir carries .agents/mcp_config.json (tool bridge) and, when
		// the approval gate is on, .agents/hooks.json (gate staging). Only this
		// session's agy ever gets it: standalone IDE/CLI sessions in the
		// workspace must never load our gate (issue #5 isolation).
		if (bridgeMcpConfigExists(this.bridgeDir) || gateHooksStaged(this.bridgeDir)) args.push("--add-dir", this.bridgeDir);
		args.push("--model", request.model);
		if (request.effort) args.push("--effort", request.effort);
		args.push("--mode", request.mode);
		if (request.agent) args.push("--agent", request.agent);
		if (skipPermissions) args.push("--dangerously-skip-permissions");
		if (request.conversationId) args.push("--conversation", request.conversationId);
		args.push(
			"--input-format",
			"stream-json",
			"--output-format",
			"stream-json",
			// Skills and slash commands are bridged/owned by pi, not expanded by agy.
			"--disable-slash-commands",
		);

		let child: OwnedProcess;
		try {
			child = spawnOwnedProcess(resolveAgyCommand(process.env.AGY_BIN || "agy", process.env, request.cwd), args, {
				cwd: request.cwd,
				stdio: ["pipe", "pipe", "pipe"],
				log: (message, data) => { this.#log(message, data); },
				detached: process.platform !== "win32",
				windowsHide: true,
			});
		} catch (error) {
			if (home) removeStagedAgyHome(home);
			throw error;
		}
		// No generation guard: an old process still owns its own home. Fences
		// emit no close, retaining uncertain homes for the dead-owner sweep.
		if (home) child.once("close", () => removeStagedAgyHome(home));
		this.#child = child;
		this.onProcessStarted?.(child);
		// The facade returns before the asynchronous Windows launch completes.
		const startupMs = request.startupTimeoutMs ?? DEFAULT_WAIT_TIMEOUT_MS;
		const launchTimer = !child.pid && startupMs > 0 ? setTimeout(() => {
			if (generation !== this.#generation || this.#child !== child) return;
			const turn = this.#active;
			void this.#killChild();
			if (turn && !turn.closed) this.#failTurn(turn, `agy launch wait exceeded ${startupMs}ms deadline`);
		}, startupMs) : undefined;
		this.#launchTimer = launchTimer;
		const launched = () => { if (launchTimer) clearTimeout(launchTimer); };
		child.once("spawn", launched);
		child.once("error", launched);
		child.once("close", launched);
		this.#stdoutBuf = "";
		this.#stats.spawns += 1;
		// Guard process errors before any fallible pipe wiring or lifecycle sink.
		child.on("error", (err) => {
			if (generation !== this.#generation) return;
			const turn = this.#active;
			this.#child = undefined;
			this.#state = "dead";
			this.#log("spawn-error", { message: redactText(err.message) });
			if (turn && !turn.closed) this.#failTurn(turn, `agy spawn failed: ${err.message}`);
		});
		// Pipe write failures surface asynchronously as stream 'error' events;
		// the sync try/catch around stdin.write cannot see them. Without this
		// listener an EPIPE (agy died mid-write) is uncaught and kills pi.
		child.stdin!.on("error", (err) => {
			if (generation !== this.#generation) return;
			const turn = this.#active;
			if (turn && !turn.closed) this.#failTurn(turn, `agy stdin write failed: ${err.message}`);
		});
		const sinkFailure = this.#log(`spawn:${child.pid ?? "?"}:${request.conversationId ? "resume" : "fresh"}`);
		if (sinkFailure) throw sinkFailure.error; // #runExclusive owns startup rollback
		this.#state = "ready";

		child.stdout!.setEncoding("utf8");
		child.stdout!.on("data", (chunk: string) => {
			if (generation !== this.#generation) return;
			this.#onStdout(chunk);
		});
		child.stderr!.setEncoding("utf8");
		child.stderr!.on("data", (chunk: string) => {
			this.#stderrTail = (this.#stderrTail + chunk).slice(-8192);
		});
		onOwnedProcessSettled(child, (code, signal) => {
			if (generation !== this.#generation) return;
			const turn = this.#active;
			this.#child = undefined;
			this.#state = "dead";
			this.#log(`exit:${code ?? "signal"}`);
			if (turn && !turn.closed) {
				if (turn.sawResult) {
					this.#settle(turn, {
						conversationId: turn.conversationId,
						status: turn.usage || turn.response ? "OK" : "UNKNOWN",
						response: turn.response,
						usage: turn.usage,
						finished: true,
						aborted: false,
					});
				} else {
					this.#failTurn(
						turn,
						// agy stderr can carry auth material; the tail becomes the
						// user-facing error and a daily-log value.
						`agy exited with ${signal ? `signal ${signal}` : `code ${code ?? "unknown"}`}: ${redactText(this.#stderrTail.trim()) || "process gone"}`,
					);
				}
			}
		});
	}

	#onStdout(chunk: string): void {
		// Buffer the trailing partial line: a frame split across pipe chunks is
		// reassembled when its newline arrives (mirrors JsonRpcSession.feed).
		this.#stdoutBuf += chunk;
		if (this.#stdoutBuf.length > MAX_FRAME_BYTES) {
			// A no-newline flood over the cap means the peer is broken or
			// hostile: fail the turn and tear the process tree down instead of
			// growing memory without bound.
			const detail = `${this.#stdoutBuf.length} bytes buffered with no newline (cap ${MAX_FRAME_BYTES})`;
			this.#stdoutBuf = "";
			const turn = this.#active;
			this.#log("frame-overflow", { detail });
			void this.#killChild().then(() => {
				if (turn && !turn.closed) this.#failTurn(turn, `stdout frame overflow: ${detail}`);
			});
			return;
		}
		const lines = this.#stdoutBuf.split("\n");
		this.#stdoutBuf = lines.pop() ?? "";
		const turn = this.#active;
		if (!turn || turn.closed) return;
		for (const line of lines) {
			if (!line.trim()) continue;
			// Known foreign noise (e.g. the Chromium launcher behind a browser
			// login) is dropped; a noise FRAGMENT glued onto a real frame is
			// stripped so the frame still parses.
			if (isKnownNoiseLine(line)) continue;
			let parsed = parseAgyLine(line);
			// Repair applies only to true parse failures (raw is the string
			// fragment): a valid JSON object agy sent with an unrecognized shape
			// also lands as "unknown" and must reach the turn untouched.
			if (parsed.kind === "unknown" && typeof parsed.raw === "string") {
				const repaired = stripGluedNoise(line);
				if (repaired) parsed = parseAgyLine(repaired);
			}
			if (parsed.kind !== "unknown" && turn.idleTimer) turn.idleTimer.refresh();
			this.#applyParsed(turn, parsed);
			if (turn.closed) return;
		}
	}

	#applyParsed(turn: ActiveTurn, parsed: ReturnType<typeof parseAgyLine>): void {
		switch (parsed.kind) {
			case "init": {
				if (parsed.conversationId) {
					turn.conversationId = parsed.conversationId;
					this.#boundConversation = parsed.conversationId;
				}
				break;
			}
			case "step": {
				const s = parsed.step;
				if (s.conversation_id && !turn.conversationId) {
					turn.conversationId = s.conversation_id;
					this.#boundConversation = s.conversation_id;
				}
				if (s.step_type === "agent_response") {
					turn.sawModelStep = true;
					this.#recordStepUsage(turn, s);
					const text =
						typeof s.text_delta === "string"
							? s.text_delta
							: typeof s.response_text === "string"
								? s.response_text
								: "";
					if (text) this.#appendAgentText(turn, text);
					if (typeof s.thinking_tokens === "number" && s.thinking_tokens >= THINKING_TOKEN_FLOOR) {
						emit(turn, { type: "thought", tokens: s.thinking_tokens });
					}
					break;
				}
				if (s.step_type === "tool") {
					turn.sawModelStep = true;
					const name = s.tool_name ?? s.tool_info?.name ?? "tool";
					const args =
						s.tool_info?.parameters && typeof s.tool_info.parameters === "object"
							? (s.tool_info.parameters as Record<string, unknown>)
							: {};
					const server = name === "call_mcp_tool"
						? [args.server_name, args.serverName, args.server].find((value): value is string => typeof value === "string" && value.length > 0)
						: undefined;
					if (s.state === "ACTIVE") {
						if (s.step_index === undefined && turn.nativeTools.has(undefined)) turn.ambiguousUnidentifiedTool = true;
						turn.nativeTools.add(s.step_index);
						if (turn.idleTimer) clearTimeout(turn.idleTimer);
						turn.idleTimer = undefined;
						emit(turn, { type: "tool_start", stepId: s.step_index, name, args, ...(server ? { mcpServer: server } : {}) });
					} else if (s.state === "DONE") {
						if (!(s.step_index === undefined && turn.ambiguousUnidentifiedTool) && turn.nativeTools.delete(s.step_index)) this.#armIdle(turn);
						emit(turn, {
							type: "tool_done",
							stepId: s.step_index,
							name,
							args,
							...(server ? { mcpServer: server } : {}),
							// Newer stream-json frames put native tool output under
							// tool_info.output. Prefer that field when it is a string,
							// including an explicit empty string; retain response_text
							// for older agy builds and ignore malformed values.
							output:
								typeof s.tool_info?.output === "string"
									? s.tool_info.output
									: typeof s.response_text === "string"
										? s.response_text
										: undefined,
							durationSeconds: s.duration_seconds,
						});
					} else if (s.state === "ERROR") {
						if (!(s.step_index === undefined && turn.ambiguousUnidentifiedTool) && turn.nativeTools.delete(s.step_index)) this.#armIdle(turn);
						emit(turn, {
							type: "tool_error",
							stepId: s.step_index,
							name,
							message: s.error_message ?? "tool error",
							...(server ? { mcpServer: server } : {}),
						});
					}
				}
				// user_input / checkpoint: no provider-facing activity.
				break;
			}
			case "result": {
				turn.sawResult = true;
				const r = parsed.result;
				if (r.conversation_id) turn.conversationId = r.conversation_id;
				// result.usage is process-cumulative, not evidence or billing for this prompt.
				// agy reports SUCCESS on live stream-json runs (OK seen in older builds).
				const ok = r.status === "OK" || r.status === "SUCCESS";
				const status = ok ? "OK" : "ERROR";
				// Prefer the streamed accumulation, fall back to the result body.
				const response = turn.response || (typeof r.response === "string" ? r.response : "");
				turn.response = response;
				this.#settle(turn, {
					conversationId: turn.conversationId,
					status,
					unrecognizedResult: !ok && r.status !== "ERROR" && r.status !== "FAILURE" && r.status !== "FAILED",
					response,
					error: status === "ERROR" ? (r.error ?? "agy reported an error") : undefined,
					usage: turn.usage,
					finished: true,
					aborted: false,
				});
				break;
			}
			default:
				break;
		}
	}

	#recordStepUsage(turn: ActiveTurn, step: AgyStepUpdate): void {
		if (step.state !== "DONE" || !step.usage) return;
		const id = step.step_index;
		if (id !== undefined && turn.billedStepIds.has(id)) return;
		const { input_tokens, output_tokens, thinking_tokens, cache_read_tokens, cache_write_tokens } = step.usage;
		const count = (n: number | undefined) => n !== undefined && Number.isSafeInteger(n) && n >= 0 ? n : undefined;
		const input = count(input_tokens);
		const output = count(output_tokens);
		const cacheRead = count(cache_read_tokens) ?? 0;
		const billing = {
			input_tokens: input ?? 0,
			output_tokens: (output ?? 0) + (count(thinking_tokens) ?? 0),
			cache_read_tokens: cacheRead,
			cache_write_tokens: count(cache_write_tokens) ?? 0,
		};
		if (id !== undefined) turn.billedStepIds.add(id);
		// Unlike billing, the context gauge is the last step, excluding thoughts.
		const occupancy = input !== undefined && output !== undefined ? input + cacheRead + output : undefined;
		turn.usage = { ...addBilling(turn.usage, billing), total_tokens: occupancy };
		emit(turn, { type: "usage", usage: billing, observedOccupancy: occupancy });
	}

	#appendAgentText(turn: ActiveTurn, text: string): void {
		// response_text is observed as a delta stream; guard against builds that
		// resend the full text. A cumulative sender's second chunk CONTAINS
		// everything accumulated so far as a prefix. Two guards against
		// misflips (round-7 review): short accumulations never flip, and a
		// cumulative frame that no longer extends the accumulator is evidence
		// of a misflip - fall back to append mode.
		if (turn.cumulativeText === undefined) {
			turn.cumulativeText = false;
		} else if (
			!turn.cumulativeText &&
			shouldFlipToCumulative(turn.response, text)
		) {
			turn.cumulativeText = true;
		}
		if (turn.cumulativeText) {
			if (!text.startsWith(turn.response)) {
				// Misflip evidence: back to deltas.
				turn.cumulativeText = false;
				turn.response += text;
				emit(turn, { type: "text", delta: text });
				return;
			}
			if (text.length > turn.response.length) {
				const delta = text.slice(turn.response.length);
				turn.response = text;
				emit(turn, { type: "text", delta });
			}
			return;
		}
		turn.response += text;
		emit(turn, { type: "text", delta: text });
	}

	#settle(turn: ActiveTurn, outcome: TurnOutcome): void {
		if (turn.closed) return;
		turn.closed = true;
		turn.nativeTools.clear();
		if (turn.overallTimer) clearTimeout(turn.overallTimer);
		if (turn.idleTimer) clearTimeout(turn.idleTimer);
		if (turn.onAbort && turn.request.signal) {
			turn.request.signal.removeEventListener("abort", turn.onAbort);
		}
		if (this.#active === turn) {
			this.#active = undefined;
			this.#state = this.#child ? "ready" : "dead";
		}
		for (const wake of turn.wake) wake();
		turn.wake = [];
		// Evidence fields every consumer can rely on. modelOutputSeen separates a
		// real (if terse) turn from agy's silent over-cap drop, which settles
		// SUCCESS with NO model step and empty response (issue #2).
		const enriched: TurnOutcome = {
			...outcome,
			usage: outcome.usage ?? turn.usage,
			sawResult: turn.sawResult,
			modelOutputSeen: turn.sawModelStep || outcome.response.length > 0,
		};
		void waitWithDeadline(this.#termination, turn.request.startupTimeoutMs ?? DEFAULT_WAIT_TIMEOUT_MS, "outcome termination").then(
			() => turn.resolve(enriched),
			err => turn.resolve({ ...enriched, status: "ERROR", error: `${enriched.error ? `${enriched.error}; ` : ""}${err.message}` }),
		);
		emitLifecycle(() => this.#onTurnEnd?.(enriched));
	}

	/** Stall / total-timeout guard shared by both timer sites. Kills the
	 *  child FIRST (bumping the generation so a racing exit handler cannot
	 *  settle the turn ERROR mid-probe), then probes the conversation's
	 *  brain transcript for a clean final-response step written during the
	 *  turn (parked turn: agy finished its answer but never streamed it).
	 *  One found, the turn settles OK with the withheld answer instead of
	 *  discarding finished work; either way the next turn respawns into a
	 *  known state. */
	async #turnDeadlineGuard(turn: ActiveTurn, label: "timeout" | "stall", message: string): Promise<void> {
		if (turn.closed) return;
		this.#log(`${label}:${turn.id}`);
		await this.#killChild();
		let parked: string | undefined;
		try {
			parked = turn.conversationId
				? await parkedTurnAnswer(turn.conversationId, turn.startedAt)
				: undefined;
		} catch {
			parked = undefined; // the guard must never throw
		}
		if (parked !== undefined) {
			this.#settle(turn, {
				conversationId: turn.conversationId,
				status: "OK",
				response: parked,
				usage: turn.usage,
				finished: true,
				aborted: false,
				deadline: label,
			});
			return;
		}
		this.#failTurn(turn, message, label);
	}

	#failTurn(turn: ActiveTurn, message: string, deadline?: "timeout" | "stall"): void {
		this.#settle(turn, {
			conversationId: turn.conversationId,
			status: "ERROR",
			response: turn.response,
			error: message,
			usage: turn.usage,
			finished: true,
			aborted: false,
			deadline,
		});
	}

	#recycleCause(next: DriverTurnRequest): string | undefined {
		if (next.forceFresh && this.#child) return "compaction-handoff";
		const cur = this.#profile;
		if (!cur) return undefined;
		if (cur.cwd !== next.cwd) return "cwd";
		if (cur.model !== next.model) return "model";
		if (cur.effort !== next.effort) return "effort";
		if (cur.mode !== next.mode) return "mode";
		if (cur.skipPermissions !== effectiveSkipPermissions(next.mode, next.skipPermissions)) {
			return "permissions";
		}
		if (cur.agent !== next.agent) return "agent";
		if (!next.conversationId) return this.#boundConversation ? "conversation-reset" : undefined;
		return next.conversationId === this.#boundConversation ? undefined : "conversation";
	}

	async close(reason: "recycle" | "shutdown", cause?: string): Promise<void> {
		const child = this.#child;
		if (!child) {
			await this.#termination;
			this.#state = reason === "shutdown" ? "dead" : "idle";
			return;
		}
		if (reason === "recycle" && cause) {
			this.#stats.recycles += 1;
			this.#stats.lastRecycleReason = cause;
			this.#stats.recycleReasons[cause] = (this.#stats.recycleReasons[cause] ?? 0) + 1;
		}
		this.#log(`close:${reason}${cause ? `:${cause}` : ""}`);
		const turn = this.#active;
		const termination = this.#killChild();
		if (turn && !turn.closed) {
			this.#failTurn(turn, `agy driver ${reason === "recycle" ? "recycled" : "shut down"} mid-turn${cause ? ` (${cause})` : ""}`);
		}
		await termination;
		this.#state = reason === "shutdown" ? "dead" : "idle";
	}

	#killChild(): Promise<void> {
		if (this.#launchTimer) clearTimeout(this.#launchTimer);
		this.#launchTimer = undefined;
		const child = this.#child;
		if (!child) return this.#termination;
		this.#child = undefined;
		this.#generation += 1;
		this.#stdoutBuf = "";
		try {
			child.stdout?.removeAllListeners("data");
			child.stderr?.removeAllListeners("data");
		} catch {
			/* already gone */
		}
		this.#termination = terminateProcessTree(child, { log: (message, data) => this.#log(message, data) });
		return this.#termination;
	}

	#log(msg: string, data?: unknown): ReturnType<typeof emitLifecycle> {
		return emitLifecycle(() => {
			const line = `${nowIso()} ${msg}${data !== undefined ? ` ${JSON.stringify(data)}` : ""}`;
			this.#lifecycle.push(line);
			if (this.#lifecycle.length > LIFECYCLE_LIMIT) this.#lifecycle.shift();
			return this.log?.(msg, data);
		});
	}
}
