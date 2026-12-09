import path from "node:path";
import { Worker } from "node:worker_threads";
import { antigravityBridgeDir } from "./agy-runtime.js";
import { pricingWorkerSource } from "./models-dev-pricing-worker.js";

const CACHE_PATH = path.join(antigravityBridgeDir(), "models-dev-pricing.json");
const CATALOG_URL = "https://models.dev/api.json";
const TTL_MS = 24 * 60 * 60_000;
const TIMEOUT_MS = 5_000;
const WORKER_GRACE_MS = 1_000; // startup, local I/O and (after abort) worker teardown
const MAX_BYTES = 8 * 1024 * 1024;
const MAX_SNAPSHOT_BYTES = 512 * 1024;

type Rates = Readonly<{ input: number; output: number; cacheRead: number; cacheWrite: number }>;
interface Snapshot {
	savedAt: number;
	rates: Record<string, Record<string, Rates>>;
}

let snapshot: Snapshot = { savedAt: 0, rates: {} };
let refreshFlight: Promise<void> | undefined;

export function getModelsDevRates(provider: string, id: string): Rates | undefined {
	if (!Object.hasOwn(snapshot.rates, provider)) return undefined;
	const models = snapshot.rates[provider];
	return Object.hasOwn(models, id) ? models[id] : undefined;
}

async function refreshInWorker(): Promise<void> {
	const worker = new Worker(pricingWorkerSource, {
		eval: true,
		execArgv: [],
		workerData: {
			cachePath: CACHE_PATH, catalogUrl: CATALOG_URL, currentSavedAt: snapshot.savedAt,
			ttlMs: TTL_MS, timeoutMs: TIMEOUT_MS, maxBytes: MAX_BYTES, maxSnapshotBytes: MAX_SNAPSHOT_BYTES,
		},
	});
	await new Promise<void>((resolve) => {
		const deadline = setTimeout(() => { void worker.terminate().catch(() => {}); }, TIMEOUT_MS + WORKER_GRACE_MS);
		deadline.unref();
		worker.on("message", (next: Snapshot) => { snapshot = next; });
		worker.once("error", () => { /* Exit handles cleanup even if worker startup fails. */ });
		worker.once("exit", () => {
			clearTimeout(deadline);
			resolve();
		});
		worker.unref();
	});
}

/** Coalesce bridge refreshes. The Pi thread only sees a bounded, compact snapshot. */
export function refreshModelsDevPricing(): Promise<void> {
	if (refreshFlight) return refreshFlight;
	if (Date.now() - snapshot.savedAt < TTL_MS) return Promise.resolve();
	return refreshFlight = refreshInWorker().catch(() => {
		/* A worker creation failure must not affect offline pricing. */
	}).finally(() => { refreshFlight = undefined; });
}
