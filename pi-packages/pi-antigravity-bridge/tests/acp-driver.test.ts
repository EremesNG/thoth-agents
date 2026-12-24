// AcpDriver integration tests against a scripted fake ACP server
// (tests/helpers/fake-acp-server.mjs, spawned over stdio). No quota, no
// network: the fake speaks the exact wire shape captured in probe-logs/.

import { beforeAll, afterAll, describe, test, vi } from "vitest";
import { warmJobLauncher } from "./helpers/warm-job-launcher.js";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { AcpDriver } from "../src/acp/driver.js";
import type { AcpPermissionHandler, AcpMcpServer } from "../src/acp/connection.js";
import type { DriverActivity } from "../src/driver-types.js";

// Each isolated file owns a fresh Windows job helper.
beforeAll(warmJobLauncher, 60_000);

const FAKE_SERVER = fileURLToPath(new URL("./helpers/fake-acp-server.mjs", import.meta.url));
const SESSION_ID = "fake-session-0001";

function tmpDir(): string {
	return fs.mkdtempSync(path.join(os.tmpdir(), "agy-acp-driver-"));
}

interface DriverRun {
	driver: AcpDriver;
	handle: Awaited<ReturnType<AcpDriver["run"]>>;
	activities: DriverActivity[];
	_logPath: string;
	cleanup: () => Promise<void>;
}

async function runDriver(
	scenario: string,
	opts: {
		prompt?: string;
		model?: string;
		effort?: string | null;
		images?: Array<{ data: string; mimeType: string }>;
		contextBlock?: { uri: string; title: string; text: string };
		conversationId?: string | null;
		timeoutMin?: number;
		skipPermissions?: boolean;
		usageEstimate?: "estimate" | "direct" | "off";
		mcpServers?: () => AcpMcpServer[];
		onPermissionRequest?: AcpPermissionHandler;
		permissionParkMs?: number;
		verifyDelivery?: () => void;
		signal?: AbortSignal;
		onActivity?: (activity: DriverActivity) => void;
		onHandle?: (
			handle: Awaited<ReturnType<AcpDriver["run"]>>,
			driver: AcpDriver,
		) => void | Promise<void>;
	} = {},
): Promise<DriverRun> {
	const dir = tmpDir();
	const logPath = path.join(dir, "fake-log.jsonl");
	const driver = new AcpDriver({
		bin: process.execPath,
		binArgs: [FAKE_SERVER],
		extraEnv: { ACP_FAKE_SCENARIO: scenario, ACP_FAKE_LOG: logPath },
		usageEstimate: opts.usageEstimate,
		mcpServers: opts.mcpServers,
		onPermissionRequest: opts.onPermissionRequest,
		permissionParkMs: opts.permissionParkMs,
		verifyDelivery: opts.verifyDelivery,
		log: () => {},
	});
	const activities: DriverActivity[] = [];
	const controller = new AbortController();
	const handle = await driver.run({
		cwd: dir,
		model: opts.model ?? "gemini-3.8-flash",
		effort: opts.effort === undefined ? "low" : (opts.effort ?? undefined),
		mode: "accept-edits",
		skipPermissions: opts.skipPermissions ?? true,
		conversationId: opts.conversationId ?? null,
		prompt: opts.prompt ?? "hi",
		images: opts.images,
		contextBlock: opts.contextBlock,
		timeoutMin: opts.timeoutMin,
		signal: opts.signal ?? controller.signal,
	});
	const collecting = (async () => {
		for (;;) {
			const activity = await handle.next();
			if (activity === null) return;
			activities.push(activity);
			opts.onActivity?.(activity);
		}
	})();
	await opts.onHandle?.(handle, driver);
	const outcome = await handle.outcome;
	await collecting;
	return {
		driver,
		handle,
		activities,
		cleanup: async () => {
			controller.abort();
			await driver.close("shutdown");
			await fs.promises.rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
		},
		_logPath: logPath,
	};
}

function textOf(activities: DriverActivity[]): string {
	return activities
		.filter((a): a is Extract<DriverActivity, { type: "text" }> => a.type === "text")
		.map((a) => a.delta)
		.join("");
}

function sentRequests(logPath: string): Array<Record<string, unknown>> {
	if (!fs.existsSync(logPath)) return [];
	return fs
		.readFileSync(logPath, "utf8")
		.split("\n")
		.filter((l) => l.trim())
		.map((l) => JSON.parse(l) as Record<string, unknown>);
}

const cleanups: Array<() => Promise<void>> = [];
afterAll(async () => {
	await Promise.all(cleanups.map((fn) => fn()));
});

async function tracked(scenario: string, opts: Parameters<typeof runDriver>[1] = {}) {
	const run = await runDriver(scenario, opts);
	cleanups.push(run.cleanup);
	return run;
}

describe("acp/driver happy path", () => {
	test("streams text deltas, applies native model and thought level separately, ends OK", async () => {
		const run = await tracked("happy", { prompt: "hi" });
		const outcome = await run.handle.outcome;
		assert.equal(outcome.status, "OK");
		assert.equal(outcome.aborted, false);
		assert.equal(outcome.conversationId, SESSION_ID);
		assert.equal(outcome.response, "HELLO");
		assert.equal(textOf(run.activities), "HELLO");

		const requests = sentRequests(run._logPath);
		const setModel = requests.find((r) => r.method === "session/set_config_option") as {
			params: { configId: string; value: string };
		};
		assert.equal(setModel.params.configId, "model");
		assert.equal(setModel.params.value, "gemini-3.8-flash");
		assert.ok(requests.some((r) => r.method === "session/set_config_option" &&
			(r.params as { configId: string; value: string }).configId === "thought_level" &&
			(r.params as { value: string }).value === "low"));
		const mode = requests.find(
			(r) => r.method === "session/set_config_option" && (r.params as { configId: string }).configId === "mode",
		) as { params: { value: string } };
		assert.equal(mode.params.value, "accept-edits");
		const prompt = requests.find((r) => r.method === "session/prompt") as { params: { prompt: unknown[] } };
		assert.deepEqual(prompt.params.prompt, [{ type: "text", text: "hi" }]);
	});

	test("registers the bridge on session/new and session/load", async () => {
		// Load flow: session/load carries mcpServers; session/new is NOT called
		// when the load succeeds.
		const servers: AcpMcpServer[] = [
			{ name: "pi-bridge", type: "http", url: "http://127.0.0.1:4321/mcp", headers: [] },
			{ name: "codegraph", command: "node", args: ["graph.js"], env: [{ name: "MODE", value: "local" }] },
		];
		const mcpServers = () => servers;
		const load = await tracked("load-replay", { conversationId: SESSION_ID, prompt: "live", mcpServers });
		await load.handle.outcome;
		const loadReqs = sentRequests(load._logPath);
		const loaded = loadReqs.find((r) => r.method === "session/load") as { params: { mcpServers: unknown[] } };
		assert.deepEqual(loaded.params.mcpServers, servers);
		assert.equal(loadReqs.find((r) => r.method === "session/new"), undefined);

		// Fresh flow: session/new carries mcpServers.
		const fresh = await tracked("happy", { prompt: "hi", mcpServers });
		await fresh.handle.outcome;
		const newReqs = sentRequests(fresh._logPath);
		const created = newReqs.find((r) => r.method === "session/new") as { params: { mcpServers: unknown[] } };
		assert.deepEqual(created.params.mcpServers, servers);
	});
});

