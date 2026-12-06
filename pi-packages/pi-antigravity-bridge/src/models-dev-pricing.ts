import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, stat, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { antigravityBridgeDir } from "./agy-runtime.js";

const CACHE_PATH = path.join(antigravityBridgeDir(), "models-dev-pricing.json");
const CATALOG_URL = "https://models.dev/api.json";
const TTL_MS = 24 * 60 * 60_000;
const TIMEOUT_MS = 5_000;
const MAX_BYTES = 8 * 1024 * 1024;
const MAX_CACHE_BYTES = MAX_BYTES + 4_096; // room for cache metadata

type Rates = Readonly<{ input: number; output: number; cacheRead: number; cacheWrite: number }>;
type Prices = Map<string, Map<string, Rates>>;
interface CacheEntry {
	catalog: unknown;
	savedAt: number;
	etag?: string;
}

let prices: Prices = new Map();
let savedAt = 0;
let refreshFlight: Promise<void> | undefined;

function record(value: unknown): value is Record<string, unknown> {
	return value !== null && typeof value === "object" && !Array.isArray(value);
}

function priceIndex(catalog: unknown): Prices | undefined {
	if (!record(catalog)) return undefined;
	const index: Prices = new Map();
	for (const [provider, entry] of Object.entries(catalog)) {
		if (!record(entry) || !record(entry.models)) continue;
		const models = new Map<string, Rates>();
		for (const [id, model] of Object.entries(entry.models)) {
			if (!record(model) || !record(model.cost)) continue;
			const { cost } = model;
			const rates = [cost.input, cost.output, cost.cache_read, cost.cache_write];
			if (rates.every((rate) => rate === undefined)) continue;
			if (!rates.every((rate): rate is number | undefined => rate === undefined ||
				(typeof rate === "number" && Number.isFinite(rate) && rate >= 0))) continue;
			const [input = 0, output = 0, cacheRead = 0, cacheWrite = 0] = rates;
			models.set(id, { input, output, cacheRead, cacheWrite });
		}
		if (models.size > 0) index.set(provider, models);
	}
	return index.size > 0 ? index : undefined;
}

export function getModelsDevRates(provider: string, id: string): Rates | undefined {
	return prices.get(provider)?.get(id);
}

function entityTag(value: unknown): string | undefined {
	return typeof value === "string" && value.length <= 1_024 && /^(?:W\/)?"[\x21\x23-\x7e\x80-\xff]*"$/.test(value)
		? value : undefined;
}

async function readCache(): Promise<CacheEntry | undefined> {
	try {
		const info = await stat(CACHE_PATH);
		if (!info.isFile() || info.size > MAX_CACHE_BYTES) return undefined;
		const bytes = await readFile(CACHE_PATH);
		if (bytes.length > MAX_CACHE_BYTES) return undefined;
		const parsed: unknown = JSON.parse(bytes.toString("utf8"));
		if (!record(parsed) || typeof parsed.savedAt !== "number" ||
			!Number.isFinite(parsed.savedAt) || parsed.savedAt < savedAt || parsed.savedAt > Date.now()) return undefined;
		const cached = priceIndex(parsed.catalog);
		if (!cached) return undefined;
		prices = cached;
		savedAt = parsed.savedAt;
		return { catalog: parsed.catalog, savedAt: parsed.savedAt, etag: entityTag(parsed.etag) };
	} catch { return undefined; }
}

async function writeCache(entry: CacheEntry): Promise<void> {
	const tmp = `${CACHE_PATH}.${randomUUID()}.tmp`;
	try {
		const data = JSON.stringify(entry);
		if (Buffer.byteLength(data) > MAX_CACHE_BYTES) return;
		await mkdir(path.dirname(CACHE_PATH), { recursive: true });
		await writeFile(tmp, data, { mode: 0o600 });
		await rename(tmp, CACHE_PATH);
	} catch {
		await unlink(tmp).catch(() => {});
	}
}

async function readBoundedCatalog(response: Response): Promise<unknown> {
	const reader = response.body?.getReader();
	if (!reader) return undefined;
	let buffer: Buffer | undefined;
	let bytes = 0;
	try {
		while (true) {
			const { value, done } = await reader.read();
			if (done) break;
			if (bytes + value.byteLength > MAX_BYTES) {
				void reader.cancel().catch(() => {});
				return undefined;
			}
			(buffer ??= Buffer.allocUnsafe(MAX_BYTES)).set(value, bytes);
			bytes += value.byteLength;
		}
	} finally { reader.releaseLock(); }
	return buffer && JSON.parse(buffer.toString("utf8", 0, bytes));
}

async function refresh(): Promise<void> {
	const cache = await readCache();
	if (Date.now() - savedAt < TTL_MS) return;
	const headers = new Headers({ Accept: "application/json" });
	if (cache?.etag) headers.set("If-None-Match", cache.etag);
	const response = await fetch(CATALOG_URL, { headers, signal: AbortSignal.timeout(TIMEOUT_MS), redirect: "error" });
	if (response.status === 304 && cache?.etag) {
		savedAt = Date.now();
		await writeCache({ ...cache, savedAt });
		return;
	}
	if (!response.ok) {
		void response.body?.cancel().catch(() => {});
		return;
	}
	const catalog = await readBoundedCatalog(response);
	const next = priceIndex(catalog);
	if (!next) return;
	prices = next;
	savedAt = Date.now();
	await writeCache({ catalog, savedAt, etag: entityTag(response.headers.get("etag")) });
}

/** Coalesce refreshes across bridge instances. Pricing only sees the in-memory snapshot. */
export function refreshModelsDevPricing(): Promise<void> {
	if (Date.now() - savedAt < TTL_MS) return Promise.resolve();
	return refreshFlight ??= refresh().catch(() => {
		/* Offline, timed out, or invalid response: keep the last-known-good prices. */
	}).finally(() => { refreshFlight = undefined; });
}
