import { calculateCost, type Usage } from "@earendil-works/pi-ai";
import { getModels } from "@earendil-works/pi-ai/compat";
import { expect, test, vi } from "vitest";
import { priceUsage } from "../src/pricing.js";

function billingUsage(): Usage {
	return {
		input: 1_000_000, output: 500_000, cacheRead: 250_000, cacheWrite: 125_000,
		totalTokens: 2_000,
		cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
	};
}

function catalogCost(provider: "google" | "anthropic", id: string) {
	const model = getModels(provider).find((entry) => entry.id === id);
	if (!model) throw new Error(`Missing fixture model: ${provider}/${id}`);
	return calculateCost(model, billingUsage());
}

const effortSlugs = ([
	["google", "gemini-4-neon"], ["google", "gemini-4-hydrogen"],
	["google", "gemini-4-carbon"], ["google", "gemini-4-argon"],
	["anthropic", "claude-sonnet-5-5"], ["anthropic", "claude-opus-5-5"],
] as const).flatMap(([provider, id]) => ["", "-low", "-medium", "-high", "-xhigh"]
	.map((effort) => [id + effort, provider, id] as const));

test.each(effortSlugs)("%s uses the bundled Pi model's rates", (slug, provider, id) => {
	const usage = billingUsage();
	priceUsage(slug, usage);
	expect(usage.cost).toEqual(catalogCost(provider, id));
	expect(usage.cost.total).toBeGreaterThan(0);
});

test("Neon's genuine zero cache-write rate is not filled from a proxy", () => {
	const usage = billingUsage();
	priceUsage("gemini-4-neon", usage);
	expect(usage.cost.total).toBeGreaterThan(0);
	expect(usage.cost.cacheWrite).toBe(0);
});

test.each([
	["gemini-pro-orchestrator-neon-high", "google", "gemini-4-neon"],
	["gemini-pro-orchestrator", "google", "gemini-4-carbon"],
	["gemini-pro-orchestrator-argon-xhigh", "google", "gemini-4-argon"],
	["claude-unknown-high", "anthropic", "claude-sonnet-5-5"],
	["unmapped-model", "google", "gemini-4-carbon"],
] as const)("%s uses its offline proxy without fetching", (slug, provider, id) => {
	const fetch = vi.spyOn(globalThis, "fetch");
	try {
		const usage = billingUsage();
		priceUsage(slug, usage);
		expect(usage.cost).toEqual(catalogCost(provider, id));
		expect(usage.cost.total).toBeGreaterThan(0);
		expect(fetch).not.toHaveBeenCalled();
	} finally {
		fetch.mockRestore();
	}
});

test("a Pi catalog without the newer proxy candidates uses the 1.5.0 floors", async () => {
	vi.resetModules();
	vi.doMock("@earendil-works/pi-ai/compat", () => ({
		getModels: (provider: "google" | "anthropic" | "groq") => getModels(provider).filter((model) =>
			["gemini-3.1-pro-preview", "claude-sonnet-4-6"].includes(model.id)),
	}));
	try {
		const { priceUsage } = await import("../src/pricing.js");
		for (const [slug, provider, id] of [
			["gemini-pro-orchestrator-neon", "google", "gemini-3.1-pro-preview"],
			["unmapped-model", "google", "gemini-3.1-pro-preview"],
			["claude-unknown", "anthropic", "claude-sonnet-4-6"],
		] as const) {
			const usage = billingUsage();
			priceUsage(slug, usage);
			expect(usage.cost).toEqual(catalogCost(provider, id));
			expect(usage.cost.total).toBeGreaterThan(0);
		}
	} finally {
		vi.doUnmock("@earendil-works/pi-ai/compat");
		vi.resetModules();
	}
});
