// Runtime config for the antigravity provider. Persisted at
// ~/.pi/agent/antigravity-bridge/config.json so the /agy command can
// toggle settings that take effect on the next turn.
//
// Knobs today:
//   mode            "accept-edits" (default) or "plan". Drives agy's --mode.
//   skipPermissions true (default). Passes --dangerously-skip-permissions so
//                   commands don't hang on an unanswerable prompt in -p mode.
//
// Env overrides (AGY_MODE, AGY_SKIP_PERMISSIONS) win over the file so tests
// and one-off runs can force a setting without editing the file.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DEFAULT_WAIT_TIMEOUT_MS } from "./waits.js";
import { normalizeAgyAgentName } from "./agents.js";

const CONFIG_PATH = path.join(
	os.homedir(),
	".pi",
	"agent",
	"antigravity-bridge",
	"config.json",
);

/** Daily debug logs land here, sorted by day, for post-mortems and user
 *  support (see src/daily-log.ts). Same homedir convention as CONFIG_PATH;
 *  lives under the scoped extensions-data convention shared with other
 *  EstebanForge extensions. */
export function logsDir(): string {
	return path.join(
		os.homedir(),
		".pi",
		"extensions-data",
		"estebanforge",
		"pi-antigravity-bridge",
		"logs",
	);
}

/** Which turn engine drives turns. "acp" (native `agy acp`) is the default;
 *  "stream-json" is the persistent stream-json CLI engine. */
export type Engine = "stream-json" | "acp";
export type AgyMode = "accept-edits" | "plan";
export type ThinkingTier = "low" | "medium" | "high" | "xhigh";
export type BridgeTools = "none" | "mcp" | "all";
export type BridgeDiscovery = "private" | "legacy-global";

/** How ACP turns report token usage while Gate B stands (agy sends none).
 *  "estimate" (default): word-boundary regex over prompt/response/thought
 *  text (pi-token-speed's mechanism). "direct": 1 token per streamed delta.
 *  "off": keep zero-usage. Real server usage (usageSeen latch) always wins. */
export type UsageEstimate = "estimate" | "direct" | "off";

/** How the approval gate activates (docs/TODO.md section 2.5).
 *
 *  "auto" (default): OFF until a third-party pi permission extension is
 *  detected (src/approval-detect.ts). When one is found, the gate runs in
 *  "shadow" mode so that extension gates agy's native tool calls with zero
 *  configuration on its side.
 *
 *  "shadow" / "dedicated": force the gate on in that shape. "off": never
 *  gate, even when a permission extension is installed. NOTE: "dedicated"
 *  currently stages the same shadow tools as "shadow" (warn-logged remap);
 *  the explicit antigravity_approve variant is planned - see docs/TODO.md. */
export type GateMode = "auto" | "shadow" | "dedicated" | "off";

/** Fallback decision when no extension blocked a gated call: "ask" uses
 *  ctx.ui.confirm (headless = deny, fail-closed), "allow" auto-approves,
 *  "deny" auto-rejects. */
export type GateAskMode = "ask" | "allow" | "deny";

export interface GateConfig {
	gateMode: GateMode;
	mode: GateAskMode;
}

export interface AcpConfig {
	/** Gate B stopgap: client-side token estimates for ACP turns so pi's
	 *  usage surfaces show nonzero numbers. Estimates are labeled as such in
	 *  /agy doctor and auto-disable when the server sends real usage. */
	usageEstimate: UsageEstimate;
}

