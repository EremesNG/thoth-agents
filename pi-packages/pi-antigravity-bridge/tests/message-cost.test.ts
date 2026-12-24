import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { calculateCost, normalizeContext, type Usage } from "@earendil-works/pi-ai";
import { getModels } from "@earendil-works/pi-ai/compat";
import { beforeAll, expect, test, vi } from "vitest";
import { warmJobLauncher } from "./helpers/warm-job-launcher.js";
import { AcpDriver } from "../src/acp/driver.js";
import type { DriverActivity, TurnDriver } from "../src/driver-types.js";
import { type AgyModelEntry, toPiModel } from "../src/models.js";
import { createStreamSimple, ToolRoundTrips } from "../src/provider.js";
import { SessionStore } from "../src/sessions.js";
import { toPiUsage } from "../src/stream-events.js";

// Each isolated file owns a fresh Windows job helper.
beforeAll(warmJobLauncher, 60_000);

function emptyUsage(): Usage {
	return {
		input: 0,
		output: 0,
		cacheRead: 0,
		cacheWrite: 0,
		totalTokens: 0,
		cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
	};
}

// One million tokens of each kind cost exactly the catalog's per-million rates.
function geminiFlashRates() {
	const rates = getModels("google").find((model) => model.id === "gemini-3.6-flash")!.cost;
	return { ...rates, total: rates.input + rates.output + rates.cacheRead };
}

test("normalized Gemini Flash usage reports catalog API-equivalent cost", () => {
	const usage = emptyUsage();
	toPiUsage(
		{ input_tokens: 1_000_000, output_tokens: 1_000_000, cache_read_tokens: 1_000_000 },
		usage,
		"gemini-3-6-flash",
	);
	const { input, output, cacheRead, total } = geminiFlashRates();
	expect(usage.cost).toEqual({ input, output, cacheRead, cacheWrite: 0, total, totalFromProvider: false });
	expect(usage.totalTokens).toBe(3_000_000);
});

// Check each normalized id against SDK pricing for its catalog equivalent,
// including input-token tiers, rather than a frozen price snapshot.
// Single-tier discovery preserves the qualified id, so price those variants too.
test.each([
	["gemini-4-argon", "google", "gemini-4-argon"],
	["gemini-4-argon-low", "google", "gemini-4-argon"],
	["gemini-4-argon-medium", "google", "gemini-4-argon"],
	["gemini-4-argon-high", "google", "gemini-4-argon"],
	["gemini-3-8-flash", "google", "gemini-3.8-flash"],
	["gemini-3-8-flash-low", "google", "gemini-3.8-flash"],
	["gemini-3-8-flash-medium", "google", "gemini-3.8-flash"],
	["gemini-3-8-flash-high", "google", "gemini-3.8-flash"],
	["claude-sonnet-5-5", "anthropic", "claude-sonnet-5-5"],
	["claude-sonnet-5-5-low", "anthropic", "claude-sonnet-5-5"],
	["claude-sonnet-5-5-medium", "anthropic", "claude-sonnet-5-5"],
	["claude-sonnet-5-5-high", "anthropic", "claude-sonnet-5-5"],
	["claude-opus-5-5", "anthropic", "claude-opus-5-5"],
	["claude-opus-5-5-low", "anthropic", "claude-opus-5-5"],
	["claude-opus-5-5-medium", "anthropic", "claude-opus-5-5"],
	["claude-opus-5-5-high", "anthropic", "claude-opus-5-5"],
	["gemini-3-7-flash", "google", "gemini-3.7-flash"],
	["gemini-3-1-pro", "google", "gemini-3.1-pro-preview"],
	["claude-sonnet-4-6", "anthropic", "claude-sonnet-4-6"],
	["gpt-oss-120b", "groq", "openai/gpt-oss-120b"],
	["gpt-oss-120b-low", "groq", "openai/gpt-oss-120b"],
	["gpt-oss-120b-medium", "groq", "openai/gpt-oss-120b"],
	["gpt-oss-120b-high", "groq", "openai/gpt-oss-120b"],
] as const)("%s has explicit catalog prices, including cache-write usage", (id, provider, catalogId) => {
	const catalogModel = getModels(provider).find((model) => model.id === catalogId);
	expect(catalogModel).toBeDefined();
	const expectedUsage = {
		...emptyUsage(),
		input: 1_000_000,
		output: 1_000_000,
		cacheRead: 1_000_000,
		cacheWrite: 1_000_000,
		totalTokens: 4_000_000,
	};
	calculateCost(catalogModel!, expectedUsage);
	const usage = emptyUsage();
	toPiUsage(
		{
			input_tokens: 1_000_000,
			output_tokens: 1_000_000,
			cache_read_tokens: 1_000_000,
			cache_write_tokens: 1_000_000,
		},
		usage,
		id,
	);
	expect(usage).toEqual(expectedUsage);
	expect(usage.cost.total).toBeGreaterThan(0);
});

