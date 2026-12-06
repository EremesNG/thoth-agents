import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import type { Usage } from "@earendil-works/pi-ai";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { antigravityBridgeDir } from "../src/agy-runtime.js";

const cachePath = path.join(antigravityBridgeDir(), "models-dev-pricing.json");
const fixture = {
	google: { models: {
		"gemini-cached-only": { cost: { input: 2, output: 12, cache_read: 0.5 } },
		"gemini-4-neon": { cost: { input: 1000, output: 1000, cache_write: 1000 } },
		"gemini-pro-orchestrator-neon": { cost: { input: 2, output: 12, cache_read: 0.5 } },
	} },
	anthropic: { models: {
		"claude-cached-only": { cost: { cache_write: 7 } },
	} },
};

async function writeCache(savedAt = Date.now()) {
	await writeFile(cachePath, JSON.stringify({ savedAt, etag: '"pricing-fixture"', catalog: fixture }));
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
});

afterEach(async () => {
	vi.unstubAllGlobals();
	vi.unstubAllEnvs();
	vi.restoreAllMocks();
	await rm(cachePath, { force: true });
});

test("the fixture cache prices missing Pi slugs before proxies, without overriding bundled rates", async () => {
	const fetch = vi.fn();
	vi.stubGlobal("fetch", fetch);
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
	expect(fetch).not.toHaveBeenCalled();
});

test("refresh persists pricing, then a 304 keeps the cached catalog with a fresh timestamp", async () => {
	const fetch = vi.fn<typeof globalThis.fetch>()
		.mockResolvedValueOnce(Response.json(fixture, { headers: { ETag: '"pricing-fixture"' } }))
		.mockResolvedValueOnce(new Response(null, { status: 304 }));
	vi.stubGlobal("fetch", fetch);
	const { refreshModelsDevPricing } = await import("../src/models-dev-pricing.js");
	await Promise.all([refreshModelsDevPricing(), refreshModelsDevPricing()]);
	expect(fetch).toHaveBeenCalledTimes(1);
	expect(fetch.mock.calls[0][0]).toBe("https://models.dev/api.json");
	const written = JSON.parse(await readFile(cachePath, "utf8"));
	expect(written).toMatchObject({ catalog: fixture, etag: '"pricing-fixture"' });
	const stale = Date.now() - 48 * 60 * 60 * 1000;
	await writeCache(stale);
	vi.resetModules();
	const restarted = await import("../src/models-dev-pricing.js");
	await restarted.refreshModelsDevPricing();
	expect(fetch).toHaveBeenCalledTimes(2);
	expect(new Headers(fetch.mock.calls[1][1]?.headers).get("If-None-Match")).toBe('"pricing-fixture"');
	expect(restarted.getModelsDevRates("google", "gemini-cached-only")).toEqual({ input: 2, output: 12, cacheRead: 0.5, cacheWrite: 0 });
	const revalidated = JSON.parse(await readFile(cachePath, "utf8"));
	expect(revalidated).toMatchObject({ catalog: fixture, etag: '"pricing-fixture"' });
	expect(revalidated.savedAt).toBeGreaterThan(stale);
});

test.each(["{invalid json", JSON.stringify({ savedAt: Date.now(), etag: '"bad"', catalog: { google: { models: {} } } })])(
	"corrupt cache is ignored when the network fails: %.20s", async (corrupt) => {
		await writeFile(cachePath, corrupt);
		const fetch = vi.fn<typeof globalThis.fetch>().mockRejectedValue(new Error("offline"));
		vi.stubGlobal("fetch", fetch);
		const { refreshModelsDevPricing } = await import("../src/models-dev-pricing.js");
		const { priceUsage } = await import("../src/pricing.js");
		await refreshModelsDevPricing();
		expect(fetch).toHaveBeenCalledTimes(1);
		expect(new Headers(fetch.mock.calls[0][1]?.headers).has("If-None-Match")).toBe(false);
		expect(await readFile(cachePath, "utf8")).toBe(corrupt);
		const billed = usage();
		priceUsage("gemini-cached-only", billed);
		expect(billed.cost.total).toBeGreaterThan(0);
	},
);