export interface AgyConfig {
	/** Engine. Switching requires a pi restart (drivers wire at load). */
	engine: Engine;
	/** Official-server ACP engine options (used when engine = "acp"). */
	acp: AcpConfig;
	mode: AgyMode;
	/** Fail-closed kill switch: refuse provider turns and AskAntigravity before
	 *  startup. The CLI cannot enforce review-only on any path (#1181).
	 *  Enforce read-only in the host instead. Env AGY_READONLY wins. */
	readOnly: boolean;
	/** Auto-approve all agy tool permission requests (--dangerously-skip-permissions).
	 *  Required for non-interactive use: without it, any `run_command` triggers an
	 *  interactive y/n prompt that hangs forever in `-p` mode. Defaults true.
	 *  DANGEROUS: lets agy run arbitrary commands (including destructive ones)
	 *  without review. Plan runs never receive this flag; plan is not a
	 *  read-only guarantee. */
	skipPermissions: boolean;
	/** AskAntigravity tool: default model alias (flash/pro/gemini, a Gemini family, or exact). */
	defaultModel: string;
	/** AskAntigravity tool: default thinking tier when the alias names none. */
	defaultThinking: ThinkingTier;
	/** Register the AskAntigravity one-shot delegation tool. Default on.
	 *  off removes the tool entirely for users who want only the provider
	 *  and models (no delegation tool in the model's window context).
	 *  Takes effect at pi start (or /reload). */
	askTool: boolean;
	/** Register the agy__web_search + agy__read_url Pi tools. Default OFF:
	 *  inside Antigravity sessions the model already has native web tools;
	 *  these exist for NON-Antigravity provider sessions and every call
	 *  spends Antigravity quota. Takes effect at pi start (or /reload). */
	webTools: boolean;
	/** Custom agy agent for stream-json turns (`--agent`, /agy agent).
	 *  Absent = agy's default agent. ACP turns ignore it (no protocol slot). */
	agent?: string;
	/** Which pi tools the MCP bridge exposes to agy: "none" (bridge off),
	 *  "all" (every registered non-builtin tool incl. other Ask* delegations;
	 *  default - users expect the bridge working out of the box, and the
	 *  "mcp" surface serves an empty catalog on installs without
	 *  pi-mcp-adapter), "mcp" (pi-mcp-adapter tools + skills bridge only). */
	bridgeTools: BridgeTools;
	/** Extra pi tool names that get the long (120s) synchronous escalation
	 *  window, in addition to delegation-shaped names (subagent_run,
	 *  agent_spawn/agent_wait, *delegate*; issue #6). For custom tools that
	 *  legitimately run minutes-long but must return a plain result to an
	 *  orchestrator. Env AGY_ESCALATE_LONG_TOOLS (comma-separated) wins over
	 *  the file. Takes effect on the next bridge call. */
	escalateLongTools?: string[];
	/** Private instance discovery by default; legacy-global retains shared registration.
	 *  Latched at extension load; changing it requires a restart. */
	bridgeDiscovery: BridgeDiscovery;
	/** Inject a delta digest of pi-side context (compaction summaries, turns
	 *  handled by other providers or pi's own tools) into each agy prompt.
	 *
	 *  Default OFF. The digest changes every turn, which defeats agy's
	 *  server-side prompt cache: every turn re-bills the full context
	 *  (~25-30k tokens observed). With it off, prompts stay stable and the
	 *  cache hits.
	 *
	 *  Enable when you mix providers in one pi session (Claude turns, pi-side
	 *  tool runs, or a compaction that agy should know about) and you value
	 *  agy seeing that context over the cache re-billing. Pure antigravity
	 *  sessions gain nothing: agy already keeps its own history, and bridge
	 *  round-trips deliver tool results through the bridge, not the digest. */
	digest: boolean;
	/** Prepend pi's composed system prompt (pi tool guidance + the global
	 *  agent-dir AGENTS.md and ancestor AGENTS.md/CLAUDE.md) to the FIRST
	 *  prompt of each fresh agy conversation.
	 *
	 *  Default ON: agy keeps its own history, so the prefix is sent once per
	 *  conversation and stays byte-identical afterwards - agy's server-side
	 *  prompt cache keeps hitting. This is why it is safe here while the G1
	 *  digest (per-turn) is not. Turn off for agy-native behavior (agy's own
	 *  system prompt only). */
	systemPrompt: boolean;
	/** Overall cap on ONE agy turn in minutes, both engines. When it fires, the
	 *  bridge kills the agy process mid-task ("ACP turn exceeded the Xm
	 *  deadline" / "agy exceeded the Xm turn timeout"). The ACP server binary
	 *  exposes no timeout flag of its own (--helpfull: debug/notices only), so
	 *  this bridge cap is the only knob.
	 *
	 *  Default is TTY-aware: 0 (no cap) on an interactive pi - the user aborts
	 *  with Esc and is the better backstop - and 30 on headless runs, where
	 *  nobody can abort and one runaway turn blocks the drivers' serialized
	 *  turn queue. Explicit values opt into the gate: 1..1440 valid, 0
	 *  disables, anything else (garbage, negative, >1440) falls back to the
	 *  TTY-aware default. The inactivity guard (3m without recognized progress)
	 *  is suspended while native tools or bridge parks are in flight. Next-turn effect. Env AGY_TURN_TIMEOUT_MIN
	 *  wins over the file. */
	turnTimeoutMin: number;
	/** Progress-inactivity cap in minutes, both engines: no recognized frame / ACP
	 *  session/update for this long fails the turn as a stall. Default 3;
	 *  0 disables the guard. Suspended while native tools or bridge parks are in
	 *  flight; a full budget resumes afterwards. Next-turn effect.
	 *  Env AGY_INACTIVITY_TIMEOUT_MIN wins over the file. */
	inactivityTimeoutMin: number;
	/** Absolute startup-type wait deadline in ms. 0 disables. Env AGY_STARTUP_TIMEOUT_MS. */
	startupTimeoutMs: number;
	/** Requester-only run queue deadline in ms. 0 disables. Env AGY_QUEUE_TIMEOUT_MS. */
	queueTimeoutMs: number;
	/** Approval gate over agy NATIVE tool calls (create_file, run_command,
	 *  ...). pi tools agy calls already pass through pi's gates via the G9
	 *  round-trip; this covers the rest. Default auto (off until a
	 *  third-party permission extension is detected). See docs/TODO.md 2.5. */
	approvals: GateConfig;
	/** Refuse native run_command via a PreToolUse guard in non-interactive
	 *  sessions (mode !== "tui") and route shell commands through Pi's bridged
	 *  bash tool instead. Default true; tui sessions are unaffected. Set false
	 *  in config.json to disable the guard in all sessions. */
	runCommandGuard: boolean;
}