describe("acp/driver load replay (run 6 rules)", () => {
	test("session/load history replay never reaches pi as live text", async () => {
		const run = await tracked("load-replay", { conversationId: SESSION_ID, prompt: "live" });
		const outcome = await run.handle.outcome;
		assert.equal(outcome.status, "OK");
		const text = textOf(run.activities);
		assert.equal(text, "LIVE-1LIVE-2");
		assert.ok(!text.includes("OLD"), "replay text leaked into live activities");
	});

	test("load failure falls back to a fresh session", async () => {
		const run = await tracked("load-fails", { conversationId: "gone", prompt: "hi" });
		const outcome = await run.handle.outcome;
		assert.equal(outcome.status, "OK");
		assert.equal(outcome.conversationId, SESSION_ID);
	});
});

describe("acp/driver permission policy", () => {
	test("request_permission is answered in-connection with allow when skipPermissions", async () => {
		const run = await tracked("permission", { prompt: "make the file" });
		const outcome = await run.handle.outcome;
		assert.equal(outcome.status, "OK");
		assert.equal(textOf(run.activities), "PERMIS");
		const log = sentRequests(run._logPath);
		const answer = log.find((r) => (r as { _permissionAnswer?: string })._permissionAnswer) as {
			_permissionAnswer: string;
		};
		assert.equal(answer._permissionAnswer, "allow");
	});

	test("request_permission fail-closes to reject when skipPermissions is off", async () => {
		const run = await tracked("permission", { prompt: "make the file", skipPermissions: false });
		const outcome = await run.handle.outcome;
		assert.equal(outcome.status, "OK");
		assert.equal(textOf(run.activities), "PERMIS");
		const log = sentRequests(run._logPath);
		const answer = log.find((r) => (r as { _permissionAnswer?: string })._permissionAnswer) as {
			_permissionAnswer: string;
		};
		assert.equal(answer._permissionAnswer, "deny");
	});
});

describe("acp/driver permission parking", () => {
	const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

	test("a wired handler answers the request with its chosen optionId", async () => {
		let calls = 0;
		const run = await tracked("permission", {
			prompt: "make the file",
			skipPermissions: false,
			onPermissionRequest: async () => {
				calls += 1;
				return "allow";
			},
		});
		const outcome = await run.handle.outcome;
		assert.equal(outcome.status, "OK");
		assert.equal(calls, 1);
		const answer = (sentRequests(run._logPath) as Array<{ _permissionAnswer?: string }>).find(
			(r) => r._permissionAnswer !== undefined,
		);
		assert.equal(answer?._permissionAnswer, "allow");
	});

	test("esc (undefined) fail-closes to reject", async () => {
		const run = await tracked("permission", {
			prompt: "make the file",
			skipPermissions: false,
			onPermissionRequest: async () => undefined,
		});
		const outcome = await run.handle.outcome;
		assert.equal(outcome.status, "OK");
		const answer = (sentRequests(run._logPath) as Array<{ _permissionAnswer?: string }>).find(
			(r) => r._permissionAnswer !== undefined,
		);
		assert.equal(answer?._permissionAnswer, "deny");
	});

	test("a throwing handler fail-closes to reject", async () => {
		const run = await tracked("permission", {
			prompt: "make the file",
			skipPermissions: false,
			onPermissionRequest: async () => {
				throw new Error("dialog exploded");
			},
		});
		const outcome = await run.handle.outcome;
		assert.equal(outcome.status, "OK");
		const answer = (sentRequests(run._logPath) as Array<{ _permissionAnswer?: string }>).find(
			(r) => r._permissionAnswer !== undefined,
		);
		assert.equal(answer?._permissionAnswer, "deny");
	});

	test("an unanswered dialog times out deny", async () => {
		// Never-resolving handler: no dangling timer after the test ends.
		const run = await tracked("permission", {
			prompt: "make the file",
			skipPermissions: false,
			permissionParkMs: 100,
			onPermissionRequest: () => new Promise(() => {}),
		});
		const outcome = await run.handle.outcome;
		assert.equal(outcome.status, "OK");
		const answer = (sentRequests(run._logPath) as Array<{ _permissionAnswer?: string }>).find(
			(r) => r._permissionAnswer !== undefined,
		);
		assert.equal(answer?._permissionAnswer, "deny");
	});

	test("allow_always is remembered for identical later requests", async () => {
		let calls = 0;
		const run = await tracked("permission-twice", {
			prompt: "make the file",
			skipPermissions: false,
			onPermissionRequest: async () => {
				calls += 1;
				return "always";
			},
		});
		const outcome = await run.handle.outcome;
		assert.equal(outcome.status, "OK");
		// The dialog runs once; the identical second request rides memory.
		assert.equal(calls, 1);
		const answers = (sentRequests(run._logPath) as Array<{ _permissionAnswer?: string }>)
			.filter((r) => r._permissionAnswer !== undefined)
			.map((r) => r._permissionAnswer);
		assert.deepEqual(answers, ["always", "always"]);
	});

	test("allow_always is not reused when the same title carries other input", async () => {
		let calls = 0;
		const run = await tracked("permission-changed", {
			prompt: "make the file",
			skipPermissions: false,
			onPermissionRequest: async () => (++calls === 1 ? "always" : "deny"),
		});
		await run.handle.outcome;
		assert.equal(calls, 2);
		const answers = (sentRequests(run._logPath) as Array<{ _permissionAnswer?: string }>)
			.filter((r) => r._permissionAnswer !== undefined)
			.map((r) => r._permissionAnswer);
		assert.deepEqual(answers, ["always", "deny"]);
	});

	test("skipPermissions stays synchronous: the handler is never called", async () => {
		let calls = 0;
		const run = await tracked("permission", {
			prompt: "make the file",
			skipPermissions: true,
			onPermissionRequest: async () => {
				calls += 1;
				return "deny";
			},
		});
		const outcome = await run.handle.outcome;
		assert.equal(outcome.status, "OK");
		assert.equal(calls, 0);
		const answer = (sentRequests(run._logPath) as Array<{ _permissionAnswer?: string }>).find(
			(r) => r._permissionAnswer !== undefined,
		);
		assert.equal(answer?._permissionAnswer, "allow");
	});

	test("a slow dialog pauses the turn budget instead of eating it", async () => {
		// 600ms overall budget, 900ms dialog: without the park the budget kill
		// wins; with it the turn survives the dialog.
		const run = await tracked("permission", {
			prompt: "make the file",
			skipPermissions: false,
			timeoutMin: 0.01,
			onPermissionRequest: () => sleep(900).then(() => "allow"),
		});
		const outcome = await run.handle.outcome;
		assert.equal(outcome.status, "OK");
		const answer = (sentRequests(run._logPath) as Array<{ _permissionAnswer?: string }>).find(
			(r) => r._permissionAnswer !== undefined,
		);
		assert.equal(answer?._permissionAnswer, "allow");
	}, 20_000);

	test("the server dying mid-park fails the turn instead of hanging", async () => {
		const run = await tracked("permission-then-die", {
			prompt: "make the file",
			skipPermissions: false,
			onPermissionRequest: () => new Promise(() => {}),
		});
		const outcome = await run.handle.outcome;
		assert.equal(outcome.status, "ERROR");
		assert.match(outcome.error ?? "", /code 0.*process gone/);
	});

	test("a late dialog answer after a timeout writes nothing", async () => {
		// Call 1 loses the 100ms park race and answers 300ms later (late).
		// The server waits 400ms after answer 1 before sending the identical
		// request 2: with first-wins, the late answer is forgotten (handler
		// runs again, deny); without it, request 2 would ride poisoned memory.
		let calls = 0;
		const run = await tracked("permission-late", {
			prompt: "make the file",
			skipPermissions: false,
			permissionParkMs: 100,
			onPermissionRequest: async () => {
				calls += 1;
				if (calls === 1) await sleep(300);
				return calls === 1 ? "allow" : "deny";
			},
		});
		const outcome = await run.handle.outcome;
		assert.equal(outcome.status, "OK");
		assert.equal(calls, 2);
		const answers = (sentRequests(run._logPath) as Array<{ _permissionAnswer?: string }>)
			.filter((r) => r._permissionAnswer !== undefined)
			.map((r) => r._permissionAnswer);
		assert.deepEqual(answers, ["deny", "deny"]);
	}, 10_000);
});

