import { isPiBridgeName, stagedAcpMcpConfig } from "./home.js";
import type { AcpMcpServer } from "./connection.js";

function record(value: unknown): value is Record<string, unknown> {
	return value !== null && typeof value === "object" && !Array.isArray(value);
}

function pairs(value: unknown = {}): Array<{ name: string; value: string }> {
	if (!record(value) || Object.values(value).some((v) => typeof v !== "string")) throw new Error("invalid string map");
	return Object.entries(value).map(([name, value]) => ({ name, value: value as string }));
}

/** Forward only the snapshot captured for this home, never global MCPs on bypass. */
export function stagedAcpMcpServers(home: string | undefined, log: (message: string) => void = () => {}): AcpMcpServer[] {
	const servers = stagedAcpMcpConfig(home);
	if (!servers) return [];
	const result: AcpMcpServer[] = [];
	for (const [name, entry] of Object.entries(servers)) {
		if (isPiBridgeName(name) || (record(entry) && entry.disabled === true)) continue;
		try {
			if (!record(entry)) throw new Error("invalid entry");
			if (entry.disabled !== undefined && typeof entry.disabled !== "boolean") throw new Error("invalid disabled");
			if (typeof entry.serverUrl === "string") {
				const url = new URL(entry.serverUrl);
				if (url.protocol !== "http:" && url.protocol !== "https:") throw new Error("invalid URL");
				result.push({ name, type: "http", url: entry.serverUrl, headers: pairs(entry.headers) });
			} else {
				if (typeof entry.command !== "string" || !entry.command.trim()) throw new Error("invalid command");
				const args = entry.args === undefined ? [] : entry.args;
				if (!Array.isArray(args) || args.some((arg) => typeof arg !== "string")) throw new Error("invalid args");
				result.push({ name, command: entry.command, args, env: pairs(entry.env) });
			}
		} catch {
			// No config values (which may be secrets) in debug diagnostics.
			log(`mcp-entry-skipped: malformed server ${name}`);
		}
	}
	return result;
}
