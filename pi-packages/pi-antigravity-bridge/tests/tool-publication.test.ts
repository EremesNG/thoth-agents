import assert from "node:assert/strict";
import { afterEach, expect, test, vi } from "vitest";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { getPublishedToolDefinition, getToolDefinitionRegistryVersion, type ToolDefinitionLike } from "@thoth-agents/pi-core";
import extension from "../extensions/index.js";
import { saveConfig } from "../src/config.js";

vi.mock("../src/models.js", async (original) => ({
	...await original<typeof import("../src/models.js")>(),
	loadModelCatalogRaw: async () => "",
	refreshModelCatalogIfNeeded: async () => {},
}));

const sessions: Array<{ emit: (name: string) => Promise<void> }> = [];
afterEach(async () => {
	for (const s of sessions.splice(0)) await s.emit("session_shutdown");
	vi.unstubAllEnvs();
});

function session(hasUI: boolean, active: string[] = []) {
	const handlers = new Map<string, Array<(...args: any[]) => any>>();
	const tools: ToolDefinitionLike[] = [];
	const ctx = {
		hasUI, mode: "rpc", model: { provider: "other" }, isProjectTrusted: () => false,
		ui: { notify() {}, setStatus() {} },
	};
	const pi = {
		on: (name: string, fn: (...args: any[]) => any) => handlers.set(name, [...handlers.get(name) ?? [], fn]),
		registerTool: (tool: ToolDefinitionLike & { namespace?: { name: string } }) => {
			if (tool.namespace) {
				expect(tool.name.split("__")).toEqual([tool.namespace.name, expect.stringMatching(/^[a-z][a-z0-9_]*$/)]);
			}
			const index = tools.findIndex(entry => entry.name === tool.name);
			if (index < 0) tools.push(tool); else tools[index] = tool;
		},
		registerProvider() {}, registerCommand() {}, registerEntryRenderer() {},
		getAllTools: () => [], getActiveTools: () => active,
		setActiveTools: (names: string[]) => { active = names; },
	} as unknown as ExtensionAPI;
	const s = {
		pi, tools, ctx,
		async emit(name: string, event: any = { reason: "startup" }) {
			for (const fn of handlers.get(name) ?? []) await fn(event, ctx);
		},
	};
	sessions.push(s);
	return s;
}

function configure() {
	vi.stubEnv("AGY_ENGINE", "stream-json");
	vi.stubEnv("AGY_BIN", "/tool-publication/missing-agy");
	vi.stubEnv("AGY_BRIDGE_DISCOVERY", "private");
	vi.stubEnv("AGY_ASK_TOOL", "1");
	vi.stubEnv("AGY_WEB_TOOLS", "1");
	saveConfig({ askTool: true, webTools: true, bridgeTools: "none", approvals: { gateMode: "off", mode: "deny" } });
}

test("UI session_start publishes the exact host definitions, including opt-in delegation and web tools", async () => {
	configure();
	const s = session(true);
	await extension(s.pi);
	assert.deepEqual(s.tools.map(tool => tool.name), ["agy__ask", "agy__web_search", "agy__read_url", "antigravity"]);
	for (const tool of s.tools) assert.equal(getPublishedToolDefinition(tool.name), undefined, "loading alone must not publish");
	await s.emit("session_start");
	for (const tool of s.tools) assert.strictEqual(getPublishedToolDefinition(tool.name), tool);
	for (const name of ["agy__ask", "agy__web_search", "agy__read_url"]) {
		expect(getPublishedToolDefinition(name)).toMatchObject({
			exposure: "direct",
			defaultActive: true,
			namespace: { name: "agy", instructions: expect.stringContaining(name) },
		});
	}
	const version = getToolDefinitionRegistryVersion();
	await s.emit("session_start");
	assert.equal(getToolDefinitionRegistryVersion(), version, "repeated starts must not create another owner");
});

test("session_shutdown withdraws only the instance's tools and allows a later UI start to republish", async () => {
	configure();
	const s = session(true);
	await extension(s.pi);
	await s.emit("session_start");
	await s.emit("session_shutdown");
	for (const tool of s.tools) assert.equal(getPublishedToolDefinition(tool.name), undefined);
	await s.emit("session_start", { reason: "resume" });
	for (const tool of s.tools) assert.strictEqual(getPublishedToolDefinition(tool.name), tool);
	await s.emit("session_shutdown");
	for (const tool of s.tools) assert.equal(getPublishedToolDefinition(tool.name), undefined);
});

