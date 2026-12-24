import { routeCompaction } from "./compaction-routing.js";
import { projectSystemPrompt } from "./prompt-projection.js";
import type { BuildSystemPromptOptions } from "@earendil-works/pi-coding-agent";
// The pi provider: streamSimple(model, context, options) -> AssistantMessageEventStream.
//
// For each turn pi calls streamSimple. We:
//   1. extract the latest user message (agy keeps its own history, so we send
//      only the new prompt, not pi's full transcript)
//   2. resolve the pi model id to the exact agy model string
//   3. look up the stored agy conversation id + last streamed step for this
//      pi session (resume) or start fresh
//   4. spawn agy via runAgyTurn, mapping decoded AgyEvents to pi stream events
//   5. persist the conversation id + final step idx for the next turn
//
// Event mapping (close-on-switch: at most one content block open at a time,
// matching @thoth-agents/pi-claude-bridge's lifecycle):
//   agy text     -> pi text block  (text_start / text_delta / text_end)
//   agy thinking -> pi thinking block
//   agy tool     -> pi thinking block, labelled "[agy tool: <name>]"
// We do NOT emit toolCall blocks: agy runs its OWN closed tool loop, so there
// is no toolUse stopReason and no tool-result delivery path back to pi.

import {
	createAssistantMessageEventStream,
	getCurrentSystemPrompt,
	type AssistantMessage,
	type AssistantMessageEventStream,
	type JsonValue,
	type Message,
	type Model,
	type SimpleStreamOptions,
	type ThinkingLevel,
	type TranscriptContext,
	type Usage,
} from "@earendil-works/pi-ai";
import fs from "node:fs";
import { randomUUID } from "node:crypto";
import { beginNativeTool } from "@thoth-agents/pi-core";
import type { Api } from "@earendil-works/pi-ai";
import type { DriverActivity, DriverTurnRequest, TurnDriver, TurnHandle, TurnOutcome } from "./driver-types.js";
import { SubagentRoster } from "./subagent-roster.js";
import { addBilling, toPiUsage, type AgyUsage, type UsageOccupancy } from "./stream-events.js";
import { mapAgyToolToNative } from "./native-tools.js";
import { toAgyEffort, type AgyModelEntry } from "./models.js";
import { SessionStore, type BindingOrigin, type CompactionCheckpoint } from "./sessions.js";
import { DEFAULT_WAIT_TIMEOUT_MS, waitWithDeadline } from "./waits.js";
import { loadConfig, type AgyConfig } from "./config.js";
import { authErrorMessage, classifyAuthOutcome, detectAuthNotice, isAuthErrorMessage, mayBecomeAuthNotice } from "./auth-state.js";
import { classifyQuotaOutcome, quotaErrorMessage } from "./quota-notice.js";
import { GATE_MARKER, mapNativeToShadow, stripMarkerFields } from "./approval-gate.js";
import type { ApprovalDecision, ApprovalPayload, ApprovalParkApi } from "./mcp-server.js";
import path from "node:path";
import { TurnDiffContext, createExecGitOps, formatInlineDiff, parseEditToolInput } from "./diff-render.js";
import { stageSyspromptAgent } from "./sysprompt-agent.js";
import { emitLifecycle } from "./lifecycle.js";
import { isPiBridgeName } from "./acp/home.js";

const DEFAULT_TIMEOUT_MIN = 10;

/** Warned once per process: config.agent set while the system prompt needs
 *  the staged carrier agent (issue #2 inline-block fallback). */
let warnedUserAgentConflict = false;

/** conversationId -> staged carrier agent name. Gate-closed turns look the
 *  name up here so a conversation's agent field never flips: a change would
 *  recycle the agy process mid-conversation (profile drift), and a respawn
 *  must reload THAT conversation's own staged instructions. Content-addressed
 *  staging (one dir per body) keeps sibling conversations from overwriting
 *  each other's files. */
const stagedAgentByConversation = new Map<string, string>();

/** Fresh Pi message before any agy usage arrives. */
function zeroUsage(): Usage {
	return {
		input: 0,
		output: 0,
		cacheRead: 0,
		cacheWrite: 0,
		totalTokens: 0,
		cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
	};
}

/** Index of the first message in the final contiguous user suffix. */
function userSuffixStart(messages: readonly Message[]): number {
	let start = messages.length;
	while (start > 0 && messages[start - 1].role === "user") start -= 1;
	return start;
}

/**
 * Extract the final contiguous user-message suffix for both engines. Pi's
 * `convertToLlm()` turns a hidden/display-only CustomMessage into a normal
 * user message, so selecting only the last message would drop the current
 * request when that context follows it. Stop at every non-user role (notably
 * assistant/toolResult) rather than searching backward for an arbitrary user.
 * Context remains plain user text; it is not promoted to system instructions.
 */
function extractUserPrompt(context: TranscriptContext): string | null {
	const parts: string[] = [];
	const start = userSuffixStart(context.messages);
	for (let i = start; i < context.messages.length; i++) {
		const content = context.messages[i].content;
		const text =
			typeof content === "string"
				? content
				: content
						.filter((b): b is { type: "text"; text: string } => b.type === "text")
						.map((b) => b.text)
						.join("\n")
						.trim();
		if (text) parts.push(text);
	}
	return parts.length > 0 ? parts.join("\n\n") : null;
}

/** Images retain their engine-specific boundary: the trailing user suffix for
 *  stream-json, only the final user message for ACP. Drivers deliver them as
 *  staged-file notes (stream-json) or native image blocks (ACP). */
function extractImages(context: TranscriptContext, engine: "stream-json" | "acp"): Array<{ data: string; mimeType: string }> {
	const start = engine === "stream-json" ? userSuffixStart(context.messages) : context.messages.length - 1;
	return context.messages.slice(Math.max(0, start)).flatMap(message => {
		if (message.role !== "user" || typeof message.content === "string") return [];
		return message.content
			.filter((b): b is { type: "image"; data: string; mimeType: string } => b.type === "image")
			.map((b) => ({ data: b.data, mimeType: b.mimeType }));
	});
}

// --- G1: pi-side context digest --------------------------------------------------
//
// agy keeps its OWN conversation history (resumed via --conversation), so it
// already holds every turn it produced. What it lacks is pi-side context it was
// never spawned for: pi's compaction summaries and turns handled by OTHER
// providers (or pi's own tools). pi materializes all of that into
// context.messages every turn (verified: session-manager.js -> convertToLlm),
// so we build a DELTA digest from those messages and prepend it to the prompt.
// No pi patch, no new MCP tool. See docs/PI-BRIDGE-GAPS.md (G1).

const COMPACTION_MARKER = "compacted into the following summary";

/** Retry projection can discard a failed attempt, but agy still holds its
 *  history and may already have performed actions with side effects. */
const RESUME_PROMPT =
	"[The previous attempt of this turn failed and was discarded. Check your conversation history for the last step you completed, then continue the task from there. Do not repeat completed actions.]";

const DIGEST_PREAMBLE =
	"[The following is context from the broader pi session that this Antigravity turn was not directly spawned for: compaction summaries and turns handled by other providers or pi's own tools. Your own prior turns are already in your conversation history. Use this for continuity only.]";

// --- pi system prompt (G10) ----------------------------------------------------
//
// pi normalizes the system prompt into the transcript every turn (read via
// getCurrentSystemPrompt): its own operating instructions
// plus every AGENTS.md/CLAUDE.md it loaded (global agent dir first, then
// ancestors). The provider used to drop it, so agy models never saw the user's
// machine-level or project-level instructions. agy has no system-prompt flag
// (verified against `agy --help`), so the only delivery path is the prompt
// text. We prepend it as a delimited block on the FIRST prompt of a fresh
// conversation only: agy keeps its own history, the block stays byte-identical
// afterwards, and agy's server-side prompt cache keeps hitting.

export const SYSTEM_PROMPT_PREAMBLE =
	"[The following is the system prompt of the pi session that spawned this conversation: operating instructions plus project context (AGENTS.md files). Apply it for this whole conversation.]";

export const SYSTEM_PROMPT_END = "[END SYSTEM PROMPT]";

/** Brief tool-priority note appended inside every system prompt block: agy
 *  runs embedded in pi, so its native interactive tools never reach the
 *  user. Equivalent Pi Bridge tools must win. Concrete clashes observed
 *  live: agy picked its native ask_question over the bridge's
 *  ask_user_question and the question never displayed; on ACP its native
 *  view_file rejects real filesystem paths (artifact sandbox), so reads of
 *  the user's machine must go through the bridge. Rides the systemPrompt
 *  gate: the note ships only when the system prompt ships. */
export const TOOL_PRIORITY_NOTE =
	"[Tool priority: this conversation runs inside pi, not as a standalone agy session; the user only sees what surfaces in pi. Native interactive tools, for example ask_question, never reach the user. When a Pi Bridge tool covers the same purpose, always use the Pi Bridge tool; for user questions use ask_user_question. Your native file tools such as view_file only read brain artifacts and reject real filesystem paths; for any path on the user's machine use the Pi Bridge tools (read, ls, grep, find, edit, execute). Extension Pi tools are listed in bridge_tool_info; inspect their description and schema there, then invoke them only through bridge_call_tool with arguments_json containing a stringified JSON object. Delegate subagent work the same way: when pi's tool list includes a delegation tool (for example subagent, Agent, agent_spawn, agent_wait, or subagent_run), always delegate through it and never through the native invoke_subagent, run_subagent, or manage_subagents; use native ones only if no pi delegation tool is listed, because native subagents run inside agy and are invisible to pi and anything watching it. Long-running bridge calls do not fail: after ~20 seconds the bridge answers STILL RUNNING with a callId; fetch the result with bridge_poll_result and poll until it lands. For work you already know is long, prefer exec_command's session-output pattern or background agents so you keep working while it runs.]";

export interface RunCommandGuardContext {
	active: boolean;
	serverName?: string;
}

function toolPriorityNote(mode: string | undefined, guard?: RunCommandGuardContext): string {
	if (mode === "tui") return TOOL_PRIORITY_NOTE;
	const replacement = guard?.active
		? `Native run_command is refused in non-interactive sessions; use the Pi bash bridge tool (${guard.serverName ? `${guard.serverName}/bash; mcp_${guard.serverName}_bash` : "bash"}) for every shell command, passing its timeout argument (in seconds) for long work.`
		: "For work you already know is long, run commands in the foreground within the turn.";
	return TOOL_PRIORITY_NOTE.replace(
		"For work you already know is long, prefer exec_command's session-output pattern or background agents so you keep working while it runs.",
		replacement,
	);
}

/** Assemble the full agy prompt: system prompt block, pi-side digest, user
 *  prompt. Empty parts are dropped. Pure; exported for unit testing.
 *  Pass systemPrompt only on a fresh conversation (see runTurnDriver). */
export function buildFullPrompt(
	systemPrompt: string | undefined,
	digest: string,
	prompt: string,
	mode?: string,
	guard?: RunCommandGuardContext,
): string {
	const parts: string[] = [];
	if (systemPrompt) {
		parts.push(`${SYSTEM_PROMPT_PREAMBLE}\n\n${systemPrompt}\n\n${toolPriorityNote(mode, guard)}\n\n${SYSTEM_PROMPT_END}`);
	}
	if (digest) {
		parts.push(`${DIGEST_PREAMBLE}\n\n${digest}`);
	}
	if (prompt) {
		parts.push(prompt);
	}
	return parts.join("\n\n---\n\n");
}

/** Stream-json inline fallback/retry uses the same portable instructions as the
 * carrier, without the ACP/legacy Pi-session preamble. */
function buildPortablePrompt(
	projection: string | undefined,
	digest: string,
	prompt: string,
	mode?: string,
	guard?: RunCommandGuardContext,
): string {
	const instructions = projection === undefined ? ""
		: [projection, toolPriorityNote(mode, guard), SYSTEM_PROMPT_END].filter(Boolean).join("\n\n");
	return [instructions, buildFullPrompt(undefined, digest, prompt)].filter(Boolean).join("\n\n---\n\n");
}

/** Flatten any message content shape (string or content-block array) to text.
 *  Drops images, thinking, and tool-call blocks. */
function blocksToText(content: unknown): string {
	if (typeof content === "string") return content;
	if (!Array.isArray(content)) return "";
	return content
		.filter(
			(b): b is { type: "text"; text: string } =>
				typeof b === "object" && b !== null && (b as { type?: string }).type === "text",
		)
		.map((b) => b.text)
		.join("\n");
}

/** A compaction summary arrives wrapped in pi's boilerplate prefix/suffix.
 *  Return just the summary body. */
function stripCompactionWrapping(t: string): string {
	const open = t.indexOf("<summary>");
	const close = t.lastIndexOf("</summary>");
	if (open >= 0 && close > open) return t.slice(open + "<summary>".length, close).trim();
	return t.trim();
}

const HANDOFF_PREAMBLE = "[Pi compacted this session. This is a fresh Antigravity conversation: use the summary and retained turns below for continuity. Do not repeat completed actions.]";
const HANDOFF_RETRY = "Antigravity compaction handoff is in progress or superseded; retry this turn.";
const HANDOFF_RESUME = "[Continue from the supplied compaction handoff and retained tool results. Do not repeat completed actions.]";
const HANDOFF_BYTES = 8000;
const PROMPT_SEPARATOR = "\n\n---\n\n";

function utf8Slice(text: string, budget: number, fromEnd = false): string {
	const bytes = Buffer.from(text);
	if (bytes.length <= budget) return text;
	let edge = fromEnd ? bytes.length - budget : budget;
	// A continuation byte can never start a UTF-8 code point.
	while (edge > 0 && edge < bytes.length && (bytes[edge]! & 0xc0) === 0x80) edge += fromEnd ? 1 : -1;
	return (fromEnd ? bytes.subarray(edge) : bytes.subarray(0, edge)).toString();
}

// Pi 1.6 convertToLlm projects compactionSummary as one user text block with
// this exact prefix and suffix, without carrying its former role or metadata.
const PI_SUMMARY_PREFIX = "The conversation history before this point was compacted into the following summary:\n\n<summary>\n";
const PI_SUMMARY_SUFFIX = "\n</summary>";

/** Match only Pi's canonical projection position against the event snapshot. */
function checkpointIndex(messages: Message[], checkpoint?: CompactionCheckpoint): number {
	if (!checkpoint) return -1;
	const first = messages.findIndex(message => message.role !== "system");
	const projected = messages[first];
	return projected?.role === "user" && projected.timestamp === new Date(checkpoint.timestamp).getTime() &&
		blocksToText(projected.content) === PI_SUMMARY_PREFIX + checkpoint.summary + PI_SUMMARY_SUFFIX ? first : -1;
}

function prepareHandoff(context: TranscriptContext, engine: "acp" | "stream-json", excludeToolCallIds: ReadonlySet<string>, checkpoint?: CompactionCheckpoint) {
	const summary = checkpoint?.summary.trim();
	const retained = context.messages.slice(checkpointIndex(context.messages, checkpoint) + 1);

	const parts: string[] = [];
	for (const message of retained.slice(0, userSuffixStart(retained))) {
		if (message.role === "toolResult" && excludeToolCallIds.has(message.toolCallId)) continue;
		if (message.role === "system") continue;
		const text = blocksToText(message.content).trim();
		if (!text) continue;
		const label = message.role === "assistant" ? `assistant from ${message.provider}`
			: message.role === "toolResult" ? `tool result: ${message.toolName}${message.isError ? " (error)" : ""}` : "earlier user message";
		parts.push(`[${label}]\n${text}`);
	}
	const retainedContext = { ...context, messages: retained };
	if (!summary && !parts.length) return { context: retainedContext, text: "" };
	const lastRole = retained.at(-1)?.role;
	const resume = (lastRole === "assistant" || lastRole === "toolResult") &&
		!extractUserPrompt(retainedContext) && extractImages(retainedContext, engine).length === 0 ? HANDOFF_RESUME : undefined;
	const sep = "\n\n";
	const label = "[pi compaction summary]\n";
	const remaining = HANDOFF_BYTES - Buffer.byteLength(HANDOFF_PREAMBLE + sep + PROMPT_SEPARATOR + (resume ?? ""));
	const summaryPart = summary ? label + utf8Slice(summary, (parts.length ? Math.floor(remaining / 2) : remaining) - Buffer.byteLength(label)) : "";
	const tail = utf8Slice(parts.join(sep), remaining - Buffer.byteLength(summaryPart + (summaryPart ? sep : "")), true);
	return { context: retainedContext, resume, text: [HANDOFF_PREAMBLE, summaryPart, tail].filter(Boolean).join(sep) };
}

export interface DigestOptions {
	/** Provider id whose assistant turns are already in agy's own DB and so
	 *  must be skipped to avoid double-counting. Default "antigravity". */
	ownProvider?: string;
	/** Soft cap on the digest body (0 = unbounded). Default 8000. */
	maxChars?: number;
	/** Exclude the whole final contiguous user suffix instead of only the last
	 *  message. Stream-json uses this because that suffix is sent as one prompt. */
	excludeTrailingUserSuffix?: boolean;
	/** Bridge results already have an ownership-scoped delivery channel. */
	excludeToolCallIds?: ReadonlySet<string>;
}

