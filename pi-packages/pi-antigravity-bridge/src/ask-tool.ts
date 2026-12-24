// The agy__ask tool: delegate a self-contained sub-task to Google
// Antigravity's `agy` CLI. Ported from pi-ask-antigravity v1.1.0 so this
// extension (pi-antigravity-bridge) provides BOTH the streaming provider AND
// the one-shot delegation tool - the same shape as @thoth-agents/pi-claude-bridge.
//
// One self-contained tool. Spawns `agy -p`, streams its stdout as partial
// output, returns the final response. agy runs its OWN tool loop (read,
// write, edit, exec) inside the workspace.
//
// When both pi-antigravity-bridge and pi-ask-antigravity are installed, the
// bridge wins: pi-ask-antigravity detects the bridge package and registers
// nothing (see its defer guard). This module is the single source of truth.

import { onOwnedProcessSettled, spawnOwnedProcess } from "./owned-process.js";
import { randomBytes } from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { buildSessionContext, getAgentDir } from "@earendil-works/pi-coding-agent";
import { contentText, type ThinkingLevel } from "@earendil-works/pi-ai";
import { Type } from "typebox";
import { detachRenderContext, formatDuration, getRenderKit, isAnimationEffectEnabled, renderToolFooter, resolveIcon, resolveStaticRunningGlyph, resolveStatusGlyph, subscribeAnimationSteps } from "@thoth-agents/pi-core";
import {
	CONVERSATIONS_DIR,
	newConversationId,
	snapshotConversations,
} from "./discovery.js";
import { loadConfig, type AgyMode, type BridgeDiscovery, type ThinkingTier } from "./config.js";
import { renderToolCard } from "./render-tool-card.js";
import { redactText } from "./redact.js";
import { terminateProcessTree } from "./process-termination.js";
import { resolveAgyCommand } from "./agy-runtime.js";
import { emitLifecycle } from "./lifecycle.js";
import { acquireBridgeSuppression } from "./mcp-registration.js";
import { AGY_EFFORT_ORDER, spawnAgyModelsRaw, toAgyEffort } from "./models.js";
import { sweepStaleWebAgents, webAgentsRoot } from "./web-tools.js";
import { ANTIGRAVITY_NAMESPACE } from "./tool-namespace.js";

// --- Constants -------------------------------------------------------------

const DEFAULT_TIMEOUT_MIN = 10;
// Upstream aa1ee31: Node clamps timers above 2^31-1 ms to 1 ms.
const MAX_TIMEOUT_MINUTES = Math.floor(2_147_483_647 / 60_000);
const ANIMATION_INTENDED_MS = 200;
const STATUS_TAIL_CHARS = 160;
// agy -p returns plain text (trimmed below), not framed JSON. Keep generous
// answer head+tail so both its opening and final conclusion survive overflow;
// diagnostics keep their tail on line boundaries (see the stderr handler).
// Caps include markers, in UTF-16 code units.
const STDOUT_MAX_CHARS = 1_000_000;
const STDERR_MAX_CHARS = 65_536;
const STDOUT_TRUNCATED = "\n[stdout truncated]\n";
const STDERR_TRUNCATED = "[stderr truncated]\n";

function appendBoundedOutput(current: string, chunk: string, cap: number, marker: string, keepHead = false): string {
	if (current.length + chunk.length <= cap) return current + chunk;
	const headSize = keepHead ? Math.floor((cap - marker.length) / 2) : 0;
	const tailSize = cap - marker.length - headSize;
	const head = (current.slice(0, headSize) + chunk.slice(0, headSize)).slice(0, headSize);
	const tail = (current.slice(-tailSize) + chunk.slice(-tailSize)).slice(-tailSize);
	return head + marker + tail;
}

// renderCall / renderResult preview limits (match @thoth-agents/pi-claude-bridge).
const PREVIEW_MAX_CHARS = 1000;
const PREVIEW_MAX_LINES = 6;
const DISCOVERY_POLL_ATTEMPTS = 5;
const DISCOVERY_POLL_MS = 100;

// Per-family fallback tier when none is specified and no config default.
const FAMILY_DEFAULT_TIER: Record<Family, ThinkingTier> = {
	flash: "medium",
	pro: "high",
	other: "medium",
};

const TIER_RANK: Record<ThinkingTier, number> = { low: 0, medium: 1, high: 2, xhigh: 3 };

// Friendly names that outlive their catalog family: agy 1.6 lists no Flash or
// Pro. Used only when the family is absent and no version was requested.
const FAMILY_SUCCESSOR = { flash: "gemini-helium", pro: "gemini-4-carbon" } as const;

// Static alias overlay for models agy may or may not surface.
// Live catalog entries win on case-insensitive full-string equality; the
// overlay resolves the alias when agy doesn't list it. Names are agy's stable
// slugs (the same ids `agy models` prints and `--model` accepts), with every
// effort tier, just like the discovered catalog.
const STATIC_ALIAS_OVERLAY: ReadonlyArray<ModelEntry> = [
	...(["low", "medium", "high", "xhigh"] as const).map((tier) => ({ full: `${FAMILY_SUCCESSOR.flash}-${tier}`, family: "helium", version: null, tier })),
	...(["low", "medium", "high"] as const).map((tier) => ({ full: `${FAMILY_SUCCESSOR.pro}-${tier}`, family: "carbon", version: "4", tier })),
	{ full: "claude-sonnet-5-5-low", family: "other", version: null, tier: "low" },
	{ full: "claude-sonnet-5-5-medium", family: "other", version: null, tier: "medium" },
	{ full: "claude-sonnet-5-5-high", family: "other", version: null, tier: "high" },
	{ full: "claude-opus-5-5-low", family: "other", version: null, tier: "low" },
	{ full: "claude-opus-5-5-medium", family: "other", version: null, tier: "medium" },
	{ full: "claude-opus-5-5-high", family: "other", version: null, tier: "high" },
];
const STATIC_SHORT_ALIAS: ReadonlyMap<string, string> = new Map([
	["sonnet", "claude-sonnet-5-5"],
	["opus", "claude-opus-5-5"],
]);

// agy conversation ids are UUID DB-stems. First char must be alphanumeric so a
// leading-dash value can't misbind on agy's arg parser; hyphens allowed in the
// body (real UUIDs contain them).
const CONV_ID_RE = /^[A-Za-z0-9][A-Za-z0-9-]{0,127}$/;