test("normalized Gemini Argon usage reports catalog API-equivalent cost", () => {
	const catalogModel = getModels("google").find((model) => model.id === "gemini-4-argon");
	expect(catalogModel).toBeDefined();
	const expectedCost = calculateCost(catalogModel!, {
		...emptyUsage(),
		input: 1_000_000,
		output: 1_000_000,
		cacheRead: 1_000_000,
		totalTokens: 3_000_000,
	});
	const usage = emptyUsage();
	toPiUsage(
		{ input_tokens: 1_000_000, output_tokens: 1_000_000, cache_read_tokens: 1_000_000 },
		usage,
		"gemini-4-argon",
	);
	expect(usage.cost).toEqual({ ...expectedCost, totalFromProvider: false });
	expect(usage.cost.total).toBeGreaterThan(0);
	expect(usage.totalTokens).toBe(3_000_000);
});

test("unmapped ids use the family proxy and do not warn", () => {
	const log = vi.fn();
	const usage = emptyUsage();
	const proxy = getModels("google").find((model) => model.id === "gemini-4-carbon")!;
	const expected = calculateCost(proxy, { ...emptyUsage(), output: 100 });
	toPiUsage({ output_tokens: 100 }, usage, "unmapped-cost-test", log);
	expect(usage.cost).toEqual(expected);
	expect(usage.cost.total).toBeGreaterThan(0);
	expect(log).not.toHaveBeenCalled();
});

async function finalUsage(driver: TurnDriver, entry: AgyModelEntry, engine: "stream-json" | "acp", contextWindow?: number) {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-message-cost-"));
	const streamSimple = createStreamSimple({
		entries: [entry],
		driver,
		acpDriver: engine === "acp" ? driver : undefined,
		engine,
		store: new SessionStore(path.join(dir, "sessions.json")),
		roundTrips: new ToolRoundTrips(driver),
	});
	const seenCosts: number[] = [];
	try {
		const stream = streamSimple(
			{ ...toPiModel(entry), ...(contextWindow === undefined ? {} : { contextWindow }) },
			normalizeContext({ messages: [{ role: "user", content: "one two three", timestamp: 0 }] }),
		);
		for await (const event of stream) {
			if (event.type === "text_delta") seenCosts.push(event.partial.usage.cost.total);
			if (event.type === "done") return { usage: event.message.usage, seenCosts };
			if (event.type === "error") throw new Error(event.error.errorMessage);
		}
		throw new Error("missing terminal message");
	} finally {
		await driver.close("shutdown");
		fs.rmSync(dir, { recursive: true, force: true });
	}
}

test("stream-json terminal message has cost from normalized Pi id, not CLI slug", async () => {
	const activities: DriverActivity[] = [
		{
			type: "usage",
			usage: { total_tokens: 3_000, input_tokens: 1_000_000, output_tokens: 1_000_000, cache_read_tokens: 1_000_000 },
		},
		{ type: "text", delta: "priced answer" },
	];
	const driver = {
		run: async () => ({
			id: "cost-turn",
			next: async () => activities.shift() ?? null,
			pushExternal: () => {},
			outcome: Promise.resolve({
				status: "OK",
				response: "priced answer",
				finished: true,
				aborted: false,
			}),
		}),
		close: async () => {},
	} as unknown as TurnDriver;
	const result = await finalUsage(
		driver,
		{ full: "gemini-3.6-flash", id: "gemini-3-6-flash", efforts: ["low", "high"] },
		"stream-json",
		3_500,
	);
	expect(result.usage.input + result.usage.cacheRead).toBe(2_000_000);
	const { total } = geminiFlashRates();
	expect(result.usage.cost.total).toBe(total);
	expect(result.seenCosts).toEqual([total]);
});

