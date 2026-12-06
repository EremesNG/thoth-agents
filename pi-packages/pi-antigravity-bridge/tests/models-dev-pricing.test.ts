import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import path from "node:path";
import type { Usage } from "@earendil-works/pi-ai";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { antigravityBridgeDir } from "../src/agy-runtime.js";

// Use the actual eval worker and fetch/body streaming, with a loopback catalog
// instead of production network calls. Capture only worker boundary messages.
const workerFixture = vi.hoisted(() => ({
	url: "", timeoutMs: undefined as number | undefined,
	messages: [] as unknown[], exits: [] as number[],
}));
vi.mock("node:worker_threads", async (original) => {
	const actual = await original<typeof import("node:worker_threads")>();
	return { ...actual, Worker: class extends actual.Worker {
		constructor(filename: string | URL, options?: import("node:worker_threads").WorkerOptions) {
			if (options?.workerData?.catalogUrl !== "https://models.dev/api.json") {
				super(filename, options);
				return;
			}
			super(filename, { ...options, workerData: {
				...options.workerData, catalogUrl: workerFixture.url,
				timeoutMs: workerFixture.timeoutMs ?? options.workerData.timeoutMs,
			} });
			this.on("message", (message) => workerFixture.messages.push(message));
			this.on("exit", (code) => workerFixture.exits.push(code));
		}
	} };
});

const cachePath = path.join(antigravityBridgeDir(), "models-dev-pricing.json");
const fixture = {
	google: { models: {
		"gemini-cached-only": { cost: { input: 2, output: 12, cache_read: 0.5 } },
		"gemini-4-neon": { cost: { input: 1000, output: 1000, cache_write: 1000 } },
		"gemini-pro-orchestrator-neon": { cost: { input: 2, output: 12, cache_read: 0.5 } },
	} },
	anthropic: { models: { "claude-cached-only": { cost: { cache_write: 7 } } } },
};
const geminiRates = { input: 2, output: 12, cacheRead: 0.5, cacheWrite: 0 };
const rates = {
	google: {
		"gemini-cached-only": geminiRates,
		"gemini-4-neon": { input: 1000, output: 1000, cacheRead: 0, cacheWrite: 1000 },
		"gemini-pro-orchestrator-neon": geminiRates,
	},
	anthropic: { "claude-cached-only": { input: 0, output: 0, cacheRead: 0, cacheWrite: 7 } },
};
const etag = '"pricing-fixture"';
let requests: IncomingMessage[];
let server: Server;
let respond: (request: IncomingMessage, response: ServerResponse) => void;

async function writeCache(savedAt = Date.now()) {
	await writeFile(cachePath, JSON.stringify({ version: 1, savedAt, etag, rates }));
}

async function readCache() {
	return JSON.parse(await readFile(cachePath, "utf8"));
}

function sendCatalog(response: ServerResponse, text: string = JSON.stringify(fixture)) {
	response.writeHead(200, { "Content-Type": "application/json", ETag: etag });
	response.end(text);
}

function usage(): Usage {
	return {
		input: 500_000, output: 250_000, cacheRead: 1_000_000, cacheWrite: 1_000_000,
		totalTokens: 1_000,
		cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
	};
}

beforeEach(async () => {
	vi.resetModules();
	await mkdir(path.dirname(cachePath), { recursive: true });
	workerFixture.messages.length = 0;
	workerFixture.exits.length = 0;
	workerFixture.timeoutMs = undefined;
	requests = [];
	respond = (_req, res) => { res.writeHead(503).end(); };
	server = createServer((req, res) => { requests.push(req); respond(req, res); });
	await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
	const address = server.address();
	if (!address || typeof address === "string") throw new Error("Missing loopback server address");
	workerFixture.url = `http://127.0.0.1:${address.port}/api.json`;
});

afterEach(async () => {
	vi.unstubAllEnvs();
	vi.restoreAllMocks();
	await new Promise<void>((resolve, reject) => {
		server.close((error) => error ? reject(error) : resolve());
		server.closeAllConnections();
	});
	await rm(cachePath, { force: true });
});

test("the fixture cache prices missing Pi slugs before proxies, without overriding bundled rates", async () => {
	await writeCache();
	const { refreshModelsDevPricing } = await import("../src/models-dev-pricing.js");
	const { priceUsage } = await import("../src/pricing.js");
	await refreshModelsDevPricing();

	for (const slug of ["gemini-cached-only-medium", "gemini-pro-orchestrator-neon-xhigh"]) {
		const billed = usage();
		priceUsage(slug, billed);
		expect(billed.cost).toEqual({ input: 1, output: 3, cacheRead: 0.5, cacheWrite: 0, total: 4.5, totalFromProvider: false });
	}
	const claude = usage();
	priceUsage("claude-cached-only", claude);
	expect(claude.cost).toEqual({ input: 0, output: 0, cacheRead: 0, cacheWrite: 7, total: 7, totalFromProvider: false });
	const neon = usage();
	priceUsage("gemini-4-neon", neon);
	expect(neon.cost.input).toBeLessThan(10);
	expect(neon.cost.cacheWrite).toBe(0);
	expect(requests).toHaveLength(0);
});

