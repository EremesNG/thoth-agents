// Global-only configuration: a project must not choose an executable or metered billing.
import { getAgentDir } from "@earendil-works/pi-coding-agent";
import { existsSync, readFileSync } from "fs";
import { join } from "path";

export interface Config {
	/** Low-level Claude Agent SDK plumbing. Most users won't need these. */
	provider?: {
		strictMcpConfig?: boolean;
		disabledPlugins?: string[];
		autoMemoryEnabled?: boolean;
		pathToClaudeCodeExecutable?: string;
		// Subscription plan tier. Setting to "max" enables Opus 4.6 at 1M context
		plan?: "pro" | "max";
		// Set to true to opt into metered 1M context usage ("extra usage" in
		// Anthropic billing). Enables Sonnet 4.6 [1m] on every plan and Opus 4.6
		// [1m] on Pro.
		longContextExtraUsage?: boolean;
		// Model ids (e.g. "claude-future-9") whose declared 1M context Claude Code
		// does not actually serve; pins them to the bare id at 200K.
		forceTwoHundredK?: string[];
	};
}

export function tryParseJson(path: string): Partial<Config> {
	if (!existsSync(path)) return {};
	try {
		return JSON.parse(readFileSync(path, "utf-8"));
	} catch (e) {
		console.error(`claude-bridge: failed to parse ${path}: ${e}`);
		return {};
	}
}

export function claudeCodeSettings({ autoMemoryEnabled, disabledPlugins }: NonNullable<Config["provider"]> = {}): {
	autoMemoryEnabled: boolean;
	enabledPlugins?: Record<string, false>;
} {
	return {
		autoMemoryEnabled: autoMemoryEnabled ?? false,
		...(disabledPlugins?.length
			? { enabledPlugins: Object.fromEntries(disabledPlugins.map((id) => [id, false] as const)) }
			: {}),
	};
}

export function globalConfigPath(): string {
	return join(getAgentDir(), "claude-bridge.json");
}

export function loadConfig(): Config {
	const global = tryParseJson(globalConfigPath());
	const { disabledPlugins, ...provider } = global.provider ?? {};
	if (!Array.isArray(disabledPlugins)) return { provider };
	const pluginIds = disabledPlugins.filter((id) => typeof id === "string" && id.trim().length > 0);
	return { provider: { ...provider, disabledPlugins: pluginIds } };
}