const DEFAULTS: AgyConfig = {
	engine: "acp",
	mode: "accept-edits",
	readOnly: false,
	skipPermissions: true,
	defaultModel: "flash",
	defaultThinking: "medium",
	askTool: false,
	webTools: false,
	bridgeTools: "all",
	escalateLongTools: [],
	bridgeDiscovery: "private",
	digest: false,
	systemPrompt: true,
	turnTimeoutMin: 0, // placeholder: the real default is resolved per loadConfig call (defaultTurnTimeoutMin)
	inactivityTimeoutMin: 3,
	startupTimeoutMs: DEFAULT_WAIT_TIMEOUT_MS,
	queueTimeoutMs: DEFAULT_WAIT_TIMEOUT_MS,
	approvals: { gateMode: "auto", mode: "ask" },
	acp: { usageEstimate: "estimate" },
	runCommandGuard: true,
};

/** Hard ceiling for a free-typed turn cap: one day, in minutes. */
export const MAX_TURN_CAP_MIN = 1440;

/** TTY-aware default for the overall turn cap. An interactive user aborts
 *  with Esc and is the better backstop; the wall clock only earns its keep
 *  where nobody can abort (headless runs: one runaway turn also blocks the
 *  drivers' serialized turn queue). */
export function defaultTurnTimeoutMin(): number {
	return process.stdout.isTTY || process.stdin.isTTY ? 0 : 30;
}