test("a 6.8 MB catalog never reaches main-thread parsing or the worker's published snapshot", async () => {
	const marker = "models-dev-raw-only-marker";
	const text = JSON.stringify({
		...fixture,
		google: { models: { ...fixture.google.models, unpriced: { metadata: marker + "x".repeat(6_800_000) } } },
	});
	respond = (_req, res) => sendCatalog(res, text);
	const { refreshModelsDevPricing, getModelsDevRates } = await import("../src/models-dev-pricing.js");
	const nativeParse = JSON.parse;
	let parsedRaw = false;
	const parse = vi.spyOn(JSON, "parse").mockImplementation((text, reviver) => {
		parsedRaw ||= text.includes(marker);
		return nativeParse(text, reviver);
	});
	const fetch = vi.spyOn(globalThis, "fetch");
	try {
		await refreshModelsDevPricing();
	} finally {
		parse.mockRestore();
	}
	expect(fetch).not.toHaveBeenCalled();
	expect(parsedRaw).toBe(false);
	expect(workerFixture.messages).toEqual([{ rates, savedAt: expect.any(Number) }]);
	const persisted = await readFile(cachePath, "utf8");
	expect(persisted.length).toBeLessThan(1_000);
	expect(JSON.parse(persisted)).toEqual({ version: 1, rates, etag, savedAt: expect.any(Number) });
	expect(getModelsDevRates("google", "gemini-cached-only")).toEqual(geminiRates);
});

test("refresh coalesces requests; a 304 revalidates the compact cache without replacing its rates", async () => {
	respond = (_req, res) => sendCatalog(res);
	const { refreshModelsDevPricing } = await import("../src/models-dev-pricing.js");
	await Promise.all([refreshModelsDevPricing(), refreshModelsDevPricing()]);
	expect(requests.map((req) => req.url)).toEqual(["/api.json"]);
	expect(await readCache()).toEqual({ version: 1, rates, etag, savedAt: expect.any(Number) });
	const stale = Date.now() - 48 * 60 * 60 * 1000;
	await writeCache(stale);
	vi.resetModules();
	respond = (_req, res) => { res.writeHead(304).end(); };
	const restarted = await import("../src/models-dev-pricing.js");
	await restarted.refreshModelsDevPricing();
	expect(requests).toHaveLength(2);
	expect(requests[1].headers["if-none-match"]).toBe(etag);
	expect(restarted.getModelsDevRates("google", "gemini-cached-only")).toEqual(geminiRates);
	const revalidated = await readCache();
	expect(revalidated).toEqual({ version: 1, rates, etag, savedAt: expect.any(Number) });
	expect(revalidated.savedAt).toBeGreaterThan(stale);
});

test("a legacy raw catalog is ignored and replaced without using its ETag", async () => {
	await writeFile(cachePath, JSON.stringify({ savedAt: Date.now(), etag: '"old"', catalog: fixture }));
	respond = (_req, res) => sendCatalog(res);
	const { refreshModelsDevPricing } = await import("../src/models-dev-pricing.js");
	await refreshModelsDevPricing();
	expect(requests).toHaveLength(1);
	expect(requests[0].headers["if-none-match"]).toBeUndefined();
	expect(await readCache()).toEqual({ version: 1, rates, etag, savedAt: expect.any(Number) });
});

test.each(["{invalid json", JSON.stringify({ version: 1, savedAt: Date.now(), etag, rates: { google: {} } })])(
	"corrupt cache is ignored on HTTP failure: %.20s", async (corrupt) => {
		await writeFile(cachePath, corrupt);
		const { refreshModelsDevPricing, getModelsDevRates } = await import("../src/models-dev-pricing.js");
		const { priceUsage } = await import("../src/pricing.js");
		await refreshModelsDevPricing();
		expect(requests).toHaveLength(1);
		expect(requests[0].headers["if-none-match"]).toBeUndefined();
		expect(await readFile(cachePath, "utf8")).toBe(corrupt);
		expect(getModelsDevRates("google", "gemini-cached-only")).toBeUndefined();
		const billed = usage();
		priceUsage("gemini-cached-only", billed);
		expect(billed.cost.total).toBeGreaterThan(0);
	},
);