describe("acp/driver Gate D abort", () => {
	test("native cancellation sends a notification and reports aborted", async () => {
		const controller = new AbortController();
		// Abort only after a real prompt response, not a scheduler-dependent sleep.
		const started = runDriver("cancel-native", {
			prompt: "count", signal: controller.signal,
			onActivity: (activity) => { if (activity.type === "text") controller.abort(); },
		});
		const run = await started;
		const outcome = await run.handle.outcome;
		assert.equal(outcome.aborted, true);
		assert.equal(run.driver.state, "ready");
		const requests = sentRequests(run._logPath);
		const cancel = requests.find((r) => r.method === "session/cancel");
		assert.ok(cancel, "driver sends session/cancel");
		assert.equal("id" in cancel, false, "cancel is a notification, not a request");
		await run.cleanup();
	});

	test("abort teardown exit logs connection-exited as expected", async () => {
		// Regression pin: the Gate D kill used to emit a bare connection-exited
		// whose stderr tail the extension sink console.error'd into the pi UI
		// (raw google3 stack dump on every Esc). The driver must mark teardown
		// exits expected so the sink keeps them out of the transcript.
		const exits: Array<Record<string, unknown> | undefined> = [];
		const dir = tmpDir();
		const driver = new AcpDriver({
			bin: process.execPath,
			binArgs: [FAKE_SERVER],
			extraEnv: {
				ACP_FAKE_SCENARIO: "park",
				ACP_FAKE_CANCEL_IGNORED: "1",
				ACP_FAKE_LOG: path.join(dir, "log.jsonl"),
			},
			log: (msg, data) => {
				if (msg === "connection-exited") exits.push(data as Record<string, unknown>);
			},
		});
		cleanups.push(async () => {
			await driver.close("shutdown");
			await fs.promises.rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
		});
		const controller = new AbortController();
		const handle = await driver.run({
			cwd: dir,
			model: "gemini-3.8-flash",
			effort: "low",
			mode: "accept-edits",
			skipPermissions: true,
			prompt: "park me",
			signal: controller.signal,
		});
		await new Promise((r) => setTimeout(r, 400));
		const pid = driver.snapshot().pid!;
		controller.abort();
		const outcome = await handle.outcome;
		assert.equal(outcome.aborted, true);
		assert.throws(() => process.kill(pid, 0), "abort outcome must await process exit");
		assert.ok(exits.length > 0, "connection-exited logged");
		assert.ok(
			exits.every((e) => e?.expected === true),
			"every teardown exit must carry expected: true",
		);
	}, 20_000);
});

