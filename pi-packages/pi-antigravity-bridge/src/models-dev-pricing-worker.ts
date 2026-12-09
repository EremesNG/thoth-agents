// Inline, standalone Node script: Pi loads the TypeScript extension via jiti,
// and the published package contains a bundle, not sibling source modules.
export const pricingWorkerSource = String.raw`
const { randomUUID } = require("node:crypto");
const { mkdir, readFile, rename, stat, unlink, writeFile } = require("node:fs/promises");
const path = require("node:path");
const { parentPort, workerData } = require("node:worker_threads");
const { cachePath, catalogUrl, currentSavedAt, ttlMs, timeoutMs, maxBytes, maxSnapshotBytes } = workerData;

const providers = ["google", "anthropic", "groq"];
const isRecord = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const isRate = (rate) => typeof rate === "number" && Number.isFinite(rate) && rate >= 0;

function entityTag(value) {
	return typeof value === "string" && value.length <= 1_024 && /^(?:W\/)?"[\x21\x23-\x7e\x80-\xff]*"$/.test(value)
		? value : undefined;
}

// Only providers the bridge consults and only the four billable components
// reach disk or cross the worker boundary. The models.dev payload stays here.
function projectRates(catalog, remote) {
	if (!isRecord(catalog)) return undefined;
	const rates = Object.create(null);
	for (const provider of providers) {
		const entries = remote ? catalog[provider]?.models : catalog[provider];
		if (!isRecord(entries)) continue;
		const models = Object.create(null);
		for (const [id, entry] of Object.entries(entries)) {
			const cost = remote ? entry?.cost : entry;
			if (!isRecord(cost)) continue;
			const components = [cost.input, cost.output,
				remote ? cost.cache_read : cost.cacheRead,
				remote ? cost.cache_write : cost.cacheWrite];
			if (remote && components.every((rate) => rate === undefined)) continue;
			if (!components.every((rate) => isRate(rate) || (remote && rate === undefined))) continue;
			const [input = 0, output = 0, cacheRead = 0, cacheWrite = 0] = components;
			models[id] = { input, output, cacheRead, cacheWrite };
		}
		if (Object.keys(models).length > 0) rates[provider] = models;
	}
	return Object.keys(rates).length > 0 ? rates : undefined;
}

async function readCache() {
	try {
		const info = await stat(cachePath);
		if (!info.isFile() || info.size > maxSnapshotBytes) return undefined;
		const data = await readFile(cachePath);
		if (data.length > maxSnapshotBytes) return undefined;
		const entry = JSON.parse(data.toString("utf8"));
		// Do not revalidate legacy raw-catalog caches with their old ETag.
		if (entry?.version !== 1 || !Number.isFinite(entry.savedAt) ||
			entry.savedAt < currentSavedAt || entry.savedAt > Date.now()) return undefined;
		const rates = projectRates(entry.rates, false);
		if (!rates) return undefined;
		return { version: 1, rates, savedAt: entry.savedAt, etag: entityTag(entry.etag) };
	} catch { return undefined; }
}

async function publish(entry, persist) {
	const data = JSON.stringify(entry);
	if (Buffer.byteLength(data) > maxSnapshotBytes) return;
	parentPort.postMessage({ rates: entry.rates, savedAt: entry.savedAt });
	if (!persist) return;
	const tmp = cachePath + "." + randomUUID() + ".tmp";
	try {
		await mkdir(path.dirname(cachePath), { recursive: true });
		await writeFile(tmp, data, { mode: 0o600 });
		await rename(tmp, cachePath);
	} catch {
		await unlink(tmp).catch(() => {});
	}
}

async function readCatalog(response) {
	const reader = response.body?.getReader();
	if (!reader) return undefined;
	let buffer;
	let bytes = 0;
	try {
		while (true) {
			const { value, done } = await reader.read();
			if (done) break;
			if (bytes + value.byteLength > maxBytes) {
				void reader.cancel().catch(() => {});
				return undefined;
			}
			(buffer ??= Buffer.allocUnsafe(maxBytes)).set(value, bytes);
			bytes += value.byteLength;
		}
	} finally { reader.releaseLock(); }
	return buffer && JSON.parse(buffer.toString("utf8", 0, bytes));
}

async function refresh() {
	const cache = await readCache();
	if (cache) await publish(cache, false);
	if (cache && Date.now() - cache.savedAt < ttlMs) return;
	const headers = new Headers({ Accept: "application/json" });
	if (cache?.etag) headers.set("If-None-Match", cache.etag);
	const response = await fetch(catalogUrl, { headers, signal: AbortSignal.timeout(timeoutMs), redirect: "error" });
	if (response.status === 304 && cache?.etag) {
		await publish({ ...cache, savedAt: Date.now() }, true);
		return;
	}
	if (!response.ok) {
		void response.body?.cancel().catch(() => {});
		return;
	}
	const rates = projectRates(await readCatalog(response), true);
	if (!rates) return;
	await publish({ version: 1, rates, savedAt: Date.now(), etag: entityTag(response.headers.get("etag")) }, true);
}

void refresh().catch(() => {
	/* Offline, timed out, or invalid response: keep last-known-good prices. */
});
`;