const AGY_DESCRIPTION = `Delegate to Google Antigravity (agy) for its own workspace tool loop. Supply all material: it cannot see this conversation.
Mode defaults to config; accept-edits edits the workspace. Plan adds a restricted reviewer as a damper, NOT a read-only guarantee: commands are not auto-approved and may fail. Only readOnly refuses outright; enforce read-only in the host.`;

// --- Types -----------------------------------------------------------------

type Family = string;

interface ModelEntry {
	full: string; // exact agy slug, e.g. "gemini-3.6-flash-medium"
	family: Family;
	version: string | null; // "3.6"
	tier: ThinkingTier | null;
}

/** Argv-facing model resolution: the exact --model slug plus an optional
 *  --effort tier. Gemini and Claude bases split the tier out (the base slug
 *  alone is invalid without --effort); unverified families keep agy's exact
 *  slug and carry no effort. */
interface ResolvedModel {
	model: string;
	effort?: ThinkingTier;
}

// --- Version helpers -------------------------------------------------------

/** Descending numeric version compare (3.10 > 3.9, not lexical). */
function compareVersionsDesc(a: string, b: string): number {
	const pa = a.split(".").map(Number);
	const pb = b.split(".").map(Number);
	for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
		const da = pa[i] ?? 0;
		const db = pb[i] ?? 0;
		if (da !== db) return db - da;
	}
	return 0;
}

// --- Model catalog ---------------------------------------------------------

function mergeCatalog(live: ModelEntry[]): ModelEntry[] {
	const seen = new Set(live.map((e) => e.full.toLowerCase()));
	const merged = [...live];
	for (const entry of STATIC_ALIAS_OVERLAY) {
		if (!seen.has(entry.full.toLowerCase())) merged.push(entry);
	}
	return merged;
}

function parseModelLine(line: string): ModelEntry | null {
	// agy prints TWO columns: "<slug>  <display label>". --model takes only the
	// slug (col 1), so split it off; the label is display-only and must never
	// reach --model. A bare-slug line (no whitespace) splits to itself.
	const full = line.trim().split(/\s+/)[0] ?? "";
	if (!full) return null;
	const lower = full.toLowerCase();
	const family: Family = lower.startsWith("gemini-")
		? lower.replace(/^gemini-(?:\d+(?:\.\d+)?-)?/, "").replace(/-(low|medium|high|xhigh)$/, "")
		: "other";
	const versionMatch = lower.match(/\b(\d+(?:\.\d+)?)\b/);
	const version = versionMatch ? versionMatch[1] : null;
	const tierMatch = lower.match(/-(low|medium|high|xhigh)$/);
	const tier = tierMatch ? (tierMatch[1] as ThinkingTier) : null;
	return { full, family, version, tier };
}

function nearestTier(available: ThinkingTier[], preferred: ThinkingTier): ThinkingTier {
	if (available.includes(preferred)) return preferred;
	const sorted = [...available].sort((a, b) => {
		const da = Math.abs(TIER_RANK[a] - TIER_RANK[preferred]);
		const db = Math.abs(TIER_RANK[b] - TIER_RANK[preferred]);
		return da !== db ? da - db : TIER_RANK[b] - TIER_RANK[a];
	});
	return sorted[0] ?? preferred;
}

/** Gemini and Claude accept base + --effort, never a bare tiered base.
 *  Keep unverified families whole so a tier-shaped suffix cannot trigger
 *  an unsupported --effort. */
function toResolved(full: string, tier: ThinkingTier | null): ResolvedModel {
	if (tier && /^(gemini|claude)-/.test(full.toLowerCase())) {
		return { model: full.replace(/-(low|medium|high|xhigh)$/, ""), effort: tier };
	}
	return { model: full };
}

/** Pick the nearest catalog tier for a base slug; bare tiered bases require
 *  --effort upstream. Exact entries still pass through when no tiers exist. */
function resolveTieredBase(
	base: string,
	entries: ModelEntry[],
	defaultThinking: ThinkingTier,
	preferredTier: ThinkingTier | undefined,
): ResolvedModel {
	const needle = base.toLowerCase();
	const variants = entries.filter((e) => e.full.toLowerCase().startsWith(`${needle}-`));
	if (variants.length > 0) {
		const tiers = variants.map((e) => e.tier).filter((t): t is ThinkingTier => t !== null);
		const preferred =
			preferredTier ??
			(tiers.includes(defaultThinking) ? defaultThinking : FAMILY_DEFAULT_TIER.other);
		const chosen = nearestTier(tiers, preferred);
		const picked = variants.find((e) => e.tier === chosen) ?? variants[0];
		return toResolved(picked.full, picked.tier);
	}
	const fromCatalog = entries.find((e) => e.full.toLowerCase() === needle);
	return toResolved(fromCatalog?.full ?? base, fromCatalog?.tier ?? null);
}

/** Resolve a friendly alias / partial name to an argv-facing {model, effort?}.
 *  Returns null only when the family is unrecognized; the caller then passes
 *  the raw input straight to agy. */