describe("acp/driver transport failures", () => {
	test("stdout frame overflow awaits child exit before outcome and close resolve", async () => {
		const dir = tmpDir();
		const driver = new AcpDriver({
			bin: process.execPath,
			binArgs: [FAKE_SERVER],
			extraEnv: { ACP_FAKE_SCENARIO: "frame-overflow" },
			log: () => {},
		});
		let pid: number | undefined;
		try {
			const handle = await driver.run({
				cwd: dir,
				model: "gemini-3.8-flash",
				mode: "accept-edits",
				skipPermissions: true,
				prompt: "flood stdout",
			});
			await vi.waitFor(() => assert.ok(driver.snapshot().pid));
   pid = driver.snapshot().pid;
			assert.ok(pid, "save the child PID before the connection is cleared");
			assert.doesNotThrow(() => process.kill(pid!, 0), "fixture starts alive");
			const outcome = await handle.outcome;
			assert.equal(outcome.status, "ERROR");
			let aliveAfterOutcome = false;
			try { process.kill(pid, 0); aliveAfterOutcome = true; } catch { /* exited */ }
			await driver.close("shutdown");
			let aliveAfterClose = false;
			try { process.kill(pid, 0); aliveAfterClose = true; } catch { /* exited */ }
			assert.deepEqual(
				{ aliveAfterOutcome, aliveAfterClose },
				{ aliveAfterOutcome: false, aliveAfterClose: false },
				"neither turn completion nor awaited close may leave the ACP child alive",
			);
		} finally {
			await driver.close("shutdown");
			// Even a red run must not orphan this test's known child.
			if (pid) { try { process.kill(pid); } catch { /* already gone */ } }
			await fs.promises.rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
		}
	}, 30_000);
});

describe("acp/driver timers", () => {
	test("overall deadline fires and fails the turn on a silent server", async () => {
		const run = await tracked("slow", { prompt: "hang", timeoutMin: 0.03 });
		const outcome = await run.handle.outcome;
		assert.equal(outcome.status, "ERROR");
		assert.match(outcome.error ?? "", /deadline/);
		assert.equal(run.driver.state, "dead");
	});

	test("timeoutMin/inactivityMin 0 disable both caps on a silent server", async () => {
		// config turnTimeoutMin/inactivityTimeoutMin: 0 = no caps. A missing
		// guard arms setTimeout(fn, 0), which settles the turn as ERROR inside
		// this window; the skipped arm leaves it running until the abort.
		const dir = tmpDir();
		const driver = new AcpDriver({
			bin: process.execPath,
			binArgs: [FAKE_SERVER],
			extraEnv: { ACP_FAKE_SCENARIO: "slow", ACP_FAKE_LOG: path.join(dir, "log.jsonl") },
			log: () => {},
		});
		cleanups.push(async () => {
			await driver.close("shutdown");
			await fs.promises.rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
		});
		const controller = new AbortController();
		const handle = await driver.run({
			cwd: dir,
			model: "gemini-3.8-flash",
			effort: "low",
			mode: "accept-edits",
			skipPermissions: true,
			prompt: "hang",
			timeoutMin: 0,
			inactivityMin: 0,
			signal: controller.signal,
		});
		const raced = await Promise.race([
			handle.outcome.then((o) => o.status),
			new Promise<"running">((r) => setTimeout(() => r("running"), 400)),
		]);
		assert.equal(raced, "running");
		controller.abort();
		const outcome = await handle.outcome;
		assert.equal(outcome.aborted, true);
	});

	test("stale connection's late exit never fails the replacement turn", async () => {
		// Live race, hit during the parity run: RC01's signal handler intercepts
		// SIGTERM and the killed server outlives its replacement by seconds.
		// The old connection's exit used to clobber #conn and fail the recovery
		// turn with the old stderr. Deterministic version: the fake lingers
		// 1.5s on SIGTERM while turn 2 runs in a fresh process.
		const dir = tmpDir();
		const driver = new AcpDriver({
			bin: process.execPath,
			binArgs: [FAKE_SERVER],
			extraEnv: {
				ACP_FAKE_SCENARIO: "park",
				ACP_FAKE_CANCEL_IGNORED: "1",
				ACP_FAKE_SLOW_DEATH_MS: "1500",
				ACP_FAKE_LOG: path.join(dir, "log.jsonl"),
			},
			log: () => {},
		});
		cleanups.push(async () => {
			await driver.close("shutdown");
			await fs.promises.rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
		});
		// Turn 1: parks open, abort tears the connection down (prompt RPC
		// rejection settles it aborted immediately, the process lingers).
		const controller = new AbortController();
		const h1 = await driver.run({
			cwd: dir,
			model: "gemini-3.8-flash",
			effort: "low",
			mode: "accept-edits",
			skipPermissions: true,
			prompt: "park me",
			signal: controller.signal,
		});
		await new Promise((r) => setTimeout(r, 400));
		controller.abort();
		const o1 = await h1.outcome;
		assert.equal(o1.aborted, true);
		// Turn 2 spawns while the old process is still dying. Its late exit
		// must be ignored; turn 2 runs to completion.
		const h2 = await driver.run({
			cwd: dir,
			model: "gemini-3.8-flash",
			effort: "low",
			mode: "accept-edits",
			skipPermissions: true,
			prompt: "say hi",
		});
		const o2 = await h2.outcome;
		assert.equal(o2.status, "OK");
		assert.match(o2.response, /P2/);
		// Two spawns across the flow = one server reconnect (Gate D kill +
		// replacement). The doctor surfaces this count.
		const acpSnap = driver.snapshot().acp;
		assert.ok(acpSnap, "acp snapshot block present");
		assert.equal(acpSnap.reconnects, 1);
	}, 20_000);

	test("images ride as typed content blocks ahead of the text", async () => {
		const run = await runDriver("happy", {
			prompt: "What is it?",
			images: [{ data: "aGVsbG8=", mimeType: "image/png" }],
		});
		const outcome = await run.handle.outcome;
		assert.equal(outcome.status, "OK");
		const promptReq = sentRequests(run._logPath).find((r) => r.method === "session/prompt");
		assert.ok(promptReq, "session/prompt in the request log");
		const blocks = (promptReq as { params: { prompt: Array<{ type: string; text?: string; mimeType?: string }> } })
			.params.prompt;
		assert.equal(blocks[0].type, "image");
		assert.equal(blocks[0].mimeType, "image/png");
		assert.equal(blocks[blocks.length - 1].type, "text");
		await run.cleanup();
	});

	test("contextBlock rides as an embeddedContext resource block before the text", async () => {
		const run = await runDriver("happy", {
			prompt: "What is the digest?",
			contextBlock: {
				uri: "urn:pi-bridge:context-digest",
				title: "pi-side context digest",
				text: "[assistant turn from claude]\nclaude says hi",
			},
		});
		const outcome = await run.handle.outcome;
		assert.equal(outcome.status, "OK");
		const promptReq = sentRequests(run._logPath).find((r) => r.method === "session/prompt") as {
			params: { prompt: Array<Record<string, unknown>> };
		};
		assert.ok(promptReq, "session/prompt in the request log");
		// Resource block sits between any images and the text question.
		const kinds = promptReq.params.prompt.map((b) => b.type);
		assert.deepEqual(kinds, ["resource", "text"]);
		const resource = promptReq.params.prompt[0] as {
			resource: { uri: string; mimeType: string; text: string };
		};
		assert.equal(resource.resource.uri, "urn:pi-bridge:context-digest");
		assert.equal(resource.resource.mimeType, "text/markdown");
		assert.ok(resource.resource.text.includes("claude says hi"));
		await run.cleanup();
	});

	test("run-6 shapes: diff from the pending tool_call lands on tool_done", async () => {
		// Supersede quirk: the completed update arrives under a different id
		// with no diff; the diff captured at tool_start must still ride.
		const run = await tracked("tool-diff", { prompt: "make the file" });
		const outcome = await run.handle.outcome;
		assert.equal(outcome.status, "OK");
		const done = run.activities.find((a) => a.type === "tool_done");
		assert.ok(done && done.type === "tool_done");
		assert.equal(done.name, "create_file");
		assert.deepEqual(done.diff, { path: "/w/probe.txt", newText: "hello\n" });
	});

	test("park pauses the overall deadline; kickIdle resumes it (remaining budget)", async () => {
		// Park scenario: P1 streams at ~100 ms, P2 at 2500 ms. Budget 1.2 s is
		// armed right after session setup. Park on the FIRST CHUNK (post-arm -
		// the round-7 bug: parks that arrive before arming took the setup-park
		// branch and hid the missing deadline), wait 500 ms, then unpark. The
		// deadline must resume with its REMAINING budget and fire around
		// ~1.8-1.9 s elapsed. A no-op pause lets the timer keep running and
		// fire at ~1.3 s.
		const dir = tmpDir();
		const driver = new AcpDriver({
			bin: process.execPath,
			binArgs: [FAKE_SERVER],
			extraEnv: { ACP_FAKE_SCENARIO: "park", ACP_FAKE_LOG: path.join(dir, "log.jsonl") },
			log: () => {},
		});
		cleanups.push(async () => {
			await driver.close("shutdown");
			await fs.promises.rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
		});
		const started = Date.now();
		const handle = await driver.run({
			cwd: dir,
			model: "gemini-3.8-flash",
			effort: "low",
			mode: "accept-edits",
			skipPermissions: true,
			prompt: "park me",
			timeoutMin: 0.02,
		});
		// First chunk proves the overall timer is armed; park now (post-arm).
		await handle.next();
		handle.pushExternal({ type: "bridge_call", callId: "c1", name: "ask_user_question", args: {} });
		await new Promise((r) => setTimeout(r, 500));
		driver.kickIdle();
		const outcome = await handle.outcome;
		const elapsed = Date.now() - started;
		assert.equal(outcome.status, "ERROR");
		assert.match(outcome.error ?? "", /deadline/);
		// Broken pause: fires ~1.3 s elapsed. Fixed: ~1.8-1.9 s (parked time
		// did not consume budget).
		assert.ok(elapsed >= 1600, `deadline fired at ${elapsed} ms - pause is a no-op`);
	});
});