test.each(["headers", "body"] as const)("a stalled response during %s times out and retains cached prices", async (phase) => {
	workerFixture.timeoutMs = 400;
	await writeCache(0);
	respond = (_req, res) => {
		if (phase === "body") res.writeHead(200).write('{"google":');
	};
	const { refreshModelsDevPricing, getModelsDevRates } = await import("../src/models-dev-pricing.js");
	await refreshModelsDevPricing();
	expect(requests).toHaveLength(1);
	expect(workerFixture.exits).toEqual([0]); // fetch aborted in the worker before the watchdog
	expect((await readCache()).savedAt).toBe(0);
	expect(getModelsDevRates("google", "gemini-cached-only")).toEqual(geminiRates);
});

test("the watchdog terminates an unresponsive worker and leaves the cache in place", async () => {
	workerFixture.timeoutMs = 60_000;
	await writeCache(0);
	respond = () => {};
	const { refreshModelsDevPricing, getModelsDevRates } = await import("../src/models-dev-pricing.js");
	await refreshModelsDevPricing();
	expect(requests).toHaveLength(1);
	expect(workerFixture.exits).toEqual([1]);
	expect((await readCache()).savedAt).toBe(0);
	expect(getModelsDevRates("google", "gemini-cached-only")).toEqual(geminiRates);
}, 12_000);

test("refresh cancels an oversized stream without waiting for its end or replacing the cache", async () => {
	workerFixture.timeoutMs = 60_000; // distinguish cap cancellation (exit 0) from the watchdog
	await writeCache(0);
	let response: ServerResponse | undefined;
	respond = (_req, res) => {
		response = res;
		res.writeHead(200).write(Buffer.alloc(8 * 1024 * 1024 + 1)); // no Content-Length, no EOF
	};
	const { refreshModelsDevPricing, getModelsDevRates } = await import("../src/models-dev-pricing.js");
	await refreshModelsDevPricing();
	await vi.waitFor(() => expect(response?.destroyed).toBe(true));
	expect(response?.writableEnded).toBe(false);
	expect(workerFixture.exits).toEqual([0]);
	expect((await readCache()).savedAt).toBe(0);
	expect(getModelsDevRates("google", "gemini-cached-only")).toEqual(geminiRates);
}, 12_000);

test("registration, first-use bridge startup, and usage pricing do not await a pending refresh", async () => {
	let response: ServerResponse | undefined;
	respond = (_req, res) => { response = res; };
	vi.stubEnv("AGY_BIN", process.execPath);
	vi.stubEnv("AGY_ENGINE", "acp");
	vi.stubEnv("AGY_BRIDGE_TOOLS", "none");
	vi.stubEnv("AGY_ASK_TOOL", "0");
	const agyCache = path.join(path.dirname(cachePath), "models-cache.json");
	await writeFile(agyCache, JSON.stringify({ savedAt: Date.now(), raw: "gemini-4-neon Gemini 4 Neon\n" }));
	await writeCache(0);

	const handlers = new Map<string, (event: object, ctx: object) => Promise<void>>();
	const registerProvider = vi.fn();
	const pi = {
		on: (name: string, fn: (event: object, ctx: object) => Promise<void>) => handlers.set(name, fn),
		registerProvider, registerTool: vi.fn(), registerCommand: vi.fn(), registerEntryRenderer: vi.fn(),
		getActiveTools: () => [], getAllTools: () => [],
	} as unknown as ExtensionAPI;
	const ctx = { mode: "rpc", hasUI: false, isProjectTrusted: () => false };
	const { default: extension } = await import("../extensions/index.js");
	const { refreshModelsDevPricing } = await import("../src/models-dev-pricing.js");
	const { toPiUsage } = await import("../src/stream-events.js");
	let start: Promise<void> | undefined;
	try {
		await extension(pi);
		expect(registerProvider).toHaveBeenCalledWith("antigravity", expect.any(Object));
		expect(requests).toHaveLength(0);
		const finished = vi.fn();
		start = handlers.get("model_select")!({ model: { provider: "antigravity" } }, ctx).then(finished);
		await vi.waitFor(() => {
			expect(requests).toHaveLength(1);
			expect(finished).toHaveBeenCalledOnce();
		}, { timeout: 3_000 });
		expect(response?.writableEnded).toBe(false);
		const billed = usage();
		toPiUsage({ input_tokens: 500_000 }, billed, "gemini-cached-only");
		expect(billed.cost.total).toBe(4.5);
	} finally {
		respond = (_req, res) => { res.writeHead(304).end(); };
		response?.writeHead(304).end();
		await start;
		if (requests.length > 0) await refreshModelsDevPricing();
		await handlers.get("session_shutdown")?.({}, ctx);
		await rm(agyCache, { force: true });
	}
}, 15_000);
