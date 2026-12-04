import type { createStreamSimple } from "./provider.js";

type StreamSimple = ReturnType<typeof createStreamSimple>;

export class SignalOwner {
	#generation: symbol | undefined;

	constructor(readonly stream: StreamSimple, readonly isUsable: () => boolean) {}

	get generation(): symbol | undefined {
		return this.#generation;
	}

	open(): void {
		this.#generation = Symbol();
	}

	close(): void {
		this.#generation = undefined;
	}
}

// The host can evaluate the extension separately for every loader. Keep only
// signal-keyed references so discarded requests don't retain owner instances.
const key = Symbol.for("pi-antigravity-bridge:signal-owners");
const globals = globalThis as Record<symbol, WeakMap<AbortSignal, { owner: SignalOwner; generation: symbol }> | undefined>;
const owners = globals[key] ??= new WeakMap();

export function mapSignal(getSignal: () => AbortSignal | undefined, owner: SignalOwner): void {
	const generation = owner.generation;
	if (!generation || !owner.isUsable()) return;
	// ctx.signal is a live SDK getter: don't touch it after shutdown/disposal.
	const signal = getSignal();
	if (signal) owners.set(signal, { owner, generation });
}

export function resolveOwner(signal: AbortSignal | undefined): SignalOwner | undefined {
	const entry = signal && owners.get(signal);
	if (entry && entry.generation === entry.owner.generation && entry.owner.isUsable()) return entry.owner;
	return undefined;
}