describe("acp/driver auth", () => {
	test("two drivers keep auth-error ownership and teardown isolated", async () => {
		const dir = tmpDir();
		const counts = [0, 0];
		const drivers = counts.map((_, i) => new AcpDriver({
			bin: process.execPath, binArgs: [FAKE_SERVER],
			extraEnv: { ACP_FAKE_SCENARIO: i === 0 ? "auth-required" : "happy" },
			onAuthInvalidated: () => { counts[i]++; },
		}));
		const request = { cwd: dir, model: "gemini-3.8-flash", mode: "accept-edits", skipPermissions: true, prompt: "hi" };
		try {
			assert.equal((await (await drivers[1].run(request)).outcome).status, "OK");
			await assert.rejects(drivers[0].run(request), /authentication required/);
			assert.deepEqual(counts, [1, 0]);
			await drivers[0].close("recycle");
			assert.deepEqual(counts, [1, 0]);
			assert.equal((await (await drivers[1].run(request)).outcome).status, "OK");
		} finally {
			await Promise.all(drivers.map((driver) => driver.close("shutdown")));
			fs.rmSync(dir, { recursive: true, force: true });
		}
	});

	test("auth-required rejects the unpublished run with AcpAuthError guidance", async () => {
		const dir = tmpDir();
		const driver = new AcpDriver({ bin: process.execPath, binArgs: [FAKE_SERVER],
			extraEnv: { ACP_FAKE_SCENARIO: "auth-required" } });
		try {
			await assert.rejects(driver.run({ cwd: dir, model: "gemini-3.8-flash", mode: "accept-edits",
				skipPermissions: true, prompt: "hi" }), /agy in your terminal/);
			assert.equal(driver.activeHandle, null);
		} finally {
			await driver.close("shutdown");
			fs.rmSync(dir, { recursive: true, force: true });
		}
	});
});

describe("acp/driver shutdown latch", () => {
	// pi fires session_shutdown on /new, /resume and /fork (docs/extensions.md
	// session lifecycle) - not only on process exit. The extension closes both
	// process-lifetime drivers there; a permanent latch would brick every
	// later turn ("ACP driver is shut down.") until pi restarts. Regression:
	// /compact after a model switch failed exactly this way (2026-09-07).
	test("a turn after close('shutdown') respawns instead of rejecting forever", async () => {
		const first = await tracked("happy", { prompt: "hi" });
		const firstOutcome = await first.handle.outcome;
		assert.equal(firstOutcome.status, "OK");

		await first.driver.close("shutdown");

		const second = await tracked("happy", { prompt: "hi again" });
		const outcome = await second.handle.outcome;
		assert.equal(outcome.status, "OK");
		assert.equal(outcome.error, undefined);
	});

	test("close('recycle') mid-turn settles the turn with a clean error", async () => {
		let recycled = false;
		let pid: number | undefined;
		const run = await tracked("slow", {
			prompt: "hang",
			timeoutMin: 10,
			onHandle: async (_handle, driver) => {
				// Mid-turn (silent server, turn running): recycle exactly once.
				if (!recycled) {
					recycled = true;
					await vi.waitFor(() => assert.ok(driver.snapshot().pid));
   pid = driver.snapshot().pid;
					void driver.close("recycle", "session switch");
				}
			},
		});
		const outcome = await run.handle.outcome;
		assert.equal(outcome.status, "ERROR");
		assert.match(outcome.error ?? "", /recycled mid-turn \(session switch\)/);
		assert.ok(pid, "connection was spawned before close");
		assert.throws(() => process.kill(pid!, 0), "recycle outcome must await process exit");
		// Respawn-after-close is pinned by the shutdown-latch test above: the
		// same #ensureConnection path brings the connection back on the next turn.
	});
});

