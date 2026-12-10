import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type {
  ExtensionAPI,
  ExtensionContext,
} from '@earendil-works/pi-coding-agent';
import sharp from 'sharp';
import { expect, test, vi } from 'vitest';
import extension from '../extension.js';

function host(cwd: string, selectModel: string, selectRoute = 'gemini-api') {
  type Command = Parameters<ExtensionAPI['registerCommand']>[1];
  type Tool = Parameters<ExtensionAPI['registerTool']>[0];
  const commands = new Map<string, Command>();
  const tools = new Map<string, Tool>();
  const events = new Map<
    string,
    (event: unknown, ctx: ExtensionContext) => Promise<void>
  >();
  const select = vi.fn(
    async (_label: string, choices: string[]) =>
      choices.find((choice) => choice.startsWith(`${selectRoute} —`)) ??
      choices.find((choice) => choice === selectModel),
  );
  const notify = vi.fn();
  const ctx = {
    cwd,
    hasUI: true,
    isProjectTrusted: () => true,
    modelRegistry: { getAvailable: () => [] },
    ui: { select, notify },
  } as unknown as ExtensionContext;
  extension({
    registerTool: (tool: Tool) => tools.set(tool.name, tool),
    registerCommand: commands.set.bind(commands),
    on: events.set.bind(events),
    getActiveTools: () => [],
    setActiveTools: vi.fn(),
  } as unknown as ExtensionAPI);
  return {
    tools,
    ctx,
    select,
    notify,
    start: async () => events.get('session_start')?.({}, ctx),
    run: async (args: string) =>
      commands
        .get('image-gen')
        ?.handler(args, ctx as Parameters<Command['handler']>[1]),
  };
}

function isolateSettings(cwd: string) {
  vi.stubEnv('HOME', cwd);
  vi.stubEnv('USERPROFILE', cwd);
  vi.stubEnv('PI_CODING_AGENT_DIR', join(cwd, 'agent'));
  vi.stubEnv('GEMINI_API_KEY', '');
  vi.stubEnv('OPENROUTER_API_KEY', '');
}

test('setup saves a live Gemini model, reload resolves it without discovery, and image_generate uses the Gemini adapter', async () => {
  const cwd = mkdtempSync(join(tmpdir(), 'image-gen-discovery-'));
  const projectSettings = join(cwd, '.pi', 'settings.json');
  const remoteId = 'gemini-future-image';
  const choice = `${remoteId} (discovered)`;
  isolateSettings(cwd);
  vi.stubEnv('GEMINI_API_KEY', 'e2e-gemini-key');
  try {
    const png = await sharp({
      create: { width: 1, height: 1, channels: 4, background: '#abcdef' },
    })
      .png()
      .toBuffer();
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        Response.json({
          models: [
            {
              name: `models/${remoteId}`,
              supportedGenerationMethods: ['generateContent'],
            },
            { name: 'models/gemini-nano-banana-3' },
          ],
        }),
      )
      .mockResolvedValueOnce(
        Response.json({
          candidates: [
            {
              content: {
                parts: [
                  {
                    inlineData: {
                      mimeType: 'image/png',
                      data: png.toString('base64'),
                    },
                  },
                ],
              },
            },
          ],
        }),
      );
    vi.stubGlobal('fetch', fetchImpl);
    const pi = host(cwd, choice);
    await pi.start();
    await pi.run('list');
    expect(pi.notify).toHaveBeenCalledWith(
      expect.stringContaining(`- ${choice}`),
      'info',
    );
    expect(pi.notify).toHaveBeenCalledWith(
      expect.stringMatching(/OpenRouter.*no API key/i),
      'info',
    );
    await pi.run('setup');
    expect(pi.select.mock.calls[1]?.[1]).toEqual(
      expect.arrayContaining([choice, 'gemini-nano-banana-3']),
    );
    const saved = JSON.parse(readFileSync(projectSettings, 'utf8'));
    expect(saved['pi-image-gen'].default).toEqual({
      provider: 'gemini-api',
      model: `gemini/${remoteId}`,
    });
    writeFileSync(
      projectSettings,
      JSON.stringify({
        'pi-image-gen': { ...saved['pi-image-gen'], modelDiscovery: false },
      }),
    );
    await pi.run('reload');
    const tool = pi.tools.get('image_generate');
    if (!tool) throw new Error('Missing image_generate');
    const result = await tool.execute(
      'tool-1',
      { prompt: 'Draw one pixel.' },
      undefined,
      undefined,
      pi.ctx as Parameters<typeof tool.execute>[4],
    );
    expect(result.details).toMatchObject({
      provider: 'gemini',
      images: [{ mimeType: 'image/png' }],
    });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    const [url, init] = fetchImpl.mock.calls[1] ?? [];
    expect(url).toBe(
      `https://generativelanguage.googleapis.com/v1beta/models/${remoteId}:generateContent`,
    );
    expect(init?.method).toBe('POST');
    expect(new Headers(init?.headers).get('x-goog-api-key')).toBe(
      'e2e-gemini-key',
    );
    expect(JSON.parse(String(init?.body))).toMatchObject({
      generationConfig: { responseModalities: ['IMAGE'] },
    });
  } finally {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    rmSync(cwd, { recursive: true, force: true });
  }
});

test('setup can select the Nano Banana 3 catalog row with no API key or request', async () => {
  const cwd = mkdtempSync(join(tmpdir(), 'image-gen-catalog-'));
  isolateSettings(cwd);
  const fetchImpl = vi.fn<typeof fetch>();
  vi.stubGlobal('fetch', fetchImpl);
  try {
    const pi = host(cwd, 'gemini-nano-banana-3');
    await pi.start();
    await pi.run('setup');
    expect(pi.notify).toHaveBeenCalledWith(
      expect.stringMatching(/Gemini.*no API key.*catalog/i),
      'warning',
    );
    expect(
      JSON.parse(readFileSync(join(cwd, '.pi', 'settings.json'), 'utf8'))[
        'pi-image-gen'
      ].default,
    ).toEqual({ provider: 'gemini-api', model: 'gemini-nano-banana-3' });
    expect(fetchImpl).not.toHaveBeenCalled();
  } finally {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    rmSync(cwd, { recursive: true, force: true });
  }
});

test('setup persists an OpenRouter slug with a route qualifier and generic capabilities', async () => {
  const cwd = mkdtempSync(join(tmpdir(), 'image-gen-openrouter-'));
  isolateSettings(cwd);
  vi.stubEnv('OPENROUTER_API_KEY', 'e2e-openrouter-key');
  const fetchImpl = vi.fn<typeof fetch>().mockResolvedValueOnce(
    Response.json({
      data: [{ id: 'vendor/image', supported_parameters: ['output_format'] }],
    }),
  );
  vi.stubGlobal('fetch', fetchImpl);
  try {
    const pi = host(cwd, 'vendor/image (discovered)', 'openrouter-api');
    await pi.start();
    await pi.run('setup');
    expect(
      JSON.parse(readFileSync(join(cwd, '.pi', 'settings.json'), 'utf8'))[
        'pi-image-gen'
      ].default,
    ).toEqual({ provider: 'openrouter-api', model: 'openrouter/vendor/image' });
    await pi.run('reload');
    const tool = pi.tools.get('image_generate');
    expect(tool).toBeDefined();
    expect(tool?.parameters).not.toHaveProperty('properties.outputFormat');
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  } finally {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    rmSync(cwd, { recursive: true, force: true });
  }
});