export function resolveModel(
	input: string,
	entries: ModelEntry[],
	defaultThinking: ThinkingTier,
	/** Explicit thinking param. Beats a tier embedded in
	 *  the alias ("flash high") and the configured default; clamped to the
	 *  family's real tiers, ignored for fixed-thinking families. */
	preferredTier?: ThinkingTier,
): ResolvedModel | null {
	const lower = input.toLowerCase().trim();

	const exact = entries.find((e) => e.full.toLowerCase() === lower);
	if (exact) return toResolved(exact.full, exact.tier);

	const aliasTarget = STATIC_SHORT_ALIAS.get(lower);
	if (aliasTarget) {
		return resolveTieredBase(aliasTarget, entries, defaultThinking, preferredTier);
	}

	const words = lower.replace(/[^a-z0-9.]+/g, " ").split(/\s+/);
	let family: Family | null = entries.find((e) =>
		e.family !== "other" && words.includes(e.family),
	)?.family ?? null;
	const versionMatch = lower.match(/\b(\d+(?:\.\d+)?)\b/);
	const version = versionMatch ? versionMatch[1] : null;
	const tierMatch = lower.match(/\b(low|medium|high|xhigh)\b/);
	const tier = tierMatch ? (tierMatch[1] as ThinkingTier) : null;

	if (!family && words.every((word) =>
		word === "" || ["gemini", "default", "flash", "pro", "low", "medium", "high", "xhigh"].includes(word) || /^\d+(?:\.\d+)?$/.test(word),
	)) {
		const wanted = words.includes("pro") ? "pro" : "flash";
		if (entries.some((e) => e.family === wanted)) family = wanted;
		else if (!version) return resolveTieredBase(FAMILY_SUCCESSOR[wanted], entries, defaultThinking, preferredTier ?? tier ?? undefined);
	}
	if (!family) {
		// Provider-advertised Claude bases need the same tier pick as aliases.
		if (entries.some((e) => e.full.toLowerCase().startsWith(`${lower}-`))) {
			return resolveTieredBase(lower, entries, defaultThinking, preferredTier);
		}
		return null;
	}

	let candidates = entries.filter((e) => e.family === family);
	if (candidates.length === 0) return null;

	if (version) {
		const versioned = candidates.filter((e) => e.version === version);
		if (versioned.length > 0) candidates = versioned;
	} else {
		const aliases = candidates.filter((e) => e.version === null);
		if (aliases.length > 0) {
			candidates = aliases;
		} else {
			const versions = candidates
				.map((e) => e.version)
				.filter((v): v is string => v !== null)
				.sort(compareVersionsDesc);
			if (versions.length > 0) {
				const top = versions[0];
				const latest = candidates.filter((e) => e.version === top);
				if (latest.length > 0) candidates = latest;
			}
		}
	}

	const familyTiers = new Set(
		candidates.map((e) => e.tier).filter((t): t is ThinkingTier => t !== null),
	);
	if (familyTiers.size === 0) return toResolved(candidates[0].full, null);

	const preferred =
		preferredTier ??
		tier ??
		(familyTiers.has(defaultThinking) ? defaultThinking : (FAMILY_DEFAULT_TIER[family] ?? "medium"));
	const chosenTier = nearestTier([...familyTiers], preferred);
	const picked = candidates.find((e) => e.tier === chosenTier) ?? candidates[0];
	return toResolved(picked.full, picked.tier);
}

/** Same retired-family policy as the provider catalog in models.ts. */
const HIDDEN_FAMILY_RE = /^gpt-oss-/;

/** Parse raw `agy models` text into tool-catalog entries (all active families,
 *  plus the static sonnet/opus overlay). Pure: no spawn. */
export function toolModelsFromRaw(raw: string): ModelEntry[] {
	return mergeCatalog(
		raw
			.split("\n")
			.map(parseModelLine)
			.filter((e): e is ModelEntry => e !== null && !HIDDEN_FAMILY_RE.test(e.full)),
	);
}

/** Query `agy models` and return tool-catalog entries. Returns [] on failure.
 *  Kept for standalone use; the extension entry spawns once and parses via
 *  toolModelsFromRaw to avoid a second `agy models` invocation. */
export async function discoverToolModels(binary: string): Promise<ModelEntry[]> {
	return toolModelsFromRaw(await spawnAgyModelsRaw(binary));
}

function extraArgs(): string[] {
	const raw = process.env.AGY_EXTRA_ARGS;
	return raw ? raw.split(/\s+/).filter((s) => s.length > 0) : [];
}

// --- Prompt assembly -------------------------------------------------------

/** Local port of pi-ask-shared/src/text.ts at aa1ee31. Floor, never round up. */
function buildTimeBudgetNotice(timeoutMs: number): string {
	if (!Number.isFinite(timeoutMs) || timeoutMs < 1000) return "";
	if (timeoutMs < 120_000) {
		const sec = Math.floor(timeoutMs / 1000);
		return `[TIME BUDGET] You have about ${sec} ${sec === 1 ? "second" : "seconds"}. The run is terminated at the limit and you may be cut off mid-task. Provide a direct, concise final answer immediately.`;
	}
	const min = Math.floor(timeoutMs / 60_000);
	return `[TIME BUDGET] You have about ${min} minutes of wall-clock time. The run is terminated at the limit and you may be cut off mid-task. Deliver a complete final answer before it; if the task cannot fit, deliver the most valuable complete subset and state what remains.`;
}

/** The restricted reviewer agent is a damper, not enforcement (upstream
 *  #1181). Unlike PLAN_HEADLESS_GUARD, forbid file mutation without banning
 *  read commands outright. Prefer staged material and view_file: a headless
 *  command can still be auto-denied, ending the run without an answer. */
export const AGENT_REVIEW_GUARD = [
	"",
	"--- Review constraints ---",
	"- Read-only review. Do not create, modify, or delete any files, including through shell commands (no redirects, tee, rm, mv, git commit).",
	"- Prefer the staged material and view_file for reading. If you run a read-only command (git log, git diff, rg, ls) and it comes back denied, the run ends without an answer: state what you could not check instead of retrying commands.",
	"- Work from the material provided in this prompt; if information you need is missing, state exactly what is missing in your answer.",
].join("\n");

/** Appended to every headless plan-mode prompt. `agy -p` cannot answer
 *  permission prompts: in plan mode a run_command attempt is soft-denied and
 *  the turn ends AT the denial (exit 0, empty stdout, notice only on stderr -
 *  the empty-output branch in execute). Probed 2026-09-28 on agy 1.2.12:
 *  allow rules ARE consulted (a verbatim allow-listed `git log` runs), but
 *  --sandbox does NOT relax the command gate, so the only input every user
 *  is guaranteed is the prompt itself. The guard steers the model to answer
 *  from that material. accept-edits runs keep their tools and never get it. */
export const PLAN_HEADLESS_GUARD = [
	"",
	"--- Headless session constraints ---",
	"- Do not run shell commands. Command execution is denied in this session, and any attempt ends the session immediately with no answer.",
	"- Work only from the material provided in this prompt.",
	"- If information you need is missing, state exactly what is missing in your answer instead of trying to fetch it.",
].join("\n");

/** Assemble the prompt sent to agy: digest marker first (existing behavior),
 *  then the caller's prompt, then the plan-mode guard last - the position
 *  the model reads with the most recency. No user-config mutation: this is
 *  a prompt damper alongside the restricted reviewer agent. */
export function buildFinalPrompt(
	prompt: string,
	mode: AgyMode,
	digest: boolean,
	/** The restricted reviewer is a damper, not enforcement (#1181).
	 *  Its prompt permits read-only command attempts, which may be denied. */
	agentDamper = false,
): string {
	let out = digest ? `(Use compact digests, not full file contents.)\n${prompt}` : prompt;
	if (mode === "plan") out += agentDamper ? AGENT_REVIEW_GUARD : PLAN_HEADLESS_GUARD;
	return out;
}

// --- Plan-mode reviewer agent ----------------------------------------------

/** Temp agent dirs share the ~/.gemini/config/agents discovery root with the
 *  web delegates; AGY_AGENTS_ROOT overrides for tests and sandboxes. */