test.each(["headers", "body"] as const)("a stalled response during %s times out and retains last-known-good prices", async (phase) => {
	const nativeTimeout = AbortSignal.timeout.bind(AbortSignal);
	const timeout = vi.spyOn(AbortSignal, "timeout").mockImplementation(() => nativeTimeout(20));
	await writeCache(0);
	const fetch = vi.fn<typeof globalThis.fetch>(async (_url, options) => {
		const signal = options!.signal!;
		if (phase === "headers") return new Promise((_resolve, reject) => {
			signal.addEventListener("abort", () => reject(signal.reason), { once: true });
		});
		return new Response(new ReadableStream({
			start(controller) {
				controller.enqueue(new TextEncoder().encode('{"google":'));
				signal.addEventListener("abort", () => controller.error(signal.reason), { once: true });
			},
		}));
	});
	vi.stubGlobal("fetch", fetch);
	const { refreshModelsDevPricing, getModelsDevRates } = await import("../src/models-dev-pricing.js");
	await refreshModelsDevPricing();
	expect(fetch).toHaveBeenCalledTimes(1);
	expect(timeout).toHaveBeenCalledWith(5_000);
	expect(fetch.mock.calls[0][1]?.signal?.reason?.name).toBe("TimeoutError");
	expect(JSON.parse(await readFile(cachePath, "utf8")).savedAt).toBe(0);
	expect(getModelsDevRates("google", "gemini-cached-only")?.input).toBe(2);
});

test("refresh cancels an oversized stream without waiting for its end or replacing the cache", async () => {
	await writeCache(0);
	const cancel = vi.fn();
	const fullChunk = new Uint8Array(4 * 1024 * 1024);
	let pulls = 0;
	const body = new ReadableStream<Uint8Array>({
		pull(controller) {
			pulls++;
			controller.enqueue(pulls <= 2 ? fullChunk : new Uint8Array([0]));
		},
		cancel,
	}, { highWaterMark: 0 });
	vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(body)));
	const { refreshModelsDevPricing, getModelsDevRates } = await import("../src/models-dev-pricing.js");
	await refreshModelsDevPricing();

	expect(pulls).toBe(3);
	expect(cancel).toHaveBeenCalledOnce();
	expect(JSON.parse(await readFile(cachePath, "utf8")).savedAt).toBe(0);
	expect(getModelsDevRates("google", "gemini-cached-only")?.input).toBe(2);
});

test("registration, first-use bridge startup, and usage pricing do not await a pending refresh", async () => {
	let resolveFetch!: (response: Response) => void;
	const pending = new Promise<Response>((resolve) => { resolveFetch = resolve; });
	const fetch = vi.fn<typeof globalThis.fetch>().mockReturnValue(pending);
	vi.stubGlobal("fetch", fetch);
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
		expect(fetch).not.toHaveBeenCalled();
		const finished = vi.fn();
		start = handlers.get("model_select")!({ model: { provider: "antigravity" } }, ctx).then(finished);
		await vi.waitFor(() => {
			expect(fetch).toHaveBeenCalledOnce();
			expect(finished).toHaveBeenCalledOnce();
		}, { timeout: 3_000 });
		const billed = usage();
		toPiUsage({ input_tokens: 500_000 }, billed, "gemini-cached-only");
		expect(billed.cost.total).toBe(4.5);
	} finally {
		resolveFetch(new Response(null, { status: 304 }));
		await start;
		if (fetch.mock.calls.length > 0) await refreshModelsDevPricing();
		await handlers.get("session_shutdown")?.({}, ctx);
		await rm(agyCache, { force: true });
	}
}, 15_000);