/** Explicit cap minutes: 0 keeps (disable), 1..MAX_TURN_CAP_MIN keeps;
 *  garbage, negative, or out-of-range falls back to the caller's default.
 *  Pass Number.NaN as the fallback to detect rejection via isNaN. */
export function parseCapMinutes(raw: string | number | undefined, fallback: number): number {
	if (raw === undefined || String(raw).trim() === "") return fallback;
	const n = typeof raw === "number" ? raw : Number(String(raw).trim());
	if (!Number.isFinite(n)) return fallback;
	if (n === 0) return 0;
	return n >= 1 && n <= MAX_TURN_CAP_MIN ? n : fallback;
}

/** Millisecond wait caps: zero disables; invalid values use the default. */
function parseWaitMs(raw: string | number | undefined): number {
	if (raw === undefined || String(raw).trim() === "") return DEFAULT_WAIT_TIMEOUT_MS;
	const ms = Number(raw);
	return Number.isFinite(ms) && ms >= 0 && ms <= 86_400_000 ? ms : DEFAULT_WAIT_TIMEOUT_MS;
}

/** Raw file only: saving must never persist environment overrides. */
function readConfigFile(configPath: string): Partial<AgyConfig> {
	try {
		const raw = fs.readFileSync(configPath, "utf8");
		const parsed = JSON.parse(raw);
		if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
			return parsed as Partial<AgyConfig>;
		}
	} catch {
		/* missing or corrupt - fall back to empty */
	}
	return {};
}

// @migration-sunset 2027-03-17 agy-acp-bin
/** Retire only the old key, preserving minimal configs and dotfile symlinks. */
export function removeLegacyAcpBin(configPath: string = CONFIG_PATH): boolean {
	const file = readConfigFile(configPath) as Record<string, unknown>;
	if (!file.acp || typeof file.acp !== "object" || Array.isArray(file.acp)) return false;
	const acp = file.acp as Record<string, unknown>;
	if (!("bin" in acp)) return false;
	delete acp.bin;
	writeConfigJson(fs.realpathSync(configPath), file);
	return true;
}

