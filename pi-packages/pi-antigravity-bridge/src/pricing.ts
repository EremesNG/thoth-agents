import { type Api, calculateCost, type Model, type Usage } from "@earendil-works/pi-ai";
import { getModels } from "@earendil-works/pi-ai/compat";
import { getModelsDevRates } from "./models-dev-pricing.js";

// Pi's host resolves compat imports, but not provider-factory subpaths.
const catalogs = {
	google: new Map(getModels("google").map((model) => [model.id, model])),
	anthropic: new Map(getModels("anthropic").map((model) => [model.id, model])),
	groq: new Map(getModels("groq").map((model) => [model.id, model])),
};
type CatalogProvider = keyof typeof catalogs;

function findPiModel(provider: CatalogProvider, ids: readonly string[]): Model<Api> | undefined {
	for (const id of ids) {
		const model = catalogs[provider].get(id);
		if (model) return model;
	}
	return undefined;
}

const orchestratorProxies = new Map([
	["gemini-pro-orchestrator-neon", "gemini-4-neon"],
	["gemini-pro-orchestrator", "gemini-4-carbon"],
	["gemini-pro-orchestrator-argon", "gemini-4-argon"],
]);

// The last candidates ship in the minimum supported pi-ai (1.5.0).
const claudeProxies = ["claude-sonnet-5-5", "claude-sonnet-4-6"];
const defaultProxies = ["gemini-4-carbon", "gemini-3.1-pro-preview"];

function catalogMatch(slug: string): readonly [CatalogProvider, readonly string[]] | undefined {
	if (slug.startsWith("claude-")) return ["anthropic", [slug]];
	if (slug.startsWith("gemini-")) {
		// Pi normalizes agy's dotted version numbers to hyphens in its model ids.
		const canonicalId = slug === "gemini-3-1-pro" ? "gemini-3.1-pro-preview"
			: slug.replace(/^gemini-(\d+)-(\d+)(?=-)/, "gemini-$1.$2");
		return ["google", canonicalId === slug ? [slug] : [slug, canonicalId]];
	}
	if (slug === "gpt-oss-120b") return ["groq", ["openai/gpt-oss-120b"]];
	return undefined;
}

function applyCatalogPrices(provider: CatalogProvider, ids: readonly string[], usage: Usage): boolean {
	const model = findPiModel(provider, ids);
	if (model) {
		calculateCost(model, usage);
		return true;
	}
	for (const id of ids) {
		const rates = getModelsDevRates(provider, id);
		if (!rates) continue;
		const input = (rates.input * usage.input) / 1_000_000;
		const output = (rates.output * usage.output) / 1_000_000;
		const cacheRead = (rates.cacheRead * usage.cacheRead) / 1_000_000;
		const cacheWrite = (rates.cacheWrite * usage.cacheWrite) / 1_000_000;
		usage.cost = { input, output, cacheRead, cacheWrite, total: input + output + cacheRead + cacheWrite, totalFromProvider: false };
		return true;
	}
	return false;
}

export type PricingLog = (event: string, data: unknown, level: "warn") => void;

export function priceUsage(modelId: string, usage: Usage, _log?: PricingLog): void {
	const slug = modelId.replace(/-(low|medium|high|xhigh)$/, "");
	const match = catalogMatch(slug);
	if (match && applyCatalogPrices(...match, usage)) return;
	const namedProxy = orchestratorProxies.get(slug);
	if (namedProxy && applyCatalogPrices("google", [namedProxy], usage)) return;
	const terminalProxy = slug.startsWith("claude-")
		? findPiModel("anthropic", claudeProxies)
		: findPiModel("google", defaultProxies);
	if (!terminalProxy) throw new Error("The installed Pi catalog is missing the Antigravity pricing proxies");
	calculateCost(terminalProxy, usage);
}
