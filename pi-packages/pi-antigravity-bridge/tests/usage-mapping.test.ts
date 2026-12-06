import { EventEmitter } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { PassThrough, Writable } from "node:stream";
import { isContextOverflow, normalizeContext, type Message } from "@earendil-works/pi-ai";
import { calculateContextTokens, shouldCompact, DEFAULT_COMPACTION_SETTINGS } from "@earendil-works/pi-coding-agent";
import { expect, test, vi } from "vitest";
import { AcpDriver } from "../src/acp/driver.js";
import { StreamDriver } from "../src/driver.js";
import type { TurnDriver } from "../src/driver-types.js";
import { toPiModel } from "../src/models.js";
import * as owned from "../src/owned-process.js";
import { createStreamSimple, ToolRoundTrips } from "../src/provider.js";
import { SessionStore } from "../src/sessions.js";

// Replace only the external agy process, keeping both protocol parsers,
// drivers, tool round-trips, and the Pi message emitter in the test path.
function wireProcess(onFrame: (frame: { id: number; method: string }) => void) {
	const stdout = new PassThrough();
	const child: owned.OwnedProcess = Object.assign(new EventEmitter(), {
		pid: 12345,
		stdin: new Writable({ write(chunk, _encoding, done) {
			const frame = JSON.parse(String(chunk));
			done();
			setImmediate(() => onFrame(frame));
		} }),
		stdout,
		stderr: new PassThrough(),
		exitCode: null,
		signalCode: null,
		kill() {
			child.exitCode = 0;
			child.emit("exit", 0, null);
			return true;
		},
	});
	const spawn = vi.spyOn(owned, "spawnOwnedProcess").mockReturnValue(child);
	const originalControl = owned.ownedProcessControl;
	const control = vi.spyOn(owned, "ownedProcessControl").mockImplementation(target => target === child
		? { async terminate() { child.kill(); }, fence() {} }
		: originalControl(target));
	return {
		spawn, send: (frame: unknown) => stdout.write(`${JSON.stringify(frame)}\n`),
		restore() { control.mockRestore(); spawn.mockRestore(); },
	};
}

function bridgeFixture(driver: TurnDriver, engine: "acp" | "stream-json", contextWindow = 1_048_576, escalateAfterMs?: number) {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-usage-mapping-"));
	const roundTrips = new ToolRoundTrips(driver, undefined, { escalateAfterMs });
	const entry = { full: "claude-sonnet-4-6", id: "claude-sonnet-4-6" };
	const model = { ...toPiModel(entry), contextWindow };
	const stream = createStreamSimple({
		engine, driver, acpDriver: engine === "acp" ? driver : undefined, entries: [entry],
		store: new SessionStore(path.join(dir, "sessions.json")), roundTrips,
	});
	return {
		driver, roundTrips,
		run: (...messages: Message[]) => stream(model, normalizeContext({ messages }), { sessionId: "usage" }),
		async close() {
			roundTrips.failAll("test cleanup");
			await driver.close("shutdown");
			await fs.promises.rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
		},
	};
}

// Park after a real emitted text frame; no elapsed-time assumptions.
async function parkAfterText(bridge: ReturnType<typeof bridgeFixture>, prompt: Message) {
	const stream = bridge.run(prompt);
	let tool: Promise<unknown> | undefined;
	for await (const event of stream) {
		if (event.type === "text_delta" && !tool) {
			tool = bridge.roundTrips.onToolCall("park", "read", {}, new AbortController().signal);
			void tool.catch(() => {});
		}
	}
	const parked = await stream.result();
	if (!tool) throw new Error(parked.errorMessage ?? "missing tool park");
	const pending = tool;
	const result: Message = { role: "toolResult", toolCallId: "park", toolName: "read", isError: false,
		content: [{ type: "text", text: "ok" }], timestamp: 0 };
	return { parked, pending, result, async resume(finish: () => void) {
		const continuation = bridge.run(prompt, parked, result);
		await pending;
		finish();
		return continuation.result();
	} };
}

