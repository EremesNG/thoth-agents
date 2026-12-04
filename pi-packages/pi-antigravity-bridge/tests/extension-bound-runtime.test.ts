import { createAssistantMessageEventStream, normalizeContext } from "@earendil-works/pi-ai";
import type { Api, Model, SimpleStreamOptions } from "@earendil-works/pi-ai";
import { createExtensionRuntime, ExtensionRunner, ModelRegistry, SessionManager, type ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { createStreamSimple } from "../src/provider.js";

type Stream = ReturnType<typeof createStreamSimple>;
type Request = Parameters<Stream>;
type Provider = Parameters<ExtensionAPI["registerProvider"]>[1];
const implementations = vi.hoisted(() => [] as ReturnType<typeof vi.fn<Stream>>[]);
vi.mock("../src/provider.js", async (original) => {
	const actual = await original<typeof import("../src/provider.js")>();
	return { ...actual, createStreamSimple: (deps: Parameters<typeof createStreamSimple>[0]) => {
		const stream = vi.fn(actual.createStreamSimple(deps));
		implementations.push(stream);
		return stream;
	} };
});
vi.mock("../src/models.js", async (original) => ({
	...await original<typeof import("../src/models.js")>(),
	loadModelCatalogRaw: async () => "gemini-3.8-flash Gemini 3.8 Flash",
}));

const loaderError = "Extension runtime not initialized. Action methods cannot be called during extension loading.";
const shutdowns: Array<() => Promise<void>> = [];
beforeEach(() => {
	vi.stubEnv("AGY_ENGINE", "acp");
	vi.stubEnv("AGY_BRIDGE_DISCOVERY", "private");
	vi.stubEnv("AGY_ASK_TOOL", "0");
	vi.stubEnv("AGY_WEB_TOOLS", "0");
	vi.stubEnv("AGY_READONLY", "0");
	vi.stubEnv("AGY_MODE", "accept-edits");
});
afterEach(async () => {
	for (const shutdown of shutdowns.splice(0)) await shutdown();
	implementations.length = 0;
	vi.unstubAllEnvs();
});

function request(config: Provider, signal?: AbortSignal): Request {
	const model = { ...config.models![0], provider: "antigravity", baseUrl: config.baseUrl } as Model<Api>;
	const context = normalizeContext({ messages: [{ role: "user", content: "hi", timestamp: 1 }] });
	// Deliberately unhelpful for ownership detection: both sessions share this ID.
	const options: SimpleStreamOptions = { signal, sessionId: "same-id", headers: { "x-test": "unchanged" } };
	return [Object.freeze(model), Object.freeze(context), Object.freeze(options)];
}

async function loadInstance(slot: { config?: Provider }, unbound = false) {
	// Pi evaluates extension modules per loader. A module-local registry must
	// not accidentally pass because all factories came from one evaluation.
	vi.resetModules();
	const { default: extension } = await import("../extensions/index.js");
	const ctx = { hasUI: false, mode: "rpc", ui: {}, isProjectTrusted: () => false, modelRegistry: {} };
	type Handler = (event: unknown, context: typeof ctx) => unknown;
	const handlers = new Map<string, Handler[]>();
	const actions: string[] = [];
	let unavailable = unbound ? loaderError : undefined;
	const action = <T>(name: string, value: T) => () => {
		actions.push(name);
		if (unavailable) throw new Error(unavailable);
		return value;
	};
	let config!: Provider;
	await extension({
		on: (name: string, handler: Handler) => handlers.set(name, [...handlers.get(name) ?? [], handler]),
		registerProvider: (name: string, provider: Provider) => {
			expect(name).toBe("antigravity");
			config = provider;
			slot.config ??= provider; // The host freezes the first registration.
		},
		registerTool() {}, registerCommand() {}, registerEntryRenderer() {},
		getActiveTools: action("getActiveTools", []),
		getAllTools: action("getAllTools", []),
		appendEntry: action("appendEntry", undefined),
		setActiveTools: action("setActiveTools", undefined),
	} as unknown as ExtensionAPI);
	const emit = async (name: string, event: object, context = ctx) => {
		for (const handler of handlers.get(name) ?? []) await handler(event, context);
	};
	const start = () => emit("session_start", { reason: "startup" });
	const shutdown = () => emit("session_shutdown", { reason: "quit" });
	if (!unbound) shutdowns.push(shutdown);
	return { actions, config, ctx, emit, start, shutdown, handlers, setUnavailable: (reason?: string) => { unavailable = reason; },
		implementation: implementations.at(-1)! };
}

async function sharedRuntime() {
	const slot: { config?: Provider } = {};
	const bootstrap = await loadInstance(slot, true);
	const a = await loadInstance(slot);
	const b = await loadInstance(slot);
	await a.start();
	await b.start();
	return { bootstrap, a, b, config: slot.config! };
}

type Instance = Awaited<ReturnType<typeof loadInstance>>;
const hooks = ["agent_start", "turn_start", "session_before_compact", "session_before_tree"] as const;
async function publish(owner: Instance, hook: typeof hooks[number], signal: AbortSignal) {
	// Only the SDK's carrier for this hook carries the matching identity.
	if (hook === "agent_start" || hook === "turn_start") {
		const ctx = { ...owner.ctx, signal };
		await owner.emit(hook, { type: hook }, ctx);
	} else {
		await owner.emit(hook, { type: hook, signal });
	}
}

function holdHook() {
	let resolve!: () => void;
	const promise = new Promise<void>((done) => { resolve = done; });
	return { promise, resolve };
}

type RunnerEvent = Parameters<ExtensionRunner["emit"]>[0];
type RunnerExtension = ConstructorParameters<typeof ExtensionRunner>[0][number];

function sdkRunner(owner: Instance, manager: SessionManager, hook: typeof hooks[number], earlierHandler?: () => Promise<void>) {
	const bridge = { path: "bridge", handlers: owner.handlers } as unknown as RunnerExtension;
	const earlier = { path: "earlier", handlers: new Map([[hook, [earlierHandler]]]) } as unknown as RunnerExtension;
	// Keep the session manager across replacement (reload and some forks do),
	// but allocate a separate registry facade for each runner, like AgentSession.
	const modelRegistry = new ModelRegistry({} as ConstructorParameters<typeof ModelRegistry>[0]);
	const runner = new ExtensionRunner(earlierHandler ? [earlier, bridge] : [bridge], createExtensionRuntime(), process.cwd(), manager, modelRegistry);
	const errors: string[] = [];
	runner.onError((error) => errors.push(error.error));
	runner.setUIContext(undefined, "rpc");
	let signal: AbortSignal | undefined;
	type ContextActions = Parameters<ExtensionRunner["bindCore"]>[1];
	runner.bindCore({} as Parameters<ExtensionRunner["bindCore"]>[0], {
		getSignal: () => signal,
		getModel: () => undefined,
		isProjectTrusted: () => false,
	} as ContextActions);
	return {
		errors,
		start: () => runner.emit({ type: "session_start", reason: "startup" }),
		shutdown: () => runner.emit({ type: "session_shutdown", reason: "quit" }),
		publish(value: AbortSignal) {
			signal = value;
			const event = hook === "agent_start" || hook === "turn_start" ? { type: hook } : { type: hook, signal };
			return runner.emit(event as RunnerEvent);
		},
	};
}

async function expectDispatch(config: Provider, req: Request, owner: Instance) {
	const expected = createAssistantMessageEventStream();
	expected.end();
	owner.implementation.mockReturnValueOnce(expected);
	const stream = config.streamSimple!(...req);
	// On red, consume the real bootstrap stream to show the original SDK error.
	if (stream !== expected) expect((await stream.result()).errorMessage).toBeUndefined();
	expect(stream).toBe(expected);
	const received = owner.implementation.mock.lastCall!;
	for (let i = 0; i < req.length; i++) expect(received[i]).toBe(req[i]);
}

async function expectNoOwner(config: Provider, signal?: AbortSignal, staleOwner?: Instance) {
	// If the fence regresses, catch the unintended delegation without starting an agy process.
	const unexpected = createAssistantMessageEventStream();
	staleOwner?.implementation.mockReturnValue(unexpected);
	const stream = config.streamSimple!(...request(config, signal));
	expect(stream, "unexpected delegation to the stale owner").not.toBe(unexpected);
	const events = [];
	for await (const event of stream) events.push(event);
	const result = await stream.result();
	expect(events).toEqual([{ type: "error", reason: "error", error: result }]);
	expect(result.stopReason).toBe("error");
	expect(result.errorMessage).toMatch(/antigravity.*no live owner session/i);
	expect(result.errorMessage).toMatch(/session_before_compact or session_before_tree handler, load the bridge before that extension/i);
}

test.each(hooks)("routes both live sessions through the frozen bootstrap stream via %s", async (hook) => {
	const { config, bootstrap, a, b } = await sharedRuntime();
	const signalA = new AbortController().signal;
	const signalB = new AbortController().signal;
	await publish(a, hook, signalA);
	await publish(b, hook, signalB);
	await expectDispatch(config, request(config, signalA), a);
	await expectDispatch(config, request(config, signalB), b);
	expect(a.implementation).toHaveBeenCalledTimes(1);
	expect(b.implementation).toHaveBeenCalledTimes(1);
	expect(bootstrap.implementation).not.toHaveBeenCalled();
	expect(bootstrap.actions).toEqual(["getActiveTools", "getActiveTools"]);
});

test.each(["absent", "unmapped", "shut down", "directly disposed"] as const)("fails closed for an ownership signal that is %s, without fallback", async (scenario) => {
	const { config, bootstrap, a, b } = await sharedRuntime();
	const signal = scenario === "absent" ? undefined : new AbortController().signal;
	await publish(b, "agent_start", new AbortController().signal);
	if (signal && (scenario === "shut down" || scenario === "directly disposed")) {
		await publish(a, "agent_start", signal);
		if (scenario === "shut down") await a.shutdown();
		else a.setUnavailable("Session disposed"); // No shutdown hook.
	}
	await expectNoOwner(config, signal);
	expect(a.implementation).not.toHaveBeenCalled();
	expect(b.implementation).not.toHaveBeenCalled();
	expect(bootstrap.implementation).not.toHaveBeenCalled();
	expect(bootstrap.actions).toEqual(["getActiveTools"]);
});

test("fences shutdown immediately, ignores delayed hooks, and only resolves new-generation signals after restart", async () => {
	const { config, a } = await sharedRuntime();
	const old = new AbortController().signal;
	const late = new AbortController().signal;
	await publish(a, "turn_start", old);
	await expectDispatch(config, request(config, old), a);
	const teardown = a.shutdown();
	try {
		await expectNoOwner(config, old);
		await publish(a, "session_before_tree", late);
	} finally {
		await teardown;
	}
	await expectNoOwner(config, late);
	const delayedContext = { ...a.ctx, get signal(): AbortSignal { throw new Error("Context disposed"); } };
	await a.emit("turn_start", { type: "turn_start" }, delayedContext);
	a.ctx.modelRegistry = {}; // New SDK runner, same extension factory instance.
	await a.start();
	await expectNoOwner(config, old);
	await expectNoOwner(config, late);
	const current = new AbortController().signal;
	await publish(a, "agent_start", current);
	await expectDispatch(config, request(config, current), a);
});

test.each(hooks.flatMap((hook) => ([false, true] as const).map((mapped) => ({ hook, mapped }))))(
	"rejects delayed $hook after the same SDK runner reopens (previously mapped: $mapped)",
	async ({ hook, mapped }) => {
		const slot: { config?: Provider } = {};
		await loadInstance(slot, true);
		const a = await loadInstance(slot);
		const config = slot.config!;
		const old = new AbortController().signal;
		const { promise: release, resolve } = holdHook();
		let delay = false;
		const runner = sdkRunner(a, SessionManager.inMemory(), hook, async () => { if (delay) await release; });
		await runner.start();
		if (mapped) {
			await runner.publish(old);
			await expectDispatch(config, request(config, old), a);
		}
		delay = true;
		const pending = runner.publish(old); // The SDK snapshots the bridge handler, then awaits the earlier handler.
		try {
			await runner.shutdown();
			await runner.start(); // Raw runner events do not abort the signal or invalidate the context.
		} finally {
			resolve();
			await pending;
		}
		expect(runner.errors).toEqual([]);
		await expectNoOwner(config, old, a);
		const fresh = new AbortController().signal;
		await runner.publish(fresh);
		await expectNoOwner(config, fresh, a); // The same binding cannot prove either signal is fresh.
		await expectDispatch(a.config, request(a.config, fresh), a); // Bound dispatch is unchanged.
	},
);

test.each(hooks)("a fresh SDK runner accepts fresh %s signals but rejects a delayed event from the old runner", async (hook) => {
	const slot: { config?: Provider } = {};
	await loadInstance(slot, true);
	const a = await loadInstance(slot);
	const config = slot.config!;
	const manager = SessionManager.inMemory();
	const { promise: release, resolve } = holdHook();
	const original = sdkRunner(a, manager, hook, () => release);
	const replacement = sdkRunner(a, manager, hook);
	const old = new AbortController().signal;
	await original.start();
	const pending = original.publish(old);
	try {
		await original.shutdown();
		await replacement.start();
	} finally {
		resolve();
		await pending;
	}
	expect(original.errors).toEqual([]);
	expect(replacement.errors).toEqual([]);
	await expectNoOwner(config, old, a);
	const fresh = new AbortController().signal;
	await replacement.publish(fresh);
	await expectDispatch(config, request(config, fresh), a);
});

test("never re-stamps an existing signal entry, even if it is observed by the new binding", async () => {
	const { config, a } = await sharedRuntime();
	const old = new AbortController().signal;
	await publish(a, "agent_start", old);
	await expectDispatch(config, request(config, old), a);
	await a.shutdown();
	a.ctx.modelRegistry = {};
	await a.start();
	await publish(a, "turn_start", old);
	await expectNoOwner(config, old, a);
});

test.each([false, true])("rejects an aborted signal from the current binding (previously mapped: %s)", async (mapped) => {
	const { config, a } = await sharedRuntime();
	const controller = new AbortController();
	if (mapped) {
		await publish(a, "agent_start", controller.signal);
		await expectDispatch(config, request(config, controller.signal), a);
	}
	controller.abort();
	if (!mapped) await publish(a, "agent_start", controller.signal);
	await expectNoOwner(config, controller.signal, a);
});

test("does not publish a signal while the owner runtime is unusable", async () => {
	const { config, a } = await sharedRuntime();
	const signal = new AbortController().signal;
	a.setUnavailable("Session disposed");
	await publish(a, "agent_start", signal);
	a.setUnavailable();
	await expectNoOwner(config, signal);
});

test("a bound stream uses its own implementation before session_start even with another owner's signal", async () => {
	const { a } = await sharedRuntime();
	const bound = await loadInstance({});
	const signal = new AbortController().signal;
	await publish(a, "agent_start", signal);
	await expectDispatch(bound.config, request(bound.config, signal), bound);
	expect(a.implementation).not.toHaveBeenCalled();
});