test("SDK children never publish, and their shutdown cannot withdraw a UI parent's definitions", async () => {
	configure();
	const parent = session(true);
	await extension(parent.pi);
	await parent.emit("session_start");
	const version = getToolDefinitionRegistryVersion();
	const child = session(false);
	await extension(child.pi);
	await child.emit("session_start");
	assert.equal(getToolDefinitionRegistryVersion(), version);
	for (const tool of parent.tools) assert.strictEqual(getPublishedToolDefinition(tool.name), tool);
	await child.emit("session_shutdown");
	for (const tool of parent.tools) assert.strictEqual(getPublishedToolDefinition(tool.name), tool);
	await parent.emit("session_shutdown");
	await child.emit("session_start");
	for (const tool of child.tools) assert.equal(getPublishedToolDefinition(tool.name), undefined);
});

test.each([true, false])("post-startup shadow tools publish only for UI sessions (hasUI=%s)", async (hasUI) => {
	configure();
	saveConfig({ bridgeTools: "all", approvals: { gateMode: "shadow", mode: "deny" } });
	const s = session(hasUI);
	await extension(s.pi);
	await s.emit("session_start");
	assert.equal(s.tools.some(tool => tool.name === "bash"), false, "bridge startup is lazy for another provider");
	await s.emit("model_select", { model: { provider: "antigravity" } });
	assert.deepEqual(s.tools.slice(-4).map(tool => tool.name), ["bash", "write", "edit", "agy_native_approval"]);
	expect(Object.fromEntries(s.tools.map(tool => [
		tool.name,
		"executionMode" in tool ? tool.executionMode : undefined,
	]))).toStrictEqual({
		agy__ask: "sequential",
		antigravity: "sequential",
		bash: "sequential",
		write: "sequential",
		edit: "sequential",
		agy_native_approval: "sequential",
		agy__web_search: undefined,
		agy__read_url: undefined,
	});
	for (const tool of s.tools) assert.strictEqual(getPublishedToolDefinition(tool.name), hasUI ? tool : undefined);
	await s.emit("session_shutdown");
	for (const tool of s.tools) assert.equal(getPublishedToolDefinition(tool.name), undefined);
});

test("opt-out delegation and web tools are neither registered nor published", async () => {
	configure();
	vi.stubEnv("AGY_ASK_TOOL", "0");
	vi.stubEnv("AGY_WEB_TOOLS", "0");
	const s = session(true);
	await extension(s.pi);
	await s.emit("session_start");
	assert.deepEqual(s.tools.map(tool => tool.name), ["antigravity"]);
	for (const name of ["agy__ask", "agy__web_search", "agy__read_url"]) assert.equal(getPublishedToolDefinition(name), undefined);
});

test("withdrawing a newer UI instance reveals the earlier instance's same-name tools", async () => {
	configure();
	const first = session(true);
	const second = session(true);
	await extension(first.pi);
	await extension(second.pi);
	await first.emit("session_start");
	await second.emit("session_start");
	for (const tool of second.tools) assert.strictEqual(getPublishedToolDefinition(tool.name), tool);
	await second.emit("session_shutdown");
	for (const tool of first.tools) assert.strictEqual(getPublishedToolDefinition(tool.name), tool);
	await first.emit("session_shutdown");
	for (const tool of first.tools) assert.equal(getPublishedToolDefinition(tool.name), undefined);
});

 test.each([
  [undefined, undefined, "direct"],
  ["codemode", undefined, "deferred"],
  ["tool_search", undefined, "deferred"],
  ["codemode", "direct", "direct"],
 ])("occasional tools reconcile with %s active and override %s", async (discovery, override, exposure) => {
  configure();
  vi.stubEnv("THOTH_AGENTS_PI_EXPOSURE", override);
  const names = ["agy__ask", "agy__web_search", "agy__read_url"];
  const s = session(true, [...names, "antigravity", "read", ...(discovery ? [discovery] : [])]);
  await extension(s.pi);
  for (const name of names) expect(s.tools.find(tool => tool.name === name)).toMatchObject({ exposure: "direct", defaultActive: true });
  const display = s.tools.find(tool => tool.name === "antigravity");
  await s.emit("session_start");
  for (const name of names) {
   const tool = s.tools.find(tool => tool.name === name);
   expect(tool).toMatchObject({ exposure, defaultActive: exposure === "direct" });
   expect(s.pi.getActiveTools().includes(name)).toBe(exposure === "direct");
   expect(getPublishedToolDefinition(name)).toBe(tool);
  }
  expect(s.tools.find(tool => tool.name === "antigravity")).toBe(display);
  expect(s.pi.getActiveTools()).toEqual(expect.arrayContaining(["antigravity", "read"]));
 });