const user = (content: string): Message => ({ role: "user", content, timestamp: 0 });
const probeBilling = { input: 6781, output: 303, cacheRead: 2476, cacheWrite: 0, totalTokens: 4743 };
const zeroBilling = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cost: { total: 0 } };
const probeResponse = {
	stopReason: "end_turn", usage: {
		inputTokens: 6781, outputTokens: 177, thoughtTokens: 126,
		cachedReadTokens: 2476, cachedWriteTokens: 0, totalTokens: 9434,
	},
};

function acpFixture(onPrompt: (id: number, wire: { used: (used: number) => void; text: (text: string) => void; reply: (id: number, result: unknown) => void }) => void, contextWindow?: number, escalateAfterMs?: number) {
	const driver = new AcpDriver({ bin: process.execPath, binArgs: ["acp"], log: () => {} });
	const bridge = bridgeFixture(driver, "acp", contextWindow, escalateAfterMs);
	const sessionId = "usage-fixture";
	const { restore, send } = wireProcess(({ id, method }) => {
		switch (method) {
			case "initialize": return reply(id, { protocolVersion: 1, agentInfo: { version: "1.5.25" } });
			case "session/new": return reply(id, { sessionId });
			case "session/prompt": return onPrompt(id, { used, text, reply });
			default: if (id !== undefined) reply(id, {});
		}
	});
	const reply = (id: number, result: unknown) => send({ jsonrpc: "2.0", id, result });
	const update = (data: object) => send({ jsonrpc: "2.0", method: "session/update", params: { sessionId, update: data } });
	const used = (used: number) => update({ sessionUpdate: "usage_update", used, size: 1_048_576 });
	const text = (text: string) => update({ sessionUpdate: "agent_message_chunk", content: { type: "text", text } });
	return { ...bridge, async close() { try { await bridge.close(); } finally { restore(); } } };
}

test("ACP takes the latest positive occupancy, bills thinking, and estimates a later prompt with only zero occupancy", async () => {
	let prompts = 0;
	const bridge = acpFixture((id, { used, text, reply }) => {
		used(0);
		if (++prompts === 1) {
			used(4691);
			used(4743);
			used(0); // A later zero does not replace a positive observation.
			text("first response");
			reply(id, probeResponse);
		} else {
			text("second response");
			reply(id, { stopReason: "end_turn" });
		}
	});
	try {
		const first = await bridge.run(user("one two three")).result();
		expect(first.stopReason, first.errorMessage).toBe("stop");
		expect(first.usage).toMatchObject(probeBilling);
		const second = await bridge.run(user("one two three"), first, user("four five")).result();
		expect(second.stopReason).toBe("stop");
		expect(second.usage).toMatchObject({ input: 2, output: 2, totalTokens: 4 });
	} finally { await bridge.close(); }
});

test("ACP bills reported components even when the prompt response omits its aggregate total", async () => {
	const bridge = acpFixture((id, { used, text, reply }) => {
		used(4743);
		text("answer");
		reply(id, { stopReason: "end_turn", usage: {
			inputTokens: 6781, outputTokens: 177, thoughtTokens: 126, cachedReadTokens: 2476,
		} });
	});
	try {
		const answer = await bridge.run(user("question")).result();
		expect(answer.stopReason, answer.errorMessage).toBe("stop");
		expect(answer.usage).toMatchObject(probeBilling);
	} finally { await bridge.close(); }
});

test("ACP bills the full prompt only on the message after a parked Pi tool", async () => {
	let finish!: () => void;
	const bridge = acpFixture((id, { used, text, reply }) => {
		used(4691);
		text("before tool");
		finish = () => { used(4743); text("after tool"); reply(id, probeResponse); };
	});
	try {
		const { parked, resume } = await parkAfterText(bridge, user("do a tool call"));
		expect(parked.stopReason).toBe("toolUse");
		expect(parked.usage).toMatchObject({ ...zeroBilling, totalTokens: 4691 });
		const completed = await resume(finish);
		expect(completed.stopReason).toBe("stop");
		expect(completed.usage).toMatchObject(probeBilling);
	} finally { await bridge.close(); }
});

function streamFixture(onPrompt: (prompt: number, emit: (frame: unknown) => void) => void, contextWindow?: number, escalateAfterMs?: number) {
	let prompts = 0;
	const bridge = bridgeFixture(new StreamDriver(), "stream-json", contextWindow, escalateAfterMs);
	const { spawn, restore, send } = wireProcess(() => onPrompt(++prompts, send));
	return { ...bridge, spawn, async close() { try { await bridge.close(); } finally { restore(); } } };
}

