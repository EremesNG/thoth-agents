import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import type { createStreamSimple } from "./provider.js";

type StreamSimple = ReturnType<typeof createStreamSimple>;
type Generation = { binding: object; token: symbol };

export class SignalOwner {
	#generation: Generation | undefined;
	#seenBindings = new WeakSet<object>();

	constructor(readonly stream: StreamSimple, readonly isUsable: () => boolean) {}

	get generation(): Generation | undefined {
		return this.#generation;
	}

	open(binding: object | undefined): void {
		// Each Pi runner has its own modelRegistry facade, even if it shares the
		// model runtime or session manager. Reopening the same runner after close
		// can't distinguish a delayed hook from a fresh one, so don't reopen it.
		if (!binding || this.#seenBindings.has(binding)) return;
		this.#seenBindings.add(binding);
		this.#generation = { binding, token: Symbol() };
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

export function mapSignal(ctx: Pick<ExtensionContext, "modelRegistry">, getSignal: () => AbortSignal | undefined, owner: SignalOwner): void {
	const generation = owner.generation;
	if (!generation || !owner.isUsable()) return;
	let signal: AbortSignal | undefined;
	try {
		// The SDK supplies the emitting runner's context even when it delivers
		// the handler late; its getters throw if the runner has been invalidated.
		if (ctx.modelRegistry !== generation.binding) return;
		signal = getSignal();
	} catch {
		return;
	}
	// Keep the first generation even after shutdown: an old signal must not
	// be re-stamped by a later hook. Weak keys retain no discarded signals.
	if (signal && !signal.aborted && !owners.has(signal) && owner.generation === generation) {
		owners.set(signal, { owner, generation: generation.token });
	}
}

export function resolveOwner(signal: AbortSignal | undefined): SignalOwner | undefined {
	if (!signal || signal.aborted) return undefined;
	const entry = owners.get(signal);
	if (entry && entry.generation === entry.owner.generation?.token && entry.owner.isUsable()) return entry.owner;
	return undefined;
}