/** Build a delta digest of pi-side context agy was not spawned for: the most
 *  recent compaction summary plus turns since the watermark that were not
 *  produced by this provider. Pure: no I/O. Exported for unit testing.
 *
 *  Delta, not replay: skip our own assistant turns (provider === ownProvider)
 *  and clamp the window to after any compaction (pre-compaction detail is
 *  either already in agy's DB or summarized by the injected summary).
 *
 *  Fidelity note: other-provider assistant turns contribute only their text
 *  blocks; tool-call and thinking blocks are dropped. The intent (which tool)
 *  is lost, but their results still surface separately as toolResult messages. */
export function buildContextDigest(
	messages: Message[],
	watermark: number,
	opts: DigestOptions = {},
): string {
	const own = opts.ownProvider ?? "antigravity";
	const maxChars = opts.maxChars ?? 8000;
	if (messages.length === 0) return "";

	let summaryPart: string | null = null;
	const deltaParts: string[] = [];
	// Stream-json sends the entire final user suffix as the prompt. The digest
	// must inspect only the prefix before that suffix, or a compaction summary
	// inside the suffix would be sent once in each channel. ACP leaves this at
	// the full transcript to preserve its legacy behavior.
	const digestPrefixEnd = opts.excludeTrailingUserSuffix
		? userSuffixStart(messages)
		: messages.length;

	// 1. Most-recent pre-suffix compaction summary (it is never in agy's DB,
	//    so it is safe and high-value to inject).
	let lastCompactionIdx = -1;
	for (let i = digestPrefixEnd - 1; i >= 0; i--) {
		const m = messages[i];
		if (m.role !== "user") continue;
		const t = blocksToText(m.content);
		if (t.includes(COMPACTION_MARKER)) {
			lastCompactionIdx = i;
			summaryPart = `[pi compaction summary]\n${stripCompactionWrapping(t)}`;
			break;
		}
	}

	// 2. Delta since the watermark, excluding the current prompt. Stream-json
	//    sends its entire final user suffix as the prompt, while the legacy
	//    behavior (including ACP) excludes only the last message.
	let start = Math.max(0, Math.floor(watermark));
	if (lastCompactionIdx >= 0) start = Math.max(start, lastCompactionIdx + 1);
	const end = opts.excludeTrailingUserSuffix
		? digestPrefixEnd
		: Math.max(0, messages.length - 1);
	for (let i = start; i < end; i++) {
		const m = messages[i];
		if (m.role === "assistant") {
			if (m.provider === own) continue; // our own turn: already in agy's DB
			const t = blocksToText(m.content).trim();
			if (!t) continue;
			deltaParts.push(`[assistant turn from ${m.provider}]\n${t}`);
		} else if (m.role === "user") {
			const t = blocksToText(m.content);
			if (t.includes(COMPACTION_MARKER)) continue; // injected as summaryPart
			if (!t.trim()) continue;
			deltaParts.push(`[earlier user message]\n${t}`);
		} else if (m.role === "toolResult") {
			const id = (m as { toolCallId?: string }).toolCallId;
			if (id && opts.excludeToolCallIds?.has(id)) continue;
			const t = blocksToText(m.content).trim();
			deltaParts.push(
				`[tool result: ${m.toolName}${m.isError ? " (error)" : ""}]\n${t || "(no text output)"}`,
			);
		}
	}

	// Assemble. The compaction summary is always kept intact (it is the
	// canonical compressed history). The DELTA is truncated from the newest end
	// backward when over budget: recent context matters more for continuity
	// than older detail, so drop the oldest delta first. If even the newest
	// single item exceeds the budget, keep its tail slice.
	const SEP = "\n\n";
	const MARKER = "[truncated]";
	let delta = deltaParts.join(SEP);
	if (maxChars > 0) {
		const budget = Math.max(0, maxChars - (summaryPart ? summaryPart.length + SEP.length : 0));
		if (delta.length > budget) {
			const kept: string[] = [];
			let used = 0;
			for (let i = deltaParts.length - 1; i >= 0; i--) {
				const cost = deltaParts[i].length + (kept.length > 0 ? SEP.length : 0);
				if (used + cost > budget) break;
				kept.unshift(deltaParts[i]);
				used += cost;
			}
			if (kept.length > 0) {
				delta = `${MARKER}\n${kept.join(SEP)}`;
			} else {
				const room = Math.max(0, budget - MARKER.length - 1);
				delta = room > 0 ? `${MARKER}\n${deltaParts[deltaParts.length - 1].slice(-room)}` : "";
			}
		}
	}

	return [summaryPart, delta]
		.filter((s): s is string => typeof s === "string" && s.length > 0)
		.join(SEP);
}

/** Build a fresh AssistantMessage shell for this turn. Mutated as blocks
 *  stream; passed as `partial` with every event. */
function newAssistant(model: Model<Api>): AssistantMessage {
	return {
		role: "assistant",
		content: [],
		api: model.api,
		provider: model.provider,
		model: model.id,
		usage: zeroUsage(),
		stopReason: "stop",
		timestamp: Date.now(),
	};
}

/** Session key: prefer pi's sessionId (stable per conversation), fall back to
 *  cwd so a single pi process still resumes correctly when sessionId is absent. */
function sessionKey(
	options: SimpleStreamOptions | undefined,
	cwd: string,
	engine: "stream-json" | "acp",
): string {
	const sid = (options as { sessionId?: string } | undefined)?.sessionId;
	const base = sid && sid.length > 0 ? `sid:${sid}` : `cwd:${cwd}`;
	// Engine-scoped keys (plan 9.4): one ACP turn must never touch the stream
	// binding and vice versa. Un-suffixed keys = stream-json, byte-compatible with
	// every store that predates the ACP engine.
	return base + (engine === "acp" ? "@acp" : "");
}

/** Called only after Pi committed a compaction. */
export function rotateAgySession(store: SessionStore, sessionId: string, cwd: string, engine: "stream-json" | "acp", checkpoint?: CompactionCheckpoint): void {
	const previous = store.rotate(sessionKey({ sessionId }, cwd, engine), checkpoint);
	if (previous) stagedAgentByConversation.delete(previous.conversationId);
}

/** Track which content block is currently open so we close-on-switch.
 *  At most one of textIdx / thinkingIdx is non-null at a time. */
export interface BlockState {
	partial: AssistantMessage;
	textIdx: number | null;
	thinkingIdx: number | null;
	started: boolean;
	ended?: boolean;
	billedUsage?: AgyUsage;
	occupancy?: UsageOccupancy;
	beforeEmit?: () => void;
	/** The turn has only produced text that may still be a login notice. */
	holdNotice?: boolean;
	held?: string;
}

export interface NativeDisplayEvent {
	name: string;
	mcpServer?: string;
	status: "started" | "completed" | "failed";
	/** Bridge callId from poll args, resolved by the owning extension registry. */
	callId?: string;
	path?: string;
	command?: string;
	output?: string;
	diff?: string;
}

export interface HelperConnection {
	driver: TurnDriver;
	dispose(): Promise<void>;
}

export interface StreamSimpleDeps {
	createHelper?: (engine: "stream-json" | "acp", signal: AbortSignal) => Promise<HelperConnection>;
	/** Latest structured Pi prompt options for this extension's agent run. */
	getSystemPromptOptions?: () => BuildSystemPromptOptions | undefined;
	/** Current Pi extension session mode; missing modes are non-interactive. */
	getSessionMode?: () => string | undefined;
	/** Shared run_command guard state and server name for the tool-priority note. */
	getRunCommandGuard?: () => RunCommandGuardContext;
	/** Lazy instance startup. Returns a shutdown-generation guard checked
	 *  synchronously before the selected engine can spawn or open a session. */
	beforeStart?: () => Promise<(() => void) | void>;
	entries: AgyModelEntry[];
	store: SessionStore;
	/** Stream-json driver (the tested default engine). Turns run on the
	 *  driver and bridge calls park as toolUse round-trips. Required with
	 *  roundTrips. */
	driver?: TurnDriver;
	/** Official-server ACP engine. Opt-in via config.engine = "acp"; when
	 *  absent the config switch falls back to the stream driver. */
	acpDriver?: TurnDriver;
	roundTrips?: ToolRoundTrips;
	/** Replay store for the display-only antigravity wrapper tool. Required
	 *  for native re-exec and wrapper cards; without it tool steps render as
	 *  thinking labels only. */
	replay?: WrapperReplay;
	/** Whether a pi tool is active in the session; native re-exec toolCalls
	 *  are only emitted for active builtins (else the wrapper). */
	nativeActive?: (name: string) => boolean;
	/** Engine latched at extension load. When omitted, the per-call config
	 *  read decides (tests); production wiring always passes it so a
	 *  mid-session config flip cannot move one side of a parked turn. */
	engine?: "stream-json" | "acp";
	/** Output-only ACP tool events; persisted as TUI entries, never sent to
	 *  Antigravity or dispatched through Pi's executable tools. */
	onNativeEvent?: (event: NativeDisplayEvent) => void;
	/** Subagent roster (both engines); folded from every activity. */
	roster?: SubagentRoster;
	/** Daily file log sink (src/daily-log.ts). Records pre-dispatch turn
	 *  errors that never create a driver turn (and so never reach onTurnEnd). */
	log?: (event: string, data?: unknown, level?: "debug" | "info" | "warn" | "error") => void;
}

// --- G9: no-patch pi-tool round-trips -----------------------------------------
//
// The MCP bridge's onToolCall parks the call here instead of executing it:
// the pending call is injected into the live driver turn as a bridge_call
// activity, the provider ends the pi assistant message with stopReason
// "toolUse" for the REAL pi tool, and pi's own loop executes it (native
// cards, permissions, hooks). The toolResult arrives in the NEXT stream
// call's context; resolve() then completes the parked MCP HTTP response and
// agy continues its still-running turn. No pi patch, no privileged API.

const BRIDGE_TIMEOUT_MS = 480_000;
/** Bounded memory of failed bridge parks (late-delivery tombstones). */
const MAX_PARK_TOMBSTONES = 64;

/** One MCP tool-result content block: text always; image blocks carry base64
 *  pixels and ride to the model on BOTH engines (ACP probe 2026-09-05;
 *  stream-json probe 2026-09-07: the CLI's MCP client delivers tool-result
 *  image content to the model). */
export interface BridgeContentBlock {
	type: string;
	text?: string;
	data?: string;
	mimeType?: string;
}

export interface BridgeCallResultShape {
	content: BridgeContentBlock[];
	isError: boolean;
}

/** Early-ack sentinel: onToolCall settles with this when the pi tool is still
 *  running after escalateAfterMs (~20s). agy's MCP client abandons a
 *  tools/call HTTP request at ~180s (observed; see ACP-PROTOCOL-REFERENCE), so
 *  slow calls must not hold the request. The bridge answers with
 *  formatEscalatedAck and the real result arrives via bridge_poll_result (or,
 *  if agy never polls, the late-delivery path). */
export interface BridgeEscalation {
	escalated: true;
	callId: string;
	name: string;
}

export const POLL_TOOL_NAME = "bridge_poll_result";

/** Default quiet period before a park escalates to a poll handle. Well under
 *  agy's ~180s request deadline; fast tools never see it. */
export const ESCALATE_AFTER_MS = 20_000;
/** Synchronous window for delegation-shaped tools. pi subagents commonly run
 *  30-120s (issue #6) and orchestrators expect a plain tool result; past this
 *  they escalate to the poll path. The ceiling stays under agy's ~180s
 *  tools/call abandonment, which would kill the request with no result and no
 *  poll handle. */
export const DELEGATION_ESCALATE_MS = 120_000;

/** Names that get the long synchronous window: pi's agent_spawn/agent_wait
 *  family, subagent_run-style tools, *delegate*, and the Claude Code-style
 *  exact name "Agent" (start-anchored stem so incidental agent_ substrings
 *  elsewhere in a name keep the fast ack). Human-gated tools
 *  (ask_user_question) deliberately stay on the fast ack: their poll path is
 *  load-bearing for permission flows. */
const DELEGATION_NAME_RE = /subagent|delegate|^agent(_|$)/i;

/** Per-call escalation threshold. Config can add extra long-running names
 *  (escalateLongTools). */
export function defaultEscalateAfterMs(name: string, extraLongNames: readonly string[] = []): number {
	return DELEGATION_NAME_RE.test(name) || extraLongNames.includes(name) ? DELEGATION_ESCALATE_MS : ESCALATE_AFTER_MS;
}
/** Escalated parks carry a longer TTL: human-gated tools (commit previews,
 *  permission dialogs) legitimately block for many minutes. */
export const ESCALATED_TIMEOUT_MS = 1_800_000;
/** Human-decision budget for one parked approval (docs/TODO.md 2.5). Same
 *  envelope as the G9 park; the staged hook timeout exceeds it with margin
 *  (approval-hook.stagedTimeoutSeconds). Exported: the extension needs the
 *  same number for hooks.json staging and the hook script deadline. */
export const APPROVAL_PARK_MS = BRIDGE_TIMEOUT_MS;

export interface PollView {
	state: "running" | "done" | "failed";
	name: string;
	text?: string;
	isError?: boolean;
	reason?: string;
	images?: Array<{ data: string; mimeType: string }>;
	/** Delivered by a terminal poll answer or a dispatched late prompt.
	 *  A pending reservation is not delivery; poll() stays pure. */
	delivered?: boolean;
	/** The originating handle's conversation, learned from its own outcome
	 *  even if a first-turn park returned before the provider's store.set. */
	conversationId?: string;
}

type ClaimedResult = PollView & { callId: string; bindingOrigin?: BindingOrigin };

// A handoff that parked without an observed identity released its claim. Its
// continuation still acknowledges Pi's tools, but cannot publish that abandoned binding.
const unboundHandoffTurns = new WeakSet<TurnHandle["outcome"]>();
interface TurnDispatchStamp {
	readonly origin: BindingOrigin;
	readonly requestedConversation: string | null;
	publishedConversation?: string;
}
// All driver wrappers for one dispatch share the outcome promise, even
// after the driver clears its active handle before resolving settlement.
const handleDispatches = new WeakMap<TurnHandle["outcome"], TurnDispatchStamp>();
function originOf(handle: TurnHandle): BindingOrigin | undefined {
	return handle.bindingOrigin ?? handleDispatches.get(handle.outcome)?.origin;
}

/** A park's immutable origin; only THAT handle's outcome can bind its route.
 *  The object outlives pending entries and is never rebound after session reset. */
interface RoundTripOwner {
	readonly handle: TurnHandle;
	readonly driver: TurnDriver;
	conversationId?: string;
}

function captureRoundTripOwner(driver: TurnDriver): RoundTripOwner | undefined {
	const handle = driver.activeHandle;
	if (!handle) return undefined;
	const owner: RoundTripOwner = { handle, driver };
	void handle.outcome.then(outcome => { owner.conversationId = outcome.conversationId; }, () => {});
	return owner;
}

/** Escalated bridge calls. Bounded: past the cap, oldest settled entries
 *  evict first (a running call is never evicted while a newer one is). */
export class EscalationRegistry {
	#calls = new Map<string, Omit<PollView, "conversationId"> & { owner?: RoundTripOwner }>();
	#claims = new Set<string>();
	#trim(): void {
		// Soft cap: only settled entries evict. Evicting a RUNNING call would
		// strand its result (settle becomes a no-op, poll reports unknown), so
		// saturating the cap with in-flight calls grows the map instead.
		// Delivered entries evict first: an undelivered result still has a
		// recovery path (redelivery), a delivered one only serves late polls.
		while (this.#calls.size > MAX_PARK_TOMBSTONES) {
			const settled = [...this.#calls.entries()].filter(([, e]) => e.state !== "running");
			const victim = (settled.find(([, e]) => e.delivered) ?? settled[0])?.[0];
			if (victim === undefined) break;
			this.#calls.delete(victim);
			this.#claims.delete(victim);
		}
	}
	escalate(callId: string, name: string, owner?: RoundTripOwner): void {
		this.#calls.set(callId, { name, state: "running", owner });
		this.#trim();
	}
	settleDone(callId: string, text: string, isError: boolean, images: Array<{ data: string; mimeType: string }> = [], reason?: string): void {
		const e = this.#calls.get(callId);
		if (!e) return;
		e.state = "done";
		e.text = text;
		e.isError = isError;
		if (reason) e.reason = reason;
		if (images.length > 0) e.images = images;
		this.#trim();
	}
	settleFailed(callId: string, reason: string): void {
		const e = this.#calls.get(callId);
		if (!e) return;
		e.state = "failed";
		e.reason = reason;
		this.#trim();
	}
	poll(callId: string): PollView | undefined {
		const e = this.#calls.get(callId);
		if (!e) return undefined;
		const { owner, ...view } = e;
		return owner ? { ...view, conversationId: owner.conversationId } : view;
	}