function streamStep(step_index: number, input_tokens: number, output_tokens: number, thinking_tokens: number, cache_read_tokens: number, text_delta = "") {
	return { event: "step_update", step_update: { step_index, state: "DONE", step_type: "agent_response", text_delta,
		usage: { input_tokens, output_tokens, thinking_tokens, cache_read_tokens, total_tokens: input_tokens + output_tokens },
	} };
}

const streamInit = { event: "init", init: { conversation_id: "usage-stream" } };
const streamResult = (input_tokens: number, output_tokens: number, thinking_tokens: number, cache_read_tokens: number) => ({
	event: "result", result: { status: "SUCCESS", conversation_id: "usage-stream", usage: {
		input_tokens, output_tokens, thinking_tokens, cache_read_tokens, total_tokens: input_tokens + output_tokens,
	} },
});
const firstStep = streamStep(1, 14499, 182, 122, 0);
const secondStep = streamStep(3, 2455, 26, 17, 12274, "first answer");
const firstResult = streamResult(16954, 208, 139, 12274);

test("stream-json bills completed steps once per prompt in a reused process, not cumulative results", async () => {
	const bridge = streamFixture((prompt, emit) => {
		if (prompt === 1) {
			emit(streamInit);
			emit({ ...firstStep, step_update: { ...firstStep.step_update, state: "ACTIVE" } });
			emit(firstStep);
			emit(firstStep); // Duplicate completion for the same model step.
			emit(secondStep);
			emit(firstResult);
		} else {
			emit(streamStep(5, 2158, 39, 30, 12680, "second answer"));
			emit(streamResult(19112, 247, 169, 24954));
		}
	});
	try {
		const first = await bridge.run(user("first question")).result();
		expect(first.stopReason, first.errorMessage).toBe("stop");
		expect(first.usage).toMatchObject({ input: 16954, output: 347, cacheRead: 12274, totalTokens: 14755 });
		const second = await bridge.run(user("first question"), first, user("second question")).result();
		expect(second.stopReason, second.errorMessage).toBe("stop");
		expect(second.usage).toMatchObject({ input: 2158, output: 69, cacheRead: 12680, totalTokens: 14877 });
		expect(bridge.spawn).toHaveBeenCalledTimes(1);
	} finally { await bridge.close(); }
});

test("a cumulative stream-json result cannot hide a dropped later prompt", async () => {
	const bridge = streamFixture((prompt, emit) => {
		if (prompt === 1) { emit(streamInit); emit(secondStep); }
		emit(firstResult);
	});
	try {
		const first = await bridge.run(user("first question")).result();
		expect(first.stopReason, first.errorMessage).toBe("stop");
		const dropped = await bridge.run(user("first question"), first, user("dropped question")).result();
		expect(dropped.stopReason).toBe("error");
		expect(dropped.usage).toMatchObject(zeroBilling);
	} finally { await bridge.close(); }
});

test.each([true, false])("stream-json park preserves the last occupancy and bills only new steps (new step: %s)", async anotherStep => {
	let finish!: () => void;
	const bridge = streamFixture((_prompt, emit) => {
		emit(streamInit);
		emit({ ...firstStep, step_update: { ...firstStep.step_update, text_delta: "before tool" } });
		finish = () => {
			if (anotherStep) emit(secondStep);
			emit(anotherStep ? firstResult : streamResult(14499, 182, 122, 0));
		};
	});
	try {
		const { parked, resume } = await parkAfterText(bridge, user("do a tool call"));
		expect(parked.stopReason).toBe("toolUse");
		expect(parked.usage).toMatchObject({ input: 14499, output: 304, cacheRead: 0, totalTokens: 14681 });
		const completed = await resume(finish);
		expect(completed.stopReason, completed.errorMessage).toBe("stop");
		expect(completed.usage).toMatchObject(anotherStep
			? { input: 2455, output: 43, cacheRead: 12274, totalTokens: 14755 }
			: { ...zeroBilling, totalTokens: 14681 });
	} finally { await bridge.close(); }
});