describe("acp/driver usage synthesis (Gate B stopgap)", () => {
	test("default (estimate): OK turns carry synthetic usage + a usage activity", async () => {
		const run = await tracked("think", { prompt: "one two three" });
		const outcome = await run.handle.outcome;
		assert.equal(outcome.status, "OK");
		// Input "one two three" = 3; thoughts TH1+TH2 = 2; "HE LLO" = 2 words.
		assert.deepEqual(outcome.usage, {
			input_tokens: 3,
			output_tokens: 4,
			thinking_tokens: 2,
			total_tokens: 7,
		});
		// The usage activity must reach the provider BEFORE the stream closes.
		const usageIdx = run.activities.findIndex((a) => a.type === "usage");
		assert.ok(usageIdx >= 0, "usage activity missing");
		assert.equal(run.activities[run.activities.length - 1]?.type, "usage");
	});

	test("direct mode counts deltas instead of text", async () => {
		// think scenario: 3 deltas (2 thought + 1 multi-word text). Estimate
		// would report 4 output tokens (2+2); direct reports 1 per delta.
		const run = await tracked("think", { prompt: "one two three", usageEstimate: "direct" });
		const outcome = await run.handle.outcome;
		assert.deepEqual(outcome.usage, {
			input_tokens: 3,
			output_tokens: 3,
			thinking_tokens: 2,
			total_tokens: 6,
		});
	});

	test("off mode keeps zero-usage semantics", async () => {
		const run = await tracked("happy", { prompt: "hi", usageEstimate: "off" });
		const outcome = await run.handle.outcome;
		assert.equal(outcome.status, "OK");
		assert.equal(outcome.usage, undefined);
		assert.equal(run.activities.some((a) => a.type === "usage"), false);
	});

	test("a context-window usage frame never masquerades as exact turn usage", async () => {
		const run = await tracked("usage-frame", { prompt: "hi" });
		const outcome = await run.handle.outcome;
		assert.equal(outcome.status, "OK");
		// The frame carries { totalTokens: 99 }; none of it may leak into the
		// outcome. The turn still ends with OUR synthesized estimate because no
		// exact usage exists (peer-review latch fix, 2026-09-23).
		assert.ok(outcome.usage);
		assert.notEqual(outcome.usage?.total_tokens, 99);
		assert.equal(run.activities.some((a) => a.type === "usage"), true, "live estimates remain visible");
	});

	test("context-window frames do not kill estimates on later turns", async () => {
		let driverRef: AcpDriver | undefined;
		const first = await tracked("usage-frame", {
			prompt: "hi",
			onHandle: async (_handle, driver) => {
				driverRef = driver;
			},
		});
		assert.equal((await first.handle.outcome).status, "OK");
		assert.ok(driverRef);
		assert.equal(first.activities.some((a) => a.type === "usage"), true, "turn 1 estimates visible");

		// Turn 2 rides the SAME connection: a broad context-frame latch must not
		// have silenced the per-turn estimates (peer review 2026-09-23).
		const activities: DriverActivity[] = [];
		const handle = await driverRef.run({
			cwd: path.dirname(first._logPath),
			model: "gemini-3.8-flash",
			effort: "low",
			mode: "accept-edits",
			skipPermissions: true,
			conversationId: null,
			prompt: "again",
		});
		const collecting = (async () => {
			for (;;) {
				const activity = await handle.next();
				if (activity === null) return;
				activities.push(activity);
			}
		})();
		const outcome = await handle.outcome;
		await collecting;
		assert.equal(outcome.status, "OK");
		// Final synthesized estimate, NOT the frame's totalTokens: 99.
		assert.ok(outcome.usage);
		assert.notEqual(outcome.usage?.total_tokens, 99);
		assert.equal(activities.some((a) => a.type === "usage"), true, "estimates survive on later turns");
	});

	test("error turns may stream partial estimated usage but have no final usage", async () => {
		const run = await tracked("slow", { prompt: "hang", timeoutMin: 0.05 });
		const outcome = await run.handle.outcome;
		assert.equal(outcome.status, "ERROR");
		assert.equal(outcome.usage, undefined);
		assert.equal(run.activities.some((a) => a.type === "usage"), true);
	});
});