/** Load config merged over defaults. Env vars override the file when set. */
export function loadConfig(configPath: string = CONFIG_PATH): AgyConfig {
	removeLegacyAcpBin(configPath);
	const file = readConfigFile(configPath);

	// Env overrides file (matches the skipPermissions pattern).
	// The naive OR `env === "plan" || file.mode === "plan"` would ignore an
	// explicit AGY_MODE=accept-edits when the file says plan, violating the
	// documented precedence. Check env first.
	// Engine: narrow to the known set; anything else (incl. the pre-1.3.2
	// "sqlite" value) falls back to the default ("acp").
	const engineRaw = String(process.env.AGY_ENGINE ?? file.engine ?? DEFAULTS.engine).toLowerCase();
	const engine: Engine = engineRaw === "stream-json" ? "stream-json" : "acp";

	const mode: AgyMode =
		process.env.AGY_MODE !== undefined
			? process.env.AGY_MODE === "plan"
				? "plan"
				: "accept-edits"
			: file.mode === "plan"
				? "plan"
				: "accept-edits";

	const envPerm = process.env.AGY_SKIP_PERMISSIONS;
	const skipPermissions =
		envPerm !== undefined
			? envPerm === "1" || envPerm.toLowerCase() === "true"
			: file.skipPermissions ?? DEFAULTS.skipPermissions;

	// Safety knob: only explicit falsities disable it. Typos fail closed.
	const envReadOnly = process.env.AGY_READONLY;
	const readOnly = envReadOnly !== undefined
		? envReadOnly !== "" && !["0", "false", "off"].includes(envReadOnly.trim().toLowerCase())
		: file.readOnly ?? DEFAULTS.readOnly;

	const defaultModelRaw =
		process.env.AGY_DEFAULT_MODEL ?? file.defaultModel ?? DEFAULTS.defaultModel;
	const defaultModel =
		typeof defaultModelRaw === "string" ? defaultModelRaw.trim() || DEFAULTS.defaultModel : DEFAULTS.defaultModel;

	const envThink = process.env.AGY_DEFAULT_THINKING;
	const thinkRaw = (envThink ?? file.defaultThinking ?? DEFAULTS.defaultThinking).toLowerCase();
	const defaultThinking: ThinkingTier =
		thinkRaw === "low" || thinkRaw === "high" || thinkRaw === "xhigh" ? thinkRaw : "medium";

	const askTool = process.env.AGY_ASK_TOOL !== undefined
		? ["1", "true", "on"].includes(process.env.AGY_ASK_TOOL.toLowerCase())
		: file.askTool ?? DEFAULTS.askTool;

	const webTools = process.env.AGY_WEB_TOOLS !== undefined
		? ["1", "true", "on"].includes(process.env.AGY_WEB_TOOLS.toLowerCase())
		: file.webTools ?? DEFAULTS.webTools;

	const bridgeRaw = (process.env.AGY_BRIDGE_TOOLS ?? file.bridgeTools ?? DEFAULTS.bridgeTools).toLowerCase();
	const bridgeTools: BridgeTools =
		bridgeRaw === "none" || bridgeRaw === "all" || bridgeRaw === "mcp"
			? bridgeRaw
			: DEFAULTS.bridgeTools;

	const discoveryRaw = String(process.env.AGY_BRIDGE_DISCOVERY ?? file.bridgeDiscovery ?? DEFAULTS.bridgeDiscovery).toLowerCase();
	const bridgeDiscovery: BridgeDiscovery = discoveryRaw === "legacy-global" ? "legacy-global" : "private";

	// Extra long-window tool names for the bridge escalation (issue #6).
	// Comma-separated in the env; junk entries and junk shapes are dropped,
	// not fatal - loadConfig runs per bridge call and must never throw.
	const longToolsRaw: unknown =
		process.env.AGY_ESCALATE_LONG_TOOLS ?? file.escalateLongTools;
	const longToolsParts: unknown[] = typeof longToolsRaw === "string"
		? longToolsRaw.split(",")
		: Array.isArray(longToolsRaw) ? longToolsRaw : [];
	const escalateLongTools = longToolsParts
		.filter((s): s is string => typeof s === "string")
		.map((s) => s.trim())
		.filter((s) => s.length > 0)
		.slice(0, 32);

	const digest = process.env.AGY_DIGEST !== undefined
		? ["1", "true", "on"].includes(process.env.AGY_DIGEST.toLowerCase())
		: file.digest ?? false;

	const envSys = process.env.AGY_SYSTEM_PROMPT;
	const systemPrompt = envSys !== undefined
		? ["1", "true", "on"].includes(envSys.toLowerCase())
		: file.systemPrompt ?? DEFAULTS.systemPrompt;

	// Turn caps, minutes. Env wins over the file (same pattern as mode).
	const turnTimeoutMin = parseCapMinutes(
		process.env.AGY_TURN_TIMEOUT_MIN ?? file.turnTimeoutMin,
		defaultTurnTimeoutMin(),
	);
	const inactivityTimeoutMin = parseCapMinutes(
		process.env.AGY_INACTIVITY_TIMEOUT_MIN ?? file.inactivityTimeoutMin,
		DEFAULTS.inactivityTimeoutMin,
	);

	// Approval gate (docs/TODO.md 2.5). Unknown values fall back to "auto"
	// so a typo can never silently force the gate on.
	const gateRaw = (process.env.AGY_APPROVALS ?? file.approvals?.gateMode ?? DEFAULTS.approvals.gateMode).toLowerCase();
	const gateMode: GateMode =
		gateRaw === "shadow" || gateRaw === "dedicated" || gateRaw === "off"
			? gateRaw
			: "auto";
	const askRaw = (process.env.AGY_APPROVALS_MODE ?? file.approvals?.mode ?? DEFAULTS.approvals.mode).toLowerCase();
	const gateAskMode: GateAskMode =
		askRaw === "allow" || askRaw === "deny"
			? askRaw
			: "ask";

	const fileAcp = (typeof file.acp === "object" && file.acp !== null ? file.acp : {}) as Partial<AcpConfig>;
	// Unknown values fall back to "estimate" (same narrow-parse pattern as
	// gateMode: a typo must never silently change behavior).
	const usageRaw = String(
		process.env.AGY_USAGE_ESTIMATE ?? fileAcp.usageEstimate ?? DEFAULTS.acp.usageEstimate,
	).toLowerCase();
	const usageEstimate: UsageEstimate =
		usageRaw === "direct" || usageRaw === "off" ? usageRaw : "estimate";
	const acp: AcpConfig = {
		usageEstimate,
	};

	// Custom agent for stream-json turns (--agent). Env wins over the file
	// (same pattern as mode). Normalized (trim/cap/control-strip); an empty
	// result means agy's default agent.
	const agent = normalizeAgyAgentName(process.env.AGY_AGENT ?? file.agent);
	const runCommandGuard = typeof file.runCommandGuard === "boolean"
		? file.runCommandGuard
		: DEFAULTS.runCommandGuard;

	return {
		engine,
		acp,
		mode,
		readOnly,
		skipPermissions,
		defaultModel,
		defaultThinking,
		askTool,
		webTools,
		bridgeTools,
		escalateLongTools,
		bridgeDiscovery,
		digest,
		systemPrompt,
		turnTimeoutMin,
		inactivityTimeoutMin,
		startupTimeoutMs: parseWaitMs(process.env.AGY_STARTUP_TIMEOUT_MS ?? file.startupTimeoutMs),
		queueTimeoutMs: parseWaitMs(process.env.AGY_QUEUE_TIMEOUT_MS ?? file.queueTimeoutMs),
		agent,
		approvals: { gateMode, mode: gateAskMode },
		runCommandGuard,
	};
}