export function askAgentsRoot(): string {
	return process.env.AGY_AGENTS_ROOT ?? webAgentsRoot();
}

const ASK_AGENT_PREFIX = "pi-bridge-ask-";
const ASK_AGENT_TOOLS = ["view_file", "run_command"];

/** Restricted plan reviewer: omits native editing tools as a damper, not
 *  enforcement. The CLI does not reliably enforce review-only (#1181).
 *  commandExecutionPolicy auto does not guarantee command approval; plan
 *  runs never carry skip-permissions. Never add a write-capable tool here. */
export function reviewerAgentMd(name: string): string {
	return [
		"---",
		`name: ${name}`,
		"description: Temporary Pi plan-mode reviewer",
		"mainAgent: true",
		"subagent: false",
		"model: inherit",
		"excludeDefaultComponents: true",
		"inheritCustomizations: false",
		"inheritMcp: false",
		"commandExecutionPolicy: auto",
		"tools:",
		...ASK_AGENT_TOOLS.map((t) => `  - ${t}`),
		"skills: []",
		"rules: []",
		"agents: []",
		"mcpServers: []",
		"---",
		"",
		"You are a strict read-only code reviewer. Review, analyze, and plan; never modify anything.",
		"",
	].join("\n");
}

/** Stage one unique reviewer agent (agent.md + pid marker) under root. Same
 *  hygiene doctrine as the web delegates: nonce-named, cleaned in finally,
 *  orphans swept by pid marker at registration. */