describe("acp/driver exact-usage context total (issue #12)", () => {
	test("single-inference aggregate passes through (n=1 is exact)", async () => {
		const run = await tracked("usage-single", { prompt: "hi" });
		const outcome = await run.handle.outcome;
		assert.equal(outcome.status, "OK");
		assert.deepEqual(outcome.usage, {
			input_tokens: 1000,
			output_tokens: 50,
			cache_read_tokens: 800,
			total_tokens: 1850,
		});
		const usage = run.activities.filter((a) => a.type === "usage").at(-1);
		assert.ok(usage && usage.type === "usage");
		assert.equal(usage.usage.total_tokens, 1850);
	});

	test("multi-step aggregate is de-quadratized by the tool round-trip count", async () => {
		// Σin 1000 + Σout 50 + ceil(ΣcacheRead 800 / (1 tool call + 1) = 2 = 400).
		// The raw 1850 would double the true occupancy; pi reads totalTokens as
		// context length (issue #12: 107% gauge at 10% real).
		const run = await tracked("usage-total", { prompt: "hi" });
		const outcome = await run.handle.outcome;
		assert.equal(outcome.status, "OK");
		assert.deepEqual(outcome.usage, {
			input_tokens: 1000,
			output_tokens: 50,
			cache_read_tokens: 800,
			total_tokens: 1450,
		});
		const usage = run.activities.filter((a) => a.type === "usage").at(-1);
		assert.ok(usage && usage.type === "usage");
		assert.equal(usage.usage.total_tokens, 1450);
	});

	test("usage_update occupancy overrides the aggregate when the server sends it", async () => {
		const run = await tracked("usage-occupancy", { prompt: "hi" });
		const outcome = await run.handle.outcome;
		assert.equal(outcome.status, "OK");
		// Billing keeps the aggregate; the gauge keeps the observed occupancy.
		assert.deepEqual(outcome.usage, {
			input_tokens: 1000,
			output_tokens: 50,
			cache_read_tokens: 800,
			total_tokens: 42000,
		});
		// Live occupancy reached pi mid-turn, and every usage activity after
		// the occupancy frame keeps it (estimates must not clobber the gauge).
		const firstLive = run.activities.findIndex((a) => a.type === "usage" && a.usage.total_tokens === 42000);
		assert.ok(firstLive >= 0, "mid-turn occupancy activity missing");
		for (const a of run.activities.slice(firstLive)) {
			if (a.type === "usage") assert.equal(a.usage.total_tokens, 42000);
		}
	});

	test("parallel tool calls are one inference batch, not one step each", async () => {
		// Two tool_call frames inside ONE inference: divisor must stay 2
		// (1450), not 3 (1317). An inflated divisor under-reads the warm-prefix
		// cache floor and can hide real occupancy from pi's compaction.
		const run = await tracked("usage-parallel", { prompt: "hi" });
		const outcome = await run.handle.outcome;
		assert.equal(outcome.status, "OK");
		assert.equal(outcome.usage?.total_tokens, 1450);
	});

	test("interleaved completions cannot split one inference batch", async () => {
		// u1 completes before u2 starts: still one batch, divisor 2.
		const run = await tracked("usage-parallel-split", { prompt: "hi" });
		const outcome = await run.handle.outcome;
		assert.equal(outcome.status, "OK");
		assert.equal(outcome.usage?.total_tokens, 1450);
	});

	test("occupancy survives Gate B synthesis when PromptResponse.usage is absent", async () => {
		const run = await tracked("usage-occ-only", { prompt: "hi" });
		const outcome = await run.handle.outcome;
		assert.equal(outcome.status, "OK");
		assert.ok(outcome.usage, "synthesis still fills the status fields");
		assert.equal(outcome.usage?.total_tokens, 42000);
		// The estimate's in/out survive for the status line; the occupancy
		// stamp covers the total only.
		assert.ok((outcome.usage?.input_tokens ?? 0) > 0);
		assert.ok((outcome.usage?.output_tokens ?? 0) > 0);
		const firstLive = run.activities.findIndex((a) => a.type === "usage" && a.usage.total_tokens === 42000);
		assert.ok(firstLive >= 0, "mid-turn occupancy activity missing");
		for (const a of run.activities.slice(firstLive)) {
			if (a.type === "usage") assert.equal(a.usage.total_tokens, 42000);
		}
	});

	test("occupancy does not leak across turns on a reused connection", async () => {
		let driverRef: AcpDriver | undefined;
		const first = await tracked("usage-occ-once", {
			prompt: "hi",
			onHandle: (_handle, driver) => {
				driverRef = driver;
			},
		});
		assert.equal((await first.handle.outcome).usage?.total_tokens, 42000);
		assert.ok(driverRef);
		const activities: DriverActivity[] = [];
		const handle = await driverRef.run({
			cwd: path.dirname(first._logPath),
			model: "gemini-3.8-flash",
			effort: "low",
			mode: "accept-edits",
			skipPermissions: true,
			conversationId: null,
			prompt: "again",
		});
		const collecting = (async () => {
			for (;;) {
				const activity = await handle.next();
				if (activity === null) return;
				activities.push(activity);
			}
		})();
		const outcome = await handle.outcome;
		await collecting;
		assert.equal(outcome.status, "OK");
		// Turn 2 carries no occupancy: the derived path (n=1 raw aggregate),
		// never turn 1's stale 42000.
		assert.equal(outcome.usage?.total_tokens, 1850);
	});
});

test("duplicate tool frames do not inflate batches; model output opens the next batch and counts reset per turn", async () => {
 const first = await tracked("usage-batches-reset");
 assert.equal((await first.handle.outcome).usage?.total_tokens, 1317);
 const second = await first.driver.run({ cwd: path.dirname(first._logPath), model: "gemini-3.8-flash", effort: "low", mode: "accept-edits", skipPermissions: true, prompt: "again" });
 assert.equal((await second.outcome).usage?.total_tokens, 1850);
});

test("fixed-family models keep their qualified slug without thought_level", async () => {
 const run = await tracked("happy", { model: "gemini-4-argon", effort: null });
 assert.equal((await run.handle.outcome).status, "OK");
 const configs = sentRequests(run._logPath).filter((r) => r.method === "session/set_config_option");
 assert.equal((configs.find((r) => (r.params as any).configId === "model")?.params as any).value, "gemini-4-argon");
 assert.equal(configs.some((r) => (r.params as any).configId === "thought_level"), false);
});

test("native abort settles a parked permission as cancelled without teardown", async () => {
 const controller = new AbortController();
 const run = await tracked("permission-cancel", { skipPermissions: false, signal: controller.signal,
  onPermissionRequest: () => { queueMicrotask(() => controller.abort()); return new Promise(() => {}); },
 });
 assert.equal((await run.handle.outcome).aborted, true);
 assert.equal(run.driver.snapshot().acp?.kills, 0);
 assert.equal((sentRequests(run._logPath).find((r) => r._permissionOutcome !== undefined) as any)?._permissionOutcome, "cancelled");
});

