import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type {
  ExtensionAPI,
  ExtensionContext,
} from '@earendil-works/pi-coding-agent';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import {
  listProviderRoutes,
  loadImageGenSettings,
  resolveModel,
} from '../config.js';
import extension from '../extension.js';
import { createImageMcpServer } from '../mcp-server.js';
import { getAdapter } from '../providers/index.js';

let root: string;
let cwd: string;
let agentDir: string;
let globalDir: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'pi-image-gen-'));
  cwd = join(root, 'project');
  agentDir = join(root, 'agent');
  globalDir = join(root, '.pi', 'agent');
  vi.stubEnv('PI_CODING_AGENT_DIR', agentDir);
  vi.stubEnv('HOME', root);
  vi.stubEnv('USERPROFILE', root);
});

afterEach(() => {
  vi.unstubAllEnvs();
  rmSync(root, { recursive: true, force: true });
});

function writeSettings(dir: string, value: unknown) {
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    join(dir, 'settings.json'),
    JSON.stringify({ 'pi-image-gen': value }),
  );
}

test('Pi exposes generation and activates sprites only when enabled on reload', async () => {
  let active = ['read'];
  const tools = new Set<string>();
  const commands = new Map<
    string,
    Parameters<ExtensionAPI['registerCommand']>[1]
  >();
  const events = new Map<
    string,
    (event: unknown, ctx: ExtensionContext) => Promise<void>
  >();
  const ctx = {
    cwd,
    isProjectTrusted: () => false,
    ui: { notify() {} },
  } as unknown as ExtensionContext;
  extension({
    registerTool: (tool: { name: string }) => tools.add(tool.name),
    registerCommand: commands.set.bind(commands),
    on: events.set.bind(events),
    getActiveTools: () => active,
    setActiveTools: (next: string[]) => {
      active = next;
    },
  } as unknown as ExtensionAPI);
  await events.get('session_start')?.({}, ctx);
  expect([...tools]).toEqual(['image_generate', 'sprite_generate']);
  expect([...commands.keys()]).toEqual(['image-gen']);
  expect(active).toEqual(['read', 'image_generate']);
  const command = commands.get('image-gen');
  if (!command) throw new Error('Expected /image-gen registration');
  const completions = await command.getArgumentCompletions?.('');
  expect([
    ...new Set(completions?.map(({ value }) => value.split(' ')[0])),
  ]).toEqual([
    'list',
    'doctor',
    'setup',
    'reload',
    'generate',
    'migrate',
    'set',
    'use',
  ]);
  writeSettings(agentDir, { spriteGeneration: { enabled: true } });
  await command.handler('reload', ctx as Parameters<typeof command.handler>[1]);
  expect(active).toEqual(['read', 'image_generate', 'sprite_generate']);
  writeSettings(agentDir, {
    enabled: false,
    spriteGeneration: { enabled: true },
  });
  await command.handler('reload', ctx as Parameters<typeof command.handler>[1]);
  expect(active).toEqual(['read']);
});

test.each([
  [{}, ['image_generate']],
  [
    { spriteGeneration: { enabled: true } },
    ['image_generate', 'sprite_generate'],
  ],
  [{ enabled: false, spriteGeneration: { enabled: true } }, []],
] as const)('MCP tools/list observes the generation settings %j', async (settings, names) => {
  const server = createImageMcpServer({ settings });
  const client = new Client({ name: 'generation-test', version: '1.0.0' });
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  try {
    await server.connect(serverSide);
    await client.connect(clientSide);
    expect((await client.listTools()).tools.map(({ name }) => name)).toEqual(
      names,
    );
  } finally {
    await client.close();
    await server.close();
  }
});

test('all upstream provider routes resolve through retained adapters', () => {
  const expected = {
    'openai-api': 'openai',
    'azure-openai-api': 'openai',
    'codex-subscription': 'codex',
    'gemini-api': 'gemini',
    'dashscope-api': 'dashscope',
    'openrouter-api': 'openrouter',
    'ark-api': 'ark',
    'meta-subscription': 'meta',
    'meta-api': 'meta',
    'mai-api': 'mai',
    'bfl-api': 'bfl',
    'adobe-firefly-api': 'adobe-firefly',
    'stability-api': 'stability',
    'comfy-api': 'stability',
    'ideogram-api': 'ideogram',
    'minimax-api': 'minimax',
    'kling-api': 'kling',
    'krea-api': 'krea',
    'together-api': 'together',
    'cloudflare-api': 'cloudflare',
    'recraft-api': 'recraft',
  };
  const routes = listProviderRoutes({});
  expect(routes.map(({ id }) => id).sort()).toEqual(
    Object.keys(expected).sort(),
  );
  for (const route of routes) {
    const resolved = resolveModel(
      route.modelIds[0] ?? `${route.id}/deployment`,
      { defaultProvider: route.id },
    );
    expect(resolved, route.id).toMatchObject({
      provider: {
        id: route.providerId,
        api: expected[route.id as keyof typeof expected],
      },
    });
    if ('provider' in resolved)
      expect(getAdapter(resolved.provider.api)).toBeDefined();
  }
  expect(
    resolveModel('alias', {
      defaultProvider: 'gateway',
      customProviders: {
        gateway: {
          api: 'gemini',
          baseUrl: 'https://custom.invalid',
          models: [{ id: 'custom-image', alias: 'alias' }],
        },
      },
    }),
  ).toMatchObject({
    remoteId: 'custom-image',
    provider: {
      id: 'gateway',
      api: 'gemini',
      baseUrl: 'https://custom.invalid',
    },
  });
});

test('only explicitly trusted projects can override provider endpoint and credentials, and never interpolate env', () => {
  vi.stubEnv('IMAGE_TEST_TOKEN', 'user-only');
  writeSettings(globalDir, {
    outputDir: 'global-output',
    default: { provider: 'gemini-api', model: 'gemini-2.5-flash-image' },
  });
  writeSettings(agentDir, {
    providers: {
      gemini: {
        baseUrl: 'https://agent.invalid',
        apiKey: `\${IMAGE_TEST_TOKEN}`,
      },
    },
  });
  writeSettings(join(cwd, '.pi'), {
    providers: {
      gemini: {
        baseUrl: 'https://project.invalid',
        apiKey: '$IMAGE_TEST_TOKEN',
      },
    },
  });
  const untrusted = loadImageGenSettings(cwd);
  expect(untrusted).toMatchObject({
    outputDir: 'global-output',
    defaultProvider: 'gemini-api',
    defaultModel: 'gemini-2.5-flash-image',
  });
  expect(resolveModel('gemini-2.5-flash-image', untrusted)).toMatchObject({
    provider: { baseUrl: 'https://agent.invalid', apiKey: 'user-only' },
  });
  expect(
    resolveModel('gemini-2.5-flash-image', loadImageGenSettings(cwd, true)),
  ).toMatchObject({
    provider: {
      baseUrl: 'https://project.invalid',
      apiKey: '$IMAGE_TEST_TOKEN',
    },
  });
});

test('malformed trusted project settings fail closed even if global sprites are enabled', () => {
  writeSettings(agentDir, { spriteGeneration: { enabled: true } });
  writeSettings(join(cwd, '.pi'), null);
  expect(loadImageGenSettings(cwd)).toMatchObject({
    spriteGeneration: { enabled: true },
  });
  expect(loadImageGenSettings(cwd, true)).toMatchObject({
    enabled: false,
    spriteGeneration: { enabled: false },
  });
});