export function stageReviewerAgent(root: string): { name: string; dir: string } {
	fs.mkdirSync(root, { recursive: true });
	const name = `${ASK_AGENT_PREFIX}${process.pid}-${Date.now().toString(36)}-${randomBytes(4).toString("hex")}`;
	const dir = path.join(root, name);
	fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
	fs.writeFileSync(path.join(dir, "agent.md"), reviewerAgentMd(name), { mode: 0o600 });
	fs.writeFileSync(path.join(dir, ".pid"), `${process.pid}\n`, { mode: 0o600 });
	return { name, dir };
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

// --- Registration ----------------------------------------------------------

/** Register the agy__ask tool. Call once from the extension entry.
 *  `entries` is the merged live+overlay catalog discovered at load. */
export async function registerAskAntigravityTool(
	pi: Pick<ExtensionAPI, "registerTool">,
	entries: ModelEntry[],
	/** Daily file log sink (src/daily-log.ts). Records lifecycle, never
	 *  prompt text. Level matches DailyLogger: debug is the AGY_DEBUG-only
	 *  verbose tier; info/warn/error always land. */
	log?: (event: string, data?: unknown, level?: "debug" | "info" | "warn" | "error") => void,
	bridgeDiscovery: BridgeDiscovery = loadConfig().bridgeDiscovery,
): Promise<void> {
	const emitLog = (...args: Parameters<NonNullable<typeof log>>) => {
		emitLifecycle(() => log?.(...args));
	};
	// Orphan sweep for the plan-mode reviewer agents (SIGKILL can skip the
	// run's finally): same pid-marker doctrine as the web delegates.
	try {
		sweepStaleWebAgents(askAgentsRoot(), Date.now(), ASK_AGENT_PREFIX);
	} catch {
		// a sweep failure must never block registration
	}
	pi.registerTool({
		name: "agy__ask",
		executionMode: "sequential",
		namespace: ANTIGRAVITY_NAMESPACE,
		label: "Ask Antigravity",
		renderShell: "self",
		description: AGY_DESCRIPTION,
		parameters: Type.Object({
			prompt: Type.String({
				description:
					"Task and context.",
			}),
			cwd: Type.Optional(
				Type.String({
					description: "Absolute workspace path; default: current project root.",
				}),
			),
			model: Type.Optional(
				Type.String({
					description:
						"Model alias (flash/pro/gemini/catalogued family like helium, neon, carbon) or exact id; tiers ('flash high'), versions ('4 neon'). Default: configured.",
				}),
			),
			thinking: Type.Optional(
				Type.String({
					description:
						"agy effort: minimal|low|medium|high|xhigh|max, clamped to the model's tiers; unknown=low. Overrides model tier. Default: configured.",
				}),
			),
			mode: Type.Optional(
				Type.Union([Type.Literal("plan"), Type.Literal("accept-edits")], {
					description:
						"Delegation mode.",
				}),
			),
			digest: Type.Optional(
				Type.Boolean({
					description:
						"Compact digests, not full files. Default: plan=on, accept-edits=off.",
				}),
			),
			conversationId: Type.Optional(
				Type.String({
					description:
						"Omit for one-shot; reuse details.conversationId to continue.",
				}),
			),
			timeoutMinutes: Type.Optional(
				Type.Number({ description: `Hard deadline (minutes); default ${DEFAULT_TIMEOUT_MIN}.` }),
			),
			includeContext: Type.Optional(
				Type.Boolean({
					description:
						"Export full Pi conversation as temporary markdown. Default false; only on explicit user request (extra tokens).",
				}),
			),
		}),
		renderCall(args, theme, context) {
			context = detachRenderContext(context);
			// Show RESOLVED model/thinking/mode (config defaults applied) so the
			// row identifies what will actually run, not just explicit args.
			const cfg = loadConfig();
			const requestedModel = (args.model as string | undefined)?.trim() || cfg.defaultModel;
			const thinkingArg = args.thinking as string | undefined;
			const resolved =
				resolveModel(
					requestedModel,
					entries,
					cfg.defaultThinking,
					thinkingArg ? toAgyEffort(thinkingArg as ThinkingLevel, AGY_EFFORT_ORDER) : undefined,
				) ?? { model: requestedModel };
			const thinking: ThinkingTier = resolved.effort ?? cfg.defaultThinking;
			const mode: AgyMode = (args.mode as AgyMode | undefined) ?? cfg.mode;
			const useDigest = typeof args.digest === "boolean" ? args.digest : mode === "plan";
			const isContinue =
				typeof args.conversationId === "string" && CONV_ID_RE.test(args.conversationId);

			const tags: string[] = [`model=${resolved.model}`, `thinking=${thinking}`];
			if (mode !== "accept-edits") tags.push(`mode=${mode}`);
			if (useDigest) tags.push("digest");
			if (isContinue) tags.push("continue");
			if (args.includeContext) tags.push("context=full");

			const renderText = () => {
				let text = theme.fg("mdLink", theme.bold("AskAntigravity "));
				text += `${theme.fg("accent", `[${tags.join(", ")}]`)} `;

				const prompt = String(args.prompt ?? "");
				const truncated = prompt.length > PREVIEW_MAX_CHARS ? prompt.slice(0, PREVIEW_MAX_CHARS) : prompt;
				const lines = truncated.split("\n").slice(0, PREVIEW_MAX_LINES);
				text += theme.fg("muted", `"${lines.join("\n")}"`);
				if (prompt.length > PREVIEW_MAX_CHARS || prompt.split("\n").length > PREVIEW_MAX_LINES) {
					text += theme.fg("dim", ` ${resolveIcon('ellipsis', '…')}`);
				}
				return text;
			};
			return renderToolCard(
				theme,
				renderText,
				() => ({ title: "AskAntigravity", body: renderText().split("\n") }),
				"start",
				context,
			);
		},
		renderResult(result, { expanded, isPartial }, theme, context) {
			context = detachRenderContext(context);
			const expandKey = context?.keyText?.("app.tools.expand") ?? "";
			const expandHint = expandKey ? `${expandKey} to expand` : "";
			const d = result.details as AgyDetails | undefined;
			if (isPartial) {
				const status = result.content[0]?.type === "text" ? result.content[0].text : "working...";
				const renderText = () => {
					const glyph = !isAnimationEffectEnabled("secondary")
						? resolveStaticRunningGlyph()
						: getRenderKit()?.indicator(theme, context, {
							status: "running",
							frame: d?.frame ?? 0,
						}).glyph ?? "◉";
					return theme.fg("mdLink", `${glyph} AskAntigravity `) + theme.fg("muted", status);
				};
				return renderToolCard(
					theme,
					renderText,
					() => ({
						title: "AskAntigravity",
						body: renderText().split("\n"),
						status: "running",
						context,
					}),
					"end",
					context,
				);
			}

			const body = result.content[0]?.type === "text" ? result.content[0].text : "";
			const errored =
				!!context?.isError || !!d?.refused || d?.exitCode !== 0 || !!d?.aborted || !!d?.timedOut || !!d?.empty;
			const status = errored ? "failed" : "completed";

			const renderText = () => {
				let text = errored
					? theme.fg("error", `${resolveStatusGlyph('failed', '✗')} AskAntigravity error`)
					: theme.fg("mdLink", `${resolveStatusGlyph('completed', '✓')} AskAntigravity`);

				const rTags: string[] = [];
				if (d?.resolvedModel || d?.model) rTags.push(`model=${d?.resolvedModel ?? d?.model}`);
				if (d?.thinking) rTags.push(`thinking=${d.thinking}`);
				if (d?.mode && d.mode !== "accept-edits") rTags.push(`mode=${d.mode}`);
				if (d?.includeContext) rTags.push("context=full");
				if (rTags.length) text += ` ${theme.fg("accent", `[${rTags.join(", ")}]`)}`;
				if (d?.durationMs) text += ` ${theme.fg("dim", formatDuration(d.durationMs))}`;

				if (expanded) {
					if (body) text += `\n${theme.fg("toolOutput", body)}`;
				} else {
					const truncated = body.length > PREVIEW_MAX_CHARS ? body.slice(0, PREVIEW_MAX_CHARS) : body;
					const lines = truncated.split("\n").slice(0, PREVIEW_MAX_LINES);
					if (lines.length) text += `\n${theme.fg("toolOutput", lines.join("\n"))}`;
					if (body.length > PREVIEW_MAX_CHARS || body.split("\n").length > PREVIEW_MAX_LINES) {
						const hint = expandHint ? ` (${expandHint})` : "";
						text += `\n${theme.fg("dim", `${resolveIcon('ellipsis', '…')}${hint}`)}`;
					}
				}
				return text;
			};
			return renderToolCard(
				theme,
				renderText,
				(kit) => ({
					title: "AskAntigravity",
					body: renderText().split("\n"),
					isError: errored,
					status,
					context,
					footer: renderToolFooter(kit, theme, {
						status,
						context,
						elapsedMs: d?.durationMs,
					}),
				}),
				"end",
				context,
				{ isPartial: false, isError: errored },
			);
		},
		async execute(toolCallId, params, signal, onUpdate, ctx) {
			const config = loadConfig();
			// Fail closed before staging, discovery, or spawn; no mode can bypass it.
			if (config.readOnly) {
				return {
					content: [{ type: "text", text: "readOnly is on: agy__ask is refused. The agy CLI cannot enforce review-only (#1181). Enforce read-only in the host, then /agy readonly off (AGY_READONLY overrides config)." }],
					isError: true,
					details: emptyDetails(),
				};
			}
			// Circular-delegation guard: refuse if already running through the
			// antigravity provider.
			if (ctx.model?.provider === "antigravity" || ctx.model?.provider === "agy") {
				return {
					content: [
						{
							type: "text",
							text: "Error: agy__ask cannot be used when the active provider is already antigravity - you're already running through it.",
						},
					],
					isError: true,
					details: emptyDetails(),
				};
			}

			const requestedModel = (params.model as string | undefined) ?? config.defaultModel;
			if (typeof params.model === "string" && params.model.trim().startsWith("-")) {
				return {
					content: [
						{
							type: "text",
							text: `model value "${params.model}" starts with "-" - not a valid model id.`,
						},
					],
					isError: true,
					details: emptyDetails(requestedModel),
				};
			}
			const thinkingArg = params.thinking as string | undefined;
			const preferredTier = thinkingArg
				? toAgyEffort(thinkingArg as ThinkingLevel, AGY_EFFORT_ORDER)
				: undefined;
			const resolved =
				resolveModel(requestedModel, entries, config.defaultThinking, preferredTier) ?? {
					model: requestedModel,
				};

			const start = Date.now();
			const cwd = params.cwd || ctx.cwd || process.cwd();
			try {
				const stat = fs.statSync(cwd);
				if (!stat.isDirectory()) {
					return {
						content: [{ type: "text", text: `cwd is not a directory: ${cwd}` }],
						isError: true,
						details: emptyDetails(requestedModel, resolved.model),
					};
				}
			} catch {
				return {
					content: [{ type: "text", text: `cwd does not exist: ${cwd}` }],
					isError: true,
					details: emptyDetails(requestedModel, resolved.model),
				};
			}

			const timeoutMin = params.timeoutMinutes ?? DEFAULT_TIMEOUT_MIN;
			if (!(Number.isFinite(timeoutMin) && timeoutMin > 0 && timeoutMin <= MAX_TIMEOUT_MINUTES)) {
				return {
					content: [{ type: "text", text: `timeoutMinutes must be a positive finite number of minutes up to ${MAX_TIMEOUT_MINUTES} (for example 0.5 for 30 seconds).` }],
					isError: true,
					details: emptyDetails(requestedModel, resolved.model),
				};
			}

			const rawConvId = params.conversationId;
			const isContinuation =
				typeof rawConvId === "string" && rawConvId.length > 0 && CONV_ID_RE.test(rawConvId);
			const snapshot = isContinuation ? null : snapshotConversations();

			const mode: AgyMode = (params.mode as AgyMode | undefined) ?? config.mode;
			// The restricted reviewer omits file-editing tools as a damper only:
			// the CLI does not enforce review-only (#1181).
			// Staging failure degrades to the legacy fallback: no agent, no skip
			// flag, the stricter command-forbidding guard.
			let reviewerAgent: { name: string; dir: string } | null = null;
			if (mode === "plan") {
				try {
					reviewerAgent = stageReviewerAgent(askAgentsRoot());
				} catch {
					reviewerAgent = null;
				}
			}
			const useDigest: boolean =
				typeof params.digest === "boolean" ? params.digest : mode === "plan";
			// Add the notice before prompt assembly so plan safety guards stay last.
			const budget = buildTimeBudgetNotice(timeoutMin * 60_000);
			const finalPrompt: string = buildFinalPrompt(
				budget ? `${params.prompt}\n\n${budget}` : params.prompt,
				mode,
				useDigest,
				reviewerAgent !== null,
			);

			// Opt-in full-context export (isolated stays the default).
			let contextFile: string | null = null;
			if (params.includeContext) {
				try {
					const { messages } = buildSessionContext(ctx.sessionManager.getBranch());
					if (messages.length) {
						const md = renderAgentMessagesMarkdown(messages);
						const ctxDir = askContextDir();
						fs.mkdirSync(ctxDir, { recursive: true });
						contextFile = path.join(
							ctxDir,
							`.ask-context-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.md`,
						);
						fs.writeFileSync(contextFile, md, { mode: 0o600 });
					}
				} catch {
					contextFile = null;
				}
			}
			const effectivePrompt = contextFile
				? `The full pi conversation context (as markdown) is at: ${contextFile}\nRead that file first for context, then do the task below.\n\n---\n\n${finalPrompt}`
				: finalPrompt;

			const args: string[] = ["--add-dir", cwd];
			emitLog(
				"ask-start",
				{ model: resolved.model, thinking: resolved.effort ?? config.defaultThinking, mode, digest: useDigest, continue: isContinuation, timeoutMin },
				"info",
			);
			const extraRaw = extraArgs();
			// Never auto-approve plan runs, even with the reviewer agent. Strip
			// all upstream spellings, including =value and other suffixes.
			const extra = mode === "plan"
				? extraRaw.filter((a) => !a.startsWith("--dangerously-skip-permissions"))
				: extraRaw;
			if (extra.length) args.push(...extra);
			if (resolved.model) args.push("--model", resolved.model);
			if (resolved.effort) args.push("--effort", resolved.effort);
			args.push("--mode", mode);
			if (reviewerAgent) args.push("--agent", reviewerAgent.name);
			// accept-edits needs auto-approval for headless commands. Plan never
			// gets it: commands may be denied, so callers must supply material.
			if (config.skipPermissions !== false && mode !== "plan") {
				args.push("--dangerously-skip-permissions");
			}
			if (isContinuation) args.push("--conversation", rawConvId as string);
			args.push("--print-timeout", `${timeoutMin}m`);
			if (contextFile) args.push("--add-dir", askContextDir());
			args.push("-p", effectivePrompt);

			const details: AgyDetails = {
				model: requestedModel,
				resolvedModel: resolved.model,
				thinking: resolved.effort ?? config.defaultThinking,
				mode,
				digest: useDigest,
				conversationId: isContinuation ? (rawConvId as string) : null,
				includeContext: contextFile !== null,
				exitCode: 0,
				aborted: false,
				timedOut: false,
				durationMs: 0,
				stderr: "",
			};

			const binary = process.env.AGY_BIN || "agy";
			let out = "";
			// Reassemble chunks privately so split credentials can be scrubbed before
			// details leave the tool (including progress and process-error paths).
			let stderr = "";
			let stderrDiscardingLine = false;
			const syncStderr = (settled = false) => {
				// A timer can run between credential chunks. Publish only complete
				// lines until settlement makes the trailing fragment final.
				const publishable = settled ? stderr : stderr.slice(0, stderr.lastIndexOf("\n") + 1);
				const redacted = (details.stderrTruncated ? STDERR_TRUNCATED : "") + redactText(publishable);
				if (redacted.length <= STDERR_MAX_CHARS) {
					details.stderr = redacted;
					return;
				}
				// Redaction can expand short credentials. Reapply the line-safe
				// tail policy after scrubbing, never split a redacted line.
				details.stderrTruncated = true;
				const tail = redacted.slice(-(STDERR_MAX_CHARS - STDERR_TRUNCATED.length));
				const newline = tail.indexOf("\n");
				details.stderr = STDERR_TRUNCATED + (newline === -1 ? "" : tail.slice(newline + 1));
			};

			// Delegation isolation: any agy on this machine discovers MCP servers
			// from the global mcp_config.json, so this spawned `agy -p` would find
			// live pi-bridge-* entries and call tools the host bridge cannot serve
			// outside a live provider turn ("no active antigravity turn"). agy also
			// WATCHES that file (ReloadMcpConfig): re-enabling mid-run pokes the live
			// delegation to reconnect. The old 5s grace timer did exactly that -
			// observed live 2026-09-09 as a call-tool-fail ~50s into a delegation -
			// so the entries now stay hidden for the WHOLE delegated run. The release
			// fires only on process close/error (cleanup + finally below); if pi
			// itself dies first, session start heals the file
			// (healBridgeSuppression in extensions/index.ts, marker-aware). Cross-
			// process coordination rides the suppression marker in mcp-registration.
			// Refcounted, so overlapping delegations in this process cannot release
			// each other's window early. A refused config fail-opens to the status quo.
			const restoreBridge = bridgeDiscovery === "legacy-global" ? acquireBridgeSuppression() : () => {};

			const stopStatusUpdates = onUpdate
				? subscribeAnimationSteps({
						kind: "secondary",
						intendedMs: ANIMATION_INTENDED_MS,
						onStep: ({ frame, now }) => {
							syncStderr();
							const durationMs = now - start;
							const elapsed = formatDuration(Math.floor(durationMs / 1000) * 1000);
							const tail = out.slice(-STATUS_TAIL_CHARS);
							const text = tail ? `(running ${elapsed})\n…${tail}` : `(running ${elapsed})`;
							emitLifecycle(() => onUpdate({
								content: [{ type: "text", text }],
								details: { ...details, durationMs, frame },
							}));
						},
					})
				: undefined;

			try {
				// Bind the conversation id DURING the run (agy is alive then) so the
				// pid-based /proc FD resolver can disambiguate when a concurrent agy
				// also drops a new .db. Awaited after the run; the post-exit loop
				// below is the fallback for runs that exit before the poll binds.
				let bindDuringRun: Promise<void> = Promise.resolve();
				const outcome = await new Promise<{
					exitCode: number;
					aborted: boolean;
					timedOut: boolean;
				}>((resolveP, rejectP) => {
					const proc = spawnOwnedProcess(resolveAgyCommand(binary, process.env, cwd), args, {
						cwd,
						log: log ? (message, data) => emitLog(message, data, "warn") : undefined,
						stdio: ["ignore", "pipe", "pipe"],
						shell: false,
						detached: process.platform !== "win32",
						windowsHide: true,
					});
					proc.stdout?.setEncoding("utf8");
					proc.stderr?.setEncoding("utf8");
					proc.stdout?.on("data", (d: string) => {
						if (out.length + d.length > STDOUT_MAX_CHARS) details.stdoutTruncated = true;
						out = appendBoundedOutput(out, d, STDOUT_MAX_CHARS, STDOUT_TRUNCATED, true);
					});
					proc.stderr?.on("data", (d: string) => {
						// Never retain a partial leading line: losing a credential's
						// prefix would make its suffix invisible to the redactor. If
						// a giant line spans chunks, discard through its next newline.
						if (stderrDiscardingLine) {
							const newline = d.indexOf("\n");
							if (newline === -1) return;
							d = d.slice(newline + 1);
							stderrDiscardingLine = false;
						}
						const cap = STDERR_MAX_CHARS - (details.stderrTruncated ? STDERR_TRUNCATED.length : 0);
						if (stderr.length + d.length <= cap) {
							stderr += d;
							return;
						}
						details.stderrTruncated = true;
						const tailSize = STDERR_MAX_CHARS - STDERR_TRUNCATED.length;
						const tail = (stderr.slice(-tailSize) + d.slice(-tailSize)).slice(-tailSize);
						const newline = tail.indexOf("\n");
						stderr = newline === -1 ? "" : tail.slice(newline + 1);
						stderrDiscardingLine = newline === -1;
					});

					// Concurrent bind: poll for the new id while agy is alive. The FD
					// resolver needs a live process tree, so this stops (and the post-
					// exit fallback below takes over) once agy has exited.
					const bindConversation = () => {
						if (isContinuation || !snapshot || !proc.pid) return;
						bindDuringRun = (async () => {
							for (let attempt = 0; attempt < DISCOVERY_POLL_ATTEMPTS; attempt++) {
								if (details.conversationId) return;
								if (proc.exitCode !== null) return; // agy gone: scan useless now
								const found = newConversationId(CONVERSATIONS_DIR, snapshot, {
									pid: proc.pid,
								});
								if (found) {
									details.conversationId = found;
									return;
								}
								await sleep(DISCOVERY_POLL_MS);
							}
						})().catch(() => {
							/* best-effort: a bind error must never fail an otherwise-OK turn */
						});
					};

					if (proc.pid) bindConversation();
					else proc.once("spawn", bindConversation);

					let termination: Promise<void> | undefined;
					let watchdog: ReturnType<typeof setTimeout> | undefined;
					let settled = false;
					let timedOut = false;

					const killTree = () => {
						termination ??= terminateProcessTree(proc);
						// A pending launch can be fenced without any late close event.
						void termination.then(() => finish(proc.exitCode));
					};

					const cleanup = () => {
						stopStatusUpdates?.();
						if (watchdog) clearTimeout(watchdog);
						if (signal) signal.removeEventListener("abort", onAbort);
					};
					const onAbort = () => killTree();

					watchdog = setTimeout(() => {
						timedOut = true;
						killTree();
					}, timeoutMin * 60_000);

					if (signal) {
						if (signal.aborted) killTree();
						else signal.addEventListener("abort", onAbort, { once: true });
					}

					const finish = (code: number | null) => {
						if (settled) return;
						settled = true;
						cleanup();
						const outcome = {
							exitCode: code ?? 0,
							aborted: !!signal?.aborted,
							timedOut,
						};
						// Pipe close can precede completion of an explicit termination request.
						void Promise.resolve(termination).then(() => {
							restoreBridge();
							resolveP(outcome);
						});
					};

					proc.on("error", (err) => {
						if (settled) return;
						settled = true;
						cleanup();
						void Promise.resolve(termination).then(() => {
							restoreBridge();
							rejectP(err);
						});
					});
					onOwnedProcessSettled(proc, finish);
				});

				// Let the during-run bind poll finish (it bails immediately once agy
				// has exited, so this rarely blocks).
				await bindDuringRun;

				syncStderr(true);
				details.exitCode = outcome.exitCode;
				details.aborted = outcome.aborted;
				details.timedOut = outcome.timedOut;
				details.durationMs = Date.now() - start;
				const text = out.trim();
				emitLog(
					"ask-end",
					{ exitCode: outcome.exitCode, aborted: outcome.aborted, timedOut: outcome.timedOut, empty: !text, durationMs: details.durationMs, conversationId: details.conversationId },
					outcome.exitCode !== 0 || outcome.aborted || outcome.timedOut || !text ? "warn" : "info",
				);

				if (!isContinuation && !details.conversationId && snapshot) {
					for (let attempt = 0; attempt < DISCOVERY_POLL_ATTEMPTS; attempt++) {
						const found = newConversationId(CONVERSATIONS_DIR, snapshot);
						if (found) {
							details.conversationId = found;
							break;
						}
						await sleep(DISCOVERY_POLL_MS);
					}
				}

				if (outcome.aborted) {
					return {
						content: [
							{
								type: "text",
								text: text
									? `agy was aborted. Partial output:\n\n${text}`
									: "agy was aborted before producing output.",
							},
						],
						details,
					};
				}

				if (outcome.timedOut) {
					const note = `agy exceeded the ${timeoutMin}m timeout and was killed`;
					return {
						content: [{ type: "text", text: text ? `${text}\n\n[${note}]` : note }],
						details,
					};
				}

				if (outcome.exitCode !== 0) {
					// stderr can carry auth material; the note is chat-visible.
					const stderr = details.stderr.trim();
					const note = stderr
						? `agy exited with status ${outcome.exitCode}: ${stderr}`
						: `agy exited with status ${outcome.exitCode}`;
					return {
						content: [{ type: "text", text: text ? `${text}\n\n[${note}]` : note }],
						details,
					};
				}

				// Exit 0 with nothing on stdout is still a failure for the
				// delegator: headless agy auto-denies a permission-gated tool call
				// (e.g. the command gate in plan mode), prints the reason only to
				// stderr, and ends cleanly. Falling through to the success path here
				// returned just the conversation footer, which read as an empty
				// success (silent-failure bug found 2026-09-25).
				if (!text) {
					details.empty = true;
					const stderr = details.stderr.trim();
					const note = [
						"agy exited cleanly but produced no output.",
						stderr ? `stderr: ${stderr}` : null,
						"Common cause: a tool call needed a permission that headless mode cannot prompt for (typically the command gate in plan mode), so it was auto-denied and the turn ended with no answer. Recovery: retry in plan mode with all needed content inlined in the prompt - plan runs cannot fetch it, commands are denied. Or rerun outside plan mode with skipPermissions, or add your own permissions.allow rules in ~/.gemini/antigravity-cli/settings.json.",
					]
						.filter(Boolean)
						.join(" ");
					return { content: [{ type: "text", text: note }], details };
				}

				emitLifecycle(() => onUpdate?.({ content: [{ type: "text", text: "" }], details: { ...details } }));
				const footer = details.conversationId
					? `\n\n[agy conversationId: ${details.conversationId} - pass as conversationId to continue this conversation]`
					: "";
				return { content: [{ type: "text", text: text + footer }], details };
			} catch (err) {
				syncStderr(true);
				details.durationMs = Date.now() - start;
				const msg = err instanceof Error ? err.message : String(err);
				emitLog("ask-fail", { error: msg, durationMs: details.durationMs }, "error");
				return { content: [{ type: "text", text: `failed to run agy: ${msg}` }], details };
			}
			finally {
				stopStatusUpdates?.();
				// Belt and braces: cleanup() already restores on close/error; this
				// covers paths that never reached the process (sync spawn throw).
				restoreBridge();
				if (contextFile) {
					try {
						fs.unlinkSync(contextFile);
					} catch {}
				}
				if (reviewerAgent) {
					try {
						fs.rmSync(reviewerAgent.dir, { recursive: true, force: true });
					} catch {}
				}
			}
		},
	});
}

// --- Full-context export (opt-in includeContext) --------------------------
// NOTE: duplicated per pi-ask-* / bridge package (each is self-contained).
// Duck-typed over role/content to tolerate AgentMessage's union + custom types.

// Tool-call inputs and tool-result bodies are clamped so the exported
// transcript stays reviewable; the agent can re-read any source file by path.
// User/assistant prose is kept in full (that IS the conversation).
const CONTEXT_BLOCK_MAX_CHARS = 2000;

function clampBlock(text: unknown, limit = CONTEXT_BLOCK_MAX_CHARS): string {
	const t = String(text ?? "");
	return t.length > limit ? `${t.slice(0, limit)}\n…[truncated, ${t.length - limit} more chars]` : t;
}

/** Render resolved pi AgentMessages to a readable markdown transcript.
 *  Pure: no IO. Caller writes the returned string to a temp file. */
function renderAgentMessagesMarkdown(messages: readonly unknown[]): string {
	const lines: string[] = [
		"# Pi conversation context",
		"",
		`_Exported for full-context delegation. ${messages.length} message(s)._`,
		"",
	];
	for (const raw of messages) {
		const m = raw as { role?: string; content?: unknown };
		const role = m.role ?? "message";
		const content = m.content;
		if (role === "assistant") {
			const blocks = (Array.isArray(content) ? content : []) as ReadonlyArray<{
				type: string;
				text?: string;
				name?: string;
				input?: unknown;
			}>;
			const text = blocks
				.filter((b) => b.type === "text")
				.map((b) => b.text ?? "")
				.join("\n");
			if (text.trim()) lines.push("## Assistant", "", text, "");
			for (const b of blocks) {
				if (b.type === "toolCall" || b.type === "tool_use") {
					const input = clampBlock(
						typeof b.input === "string" ? b.input : JSON.stringify(b.input ?? ""),
						500,
					);
					lines.push(`> tool call: ${b.name ?? "(unknown)"}(${input})`, "");
				}
			}
		} else if (role === "toolResult" || role === "tool_result" || role === "tool") {
			const text = contentText(content as any);
			if (text.trim()) lines.push("## Tool result", "", clampBlock(text), "");
		} else {
			const text = contentText(content as any);
			if (text.trim()) lines.push(`## ${role}`, "", clampBlock(text), "");
		}
	}
	return lines.join("\n");
}

/** Centralized scratch dir for full-context exports, following the
 *  ~/.pi/extensions-data/<author>/<extension>/ convention (see pi-token-cost-ledger).
 *  Derived from getAgentDir() so rebranded distros resolve correctly. */
function askContextDir(): string {
	return path.join(path.dirname(getAgentDir()), "extensions-data", "estebanforge", "pi-antigravity-bridge");
}

interface AgyDetails {
	model: string | null;
	resolvedModel: string | null;
	thinking: ThinkingTier | null;
	mode: AgyMode;
	digest: boolean;
	conversationId: string | null;
	includeContext: boolean;
	exitCode: number;
	aborted: boolean;
	timedOut: boolean;
	// Exit 0 with no answer on stdout (the empty-output failure branch).
	// renderResult flips to the error glyph on it.
	empty?: boolean;
	/** Validation refused the call before spawning agy. */
	refused?: boolean;
	durationMs: number;
	/** Stepper-owned animation frame on partial updates only. */
	frame?: number;
	stderr: string;
	stdoutTruncated?: boolean;
	stderrTruncated?: boolean;
}

function emptyDetails(
	model: string | null = null,
	resolvedModel: string | null = null,
	thinking: ThinkingTier | null = null,
	includeContext: boolean = false,
): AgyDetails {
	return {
		model,
		resolvedModel,
		thinking,
		mode: "accept-edits",
		digest: false,
		includeContext,
		conversationId: null,
		// Every caller is a pre-spawn refusal, never a successful run.
		refused: true,
		exitCode: 1,
		aborted: false,
		timedOut: false,
		durationMs: 0,
		stderr: "",
	};
}