describe("acp/driver silent native tool failure (AC-3)", () => {
	const diag = (run: DriverRun) => run.handle.outcome;

	test.each([
		["unknown stop reason ('stop')", "tfail-native"],
		["clean end_turn", "tfail-native-endturn"],
	])("native failure + no model text settles with a visible diagnostic: %s", async (_label, scenario) => {
		const run = await tracked(scenario);
		const outcome = await diag(run);
		assert.equal(outcome.status, "OK");
		assert.equal(outcome.response, "[bridge] The turn ended without model output. A native tool failed earlier in this turn: run_command. See the agy conversation transcript (.system_generated/logs/transcript_full.jsonl) for details.");
		// The diagnostic is what the provider surfaces as fallback text: it is the outcome response.
		assert.equal(textOf(run.activities), "", "no streamed model text");
	});

	test.each([
		["attested ACP read_file start record", "tfail-readfile", "read_file"],
		["explicit identity on the failed update when the start record is missing", "tfail-named", "read_file"],
		["explicit failed-update identity beats a generic start name (read)", "tfail-genericstart", "read_file"],
	])("native failure inventory: %s", async (_label, scenario, tool) => {
		const run = await tracked(scenario);
		const outcome = await diag(run);
		assert.equal(outcome.response, "[bridge] The turn ended without model output. A native tool failed earlier in this turn: " + tool + ". See the agy conversation transcript (.system_generated/logs/transcript_full.jsonl) for details.");
	});

	test("explicit failed-update identity never overrides MCP exclusions or unknown names", async () => {
		for (const scenario of ["tfail-namedmcp", "tfail-namedunknown"]) {
			const run = await tracked(scenario);
			assert.doesNotMatch((await diag(run)).response, /native tool failed/, scenario);
		}
	});

	test("an unknown stop reason is logged; a known one is not", async () => {
		const logs: Array<[string, unknown]> = [];
		const driver = new AcpDriver({ bin: process.execPath, binArgs: [FAKE_SERVER], extraEnv: { ACP_FAKE_SCENARIO: "tfail-native" }, log: (m, d) => { logs.push([m, d]); } });
		cleanups.push(() => driver.close("shutdown"));
		const handle = await driver.run({ cwd: process.cwd(), model: "gemini-3.8-flash", mode: "accept-edits", skipPermissions: true, prompt: "hi" });
		for (;;) if ((await handle.next()) === null) break;
		await handle.outcome;
		assert.deepEqual(logs.filter(([m]) => m === "acp-unknown-stop-reason").map(([, d]) => d), [{ stopReason: "stop" }]);
		const clean = new AcpDriver({ bin: process.execPath, binArgs: [FAKE_SERVER], extraEnv: { ACP_FAKE_SCENARIO: "tfail-native-endturn" }, log: (m, d) => { logs.push([`clean:${m}`, d]); } });
		cleanups.push(() => clean.close("shutdown"));
		const h2 = await clean.run({ cwd: process.cwd(), model: "gemini-3.8-flash", mode: "accept-edits", skipPermissions: true, prompt: "hi" });
		for (;;) if ((await h2.next()) === null) break;
		await h2.outcome;
		assert.equal(logs.some(([m]) => m === "clean:acp-unknown-stop-reason"), false);
	});

	test("later model text keeps the turn unchanged (no diagnostic)", async () => {
		const run = await tracked("tfail-native-text");
		const outcome = await diag(run);
		assert.equal(outcome.response, "Recovered and here is the summary.");
		assert.equal(outcome.status, "OK");
	});

	test.each([
		["MCP failure with server metadata", "tfail-mcp"],
		["partial MCP metadata (tool without server) colliding with a native name", "tfail-partialmcp"],
		["partial MCP metadata on the failed update itself", "tfail-partialfail"],
		["partial MCP metadata with max_tokens", "tfail-partialmcp-maxtokens"],
		["metadata-less foreign MCP failure (unknown name, no marker)", "tfail-foreign"],
		["failure of unknown provenance (no start record)", "tfail-unknown"],
		["native failure but refusal (ERROR status)", "tfail-native-refusal"],
	])("no diagnostic: %s", async (_label, scenario) => {
		const run = await tracked(scenario);
		const outcome = await diag(run);
		assert.doesNotMatch(outcome.response, /native tool failed/);
		assert.equal(outcome.response, "");
	});

	test("native failure + no model text on max_tokens still surfaces the diagnostic (error preserved)", async () => {
		const run = await tracked("tfail-native-maxtokens");
		const outcome = await diag(run);
		assert.equal(outcome.status, "OK");
		assert.equal(outcome.response, "[bridge] The turn ended without model output. A native tool failed earlier in this turn: run_command. See the agy conversation transcript (.system_generated/logs/transcript_full.jsonl) for details.");
		assert.match(outcome.error ?? "", /token cap/);
	});

	test("max_tokens with model text or a non-native failure gets no diagnostic", async () => {
		assert.equal((await diag(await tracked("tfail-native-text-maxtokens"))).response, "Recovered and here is the summary.");
		assert.equal((await diag(await tracked("tfail-mcp-maxtokens"))).response, "");
	});

	test("an aborted turn never gets a diagnostic", async () => {
		const controller = new AbortController();
		const run = await tracked("tfail-native-hang", {
			signal: controller.signal,
			onActivity: (a) => { if (a.type === "tool_error") controller.abort(); },
		});
		const outcome = await diag(run);
		assert.equal(outcome.aborted, true);
		assert.doesNotMatch(outcome.response, /native tool failed/);
	});

	test("native failure diagnostic omits even non-secret agy detail", async () => {
		const outcome = await diag(await tracked("tfail-secret"));
		assert.equal(outcome.response, "[bridge] The turn ended without model output. A native tool failed earlier in this turn: run_command. See the agy conversation transcript (.system_generated/logs/transcript_full.jsonl) for details.");
	});
});

describe("acp/driver prompt-boundary delivery recheck", () => {
	test("rechecks gate delivery after session setup, immediately before the prompt write", async () => {
		let calls = 0;
		const run = await tracked("happy", { verifyDelivery: () => { calls += 1; } });
		assert.equal((await run.handle.outcome).status, "OK");
		assert.equal(calls, 2, "read-back before setup plus a recheck at the prompt boundary");
	});

	test("refuses visibly and writes no prompt when the owned groups are lost during setup", async () => {
		let calls = 0;
		const dir = tmpDir();
		const logPath = path.join(dir, "fake-log.jsonl");
		const driver = new AcpDriver({
			bin: process.execPath,
			binArgs: [FAKE_SERVER],
			extraEnv: { ACP_FAKE_SCENARIO: "happy", ACP_FAKE_LOG: logPath },
			verifyDelivery: () => {
				calls += 1;
				if (calls === 2) throw new Error("gate group lost between read-back and prompt");
			},
			log: () => {},
		});
		cleanups.push(async () => {
			await driver.close("shutdown");
			fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
		});
		await assert.rejects(
			driver.run({ cwd: dir, model: "gemini-3.8-flash", mode: "accept-edits", skipPermissions: true, conversationId: null, prompt: "hi", timeoutMin: 0.5 }),
			/gate group lost between read-back and prompt/,
		);
		assert.equal(calls, 2);
		assert.ok(!sentRequests(logPath).some((r) => r.method === "session/prompt"), "no prompt reached the server");
	});
});