test("ACP terminal exact usage replaces live estimates and recomputes every cost component", async () => {
	const driver = new AcpDriver({
		bin: process.execPath,
		binArgs: [fileURLToPath(new URL("./helpers/fake-acp-server.mjs", import.meta.url))],
		extraEnv: { ACP_FAKE_SCENARIO: "exact-usage" },
		usageEstimate: "estimate",
		log: () => {},
	});
	const result = await finalUsage(
		driver,
		{ full: "claude-sonnet-4-6", id: "claude-sonnet-4-6" },
		"acp",
		3500,
	);
	// Three prompt + two response word estimates were priced before text emission.
	expect(result.seenCosts[0]).toBeCloseTo(0.000039, 12);
	expect(result.usage).toMatchObject({
		input: 1000,
		output: 2000,
		cacheRead: 3000,
		cacheWrite: 4000,
		totalTokens: 6000,
	});
	expect(result.usage.cost.input).toBeCloseTo(0.003, 12);
	expect(result.usage.cost.output).toBeCloseTo(0.03, 12);
	expect(result.usage.cost.cacheRead).toBeCloseTo(0.0009, 12);
	expect(result.usage.cost.cacheWrite).toBeCloseTo(0.015, 12);
	expect(result.usage.cost.total).toBeCloseTo(0.0489, 12);
});


test.each([
	[3500, 375, 1125, 3500], // occupancy exactly at context-window boundary
	[3001, 250, 751, 3001], // rounding remainder assigned to cache reads
	[2000, 500, 1500, 2000], // output already accounts for occupancy
	[3501, 1000, 3000, 3501], // genuine overflow
	[0, 1000, 3000, 6000], // invalid occupancy: use the ACP estimate
	[-1, 1000, 3000, 6000],
	[NaN, 1000, 3000, 6000],
])("ACP occupancy %s adjusts context components only when proven to fit", async (used, input, cacheRead, totalTokens) => {
	const driver = new AcpDriver({
		bin: process.execPath,
		binArgs: [fileURLToPath(new URL("./helpers/fake-acp-server.mjs", import.meta.url))],
		extraEnv: { ACP_FAKE_SCENARIO: "exact-usage-with-occupancy", ACP_FAKE_USED: String(used) },
		log: () => {},
	});
	const { usage } = await finalUsage(driver, { full: "claude-sonnet-4-6", id: "claude-sonnet-4-6" }, "acp", 3500);
	expect(usage).toMatchObject({ input, cacheRead, output: 2000, cacheWrite: 4000, totalTokens });
	expect(usage.cost.total).toBeCloseTo(0.0489, 12);
});

test.each(["occupancy-park", "occupancy-park-text"])("ACP %s retains occupancy but bills zero at a park before final usage", async scenario => {
	const entry = { full: "claude-sonnet-4-6", id: "claude-sonnet-4-6" };
	let occupancy = false;
	const driver = new AcpDriver({ bin: process.execPath,
		binArgs: [fileURLToPath(new URL("./helpers/fake-acp-server.mjs", import.meta.url))],
		extraEnv: { ACP_FAKE_SCENARIO: scenario }, log: () => {} });
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-occupancy-park-"));
	const rt = new ToolRoundTrips(driver);
	// Observe the driver activity before submitting the synthetic park, not an arbitrary delay.
	const run = driver.run.bind(driver);
	vi.spyOn(driver, "run").mockImplementation(async request => {
		const handle = await run(request);
		return { ...handle, next: async () => {
			const event = await handle.next();
			if (scenario.endsWith("text") ? event?.type === "text" : event?.type === "usage" && event.usage.total_tokens === 40) occupancy = true;
			return event;
		} };
	});
	const simple = createStreamSimple({ entries: [entry], acpDriver: driver, engine: "acp", store: new SessionStore(path.join(dir, "sessions.json")), roundTrips: rt });
	try {
		const stream = simple({ ...toPiModel(entry), contextWindow: 100 }, normalizeContext({ messages: [{ role: "user", content: "word ".repeat(300).trim(), timestamp: 0 }] }));
		await vi.waitFor(() => expect(occupancy).toBe(true));
		void rt.onToolCall("park", "read", {}, new AbortController().signal).catch(() => {});
		const answer = await stream.result();
		expect(answer.stopReason).toBe("toolUse");
		expect(answer.usage).toMatchObject({ input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 40 });
		expect(answer.usage.cost.total).toBe(0);
	} finally { rt.failAll("fixture cleanup"); await driver.close("shutdown"); fs.rmSync(dir, { recursive: true, force: true }); }
});