test.each(["acp", "stream-json"] as const)("%s bills a settled escalated park's trailing usage once", async engine => {
	let settleOriginal!: () => void;
	let acpPrompts = 0;
	const bridge = engine === "acp"
		? acpFixture((id, { used, text, reply }) => {
			const answer = (inputTokens: number, outputTokens: number) => {
				used(inputTokens + outputTokens);
				text(`answer ${inputTokens}`);
				reply(id, { stopReason: "end_turn", usage: { inputTokens, outputTokens, thoughtTokens: 2, cachedReadTokens: 5, cachedWriteTokens: 3 } });
			};
			switch (++acpPrompts) {
				case 1: used(10); text("before tool"); settleOriginal = () => answer(100, 3); break;
				case 2: answer(200, 4); break;
				case 3: answer(400, 5); break;
			}
		}, undefined, 1)
		: streamFixture((prompt, emit) => {
			switch (prompt) {
				case 1:
					emit(streamInit);
					emit(streamStep(1, 10, 1, 1, 2, "before tool"));
					settleOriginal = () => {
						emit(streamStep(3, 100, 3, 2, 5, "old trailing text"));
						emit(streamResult(110, 4, 3, 7));
					};
					break;
				case 2: emit(streamStep(5, 200, 4, 2, 5, "late answer")); emit(streamResult(310, 8, 5, 12)); break;
				case 3: emit(streamStep(7, 400, 5, 2, 5, "next answer")); emit(streamResult(710, 13, 7, 17)); break;
			}
		}, undefined, 1);
	const prompt = user("do a tool call");
	try {
		const { parked, pending, result } = await parkAfterText(bridge, prompt);
		expect(parked.stopReason).toBe("toolUse");
		expect(parked.usage.input).toBe(engine === "acp" ? 0 : 10);
		const original = bridge.driver.activeHandle;
		expect(original).toBeDefined();
		// Wait for the escalation ACK, then settle agy while Pi is still executing the tool.
		expect(await pending).toMatchObject({ escalated: true });
		settleOriginal();
		expect(await original!.outcome).toMatchObject({ status: "OK", usage: { input_tokens: engine === "acp" ? 100 : 110 } });
		expect(bridge.driver.reentry()).toBeNull();
		const messages = [prompt, parked, result];
		const delivered = await bridge.run(...messages).result();
		expect(delivered.stopReason, delivered.errorMessage).toBe("stop");
		expect(delivered.content).toMatchObject([{ type: "text", text: engine === "acp" ? "answer 200" : "late answer" }]);
		expect(delivered.usage).toMatchObject({ input: 300, output: 11, cacheRead: 10,
			cacheWrite: engine === "acp" ? 6 : 0, totalTokens: engine === "acp" ? 204 : 209 });
		expect(delivered.usage.cost.total).toBeCloseTo(engine === "acp" ? 0.0010905 : 0.001068, 12);
		expect(parked.usage.input + delivered.usage.input).toBe(engine === "acp" ? 300 : 310);
		expect(bridge.roundTrips.poll("park")).toMatchObject({ delivered: true });
		const next = await bridge.run(...messages, delivered, user("next question")).result();
		expect(next.stopReason, next.errorMessage).toBe("stop");
		expect(next.usage).toMatchObject({ input: 400, output: 7, cacheRead: 5, cacheWrite: engine === "acp" ? 3 : 0 });
	} finally { await bridge.close(); }
});

const WINDOW = 1_000_000;