	/** Commit delivery through a terminal poll answer or a dispatched late
	 *  prompt. Running entries and unknown ids are a no-op. */
	markDelivered(callId: string): boolean {
		const e = this.#calls.get(callId);
		if (!e || e.state === "running") return false;
		e.delivered = true;
		this.#claims.delete(callId);
		return true;
	}

	/** Reserve a done-but-undelivered result without marking delivery. The
	 *  dispatching provider commits it with markDelivered; a failed start
	 *  releases it with unclaim. Failed parks are excluded until their real
	 *  toolResult arrives through the tombstone path and becomes done. */
	claimUndelivered(callId: string): ClaimedResult | undefined {
		const e = this.#calls.get(callId);
		if (!e || e.state !== "done" || e.delivered || this.#claims.has(callId)) return undefined;
		e.delivered = false;
		this.#claims.add(callId);
		return { ...this.poll(callId)!, callId, bindingOrigin: e.owner && originOf(e.owner.handle) };
	}

	/** Registry-wide sweep: claim every done-but-undelivered result. A
	 *  toolResult is consumed by its own pass (resolve deletes the pending
	 *  entry), so a strand that survives its first pass can only be found
	 *  here, not in a later pass's results. Failed escalations stay with the
	 *  tombstone path. */
	claimAllUndelivered(): ClaimedResult[] {
		const out: ClaimedResult[] = [];
		for (const callId of this.#calls.keys()) {
			const claimed = this.claimUndelivered(callId);
			if (claimed) out.push(claimed);
		}
		return out;
	}

	/** Release a claim whose delivery failed to start (driver.run threw): the
	 *  result returns to the undelivered pool for the next recovery pass. */
	unclaim(callId: string): void {
		// A concurrent terminal poll is real delivery; releasing a reservation
		// must never undo it.
		this.#claims.delete(callId);
	}

	clear(): string[] {
		const ids = [...this.#calls.keys()];
		this.#calls.clear();
		this.#claims.clear();
		return ids;
	}
}

export function formatEscalatedAck(e: BridgeEscalation): BridgeCallResultShape {
	return {
		content: [
			{
				type: "text",
				text: [
					`STILL RUNNING: the pi tool "${e.name}" has not finished yet.`,
					`Call ${POLL_TOOL_NAME} with callId "${e.callId}" to get the result. Poll again if it still reports running; you may do other work between polls.`,
					"Do NOT end your turn while this call is unresolved: keep polling until it reports done or failed. Ending the turn strands the result.",
				].join("\n"),
			},
		],
		isError: false,
	};
}

export function formatPollAnswer(callId: string, view: PollView | undefined): BridgeCallResultShape {
	if (!view) {
		return {
			content: [
				{
					type: "text",
					text: `Error: no escalated bridge call "${callId}". It either finished within the first seconds (its result is in your original tool result) or the callId is wrong.`,
				},
			],
			isError: true,
		};
	}
	if (view.state === "running") {
		return {
			content: [{ type: "text", text: `STILL RUNNING: "${view.name}" (callId ${callId}) has not finished. Poll again later.` }],
			isError: false,
		};
	}
	if (view.state === "failed") {
		return {
			content: [{ type: "text", text: `Error: bridge call "${view.name}" (callId ${callId}) failed: ${view.reason}` }],
			isError: true,
		};
	}
	return {
		content: [
			...(view.images ?? []).map((i) => ({ type: "image", data: i.data, mimeType: i.mimeType })),
			{ type: "text", text: view.text || "(no output)" },
		],
		isError: view.isError ?? false,
	};
}

interface PendingRoundTrip {
	/** Captured when the park is created; never borrowed from a later turn. */
	owner?: RoundTripOwner;
	/** "bridge": parked MCP HTTP call; resolve() completes it.
	 *  "rt": native re-exec / wrapper round-trip; pi already executed, the
	 *  toolResult only confirms continuation, nothing remote to settle.
	 *  "approval": parked approval gate decision; resolve() maps the shadow
	 *  tool result to allow/deny and completes the /approval ticket. */
	kind: "bridge" | "rt" | "approval";
	name: string;
	/** Approval entries only: the agy native tool this decision is for. */
	nativeName?: string;
	/** Approval entries only: park start, for the latency audit field. */
	started?: number;
	resolve?: (r: BridgeCallResultShape | BridgeEscalation) => void;
	reject?: (e: Error) => void;
	timer?: NodeJS.Timeout;
	/** Set when the early-ack fired: the HTTP request was answered with a poll
	 *  handle, so the settling value must go to the registry, not the socket. */
	escalated?: boolean;
	escalateTimer?: NodeJS.Timeout;
	onAbort?: () => void;
	signal?: AbortSignal;
}

/** Replay store for the display-only `antigravity` wrapper tool. The
 *  provider records each mutating agy step's output before emitting the
 *  toolUse; the wrapper tool's execute() returns it, so pi renders a real
 *  toolCall/toolResult pair without re-running anything. */
export class WrapperReplay {
	#map = new Map<string, string>();
	set(key: string, output: string): void {
		this.#map.set(key, output);
	}
	get(key: string): string | undefined {
		return this.#map.get(key);
	}
	/** Single-use consume: wrapper execute() takes the entry so stale outputs
	 *  cannot be enumerated by later callers and the map cannot grow unbounded. */
	take(key: string): string | undefined {
		const v = this.#map.get(key);
		this.#map.delete(key);
		return v;
	}
	get size(): number {
		return this.#map.size;
	}
}

interface ParkedUsageCursor {
	billed?: AgyUsage;
	parked?: { occupancy?: UsageOccupancy };
	claimed?: true;
}

interface DeferredBilling {
	model: string;
	usage: AgyUsage;
}

/** Reconcile settled parked prompts by Pi session, not by agy binding. No
 *  recovery path reads a stale handle's activity buffer or dispatches it. */
class ParkedUsageLedger {
	#cursors = new WeakMap<TurnHandle["outcome"], ParkedUsageCursor>();
	#ready = new Map<string, Map<ParkedUsageCursor, DeferredBilling>>();

	resume(key: string, handle: TurnHandle) {
		let cursor = this.#cursors.get(handle.outcome);
		if (!cursor) {
			cursor = {};
			this.#cursors.set(handle.outcome, cursor);
		}
		const occupancy = cursor.parked?.occupancy;
		cursor.parked = undefined;
		const ready = this.#ready.get(key);
		ready?.delete(cursor);
		if (ready?.size === 0) this.#ready.delete(key);
		return { cursor, occupancy };
	}

	park(key: string, handle: TurnHandle, cursor: ParkedUsageCursor, occupancy: UsageOccupancy | undefined, model: string): void {
		const parked = { occupancy };
		cursor.parked = parked;
		if (cursor.claimed) return;
		const ready = this.#ready;
		void handle.outcome.then(({ usage }: { usage?: AgyUsage }) => {
			// A normal continuation took ownership, or the Pi session shut down.
			if (!usage || cursor.parked !== parked || this.#ready !== ready) return;
			const billed = cursor.billed;
			const remaining: AgyUsage = {
				input_tokens: Math.max(0, (usage.input_tokens ?? 0) - (billed?.input_tokens ?? 0)),
				output_tokens: Math.max(0, (usage.output_tokens ?? 0) - (billed?.output_tokens ?? 0)),
				cache_read_tokens: Math.max(0, (usage.cache_read_tokens ?? 0) - (billed?.cache_read_tokens ?? 0)),
				cache_write_tokens: Math.max(0, (usage.cache_write_tokens ?? 0) - (billed?.cache_write_tokens ?? 0)),
			};
			if (!Object.values(remaining).some(n => n > 0)) return;
			const pending = ready.get(key) ?? new Map<ParkedUsageCursor, DeferredBilling>();
			pending.set(cursor, { model, usage: remaining });
			ready.set(key, pending);
		}, () => {});
	}

	claim(key: string): Iterable<DeferredBilling> {
		const pending = this.#ready.get(key);
		if (!pending) return [];
		this.#ready.delete(key);
		for (const cursor of pending.keys()) cursor.claimed = true;
		return pending.values();
	}

	clear(): void {
		this.#ready = new Map();
		this.#cursors = new WeakMap();
	}
}

export class ToolRoundTrips {
	readonly parkedUsage = new ParkedUsageLedger();
	#pending = new Map<string, PendingRoundTrip>();
	/** Failed bridge parks: the pi tool keeps running and its toolResult will
	 *  arrive with the park already gone. Bounded; consumed by the
	 *  late-delivery path (see buildLateResultPrompt). */
	#dead = new Map<string, { name: string; reason: string; owner?: RoundTripOwner }>();
	#escalations = new EscalationRegistry();
	// Keep only ownership stamps for the extension lifetime, independently of
	// poll eviction. Pi can project retained results long after a poll expires.
	#escalatedOrigins = new Map<string, BindingOrigin>();
	#escalateAfterMs: number | ((name: string) => number);
	#replayTtlMs: number;
	#replayEpoch = 0;
	// Original handles own unread buffers even after the driver clears active.
	#replayTurns = new Map<string, { handle: TurnHandle; ids: Set<string>; timer?: NodeJS.Timeout }>();
	#replayIds = new Map<string, string>();
	#getDriver: () => TurnDriver;
	#log: (s: string, d?: unknown, level?: "debug" | "info" | "warn" | "error") => void;
	/** Approval park controls (mcp-server handle). Assigned by the extension
	 *  only after at least one shadow tool is registered, so an approval
	 *  toolUse can never dispatch to the REAL builtin and execute locally. */
	#approvalPark?: ApprovalParkApi;

	/** Accepts a driver or a getter: with two engines wired, the ACTIVE driver
	 *  is resolved at call time from config (plan §9.5). */
	constructor(
		driver: TurnDriver | (() => TurnDriver),
		log?: (s: string, d?: unknown, level?: "debug" | "info" | "warn" | "error") => void,
		opts: { escalateAfterMs?: number | ((name: string) => number); replayTtlMs?: number } = {},
	) {
		this.#getDriver = typeof driver === "function" ? driver : () => driver;
		this.#log = (...args) => { emitLifecycle(() => log?.(...args)); };
		this.#escalateAfterMs = opts.escalateAfterMs ?? defaultEscalateAfterMs;
		this.#replayTtlMs = opts.replayTtlMs ?? 10 * 60_000;
	}

	get pendingIds(): string[] {
		return [...this.#pending.keys()];
	}

	/** Live bridge parks for this underlying turn, including queued activities. */
	pendingBridgeParks(name: string, outcome: TurnHandle["outcome"]): object[] {
		return [...this.#pending.values()].filter(entry =>
			entry.kind === "bridge" && entry.name === name && entry.owner?.handle.outcome === outcome,
		);
	}

	get replayEpoch(): number {
		return this.#replayEpoch;
	}

	/** Pending parks plus settled replay markers, for continuation matching. */
	get continuationIds(): string[] {
		return [...new Set([...this.#pending.keys(), ...this.#replayIds.keys()])];
	}

	/** A live park can re-enter only its originating handle, not whichever
	 *  conversation happens to be active when its toolResult arrives. */
	continuationHandle(ids: string[]): TurnHandle | undefined {
		for (const id of ids) {
			const entry = this.#pending.get(id);
			const owner = entry?.owner;
			if (owner && owner.driver.reentry()?.outcome === owner.handle.outcome) return owner.handle;
		}
		return undefined;
	}

	/** Find live replay without consuming markers for a rejected contender. */
	liveReplayIds(ids: string[]): string[] {
		const active = this.#getDriver().activeHandle;
		if (!active) return [];
		const handle = this.#replayTurns.get(active.id)?.handle;
		return handle?.outcome === active.outcome ? ids.filter(id => this.#replayIds.get(id) === active.id) : [];
	}

	replayHandle(id: string): TurnHandle | undefined {
		const turnId = this.#replayIds.get(id);
		return turnId === undefined ? undefined : this.#replayTurns.get(turnId)?.handle;
	}

	resultOwnerHandle(id: string): TurnHandle | undefined {
		return this.replayHandle(id) ?? this.#pending.get(id)?.owner?.handle ?? this.#dead.get(id)?.owner?.handle;
	}

	/** Take the original handle for a matching replay, active or settled. */
	takeReplay(ids: string[]): TurnHandle | undefined {
		const turnId = ids.map(id => this.#replayIds.get(id)).find(id => id !== undefined);
		if (turnId === undefined) return undefined;
		const turn = this.#replayTurns.get(turnId);
		if (!turn) return undefined;
		for (const id of ids) {
			if (this.#replayIds.get(id) !== turnId) continue;
			this.#replayIds.delete(id);
			turn.ids.delete(id);
		}
		if (turn.ids.size === 0) {
			if (turn.timer) clearTimeout(turn.timer);
			this.#replayTurns.delete(turnId);
		}
		return turn.handle;
	}

	#dropReplay(turnId: string): void {
		const turn = this.#replayTurns.get(turnId);
		if (!turn) return;
		if (turn.timer) clearTimeout(turn.timer);
		for (const id of turn.ids) {
			this.#replayIds.delete(id);
			this.#pending.delete(id);
		}
		this.#replayTurns.delete(turnId);
	}

	/** Session shutdown must not carry replay handles into the next session. */
	clearReplayTurns(): void {
		this.#replayEpoch++;
		for (const id of this.#replayTurns.keys()) this.#dropReplay(id);
	}

	/** Call ids whose park already failed (tombstones). */
	get deadIds(): string[] {
		return [...this.#dead.keys()];
	}

	/** Take and clear the tombstone for a failed park, if any. */
	consumeDead(toolCallId: string): { name: string; reason: string } | undefined {
		const dead = this.#dead.get(toolCallId);
		if (!dead) return undefined;
		this.#dead.delete(toolCallId);
		return { name: dead.name, reason: dead.reason };
	}

	/** Recover a failed park's real result into the same ownership-scoped
	 *  poll/sweep path. Never attach it to the current provider conversation. */
	resolveLate(toolCallId: string, text: string, isError: boolean, images: Array<{ data: string; mimeType: string }> = []): boolean {
		const dead = this.#dead.get(toolCallId);
		if (!dead) return false;
		this.#dead.delete(toolCallId);
		this.#registerEscalation(toolCallId, dead.name, dead.owner);
		this.#escalations.settleDone(toolCallId, text, isError, images, dead.reason);
		return true;
	}

	#registerEscalation(callId: string, name: string, owner?: RoundTripOwner): void {
		const origin = owner && originOf(owner.handle);
		if (origin) this.#escalatedOrigins.set(callId, origin);
		this.#escalations.escalate(callId, name, owner);
	}

	escalationOrigin(callId: string): BindingOrigin | undefined {
		return this.#escalatedOrigins.get(callId);
	}

	/** Poll view for an escalated or recovered failed call. Fast calls that
	 *  settle synchronously never need a poll handle. */
	poll(callId: string): PollView | undefined {
		return this.#escalations.poll(callId);
	}

	/** Commit a terminal poll answer or dispatched late prompt; poll() stays pure. */
	markDelivered(callId: string): boolean {
		return this.#escalations.markDelivered(callId);
	}

	/** Single-use claim of a settled-but-undelivered escalated result (the
	 *  model ended its turn instead of polling). */
	claimUndelivered(callId: string): ClaimedResult | undefined {
		return this.#escalations.claimUndelivered(callId);
	}

	/** Registry-wide sweep for done-but-undelivered results: a toolResult is
	 *  consumed by its own pass, so multi-pass strands are only findable
	 *  here. */
	claimAllUndelivered(): ClaimedResult[] {
		return this.#escalations.claimAllUndelivered();
	}

	/** Release a claim whose delivery failed to start. */
	unclaim(callId: string): void {
		this.#escalations.unclaim(callId);
	}

	/** Session shutdown, unlike turn end, must not re-deliver into the next
	 *  session. Cancel timers/listeners as well as the poll and sweep state. */
	clearEscalations(reason: string): void {
		for (const id of this.#escalations.clear()) this.#fail(id, reason);
		this.#dead.clear();
		this.parkedUsage.clear();
	}

	/** Wire the approval park (mcp-server handle.approvals). The extension
	 *  assigns this AFTER the shadow tools are registered; see onApproval. */
	set approvalPark(api: ApprovalParkApi | undefined) {
		this.#approvalPark = api;
	}

	/** Approval gate (docs/TODO.md 2.5): a PreToolUse hook parked a native agy
	 *  tool call. Interrupt the pi-side view of the still-running agy turn
	 *  with a toolUse for the SHADOW tool (same bridge_call mechanism as G9,
	 *  so both drivers pause their turn timers); pi's permission extensions
	 *  gate it, the shadow execute() consults the fallback policy, and the
	 *  arriving toolResult maps to the terminal decision (resolve()).
	 *  Every failure path denies fail-closed: an approval must never be
	 *  granted by accident. */
	onApproval(ticket: string, payload: ApprovalPayload): void {
		const deny = (reason: string): void => {
			this.#log("approval-denied-pre-park", { ticket, reason });
			this.#approvalPark?.resolve(ticket, { allow: false, reason });
		};
		if (!this.#approvalPark) return deny("shadow tools are not registered");
		const native = payload?.toolCall?.name;
		if (typeof native !== "string" || native.length === 0) return deny("approval payload has no tool name");
		const owner = captureRoundTripOwner(this.#getDriver());
		if (!owner) return deny("no active antigravity turn");
		const { handle } = owner;
		const args = (payload.toolCall.args && typeof payload.toolCall.args === "object"
			? payload.toolCall.args
			: {}) as Record<string, unknown>;
		const mapped = mapNativeToShadow(native, args);
		if ("deny" in mapped) return deny(mapped.deny);
		const entry: PendingRoundTrip = {
			kind: "approval",
			owner,
			name: mapped.shadow,
			nativeName: native,
			started: Date.now(),
			timer: setTimeout(() => {
				this.#failApproval(
					ticket,
					`approval gate timed out after ${Math.round(APPROVAL_PARK_MS / 1000)}s`,
					"timeout",
				);
			}, APPROVAL_PARK_MS),
		};
		this.#pending.set(ticket, entry);
		handle.pushExternal({
			type: "bridge_call",
			callId: ticket,
			name: mapped.shadow,
			args: {
				...mapped.input,
				[GATE_MARKER]: true,
				__agyTicket: ticket,
				__agyTool: native,
			},
		});
		this.#log("approval-parked", { ticket, native, shadow: mapped.shadow });
	}

	#kickOwner(entry: PendingRoundTrip | undefined): void {
		const owner = entry?.owner;
		if (owner && owner.driver.activeHandle?.id === owner.handle.id) owner.driver.kickIdle();
	}

	/** Settle a parked approval with a deny. Used by the park timeout and
	 *  failAll; the ticket is answered (fail closed) and the pending entry
	 *  dropped, so the late shadow tool result logs as approval-late. */
	#failApproval(ticket: string, reason: string, cause: "timeout" | "shutdown"): void {
		const entry = this.#pending.get(ticket);
		this.#pending.delete(ticket);
		if (entry?.timer) clearTimeout(entry.timer);
		const resolved = this.#approvalPark?.resolve(ticket, { allow: false, reason }) ?? false;
		this.#log(
			resolved ? `approval-${cause}` : "approval-late",
			{ ticket, native: entry?.nativeName, shadow: entry?.name, reason },
			resolved && cause === "timeout" ? "warn" : "debug",
		);
		this.#kickOwner(entry);
	}

	/** Fail all pending calls (driver recycle/shutdown path). Escalated bridge
	 *  calls are skipped: their HTTP request was already answered with a poll
	 *  handle, and the agy turn ending does NOT make the still-running pi tool
	 *  a failure. They settle through resolve(), their own 30m timer, or an
	 *  abort signal on the pi tool call. */
	failAll(reason: string): void {
		for (const id of [...this.#pending.keys()]) {
			const entry = this.#pending.get(id);
			if (entry?.kind === "approval") {
				this.#failApproval(id, reason, "shutdown");
				continue;
			}
			if (entry?.kind === "bridge" && entry.escalated) continue;
			this.#fail(id, reason);
		}
	}

	#fail(callId: string, reason: string): void {
		const entry = this.#pending.get(callId);
		if (!entry) return;
		if (entry.kind === "rt") {
			// Nothing to reject, but the entry must not leak past turn death.
			this.#pending.delete(callId);
			return;
		}
		this.#pending.delete(callId);
		clearTimeout(entry.timer);
		if (entry.escalateTimer) clearTimeout(entry.escalateTimer);
		if (entry.onAbort && entry.signal) entry.signal.removeEventListener("abort", entry.onAbort);
		this.#dead.set(callId, { name: entry.name, reason, owner: entry.owner });
		while (this.#dead.size > MAX_PARK_TOMBSTONES) {
			const oldest = this.#dead.keys().next().value;
			if (oldest === undefined) break;
			this.#dead.delete(oldest);
		}
		if (entry.escalated) this.#escalations.settleFailed(callId, reason);
		entry.reject!(new Error(reason));
		this.#kickOwner(entry);
		this.#log("round-trip-fail", { callId, name: entry.name, reason });
	}

	/** Park the MCP call: inject into the live agy turn. Fast calls settle
	 *  with the real BridgeCallResultShape. Calls still running after
	 *  escalateAfterMs settle with a BridgeEscalation sentinel instead: the
	 *  bridge answers the HTTP request with a poll handle while pi keeps
	 *  executing, so agy's ~180s request deadline is never hit. The real
	 *  result reaches agy via bridge_poll_result, or via the late-delivery
	 *  path if agy never polls. Fail-closed: timeout/abort still reject. */
	onToolCall = (
		callId: string,
		name: string,
		args: Record<string, unknown>,
		signal: AbortSignal,
	): Promise<BridgeCallResultShape | BridgeEscalation> => {
		const owner = captureRoundTripOwner(this.#getDriver());
		if (!owner) {
			return Promise.reject(
				new Error(
					"no active antigravity turn; the pi tool bridge only works while an antigravity model is streaming",
				),
			);
		}
		return new Promise<BridgeCallResultShape | BridgeEscalation>((resolve, reject) => {
			const timer = setTimeout(() => {
				this.#fail(callId, `pi tool round-trip timed out after ${BRIDGE_TIMEOUT_MS / 1000}s`);
			}, BRIDGE_TIMEOUT_MS);
			const onAbort = () => this.#fail(callId, "agy disconnected before the tool result arrived");
			signal.addEventListener("abort", onAbort, { once: true });
			const entry: PendingRoundTrip = { kind: "bridge", owner, name, resolve, reject, timer, onAbort, signal };
			const escalateAfterMs = typeof this.#escalateAfterMs === "function" ? this.#escalateAfterMs(name) : this.#escalateAfterMs;
			if (escalateAfterMs > 0) {
				entry.escalateTimer = setTimeout(() => {
					const e = this.#pending.get(callId);
					// Resolved (or failed) between arm and fire: nothing to escalate.
					if (!e || e.kind !== "bridge") return;
					e.escalated = true;
					// Human-gated calls (commit previews, permission dialogs) can
					// block far longer than the standard park TTL; re-arm generously.
					if (e.timer) {
						clearTimeout(e.timer);
						e.timer = setTimeout(() => {
							this.#fail(callId, `escalated bridge call timed out after ${ESCALATED_TIMEOUT_MS / 60_000} minutes`);
						}, ESCALATED_TIMEOUT_MS);
					}
					this.#registerEscalation(callId, e.name, e.owner);
					resolve({ escalated: true, callId, name: e.name });
				}, escalateAfterMs);
			}
			this.#pending.set(callId, entry);
			// Strip the internal marker fields from model-supplied args (peer
			// review 2026-09-07): a real bridge call must never arrive at the
			// shadow's gate branch with a forged __agyGate/__agyTicket.
			owner.handle.pushExternal({ type: "bridge_call", callId, name, args: stripMarkerFields(args) });
		});
	};

	/** Track a native re-exec or wrapper round-trip: pi executes the tool in
	 *  its own loop; the arriving toolResult only confirms continuation. */
	track(id: string, name: string, handle?: TurnHandle, epoch = this.#replayEpoch): void {
		if (epoch !== this.#replayEpoch) return;
		this.#pending.set(id, { kind: "rt", name });
		if (!handle) return;
		let turn = this.#replayTurns.get(handle.id);
		if (!turn) {
			turn = { handle, ids: new Set() };
			this.#replayTurns.set(handle.id, turn);
			const retained = turn;
			const settled = () => {
				if (this.#replayTurns.get(handle.id) !== retained) return;
				retained.timer = setTimeout(() => this.#dropReplay(handle.id), this.#replayTtlMs);
				retained.timer.unref?.();
			};
			void handle.outcome.then(settled, settled);
		}
		turn.ids.add(id);
		this.#replayIds.set(id, handle.id);
		while (this.#replayTurns.size > MAX_PARK_TOMBSTONES) {
			const oldest = this.#replayTurns.keys().next().value;
			if (oldest === undefined) break;
			this.#dropReplay(oldest);
		}
	}

	/** Complete a parked call from a pi toolResult message. Returns false when
	 *  the id matches nothing pending. Image blocks ride the result on both
	 *  engines (probe-verified on each); late-delivery prompts reattach their
	 *  images through the originating conversation's driver request. */
	resolve(
		toolCallId: string,
		text: string,
		isError: boolean,
		images: Array<{ data: string; mimeType: string }> = [],
	): boolean {
		const entry = this.#pending.get(toolCallId);
		if (!entry) return false;
		this.#pending.delete(toolCallId);
		clearTimeout(entry.timer);
		if (entry.escalateTimer) clearTimeout(entry.escalateTimer);
		if (entry.onAbort && entry.signal) entry.signal.removeEventListener("abort", entry.onAbort);
		if (entry.kind === "rt") {
			this.#log("round-trip-rt-done", { callId: toolCallId, name: entry.name, isError });
			return true;
		}
		if (entry.kind === "approval") {
			clearTimeout(entry.timer);
			this.#pending.delete(toolCallId);
			// Decision mapping (docs/TODO.md 2.5): block/error -> deny with the
			// text (pi turns a tool_call block into an error tool result, so both
			// paths land here); synthetic success -> allow.
			const decision: ApprovalDecision = isError
				? { allow: false, reason: text || `blocked by approval gate (${entry.nativeName})` }
				: { allow: true };
			const delivered = this.#approvalPark?.resolve(toolCallId, decision) ?? false;
			// Audit trail (docs/TODO.md 2.7): decision, source, latency.
			this.#log(
				delivered ? "approval-decision" : "approval-late",
				{
					ticket: toolCallId,
					native: entry.nativeName,
					shadow: entry.name,
					decision: decision.allow ? "allow" : "deny",
					source: isError ? "extension-block" : "policy",
					reason: decision.allow ? undefined : decision.reason,
					latencyMs: Date.now() - (entry.started ?? 0),
				},
				delivered ? "info" : "debug",
			);
			this.#kickOwner(entry);
			return true;
		}
		// Escalated call: the HTTP response already carried the poll handle, so
		// the result lands in the registry for the next bridge_poll_result. The
		// original promise settled with the sentinel; re-resolving is a silent
		// no-op, so gate it to keep that explicit.
		if (entry.escalated) {
			this.#escalations.settleDone(toolCallId, text, isError, images);
		} else {
			entry.resolve!({
				content: [
					...images.map((i) => ({ type: "image", data: i.data, mimeType: i.mimeType })),
					{ type: "text", text },
				],
				isError,
			});
		}
		this.#kickOwner(entry);
		this.#log("round-trip-resolved", { callId: toolCallId, name: entry.name, isError });
		return true;
	}
}

/** Image blocks of a tool result (pi's read on an image file, screenshots).
 *  Forwarded to agy as MCP image content (see BridgeContentBlock) on both
 *  engines. Size relies on pi's own inline-image resize cap upstream; no
 *  second cap here. */
function extractResultImages(content: unknown): Array<{ data: string; mimeType: string }> {
	if (!Array.isArray(content)) return [];
	return content
		.filter(
			(b): b is { type: "image"; data: string; mimeType: string } =>
				typeof b === "object" && b !== null && (b as { type?: string }).type === "image",
		)
		.map((b) => ({ data: b.data, mimeType: b.mimeType }))
		.filter((i) => typeof i.mimeType === "string" && typeof i.data === "string" && i.data.length > 0);
}

/** Extract toolResult messages whose toolCallId is still parked, as text plus
 *  any image blocks (forwarded as MCP image content on both engines). */
export function collectToolResults(
	messages: Message[],
	pendingIds: readonly string[],
): Array<{ toolCallId: string; text: string; isError: boolean; images: Array<{ data: string; mimeType: string }> }> {
	if (pendingIds.length === 0) return [];
	const pending = new Set(pendingIds);
	const out: Array<{ toolCallId: string; text: string; isError: boolean; images: Array<{ data: string; mimeType: string }> }> = [];
	for (const m of messages) {
		if (m.role !== "toolResult") continue;
		const id = (m as { toolCallId?: string }).toolCallId;
		if (!id || !pending.has(id)) continue;
		out.push({
			toolCallId: id,
			text: blocksToText(m.content).trim(),
			isError: m.isError === true,
			images: extractResultImages(m.content),
		});
	}
	return out;
}

export interface LateToolResult {
	name: string;
	reason: string;
	text: string;
	isError: boolean;
	images?: Array<{ data: string; mimeType: string }>;
}

/** Frame late tool results so agy treats them as the results its bridge calls
 *  never received (the round-trip died while the pi tool was still running,
 *  e.g. agy's ~180s MCP client timeout on tools/call). */
export function buildLateResultPrompt(late: LateToolResult[], userPrompt?: string): string {
	const blocks = late.map((r) =>
		[
			`pi tool "${r.name}": ${r.reason}.`,
			r.isError ? "The tool reported an error:" : "Result:",
			r.text.trim() || "(no output)",
		].join("\n"),
	);
	const header = "Late tool delivery: treat the following as the results of your earlier tool calls.";
	const body = [header, ...blocks].join("\n\n");
	return userPrompt ? `${body}\n\n${userPrompt}` : body;
}

// --- stream-json engine -------------------------------------------------------

export interface DriverDeps {
	getSystemPromptOptions?: StreamSimpleDeps["getSystemPromptOptions"];
	getSessionMode?: StreamSimpleDeps["getSessionMode"];
	getRunCommandGuard?: StreamSimpleDeps["getRunCommandGuard"];
	beforeStart?: StreamSimpleDeps["beforeStart"];
	driver: TurnDriver;
	roundTrips: ToolRoundTrips;
	replay?: WrapperReplay;
	nativeActive?: (name: string) => boolean;
	onNativeEvent?: (event: NativeDisplayEvent) => void;
	/** Subagent roster fold target (both engines; best-effort telemetry). */
	roster?: SubagentRoster;
	/** Active engine (config), for engine-scoped session keys. */
	engine: "stream-json" | "acp";
	/** Daily file log sink for pre-dispatch errors (see StreamSimpleDeps). */
	log?: (event: string, data?: unknown, level?: "debug" | "info" | "warn" | "error") => void;
}

/** Map one DriverActivity onto the open pi stream. Returns "parked" when the
 *  activity ended the pi call with a toolUse round-trip. */
export interface ActivityFeatures {
	beforePark?: () => void;
	contextWindow?: number;
	handle?: TurnHandle;
	replayEpoch?: number;
	replay?: WrapperReplay;
	nativeActive?: (name: string) => boolean;
	roundTrips?: ToolRoundTrips;
	engine?: "stream-json" | "acp";
	onNativeEvent?: (event: NativeDisplayEvent) => void;
	roster?: SubagentRoster;
	log?: DriverDeps["log"];
}

/** Process-wide counter: round-trip ids must never repeat across turns in
 *  one session transcript. */
let RT_SEQ = 0;
function nextRtId(kind: "nat" | "wrap"): string {
	return `${kind}-${++RT_SEQ}`;
}

const ZERO_BILLING = addBilling(undefined, {});

function renderUsage(blocks: BlockState, feats: ActivityFeatures, preview?: AgyUsage): void {
	if (!preview && !blocks.billedUsage && !blocks.occupancy) return;
	const billing = preview ? addBilling(blocks.billedUsage, preview) : blocks.billedUsage ?? ZERO_BILLING;
	toPiUsage(billing, blocks.partial.usage, blocks.partial.model, feats.log, feats.contextWindow, blocks.occupancy);
}

function applyDeferredBilling(blocks: BlockState, contextWindow: number, log: ActivityFeatures["log"], pending: Iterable<DeferredBilling>): void {
	const { usage } = blocks.partial;
	let { input, output, cacheRead, cacheWrite } = usage;
	for (const debt of pending) {
		// Always price the retired prompt from its raw counts and own model.
		const priced = zeroUsage();
		toPiUsage(debt.usage, priced, debt.model, log);
		usage.cost.input += priced.cost.input;
		usage.cost.output += priced.cost.output;
		usage.cost.cacheRead += priced.cost.cacheRead;
		usage.cost.cacheWrite += priced.cost.cacheWrite;
		usage.cost.total += priced.cost.total;
		input += priced.input;
		output += priced.output;
		cacheRead += priced.cacheRead;
		cacheWrite += priced.cacheWrite;
	}
	// The current prompt is already rendered with the S-6 clamp. Show the
	// deferred counts only if history still fits and Pi has a nonzero gauge
	// (otherwise Pi would infer occupancy from those counts). Leave them as
	// cost only when either overflow classification or occupancy could change.
	if (usage.totalTokens > 0 && Number.isFinite(contextWindow) && contextWindow > 0 && input + cacheRead <= contextWindow) {
		Object.assign(usage, { input, output, cacheRead, cacheWrite });
	}
}

/** ACP usage activities preview the current prompt; only its outcome bills. */
function commitAcpBilling(blocks: BlockState, feats: ActivityFeatures, usage?: AgyUsage): void {
	if (usage) blocks.billedUsage = addBilling(blocks.billedUsage, usage);
	renderUsage(blocks, feats);
}

/** Emit a complete toolCall block and end the pi call with toolUse.
 *  pi 0.86 restricts ToolCall.arguments to JSON-compatible values. */
function emitToolUse(
	stream: AssistantMessageEventStream,
	blocks: BlockState,
	id: string,
	name: string,
	args: Record<string, JsonValue>,
): void {
	if (blocks.ended) return;
	blocks.ended = true;
	blocks.beforeEmit?.();
	const partial = blocks.partial;
	closeThinking(stream, blocks);
	closeText(stream, blocks);
	const toolCall = { type: "toolCall" as const, id, name, arguments: args };
	partial.content.push(toolCall);
	const contentIndex = partial.content.length - 1;
	stream.push({ type: "toolcall_start", contentIndex, partial });
	stream.push({ type: "toolcall_end", contentIndex, toolCall, partial });
	partial.stopReason = "toolUse";
	stream.push({ type: "done", reason: "toolUse", message: partial });
	stream.end();
}

/** ACP edit-class tool names that carry a file-path arg and land the file on
 *  disk (observed live: edit_file, create_file, write_file on agy 1.5.11+). Read/execute tools also
 *  match the arg-shape heuristic but produce no diff (unchanged content), so
 *  the gate avoids mislabeling them as edits. */
const ACP_EDIT_TOOLS = new Set(["edit_file", "create_file", "write_to_file", "write_file"]);

/** File-path argument of an ACP edit tool (observed: `file_path`); other
 *  tool kinds (execute, read) don't carry one. Returns undefined for
 *  non-edit tools. Module-level: a declaration inside a switch case is
 *  bundled as a case-scoped `let`, so `tool_done` hit a TDZ error. */
function acpEditFileArg(args: Record<string, unknown>): string | undefined {
	for (const [k, v] of Object.entries(args)) {
		if (typeof v === "string" && v.trim() && /file|path/i.test(k)) return v;
	}
	return undefined;
}

/** Bridge callId arg of an MCP tool call (bridge_poll_result requires it). */
function callIdArg(args: Record<string, unknown>): string | undefined {
	const value = args.callId;
	return typeof value === "string" && value.length > 0 ? value : undefined;
}

export function consumeActivity(
	stream: AssistantMessageEventStream,
	blocks: BlockState,
	activity: DriverActivity,
	diffCtx: TurnDiffContext,
	cwd: string,
	feats: ActivityFeatures,
): "parked" | "continue" {
	const partial = blocks.partial;
	// Subagent roster folds BEFORE any rendering branch: pure in-memory
	// telemetry over the same activities both engines emit, and it must see
	// spawn/message/manage steps regardless of how they render.
	feats.roster?.fold(activity);
	if (activity.type !== "text" && activity.type !== "usage") releaseText(stream, blocks);
	switch (activity.type) {
		case "text":
			if (blocks.holdNotice) {
				blocks.held = (blocks.held ?? "") + activity.delta;
				// Trailing space never decides, so a run of it costs no rescans.
				if (activity.delta.trim() && !mayBecomeAuthNotice(blocks.held)) releaseText(stream, blocks);
			} else appendText(stream, blocks, activity.delta);
			return "continue";
		case "thought":
			// Stream-json: token count only (no body). ACP: thought TEXT deltas —
			// rendered through the same thinking block pipeline (9.2).
			if (typeof activity.delta === "string" && activity.delta.length > 0) {
				appendThinking(stream, blocks, activity.delta);
			}
			return "continue";
		case "usage":
			blocks.occupancy = {
				observed: activity.observedOccupancy,
				estimated: feats.engine === "acp" ? activity.usage.total_tokens : undefined,
			};
			if (feats.engine === "acp") renderUsage(blocks, feats, activity.usage);
			else {
				blocks.billedUsage = addBilling(blocks.billedUsage, activity.usage);
				renderUsage(blocks, feats);
			}
			return "continue";
		case "tool_start":
			// Transient status while Antigravity executes; no Pi tool call or
			// model-facing result is produced. Persist a card only on completion.
			if (feats.engine === "acp" && feats.onNativeEvent) {
				emitLifecycle(() => feats.onNativeEvent?.({ name: activity.name, mcpServer: activity.mcpServer, status: "started", callId: callIdArg(activity.args) }));
			}
			return "continue";
		case "tool_done": {
			// Gate C (ACP): the server already executed the tool; nothing parks.
			// Edit display has TWO paths on ACP:
			//   a) native diff in tool_call content[] (future builds / the
			//      permission-request flow carries it; phase-2 probe shape);
			//   b) RC01 with the auto policy sends NO content: the file simply
			//      lands on disk. Read it and diff against git HEAD - the same
			//      output the stream-json engine produces, one readFileSync.
			if (feats.engine === "acp") {
				const d = activity.diff;
				const editFile = ACP_EDIT_TOOLS.has(activity.name) ? acpEditFileArg(activity.args) : undefined;
				const file = d?.path ?? (editFile ? (path.isAbsolute(editFile) ? editFile : path.resolve(cwd, editFile)) : undefined);
				let diffText = d ? formatInlineDiff(d.oldText ?? "", d.newText) : undefined;
				if (!d && file) {
					let disk = "";
					try {
						disk = fs.readFileSync(file, "utf8");
					} catch {
						/* deleted or unreadable: diffEdit degrades to a summary */
					}
					diffText = diffCtx.diffEdit(file, disk).text;
				}
				const command = ["CommandLine", "command_line", "command"].map((k) => activity.args[k]).find((v): v is string => typeof v === "string" && v.length > 0);
				// Keep the synchronous renderer fallback; asynchronous display is
				// best-effort and must never block or reject the model turn.
				if (feats.onNativeEvent && !emitLifecycle(() => feats.onNativeEvent?.({ name: activity.name, mcpServer: activity.mcpServer, status: "completed", path: file, command, output: activity.output, diff: diffText, callId: callIdArg(activity.args) }))) {
					return "continue";
				}
				if (file) {
					appendThinking(stream, blocks, `[agy edit: ${path.basename(file)}]\n`);
					if (diffText) appendThinking(stream, blocks, `${diffText}\n`);
				} else {
					appendThinking(stream, blocks, `[agy tool: ${activity.name}]\n`);
				}
				return "continue";
			}
			// G8 (stream-json): agy file edits surface a git-sourced diff in a
			// thinking block. The server sends no diff here, so OLD comes from git.
			let inputJson: string | undefined;
			try {
				inputJson = JSON.stringify(activity.args);
			} catch {
				inputJson = undefined;
			}
			const edit = inputJson ? parseEditToolInput(inputJson) : null;
			if (edit) {
				const absFile = path.isAbsolute(edit.file) ? edit.file : path.resolve(cwd, edit.file);
				const outcome = diffCtx.diffEdit(absFile, edit.content);
				const label = edit.description ?? path.basename(absFile);
				appendThinking(stream, blocks, `[agy edit: ${label}]\n`);
				if (outcome.text) appendThinking(stream, blocks, `${outcome.text}\n`);
			} else {
				appendThinking(stream, blocks, `[agy tool: ${activity.name}]\n`);
			}
			// Native re-exec: read-only agy tools re-run as REAL pi builtins so
			// their cards render natively. Everything else replays through the
			// display-only wrapper tool. Both end the pi call with toolUse and
			// resume on the toolResult continuation. Without a replay store
			// (feature off) keep the label-only behavior.
			if (!feats.replay || !feats.roundTrips || activity.name === "call_mcp_tool") return "continue";
			const mapped = mapAgyToolToNative(activity.name, activity.args);
			if (mapped && (!feats.nativeActive || feats.nativeActive(mapped.tool))) {
				const id = nextRtId("nat");
				feats.roundTrips.track(id, mapped.tool, feats.handle, feats.replayEpoch);
				// pi requires a reasoning argument on read/edit-class builtin calls
				// (validated against the wrapped schema); harmless where absent.
				feats.beforePark?.();
				emitToolUse(stream, blocks, id, mapped.tool, {
					reasoning: `re-exec of agy ${activity.name} for display`,
					...mapped.args,
				} as Record<string, JsonValue>);
				return "parked";
			}
			if (feats.nativeActive && !feats.nativeActive("antigravity")) {
				feats.log?.("wrap-skip", { tool: activity.name }, "debug");
				return "continue";
			}
			{
				const id = nextRtId("wrap");
				feats.replay.set(id, activity.output ?? "(agy recorded no output)");
				feats.roundTrips.track(id, activity.name, feats.handle, feats.replayEpoch);
				feats.beforePark?.();
				emitToolUse(stream, blocks, id, "antigravity", { tool: activity.name, key: id });
				return "parked";
			}
		}
		case "tool_error":
			if (feats.engine === "acp" && feats.onNativeEvent && !emitLifecycle(() => feats.onNativeEvent?.({ name: activity.name, mcpServer: activity.mcpServer, status: "failed", output: activity.message }))) {
				return "continue";
			}
			appendThinking(stream, blocks, `[agy tool: ${activity.name} failed: ${activity.message}]\n`);
			return "continue";
		case "bridge_call": {
			// Park the pi call: real tool name + args, toolUse stopReason. pi
			// executes; the toolResult returns on the next stream call.
			// Driver args are JSON-decoded off the agy wire, so the JsonValue
			// cast is sound. ACP's live preview is not prompt billing.
			if (feats.engine === "acp") renderUsage(blocks, feats);
			feats.beforePark?.();
			emitToolUse(stream, blocks, activity.callId, activity.name, activity.args as Record<string, JsonValue>);
			return "parked";
		}
	}
}

// A turn can outlive a Pi stream while a bridge tool is parked. Retain its
// native entries across re-entry, but never clear entries owned by another turn.
class NativeTurnActivity {
	private readonly prefix = randomUUID();
	private readonly releases = new Map<string, () => void>();
	private readonly bridgeCalls = new Set<string>();
	private readonly unidentifiedMcpTargets = new Map<string, string>();
	private readonly matchedBridgeParks = new WeakSet<object>();
	private ambiguousUnidentified = false;
	private closed = false;
	private readonly onAbort = () => this.close();

	constructor(private readonly sessionId: string | undefined, private readonly handle: TurnHandle, private readonly roundTrips: ToolRoundTrips, private readonly signal?: AbortSignal) {
		if (signal?.aborted) this.close();
		else signal?.addEventListener("abort", this.onAbort, { once: true });
		void handle.outcome.then(() => this.close(), () => this.close());
	}

	private reconcile(target: string): void {
		const matches = [...this.unidentifiedMcpTargets].filter(([, name]) => name === target);
		const parks = this.roundTrips.pendingBridgeParks(target, this.handle.outcome);
		if (matches.length !== 1 || parks.length !== 1 || this.matchedBridgeParks.has(parks[0]!)) return;
		const key = matches[0]![0];
		this.releases.get(key)?.();
		this.releases.delete(key);
		this.unidentifiedMcpTargets.delete(key);
		this.bridgeCalls.add(key);
		this.matchedBridgeParks.add(parks[0]!);
	}

	observe(activity: DriverActivity, engine: "acp" | "stream-json"): void {
		if (this.closed || !this.sessionId) return;
		if (activity.type === "bridge_call" && engine === "stream-json") {
			// A wrapper can start before its park is delivered. Reconcile again at
			// park delivery, using live pending parks (including queued parks), not
			// a turn-lifetime count. An unlabelled foreign call remains inherently
			// indistinguishable if it is the sole matching wrapper.
			this.reconcile(activity.name);
			return;
		}
		if (activity.type !== "tool_start" && activity.type !== "tool_done" && activity.type !== "tool_error") return;
		const key = engine === "acp" ? `acp:${activity.toolCallId ?? "unknown"}` : `step:${activity.stepId ?? "unknown"}`;
		if (activity.type === "tool_start") {
			// An explicit server, including a later update, overrides inference.
			if (activity.mcpServer) this.unidentifiedMcpTargets.delete(key);
			if (activity.mcpServer && isPiBridgeName(activity.mcpServer)) {
				// A repeated start may supply the previously missing identity.
				this.releases.get(key)?.();
				this.releases.delete(key);
				this.bridgeCalls.add(key);
				return;
			}
			if (engine === "acp" || activity.mcpServer) this.bridgeCalls.delete(key);
			else if (this.bridgeCalls.has(key)) return;
			if (this.releases.has(key)) {
				// Unidentified concurrent steps cannot be distinguished from repeat
				// ACTIVE frames. Conservatively retain the entry until turn close.
				if (engine === "stream-json" && activity.stepId === undefined) this.ambiguousUnidentified = true;
				return;
			}
			this.releases.set(key, beginNativeTool(this.sessionId, `${this.prefix}:${key}`, activity.name));
			if (engine === "stream-json" && activity.stepId !== undefined && activity.name === "call_mcp_tool" && !activity.mcpServer && typeof activity.args.tool === "string") {
				this.unidentifiedMcpTargets.set(key, activity.args.tool);
				this.reconcile(activity.args.tool);
			}
			return;
		}
		let finished = key;
		// ACP may adopt an approval under a different completion ID. Match the
		// driver's own sole-pending adoption rule, and only for completion.
		if (!this.releases.has(finished) && !this.bridgeCalls.has(finished) && engine === "acp" && activity.type === "tool_done" && this.releases.size + this.bridgeCalls.size === 1) {
			finished = this.releases.keys().next().value ?? this.bridgeCalls.values().next().value!;
		}
		if (this.bridgeCalls.delete(finished)) return;
		if (engine === "stream-json" && finished === "step:unknown" && this.ambiguousUnidentified) return;
		this.releases.get(finished)?.();
		this.releases.delete(finished);
		const target = this.unidentifiedMcpTargets.get(finished);
		this.unidentifiedMcpTargets.delete(finished);
		if (target) this.reconcile(target);
	}

	close(): void {
		if (this.closed) return;
		this.closed = true;
		this.signal?.removeEventListener("abort", this.onAbort);
		for (const release of this.releases.values()) release();
		this.releases.clear();
		this.bridgeCalls.clear();
		this.unidentifiedMcpTargets.clear();
	}
}

// Both drivers expose the same outcome promise on every wrapper for one turn.
// Unlike ids, the promise also cannot collide across independent drivers.
const nativeTurns = new WeakMap<TurnHandle["outcome"], NativeTurnActivity>();
/** Handles that produced any non-text, non-usage activity (tool, thought,
 *  bridge call). Keyed on the handle's outcome so it spans every drain of the
 *  same underlying turn, including parked re-entries and replay boundaries. */
const nonTextActivity = new WeakSet<TurnHandle["outcome"]>();

/** Account notice that agy delivered as a normal reply, as a turn error. */
function classifyNotice(outcome: TurnOutcome, sawNonTextActivity: boolean): { message: string; log: Record<string, unknown> } | undefined {
	const quota = classifyQuotaOutcome(outcome, sawNonTextActivity);
	if (quota) return { message: quotaErrorMessage(quota), log: { reason: "quota-exhausted", resetsIn: quota.resetsIn ?? null } };
	if (classifyAuthOutcome(outcome, sawNonTextActivity)) return { message: authErrorMessage(), log: { reason: "auth-required" } };
	return undefined;
}

/** Error text for the user: login failures become the fixed sign-in guidance. */
function failureText(error: string, prefix = ""): string {
	return isAuthErrorMessage(error) ? authErrorMessage() : prefix + error;
}
const pendingTurnMeta = new WeakMap<TurnHandle["outcome"], {
	stagedAgentName?: string;
	clearStagedAgent?: boolean;
	deliveredGuardActive?: boolean;
}>();

/** The stream-json engine: persistent driver + toolUse round-trips. */
async function runTurnDriver(
	stream: AssistantMessageEventStream,
	model: Model<Api>,
	context: TranscriptContext,
	options: SimpleStreamOptions | undefined,
	entries: AgyModelEntry[],
	store: SessionStore,
	deps: DriverDeps,
): Promise<void> {
	const partial = newAssistant(model);
	const blocks: BlockState = { partial, textIdx: null, thinkingIdx: null, started: false };

	let handle: TurnHandle | undefined;
	let handoff: { origin: BindingOrigin; claim: symbol; text: string; resume?: string } | undefined;
	let startupTimeoutMs = DEFAULT_WAIT_TIMEOUT_MS;
	const replayEpoch = deps.roundTrips.replayEpoch;
	try {
		const cwd = (options as { cwd?: string } | undefined)?.cwd ?? process.cwd();
		const key = sessionKey(options, cwd, deps.engine);
		const parkedUsage = deps.roundTrips.parkedUsage;
		blocks.beforeEmit = () => applyDeferredBilling(blocks, model.contextWindow, deps.log, parkedUsage.claim(key));
		const { binding: existing, origin } = store.select(key);
		const messageCount = context.messages.length;
		const config = loadConfig();
		startupTimeoutMs = config.startupTimeoutMs;

		// Continuation: resolve parked round-trips from pi's toolResult messages,
		// then re-attach to the still-running agy turn. No new user event is sent:
		// agy receives the result via the bridge's MCP HTTP response.
		const ownedResultIds = new Set([...deps.roundTrips.continuationIds, ...deps.roundTrips.deadIds]);
		for (const message of context.messages) {
			if (message.role !== "toolResult") continue;
			const id = message.toolCallId;
			const owner = deps.roundTrips.escalationOrigin(id);
			if (deps.roundTrips.poll(id) || (owner && !store.isCurrent(owner))) ownedResultIds.add(id);
		}
		const results = collectToolResults(context.messages, deps.roundTrips.continuationIds);
		const handoffState = existing ? undefined : store.handoffState(origin);
		const committed = existing && store.committedHandoff(origin, existing.conversationId);
		const rotationActive = Boolean(handoffState || committed);
		const ids = results.map(r => r.toolCallId);
		// Until publication, only the tail can establish a continuation. A
		// published binding restores transcript-wide matching for its own owner,
		// including when Pi appends steering after a tool or approval result.
		let tailStart = messageCount;
		while (tailStart > 0 && context.messages[tailStart - 1].role === "toolResult") tailStart--;
		const tail = context.messages.slice(tailStart);
		const currentOwnerIds = committed ? ids.filter(id => {
			const owner = deps.roundTrips.resultOwnerHandle(id);
			const stamp = owner && originOf(owner);
			return stamp?.key === origin.key && stamp.generation === origin.generation;
		}) : [];
		const candidateIds = committed ? currentOwnerIds : rotationActive
			? collectToolResults(tail, ids).map(r => r.toolCallId) : [];
		const livePark = rotationActive ? deps.roundTrips.continuationHandle(candidateIds) : undefined;
		const liveReplayIds = rotationActive ? deps.roundTrips.liveReplayIds(candidateIds) : [];
		// A recreated carrier keeps its dispatch stamp after settlement. Use
		// the requested (or first published) binding, never the observed ID,
		// to establish that settled history belongs to this binding.
		const boundIds = committed ? currentOwnerIds.filter(id => {
			const owner = deps.roundTrips.resultOwnerHandle(id);
			const dispatch = owner && handleDispatches.get(owner.outcome);
			return dispatch?.requestedConversation === existing?.conversationId ||
				dispatch?.publishedConversation === existing?.conversationId;
		}) : [];
		const replayIds = (committed ? boundIds : candidateIds).filter(id => deps.roundTrips.replayHandle(id));
		const currentReplay = replayIds.filter(id => {
			const stamp = originOf(deps.roundTrips.replayHandle(id)!);
			return stamp?.key === origin.key && store.isCurrent(stamp);
		});
		const armedCheckpoint = store.checkpointForHandoff(origin);
		const oldResult = (message: Message): boolean => {
			if (message.role !== "toolResult") return false;
			const owner = deps.roundTrips.resultOwnerHandle(message.toolCallId);
			const stamp = deps.roundTrips.escalationOrigin(message.toolCallId) ?? (owner && originOf(owner));
			return stamp?.key === origin.key && stamp.generation < origin.generation;
		};
		// A completion-only pass settles the old owner, not the fresh conversation.
		// Keep pending replay tails eligible for a handoff; unlike escrow results,
		// they represent a Pi retry rather than a completion notification.
		const oldCompletionOnly = tail.length > 0 && tail.every(oldResult);
		// Owner generations survive binding deletion and replacement. Keep real
		// retry replays eligible while a handoff is unpublished (R4), but do not
		// promote an escrow notification into a prompt or bridge notice.
		const registryOnly = !livePark && !liveReplayIds.length && !currentReplay.length && !boundIds.length && (
			(oldCompletionOnly && (!handoffState || !replayIds.length)) ||
			(handoffState === "pending" && !replayIds.length && tail.length > 0 &&
				checkpointIndex(context.messages, armedCheckpoint) < 0 && ids.some(id => deps.roundTrips.poll(id)))
		);
		const action = routeCompaction({
			handoff: committed ? "committed" : handoffState === "claimed" ? "claimed-by-other" : handoffState ?? "none",
			tail: context.messages[messageCount - 1]?.role === "user" ? "user" : "tool-result",
			replay: livePark || liveReplayIds.length ? "live-owner" : currentReplay.length ? "inactive-current-generation"
				: replayIds.length ? "inactive-older-generation" : "none",
			digest: config.digest, registryOnly,
		});
		const committedIds = committed ? ids.filter(id => boundIds.includes(id) || liveReplayIds.includes(id)) : [];
		const resultIds = committed ? committedIds : action === "ordinary-unrotated"
			? ids.filter(id => {
				const owner = deps.roundTrips.escalationOrigin(id);
				return !owner || store.isCurrent(owner);
			}) : action === "re-enter-live-owner" ? liveReplayIds : action === "replay-current-tail" ? currentReplay : [];
		const isContinuation = Boolean(livePark || resultIds.length);
		const continuationHandle = committed
			? deps.roundTrips.takeReplay(committedIds) ?? livePark
			: livePark ?? deps.roundTrips.takeReplay(resultIds) ?? deps.roundTrips.continuationHandle(resultIds);
		const discarded = store.discardedCheckpoint(origin);
		const suppressedIndex = checkpointIndex(context.messages,
			action === "ordinary-bound-suppress-checkpoint" && committed ? committed.checkpoint : discarded);
		let promptContext = suppressedIndex < 0 ? context
			: { ...context, messages: context.messages.filter((_, index) => index !== suppressedIndex) };
		const forceFresh = action === "claim-fresh-handoff";
		if (forceFresh) {
			const prepared = prepareHandoff(context, deps.engine, ownedResultIds, armedCheckpoint);
			const claim = store.claimHandoff(origin)!;
			promptContext = prepared.context;
			if (prepared.text) {
				handoff = { origin, claim, text: prepared.text, resume: prepared.resume };
			} else store.resolveHandoff(origin, claim, true);
		}

		// Escalated calls answer through bridge_poll_result, not through an agy
		// turn waiting on the park, so note them before resolving.
		const escalatedNames = resultIds
			.map(id => deps.roundTrips.poll(id)?.name)
			.filter((n): n is string => Boolean(n));
		// Images ride tool results on BOTH engines (ACP probe 2026-09-05;
		// stream-json probe 2026-09-07: the CLI's MCP client delivers tool-result
		// image content to the model — two-tone PNG named from the result alone,
		// no decoders in the frame trail). Recovered results instead carry their
		// images on the new driver request (ACP native blocks, stream-json files).
		for (const r of results)
			deps.roundTrips.resolve(r.toolCallId, r.text, r.isError, r.images);

		// Late delivery: a toolResult whose park already failed (the abort/timeout
		// path failed the park while the pi tool kept running). The work is done,
		// so re-route the result to agy as a new prompt in the same conversation
		// instead of dropping it. Both drivers serialize run(), so delivery queues
		// behind agy's own salvaged turn when one is still active.
		// A pass that anchors a still-pending park (isContinuation) has nowhere to
		// put a late result: it can neither ride the pending call's HTTP response
		// nor start a new prompt. Leave the tombstone for the next fresh pass
		// instead of consuming it blind.
		if (!isContinuation) {
			for (const r of collectToolResults(context.messages, deps.roundTrips.deadIds)) {
				deps.roundTrips.resolveLate(r.toolCallId, r.text, r.isError, r.images);
			}
		} else if (deps.roundTrips.deadIds.length > 0) {
			deps.log?.("late-result-deferred", { count: deps.roundTrips.deadIds.length }, "info");
		}

		// Recording tool results is independent of dispatch. A rejected contender
		// must leave already-finished strands pollable, without acknowledging delivery.
		if (action === "refuse-retry") {
			finalize(stream, blocks, "error", HANDOFF_RETRY);
			return;
		}

		const userPrompt = extractUserPrompt(promptContext);
		const images = extractImages(promptContext, deps.engine);
		const lastRole = promptContext.messages.at(-1)?.role;
		// Retry shape and carrier availability are separate: a genuine tail
		// must reach normal resume/error handling even when no binding exists.
		const retryTail = lastRole === "assistant" || (lastRole === "toolResult" && !oldCompletionOnly);
		const bookkeepingOnly = action === "settle-registry-only" ||
			((rotationActive || discarded) && !isContinuation && !userPrompt?.trim() && !images.length && !handoff?.resume && !retryTail);

		const entry = entries.find((e) => e.id === model.id) ?? null;
		const agyModel = entry?.full ?? model.id;
		const effort = entry?.efforts?.length ? toAgyEffort(options?.reasoning, entry.efforts) : undefined;
		let beforeStartDone = false;
		let beforeStartAssert: (() => void) | undefined;
		const ensureStartedOnce = async (): Promise<(() => void) | undefined> => {
			if (!beforeStartDone) {
				beforeStartDone = true;
				beforeStartAssert = (await waitWithDeadline(Promise.resolve(deps.beforeStart?.()), startupTimeoutMs, "beforeStart")) ?? undefined;
			}
			beforeStartAssert?.();
			return beforeStartAssert;
		};
		const startTurn = async (request: Pick<DriverTurnRequest, "conversationId" | "prompt" | "images" | "agent" | "contextBlock" | "assertPromptCurrent" | "forceFresh">, bindingOrigin = origin): Promise<TurnHandle> => {
			// A provider pass can drain already-acknowledged work, but cannot
			// authorize another write after its routing snapshot is invalidated.
			const assertGeneration = () => {
				if (!store.isCurrent(origin) || !store.isCurrent(bindingOrigin)) throw new Error(HANDOFF_RETRY);
			};
			assertGeneration();
			const assertReady = await ensureStartedOnce();
			assertGeneration();
			const started = await deps.driver.run({
				bindingOrigin, assertCurrent: () => { assertReady?.(); assertGeneration(); }, cwd, model: agyModel, effort,
				mode: config.mode, skipPermissions: config.skipPermissions,
				timeoutMin: config.turnTimeoutMin, inactivityMin: config.inactivityTimeoutMin,
				startupTimeoutMs, queueTimeoutMs: config.queueTimeoutMs, signal: options?.signal,
				...request,
				assertPromptCurrent: () => { assertGeneration(); request.assertPromptCurrent?.(); },
			});
			handleDispatches.set(started.outcome, { origin: bindingOrigin, requestedConversation: request.conversationId ?? null });
			return started;
		};
		const diffCtx = new TurnDiffContext(createExecGitOps());
		const drainTurn = async (h: TurnHandle, beforePark?: () => void): Promise<"parked" | undefined> => {
			let native = nativeTurns.get(h.outcome);
			if (!native) {
				native = new NativeTurnActivity((options as { sessionId?: string } | undefined)?.sessionId, h, deps.roundTrips, options?.signal);
				nativeTurns.set(h.outcome, native);
			}
			let parked = false;
			// Each replay marker must retain THIS handle, not the preceding turn.
			const feats: ActivityFeatures = {
				handle: h, beforePark, replayEpoch, replay: deps.replay, nativeActive: deps.nativeActive,
				roundTrips: deps.roundTrips, engine: deps.engine, onNativeEvent: deps.onNativeEvent,
				roster: deps.roster, log: deps.log, contextWindow: model.contextWindow,
			};
			releaseText(stream, blocks);
			blocks.holdNotice = !nonTextActivity.has(h.outcome);
			const ownerKey = originOf(h)?.key ?? key;
			const { cursor, occupancy } = parkedUsage.resume(ownerKey, h);
			if (occupancy) {
				// A continuation starts a fresh billing slice, even when no new
				// model step follows a park. Keep only its prior context gauge.
				blocks.occupancy = occupancy;
				renderUsage(blocks, feats);
			}
			const outcomeFailure = h.outcome.then(() => new Promise<never>(() => {}));
			try {
				for (;;) {
					let activity = await Promise.race([h.next(), outcomeFailure]);
					if (!activity) break;
					if (activity.type === "usage") {
						// A settled native replay can still drain its text after another
						// Pi message already claimed the orphaned billing.
						if (cursor.claimed) activity = { ...activity, usage: { total_tokens: activity.usage.total_tokens } };
						else if (feats.engine === "stream-json") cursor.billed = addBilling(cursor.billed, activity.usage);
					} else if (activity.type !== "text") nonTextActivity.add(h.outcome);
					native.observe(activity, deps.engine);
					if (consumeActivity(stream, blocks, activity, diffCtx, cwd, feats) === "parked") {
						parked = true;
						parkedUsage.park(ownerKey, h, cursor, blocks.occupancy, model.id);
						return "parked";
					}
				}
			} finally {
				if (!parked) native.close();
			}
			if (feats.engine === "acp" && !cursor.claimed) {
				const { usage } = await h.outcome;
				if (!cursor.claimed) {
					cursor.claimed = true;
					commitAcpBilling(blocks, feats, usage);
				}
			}
		};
		const deliverStranded = async (): Promise<{ stopped: boolean; delivered: Set<string>; unknown: boolean }> => {
			const delivered = new Set<string>();
			if (!store.isCurrent(origin)) return { stopped: false, delivered, unknown: false };
			const unstarted = new Set<string>();
			const groups = new Map<string, { conversationId: string; bindingOrigin?: BindingOrigin; callIds: string[]; results: LateToolResult[] }>();
			let unknown = false;
			for (const view of deps.roundTrips.claimAllUndelivered()) {
				// Never infer ownership from a later user turn or another call's stamp.
				if (view.bindingOrigin && !store.isCurrent(view.bindingOrigin)) {
					deps.roundTrips.unclaim(view.callId);
					continue;
				}
				if (!view.conversationId) {
					deps.roundTrips.unclaim(view.callId);
					unknown = true;
					continue;
				}
				unstarted.add(view.callId);
				const route = JSON.stringify([view.conversationId, view.bindingOrigin?.key, view.bindingOrigin?.generation]);
				const group = groups.get(route) ?? { conversationId: view.conversationId, bindingOrigin: view.bindingOrigin, callIds: [], results: [] };
				group.callIds.push(view.callId);
				group.results.push({ name: view.name, text: view.text ?? "(no output)", isError: view.isError ?? false,
					images: view.images,
					reason: view.reason ?? "you never received this result: you ended your turn without calling bridge_poll_result" });
				groups.set(route, group);
			}
			try {
				for (const group of groups.values()) {
					if (!store.isCurrent(origin)) break;
					const { conversationId } = group;
					deps.log?.("escalated-redelivery", { tools: group.results.map(r => r.name), conversationId }, "info");
					const images = group.results.flatMap(result => result.images ?? []);
					const owner = group.bindingOrigin;
					if (owner && !store.isCurrent(owner)) continue;
					try {
						handle = await startTurn({
							conversationId, prompt: buildLateResultPrompt(group.results),
							images: images.length > 0 ? images : undefined,
							agent: config.agent ?? stagedAgentByConversation.get(conversationId),
						}, owner);
					} catch (error) {
						if (!store.isCurrent(origin)) break;
						if (owner && !store.isCurrent(owner)) continue;
						throw error;
					}
					// Both drivers publish only after prompt dispatch. Commit these
					// claims even if the dispatched turn subsequently fails or parks;
					// only groups that never dispatch may be retried.
					for (const id of group.callIds) {
						deps.roundTrips.markDelivered(id);
						unstarted.delete(id);
					}
					delivered.add(conversationId);
					const textBefore = blocks.partial.content.filter(b => b.type === "text").map(b => b.text).join("");
					if (await drainTurn(handle) === "parked") return { stopped: true, delivered, unknown };
					const outcome = await handle.outcome;
					if (outcome.aborted || outcome.status === "ERROR" || (deps.engine === "stream-json" && outcome.modelOutputSeen === false)) {
						finalize(stream, blocks, outcome.aborted ? "aborted" : "error",
							outcome.aborted ? "Operation aborted" : failureText(outcome.error ?? "agy late delivery produced no model output"));
						return { stopped: true, delivered, unknown };
					}
					// Notice only: error before any fallback output.
					const lateNotice = classifyNotice(outcome, nonTextActivity.has(handle.outcome));
					if (lateNotice) {
						deps.log?.("turn-error", { ...lateNotice.log, site: "late-redelivery" }, "error");
						finalize(stream, blocks, "error", lateNotice.message);
						return { stopped: true, delivered, unknown };
					}
					releaseText(stream, blocks);
					const textAfter = blocks.partial.content.filter(b => b.type === "text").map(b => b.text).join("");
					if (textBefore === textAfter && outcome.response) appendText(stream, blocks, outcome.response);
				}
				return { stopped: false, delivered, unknown };
			} finally {
				for (const id of unstarted) deps.roundTrips.unclaim(id);
			}
		};
		const active = isContinuation ? continuationHandle : undefined;
		// Dispatch fresh input first: if recovery parks, the next Pi context is
		// a toolResult and would otherwise lose this user's prompt.
		const freshInput = !isContinuation && (handoff || userPrompt || images.length > 0);
		const boundary = bookkeepingOnly || (!active && !freshInput) ? await deliverStranded() : undefined;
		if (boundary?.stopped) return;
		// A sweep can lose the generation at its write guard. Never fall back
		// from a cancelled completion delivery to a retry on the old binding.
		if (bookkeepingOnly || (!active && !store.isCurrent(origin))) {
			const completionOnly = !freshInput && tail.length > 0 && tail.every(message =>
				message.role === "toolResult" && Boolean(deps.roundTrips.poll(message.toolCallId)?.state === "done" ||
					deps.roundTrips.escalationOrigin(message.toolCallId)));
			if (bookkeepingOnly || completionOnly || boundary?.delivered.size) finalize(stream, blocks, "stop");
			else finalize(stream, blocks, "error", HANDOFF_RETRY);
			return;
		}

		// Name of the carrier agent staged for THIS turn's fresh or refreshed
		// conversation, if any. Recorded into stagedAgentByConversation once the
		// outcome binds (or refreshes) the conversation id, so later gate-closed
		// turns pass the same agent.
		let stagedAgentName: string | undefined;
		let clearStagedAgent = false;
		let deliveredGuardActive: boolean | undefined;
		let inlineRetryRequest: Parameters<typeof startTurn>[0] | undefined;
		// Continuations and recovered strands keep the original dispatch's stamp.
		const canMutateBinding = (): boolean => {
			const owningOrigin = (handle && originOf(handle)) ?? origin;
			return owningOrigin.key === key && store.isCurrent(origin) && store.isCurrent(owningOrigin) &&
				(!handle || !unboundHandoffTurns.has(handle.outcome));
		};
		const assertHandoff = handoff ? () => {
			if (!handoff || !store.ownsHandoff(handoff.origin, handoff.claim)) throw new Error(HANDOFF_RETRY);
		} : undefined;
		const resolveHandoff = (conversationId: string | undefined): void => {
			if (!handoff || !handle || !store.ownsHandoff(handoff.origin, handoff.claim)) return;
			if (conversationId) {
				const dispatch = handleDispatches.get(handle.outcome);
				if (dispatch) dispatch.publishedConversation = conversationId;
				store.set(handoff.origin.key, {
					conversationId, lastStepIdx: -1, lastMessageCount: messageCount,
					...(deliveredGuardActive !== undefined ? { runCommandGuardActive: deliveredGuardActive } : {}),
				});
				if (stagedAgentName) stagedAgentByConversation.set(conversationId, stagedAgentName);
				unboundHandoffTurns.delete(handle.outcome);
			}
			store.resolveHandoff(handoff.origin, handoff.claim, Boolean(conversationId), conversationId);
		};
		const commitHandoffPark = handoff ? () => resolveHandoff(handle?.conversationId) : undefined;
		const commitParkedTurn = (): void => {
			const conversationId = handle?.conversationId;
			if (handoff || isContinuation || !conversationId || !canMutateBinding()) return;
			if (!existing && !store.get(key)) {
				store.set(key, {
					conversationId,
					lastStepIdx: -1,
					lastMessageCount: messageCount,
					...(deliveredGuardActive !== undefined ? { runCommandGuardActive: deliveredGuardActive } : {}),
				});
				if (stagedAgentName) stagedAgentByConversation.set(conversationId, stagedAgentName);
			} else if (existing?.conversationId && conversationId === existing.conversationId) {
				if (stagedAgentName) stagedAgentByConversation.set(conversationId, stagedAgentName);
				else if (clearStagedAgent) stagedAgentByConversation.delete(conversationId);
				if (deliveredGuardActive !== undefined && deliveredGuardActive !== existing.runCommandGuardActive) {
					store.set(key, {
						...existing,
						runCommandGuardActive: deliveredGuardActive,
					});
				}
			}
		};
		if (isContinuation) {
			if (!active) {
				if (boundary?.delivered.size) {
					finalize(stream, blocks, "stop");
					return;
				}
				// Escalated calls have no turn to re-enter BY DESIGN: agy already
				// got the poll handle and the result lives in the registry. Settle
				// quietly instead of erroring the turn.
				if (escalatedNames.length > 0 || boundary?.unknown) {
					appendText(stream, blocks, `[bridge] ${escalatedNames.join(", ")} finished; the result is available via ${POLL_TOOL_NAME}.`);
					finalize(stream, blocks, "stop");
					return;
				}
				deps.log?.("turn-error", { reason: "tool-result-no-active-turn" }, "warn");
				finalize(stream, blocks, "error", "tool result arrived but no antigravity turn is running");
				return;
			}
			handle = active;
		} else {
			// A retry-dropped tail can resume only its bound conversation. A sweep
			// delivering to a different known owner must not suppress it. Unknown
			// owners still block prompting: a retry must not steal their result.
			const resume =
				!userPrompt &&
				images.length === 0 &&
				!!existing?.conversationId &&
				!boundary?.unknown &&
				!boundary?.delivered.has(existing.conversationId) &&
				retryTail;
			const prompt = resume ? RESUME_PROMPT : handoff?.resume ?? userPrompt;
			// An image-only message (no text) is valid on both engines; only fail
			// when there is nothing at all to send (no text, no images, no late
			// tool results to deliver).
			if (!prompt && images.length === 0) {
				if (boundary?.delivered.size || boundary?.unknown) {
					finalize(stream, blocks, "stop");
					return;
				}
				deps.log?.("turn-error", { reason: "no-user-message" }, "error");
				finalize(stream, blocks, "error", "No user message to send to agy.");
				return;
			}
			const originalWatermark = existing?.lastMessageCount ?? 0;
			const watermark = suppressedIndex >= 0 && suppressedIndex < originalWatermark ? originalWatermark - 1 : originalWatermark;
			// Synthetic resumes use agy's own history, not a stale pi-side digest.
			// Recovery prompts dispatch separately in their owning conversations.
			// Normal stream-json digests exclude the user suffix; ACP keeps its
			// legacy last-message behavior.
			const digest = !handoff && config.digest && !resume
					? buildContextDigest(
							promptContext.messages,
							watermark,
							{ excludeTrailingUserSuffix: deps.engine === "stream-json", excludeToolCallIds: ownedResultIds },
						)
					: "";
			// G1 delivery per engine. stream-json: digest rides inline in the prompt
			// (the CLI has no context channel). ACP: the server advertises
			// `embeddedContext`, so the digest ships as a native resource block
			// instead of prompt text (plan phase 3). The preamble framing goes INTO
			// the block: an unlabeled blob of other-agent turns is a mild injection
			// surface, and the model needs the use-for-continuity-only instruction.
			// The uri is suffixed per turn so a deduping server cannot serve stale
			// content on turn 2+.
			const embeddedDigest = deps.engine === "acp" ? handoff?.text ?? (digest ? `${DIGEST_PREAMBLE}\n\n${digest}` : undefined) : undefined;
			// G10, fresh conversations only (bound conversations ride agy's own
			// history; re-sending would bloat every prompt and bust the cache).
			// stream-json delivery is a staged agent file, NOT prompt text: agy's
			// stream-json path silently drops any turn past a ~25KB input cap and
			// the dropped turn leaves the conversation permanently unresponsive
			// (issue #2, probed 2026-09-30), and the block routinely crossed it.
			// ACP keeps the inline block (JSON-RPC transport; --agent is a CLI
			// feature). A user-configured agent always wins: never clobber it.
			const mode = deps.getSessionMode?.();
			const gateOpen = config.systemPrompt && !existing?.conversationId;
			const rawSysPrompt = gateOpen ? getCurrentSystemPrompt(context.messages) || undefined : undefined;
			const canRefreshGuard = Boolean(existing?.conversationId && config.systemPrompt && deps.getRunCommandGuard);
			if ((rawSysPrompt || canRefreshGuard) && deps.beforeStart) {
				try {
					await ensureStartedOnce();
				} catch (err) {
					const msg = err instanceof Error ? err.message : String(err);
					deps.log?.("turn-error", { reason: "driver-start-failed", error: msg }, "error");
					finalize(stream, blocks, "error", failureText(msg, "agy failed to start: "));
					return;
				}
			}
			const guard = rawSysPrompt || canRefreshGuard ? deps.getRunCommandGuard?.() : undefined;
			const needsGuardRefresh = Boolean(
				existing?.conversationId &&
				config.systemPrompt &&
				guard &&
				(existing.runCommandGuardActive !== undefined
					? existing.runCommandGuardActive !== guard.active
					: mode !== "tui"),
			);
			if (rawSysPrompt || needsGuardRefresh) {
				deliveredGuardActive = guard?.active;
			}
			const refreshSysPrompt = needsGuardRefresh
				? getCurrentSystemPrompt(context.messages) || undefined
				: undefined;
			const effectiveSysPrompt = rawSysPrompt ?? refreshSysPrompt;
			const projected = effectiveSysPrompt && deps.engine !== "acp"
				? projectSystemPrompt(effectiveSysPrompt, deps.getSystemPromptOptions?.())
				: effectiveSysPrompt;
			let sysPrompt = rawSysPrompt ? projected : undefined;
			let inlineGuardNote: string | undefined;
			let agent = config.agent;
			if (deps.engine !== "acp") {
				if (effectiveSysPrompt && !config.agent) {
					const stagedName = stageSyspromptAgent(
						[projected, toolPriorityNote(mode, guard)].filter(Boolean).join("\n\n"),
					);
					if (stagedName) {
						agent = stagedName;
						sysPrompt = undefined;
						stagedAgentName = stagedName;
					} else if (needsGuardRefresh) {
						inlineGuardNote = toolPriorityNote(mode, guard);
						clearStagedAgent = true;
					}
					// Staging failed: inline fallback. The silent-drop guard below
					// keeps the resulting cap failure visible instead of quiet.
				} else if (rawSysPrompt && config.agent && !warnedUserAgentConflict) {
					warnedUserAgentConflict = true;
					deps.log?.(
						"sysprompt-agent-conflict",
						{ agent: config.agent, effect: "system prompt ships inline in the prompt (over-cap drop risk)" },
						"warn",
					);
				} else if (!rawSysPrompt && !config.agent && existing?.conversationId) {
					if (needsGuardRefresh) {
						// No system prompt available to restage the carrier: deliver the
						// updated guard note inline and drop any stale carrier binding.
						inlineGuardNote = toolPriorityNote(mode, guard);
						clearStagedAgent = true;
					} else {
						// Gate closed (bound conversation): pass the carrier staged for
						// THIS conversation, if any, so the driver profile never drifts on
						// "agent" and a respawned process reloads its own instructions.
						agent = stagedAgentByConversation.get(existing.conversationId);
					}
				} else if (needsGuardRefresh) {
					inlineGuardNote = toolPriorityNote(mode, guard);
					clearStagedAgent = true;
				}
			} else if (needsGuardRefresh) {
				inlineGuardNote = toolPriorityNote(mode, guard);
			}
			const currentPrompt = handoff && deps.engine === "stream-json"
				? [handoff.text, prompt].filter(Boolean).join(PROMPT_SEPARATOR) : prompt ?? "";
			const basePrompt = deps.engine === "acp"
				? buildFullPrompt(sysPrompt, embeddedDigest ? "" : digest, prompt ?? "", mode, guard)
				: buildPortablePrompt(sysPrompt, digest, currentPrompt, mode, guard);
			const fullPrompt = inlineGuardNote
				? [inlineGuardNote, basePrompt].filter(Boolean).join("\n\n---\n\n")
				: basePrompt;
			if (stagedAgentName && !existing?.conversationId) {
				inlineRetryRequest = {
					conversationId: null,
					prompt: buildPortablePrompt(projected, digest, currentPrompt, mode, guard),
					assertPromptCurrent: assertHandoff,
					forceFresh,
					images: images.length > 0 ? images : undefined,
				};
			}
			try {
				handle = await startTurn({
					conversationId: existing?.conversationId ?? null,
					prompt: fullPrompt,
					assertPromptCurrent: assertHandoff,
					forceFresh,
					images: images.length > 0 ? images : undefined,
					agent,
					contextBlock: embeddedDigest
						? {
								uri: `urn:pi-bridge:context-digest/${messageCount}`,
								text: embeddedDigest,
							}
						: undefined,
				});
				if (handoff) unboundHandoffTurns.add(handle.outcome);
				pendingTurnMeta.set(handle.outcome, {
					stagedAgentName,
					clearStagedAgent,
					deliveredGuardActive,
				});
			} catch (err) {
				const msg = err instanceof Error ? err.message : String(err);
				deps.log?.("turn-error", { reason: "driver-start-failed", error: msg }, "error");
				finalize(stream, blocks, "error", failureText(msg, "agy failed to start: "));
				return;
			}
		}

		ensureStarted(stream, blocks);
		if (await drainTurn(handle, commitHandoffPark) === "parked") {
			// Only the fresh dispatch may establish its first binding, or an
			// existing binding may record a refreshed guard note/carrier. Never
			// borrow a driver's current identity or overwrite a concurrent binding.
			commitParkedTurn();
			return;
		}

		let outcome = await handle.outcome;
		// Only an actually dispatched automatic carrier can take this path. The
		// saved request exists only for fresh stream-json dispatches, not staging
		// failures, explicit agents, ACP, disabled delivery or continuations.
		if (inlineRetryRequest && !existing?.conversationId && store.isCurrent(origin) &&
			outcome.status === "ERROR" && outcome.modelOutputSeen === false &&
			!outcome.aborted && !options?.signal?.aborted &&
			/RESOURCE_EXHAUSTED|\b429\b/i.test(outcome.error ?? "")) {
			if (handoff && routeCompaction({
				handoff: store.ownsHandoff(handoff.origin, handoff.claim) ? "claimed-by-self" : "claimed-by-other",
				tail: "user", replay: "none", digest: config.digest, retryAfterError: true,
			}) !== "continue-owned-handoff") {
				finalize(stream, blocks, "error", HANDOFF_RETRY);
				return;
			}
			deps.log?.("sysprompt-inline-retry", { reason: "carrier-resource-exhausted", conversation: outcome.conversationId ?? null }, "warn");
			if (!store.isCurrent(origin)) {
				finalize(stream, blocks, "error", HANDOFF_RETRY);
				return;
			}
			await waitWithDeadline(deps.driver.close("recycle", "system-prompt carrier rejected; retry inline"), startupTimeoutMs, "inline retry process termination");
			const retryGuardActive = deliveredGuardActive;
			pendingTurnMeta.delete(handle.outcome);
			stagedAgentName = undefined;
			clearStagedAgent = true;
			handle = await startTurn(inlineRetryRequest);
			if (handoff) unboundHandoffTurns.add(handle.outcome);
			pendingTurnMeta.set(handle.outcome, {
				stagedAgentName: undefined,
				clearStagedAgent: true,
				deliveredGuardActive: retryGuardActive,
			});
			if (await drainTurn(handle, commitHandoffPark) === "parked") {
				commitParkedTurn();
				return;
			}
			outcome = await handle.outcome;
		}
		// Issue #2 recovery paths. agy's stream-json prompt path silently drops an
		// over-cap turn (SUCCESS, empty response, zero usage, NO model step) and a
		// dropped turn leaves the conversation permanently unresponsive, so both
		// failures clear the binding instead of settling a quiet empty reply —
		// settling OK here would persist a dead conversation for every later turn
		// (probe 2026-09-30: resume of a dropped-turn conversation never returns
		// a result frame). stream-json only: the ACP driver leaves the evidence
		// fields undefined.
		const silentDrop = deps.engine === "stream-json" && outcome.status === "OK" && outcome.modelOutputSeen === false;
		const poisonedResume =
			outcome.status === "ERROR" &&
			outcome.deadline !== undefined &&
			outcome.sawResult === false &&
			outcome.modelOutputSeen === false &&
			Boolean(existing?.conversationId);
		if (silentDrop || poisonedResume) {
			if (!handoff && (existing?.conversationId || outcome.conversationId) && canMutateBinding()) {
				store.delete(key);
				if (outcome.conversationId) stagedAgentByConversation.delete(outcome.conversationId);
			}
			deps.log?.(
				"turn-error",
				{
					reason: silentDrop ? "silent-overcap-drop" : "poisoned-conversation",
					conversation: outcome.conversationId ?? null,
				},
				"error",
			);
			// A deadline with no model output is a stall/timeout, not the over-cap
			// signature: label it by its real cause (the deadline guard's recovered-
			// answer probe can settle OK with an empty response after the kill).
			const dropCause = outcome.deadline
				? "the turn hit its time limit and produced no model output"
				: "the prompt was silently dropped (agy discards prompts past ~25KB with no error)";
			finalize(
				stream,
				blocks,
				"error",
				silentDrop
					? `agy returned success but produced no model output: ${dropCause}. Common cause: a very large pasted prompt. The conversation binding was cleared; retry with a smaller prompt.`
					: "agy stopped responding on the resumed conversation (no response frame before the deadline; the conversation is dead). The binding was cleared, so the next antigravity turn starts a fresh conversation.",
			);
			return;
		}
		// An OK handle whose only output is an account notice settles as a provider
		// error (quota: retryable; login: not). Classified BEFORE any binding/watermark
		// mutation (the conversation is healthy: an existing binding is never
		// deleted or replaced, even when the outcome carries a changed id) and
		// before fallback output.
		const notice = classifyNotice(outcome, nonTextActivity.has(handle.outcome));
		if (notice) {
			deps.log?.("turn-error", { ...notice.log, site: "main" }, "error");
			finalize(stream, blocks, "error", notice.message);
			return;
		}
		if (handoff) {
			// run() only publishes after the carrier acknowledges the prompt write.
			const delivered = outcome.status !== "UNKNOWN" && !outcome.unrecognizedResult &&
				!outcome.aborted && !options?.signal?.aborted && outcome.modelOutputSeen === true;
			resolveHandoff(delivered ? handle.conversationId ?? outcome.conversationId : undefined);
		}
		if (!handoff && outcome.conversationId && canMutateBinding()) {
			// A different id than the stored one means the driver recreated the
			// conversation under us (ACP session-load fallback, stream-json CLI
			// dropping a stale --conversation). The recreated conversation has seen
			// NOTHING, so the record's watermark would starve the digest forever and
			// its bound id would keep the sysPrompt gate closed. Drop the record:
			// the next turn resumes from watermark 0 with the gate re-armed (issue
			// #1). The recreation turn itself is past the gate, so it is the
			// documented residual; recovery starts on the next turn.
			if (existing?.conversationId && outcome.conversationId !== existing.conversationId) {
				store.delete(key);
				stagedAgentByConversation.delete(existing.conversationId);
			} else if (outcome.status === "OK" && !outcome.aborted) {
				const turnMeta = pendingTurnMeta.get(handle.outcome);
				pendingTurnMeta.delete(handle.outcome);
				const persistedGuardActive = deliveredGuardActive ?? turnMeta?.deliveredGuardActive ?? existing?.runCommandGuardActive;
				const finalStagedAgent = stagedAgentName ?? turnMeta?.stagedAgentName;
				const finalClearStaged = clearStagedAgent || turnMeta?.clearStagedAgent;
				store.set(key, {
					conversationId: outcome.conversationId,
					lastStepIdx: -1,
					lastMessageCount: messageCount,
					...(persistedGuardActive !== undefined ? { runCommandGuardActive: persistedGuardActive } : {}),
				});
				if (finalStagedAgent) stagedAgentByConversation.set(outcome.conversationId, finalStagedAgent);
				else if (finalClearStaged) stagedAgentByConversation.delete(outcome.conversationId);
			}
			// A failed or aborted turn on the SAME conversation keeps the pre-turn
			// record: whether the prompt actually landed in agy's DB is not
			// observable from here. Keeping the watermark re-delivers the missed
			// turn in the next digest (bounded by the digest cap); advancing it
			// would starve the conversation of context it may never have received.
		}
		if (outcome.aborted) {
			finalize(stream, blocks, "aborted", "Operation aborted");
			return;
		}
		if (outcome.status === "ERROR") {
			finalize(stream, blocks, "error", failureText(outcome.error ?? "agy turn failed"));
			return;
		}
		releaseText(stream, blocks);
		if (blocks.textIdx === null && outcome.response) {
			appendText(stream, blocks, outcome.response);
		}
		if (blocks.textIdx === null && blocks.thinkingIdx === null) {
			ensureTextOpen(stream, blocks);
		}
		if ((await deliverStranded()).stopped) return;
		finalize(stream, blocks, "stop");
	} catch (err) {
		const message = err instanceof Error ? err.message : String(err);
		// Only recycle the handle owned by this call, never a predecessor or a
		// legitimately parked turn. close() settles its outcome/queue tail.
		try {
			if (handle && deps.driver.activeHandle?.id === handle.id) {
				await waitWithDeadline(deps.driver.close("recycle", "provider turn failed"), startupTimeoutMs, "provider cleanup termination");
			}
		} catch { /* Cleanup failure must not leave the Pi stream open. */ }
		finalize(stream, blocks, "error", failureText(message, "agy turn failed: "));
	} finally {
		if (handoff) store.resolveHandoff(handoff.origin, handoff.claim, false);
		if (!blocks.ended) finalize(stream, blocks, "error", "agy turn ended without an outcome");
	}
}

/** Helpers have no session binding, replay store, or approval owner. */
async function runHelper(
	stream: AssistantMessageEventStream,
	model: Model<Api>,
	context: TranscriptContext,
	options: SimpleStreamOptions,
	engine: "stream-json" | "acp",
	config: AgyConfig,
	deps: StreamSimpleDeps,
): Promise<void> {
	const blocks: BlockState = { partial: newAssistant(model), textIdx: null, thinkingIdx: null, started: false, holdNotice: true };
	let sawNonText = false;
	const startup = config.startupTimeoutMs || DEFAULT_WAIT_TIMEOUT_MS;
	const deadline = (config.turnTimeoutMin || DEFAULT_TIMEOUT_MIN) * 60_000;
	const controller = new AbortController();
	const signal = options.signal ? AbortSignal.any([options.signal, controller.signal]) : controller.signal;
	let connection: HelperConnection | undefined;
	try {
		const work = async () => {
			const assertReady = await waitWithDeadline(Promise.resolve(deps.beforeStart?.()), startup, "helper bridge startup");
			signal.throwIfAborted();
			if (!deps.createHelper) throw new Error("isolated helper connection is unavailable");
			const owned = await deps.createHelper(engine, signal);
			if (signal.aborted) {
				await owned.dispose();
				signal.throwIfAborted();
			}
			connection = owned;
			const entry = deps.entries.find(e => e.id === model.id);
			const cwd = (options as { cwd?: string }).cwd ?? process.cwd();
			const prompt = [getCurrentSystemPrompt(context.messages), extractUserPrompt(context)].filter(Boolean).join("\n\n---\n\n");
			const assertCurrent = () => { signal.throwIfAborted(); assertReady?.(); };
			const handle = await owned.driver.run({
				assertCurrent, assertPromptCurrent: assertCurrent,
				cwd, model: entry?.full ?? model.id, mode: config.mode,
				effort: entry?.efforts?.length ? toAgyEffort(options.reasoning, entry.efforts) : undefined,
				skipPermissions: false, conversationId: null, prompt, images: extractImages(context, engine),
				timeoutMin: deadline / 60_000, inactivityMin: config.inactivityTimeoutMin,
				startupTimeoutMs: startup, queueTimeoutMs: startup, signal,
			});
			const diff = new TurnDiffContext(createExecGitOps());
			const features = { engine, contextWindow: model.contextWindow, log: deps.log };
			let activity: DriverActivity | null;
			while ((activity = await handle.next())) {
				// No bridge work or native tool replay can escape the helper.
				if (signal.aborted) break;
				sawNonText ||= activity.type !== "text" && activity.type !== "usage";
				if (activity.type === "text" || activity.type === "thought" || activity.type === "usage") {
					consumeActivity(stream, blocks, activity, diff, cwd, features);
				}
			}
			const outcome = await handle.outcome;
			if (engine === "acp") commitAcpBilling(blocks, features, outcome.usage);
			return outcome;
		};
		const outcome = await waitWithDeadline(work(), deadline, "helper turn");
		const notice = classifyNotice(outcome, sawNonText);
		if (outcome.aborted || signal.aborted) finalize(stream, blocks, "aborted", "Operation aborted");
		else if (notice) finalize(stream, blocks, "error", notice.message);
		else if (outcome.status !== "OK" || outcome.modelOutputSeen === false) {
			finalize(stream, blocks, "error", failureText(outcome.error ?? "agy helper returned no model output"));
		} else {
			releaseText(stream, blocks);
			if (blocks.textIdx === null && outcome.response) appendText(stream, blocks, outcome.response);
			finalize(stream, blocks, "stop");
		}
	} catch (error) {
		if (options.signal?.aborted) finalize(stream, blocks, "aborted", "Operation aborted");
		else finalize(stream, blocks, "error", failureText(error instanceof Error ? error.message : String(error), "agy helper failed: "));
	} finally {
		controller.abort();
		if (connection) {
			try { await waitWithDeadline(connection.dispose(), startup, "helper termination"); }
			catch (error) { deps.log?.("helper-cleanup-failed", String(error), "warn"); }
		}
	}
}

/** Build the streamSimple closure. Captures the model catalog + session store
 *  resolved at extension load. When a driver is provided, turns run on the
 *  persistent stream-json engine (config.engine selects; stream remains as
 *  fallback). */
export function createStreamSimple(
	deps: StreamSimpleDeps,
): (model: Model<Api>, context: TranscriptContext, options?: SimpleStreamOptions) => AssistantMessageEventStream {
	const { entries, store, roundTrips } = deps;
	const log = (...args: Parameters<NonNullable<StreamSimpleDeps["log"]>>) => {
		emitLifecycle(() => deps.log?.(...args));
	};

	return function streamSimple(model, context, options) {
		const stream = createAssistantMessageEventStream();
		// Fire the async turn; return the stream synchronously per pi's contract.
		// Engine selection: the latched load-time engine when the extension
		// provides one, else the per-call config read (tests). One loadConfig()
		// read per turn, shared with the session key below.
		const config = loadConfig();
		const engine = deps.engine ?? config.engine;
		const selected = engine === "acp" && deps.acpDriver ? deps.acpDriver : deps.driver;
		const actualEngine = selected && selected === deps.acpDriver ? "acp" : "stream-json";
		// Refuse before beforeStart: neither engine enforces review-only (#1181;
		// ACP additionally has no plan mode, RC01). Never start agy for a refusal.
		if (config.readOnly || config.mode === "plan") {
			const partial = newAssistant(model);
			const blocks: BlockState = { partial, textIdx: null, thinkingIdx: null, started: false };
			log("turn-error", { reason: config.readOnly ? "readonly-refused" : "plan-refused" }, "warn");
			finalize(stream, blocks, "error", config.readOnly
				? "readOnly cannot be enforced on provider turns: the agy CLI has no review-only enforcement (#1181). This turn is refused. Enforce read-only in the host (tool restrictions or the approval gate), then /agy readonly off (AGY_READONLY overrides config)."
				: "Plan mode cannot be enforced on provider turns: the agy CLI can execute writes in the same turn (#1181), and ACP has no plan mode (RC01). This turn is refused. Enforce review-only in the host; /agy mode accept-edits to run.");
			return stream;
		}
		if (options?.cacheRetention === "none" || options?.disableContinuation === true) {
			void runHelper(stream, model, context, options, actualEngine, config, { ...deps, log });
			return stream;
		}
		if (selected && roundTrips) {
			void runTurnDriver(stream, model, context, options, entries, store, {
				beforeStart: deps.beforeStart,
				getSystemPromptOptions: deps.getSystemPromptOptions,
				getSessionMode: deps.getSessionMode,
				getRunCommandGuard: deps.getRunCommandGuard,
				driver: selected,
				roundTrips,
				replay: deps.replay,
				nativeActive: deps.nativeActive,
				onNativeEvent: deps.onNativeEvent,
				roster: deps.roster,
				// Record the engine of the driver that will ACTUALLY run: if the
				// ACP driver is absent, the config switch falls back to stream,
				// and keying the session as @acp would store a stream
				// conversationId under the wrong engine scope.
				engine: actualEngine,
				log,
			});
		} else {
			// Miswired extension: no driver means no engine. Fail the turn visibly
			// instead of silently producing an empty assistant message.
			const partial = newAssistant(model);
			const blocks: BlockState = { partial, textIdx: null, thinkingIdx: null, started: false };
			log("turn-error", { reason: "driver-not-configured" }, "warn");
			finalize(stream, blocks, "error", "antigravity driver not configured");
		}
		return stream;
	};
}

export function noLiveOwnerStream(model: Model<Api>): AssistantMessageEventStream {
	const stream = createAssistantMessageEventStream();
	const blocks: BlockState = { partial: newAssistant(model), textIdx: null, thinkingIdx: null, started: false };
	finalize(stream, blocks, "error",
		"Antigravity bridge: no live owner session found for this request. " +
		"If another extension made this request in a session_before_compact or session_before_tree handler, load the bridge before that extension.");
	return stream;
}

/** Signal the start of the assistant turn exactly once. `start` is
 *  turn-level (analogous to Anthropic's message_start), not per-block  -  the
 *  per-block signals are text_start / thinking_start. */
function ensureStarted(stream: AssistantMessageEventStream, b: BlockState): void {
	if (b.started) return;
	b.started = true;
	stream.push({ type: "start", partial: b.partial });
}

/** Append a text delta (opens the block on first use). Module-level so both
 *  engines share it. */
function appendText(stream: AssistantMessageEventStream, b: BlockState, delta: string): void {
	ensureTextOpen(stream, b);
	textAt(b.partial, b.textIdx!).text += delta;
	stream.push({ type: "text_delta", contentIndex: b.textIdx!, delta, partial: b.partial });
}

/** Publish text held as a possible login notice, and stop holding. */
function releaseText(stream: AssistantMessageEventStream, b: BlockState): void {
	const held = b.held;
	b.held = undefined;
	b.holdNotice = false;
	if (held) appendText(stream, b, held);
}

/** Append a thinking delta (opens the block on first use). */
function appendThinking(stream: AssistantMessageEventStream, b: BlockState, delta: string): void {
	ensureThinkingOpen(stream, b);
	thinkingAt(b.partial, b.thinkingIdx!).thinking += delta;
	stream.push({ type: "thinking_delta", contentIndex: b.thinkingIdx!, delta, partial: b.partial });
}

/** Open the text block, closing the thinking block first if it's open. */
function ensureTextOpen(stream: AssistantMessageEventStream, b: BlockState): void {
	if (b.textIdx !== null) return;
	closeThinking(stream, b);
	ensureStarted(stream, b);
	b.partial.content.push({ type: "text", text: "" });
	b.textIdx = b.partial.content.length - 1;
	stream.push({ type: "text_start", contentIndex: b.textIdx, partial: b.partial });
}

/** Open the thinking block, closing the text block first if it's open. */
function ensureThinkingOpen(stream: AssistantMessageEventStream, b: BlockState): void {
	if (b.thinkingIdx !== null) return;
	closeText(stream, b);
	ensureStarted(stream, b);
	b.partial.content.push({ type: "thinking", thinking: "" });
	b.thinkingIdx = b.partial.content.length - 1;
	stream.push({ type: "thinking_start", contentIndex: b.thinkingIdx, partial: b.partial });
}

function closeText(stream: AssistantMessageEventStream, b: BlockState): void {
	if (b.textIdx === null) return;
	const idx = b.textIdx;
	b.textIdx = null;
	stream.push({ type: "text_end", contentIndex: idx, content: textAt(b.partial, idx).text, partial: b.partial });
}

function closeThinking(stream: AssistantMessageEventStream, b: BlockState): void {
	if (b.thinkingIdx === null) return;
	const idx = b.thinkingIdx;
	b.thinkingIdx = null;
	stream.push({ type: "thinking_end", contentIndex: idx, content: thinkingAt(b.partial, idx).thinking, partial: b.partial });
}

// Typed accessors: AssistantMessage.content is a discriminated union, but we
// always know which slot holds which block (we just pushed it). The cast is
// sound and keeps every mutation site free of scattered `as` expressions.
function textAt(p: AssistantMessage, idx: number): { type: "text"; text: string } {
	return p.content[idx] as { type: "text"; text: string };
}

function thinkingAt(p: AssistantMessage, idx: number): { type: "thinking"; thinking: string } {
	return p.content[idx] as { type: "thinking"; thinking: string };
}

/** Close any open block and push the terminal event. */
function finalize(
	stream: AssistantMessageEventStream,
	b: BlockState,
	reason: "stop" | "error" | "aborted",
	message?: string,
): void {
	if (b.ended) return;
	b.ended = true;
	// A login notice names accounts or credential stores: an error drops it.
	if (reason !== "stop" && b.held && (message === authErrorMessage() || detectAuthNotice(b.held))) b.held = undefined;
	releaseText(stream, b);
	b.beforeEmit?.();
	closeText(stream, b);
	closeThinking(stream, b);
	if (reason === "stop") {
		b.partial.stopReason = "stop";
		stream.push({ type: "done", reason: "stop", message: b.partial });
	} else {
		b.partial.stopReason = reason;
		if (message) b.partial.errorMessage = message;
		stream.push({ type: "error", reason, error: b.partial });
	}
	stream.end();
}