/** Atomically persist a patch over raw file values, never env overrides.
 *  Normalize nested objects to known keys, including legacy null values. */
export function saveConfig(patch: Partial<AgyConfig>, configPath: string = CONFIG_PATH): AgyConfig {
	const file = readConfigFile(configPath);
	const acp: Partial<AcpConfig> = file.acp && typeof file.acp === "object" ? file.acp : {};
	const approvals: Partial<GateConfig> = file.approvals && typeof file.approvals === "object" ? file.approvals : {};
	const next: AgyConfig = {
		...DEFAULTS,
		turnTimeoutMin: defaultTurnTimeoutMin(),
		...Object.fromEntries(Object.entries(file).filter(([key]) => Object.hasOwn(DEFAULTS, key))),
		agent: normalizeAgyAgentName(file.agent),
		acp: { usageEstimate: acp.usageEstimate ?? DEFAULTS.acp.usageEstimate },
		approvals: { gateMode: approvals.gateMode ?? DEFAULTS.approvals.gateMode, mode: approvals.mode ?? DEFAULTS.approvals.mode },
		...patch,
	};
	next.acp = { usageEstimate: next.acp?.usageEstimate ?? DEFAULTS.acp.usageEstimate };
	next.runCommandGuard = typeof next.runCommandGuard === "boolean" ? next.runCommandGuard : DEFAULTS.runCommandGuard;
	writeConfigJson(configPath, next);
	return next;
}

function writeConfigJson(configPath: string, value: unknown): void {
	const dir = path.dirname(configPath);
	fs.mkdirSync(dir, { recursive: true });
	const tmp = `${configPath}.${process.pid}.tmp`;
	try {
		fs.writeFileSync(tmp, JSON.stringify(value, null, 2) + "\n", { mode: 0o600 });
		fs.renameSync(tmp, configPath);
	} catch (err) {
		try {
			fs.unlinkSync(tmp);
		} catch {
			/* nothing to clean */
		}
		throw err;
	}
}

export { CONFIG_PATH };