test.each([
	{ name: "does not create overflow without a positive occupancy update", input: 200, used: 0, history: 200, gauge: 202, overflow: false, inputCost: 3.3006 },
	{ name: "preserves genuine overflow without occupancy", input: 1_000_100, used: 0, history: 1_000_100, gauge: 1_000_102, overflow: true, inputCost: 6.3003 },
	{ name: "preserves genuine overflow with over-window occupancy", input: 1_000_100, used: 1_000_300, history: 1_000_100, gauge: 1_000_300, overflow: true, inputCost: 6.3003 },
])("ACP deferred billing $name", async ({ input, used: currentUsed, history, gauge, overflow, inputCost }) => {
	let settleOriginal!: () => void;
	let prompts = 0;
	const bridge = acpFixture((id, { used, text, reply }) => {
		const answer = (inputTokens: number, outputTokens: number) => {
			text("answer");
			reply(id, { stopReason: "end_turn", usage: { inputTokens, outputTokens } });
		};
		switch (++prompts) {
			case 1:
				used(1000);
				text("before tool");
				settleOriginal = () => answer(1_100_000, 0);
				break;
			case 2: used(currentUsed); answer(input, 2); break;
			case 3: used(42); answer(40, 2); break;
		}
	}, WINDOW, 1);
	const prompt = user("do a tool call");
	try {
		const { parked, pending, result } = await parkAfterText(bridge, prompt);
		expect(parked.usage).toMatchObject({ ...zeroBilling, totalTokens: 1000 });
		const original = bridge.driver.activeHandle!;
		expect(await pending).toMatchObject({ escalated: true });
		settleOriginal();
		expect(await original.outcome).toMatchObject({ usage: { input_tokens: 1_100_000, total_tokens: 1000 } });
		const messages = [prompt, parked, result];
		const answer = await bridge.run(...messages).result();
		expect(answer.stopReason, answer.errorMessage).toBe("stop");
		expect(isContextOverflow(answer, WINDOW)).toBe(overflow);
		expect(answer.usage.input + answer.usage.cacheRead).toBe(history);
		const occupied = calculateContextTokens(answer.usage);
		expect(occupied).toBe(gauge);
		expect(shouldCompact(occupied, WINDOW, DEFAULT_COMPACTION_SETTINGS)).toBe(overflow);
		expect(answer.usage.cost.input).toBeCloseTo(inputCost, 12);
		expect(answer.usage.cost.total).toBeCloseTo(inputCost + 0.00003, 12);
		const next = await bridge.run(...messages, answer, user("next question")).result();
		expect(next.usage.cost.input).toBeCloseTo(0.00012, 12);
		expect(next.usage.cost.total).toBeCloseTo(0.00015, 12);
	} finally { await bridge.close(); }
});

for (const engine of ["acp", "stream-json"] as const) {
	test.each([
		{ name: "aggregate exceeds the window but occupancy fits", input: 1_287_726, cache: 12274, output: 26, prefix: 1_285_271, occupied: 14755, overflow: false, compact: false, history: 14729 },
		{ name: "silent overflow", input: 1_100_000, cache: 0, output: 0, prefix: 0, occupied: 1_100_000, overflow: true, compact: true, history: 1_100_000 },
		{ name: "output pushes occupancy past the threshold", input: 980_000, cache: 0, output: 40_000, prefix: 0, occupied: 1_020_000, overflow: false, compact: true, history: 980_000 },
	])(`${engine}: Pi classifies $name from emitted usage`, async ({ input, cache, output, prefix, occupied, overflow, compact, history }) => {
		const bridge = engine === "acp"
			? acpFixture((id, { used, text, reply }) => {
				used(occupied);
				text("answer");
				reply(id, { stopReason: "end_turn", usage: { inputTokens: input, outputTokens: output, cachedReadTokens: cache, totalTokens: input + output + cache } });
			}, WINDOW)
			: streamFixture((_prompt, emit) => {
				emit(streamInit);
				if (prefix) emit(streamStep(1, prefix, 0, 0, 0));
				emit(streamStep(3, input - prefix, output, 0, cache, "answer"));
				emit(streamResult(input, output, 0, cache));
			}, WINDOW);
		try {
			const answer = await bridge.run(user("question")).result();
			expect(answer.stopReason, answer.errorMessage).toBe("stop");
			expect(answer.usage.input + answer.usage.cacheRead).toBe(history);
			// Installed Pi 1.8, not a restatement of either overflow condition.
			const gauge = calculateContextTokens(answer.usage);
			expect(gauge).toBe(occupied);
			expect(isContextOverflow(answer, WINDOW)).toBe(overflow);
			expect(shouldCompact(gauge, WINDOW, DEFAULT_COMPACTION_SETTINGS)).toBe(compact);
			// Sonnet 4.6: $3/$15/$0.30 per million input/output/cache-read tokens.
			expect(answer.usage.cost.total).toBeCloseTo((input * 3 + output * 15 + cache * 0.3) / 1_000_000, 12);
		} finally { await bridge.close(); }
	});
}
