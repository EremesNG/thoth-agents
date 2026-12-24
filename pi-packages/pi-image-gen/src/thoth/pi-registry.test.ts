import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type {
  ExtensionAPI,
  ExtensionContext,
} from '@earendil-works/pi-coding-agent';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { resolveModel } from '../config.js';
import extension from '../extension.js';
import { generateImage } from '../generate.js';
import type { ImageGenSettings, ImageModelRegistry } from '../types.js';

const PNG =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const settings: ImageGenSettings = { defaultModel: 'studio/vendor/art' };

let cwd: string;
beforeEach(() => {
  cwd = mkdtempSync(join(tmpdir(), 'pi-image-registry-'));
  vi.stubEnv('HOME', cwd);
  vi.stubEnv('USERPROFILE', cwd);
  vi.stubEnv('PI_CODING_AGENT_DIR', join(cwd, 'agent'));
  vi.stubEnv('OPENROUTER_API_KEY', '');
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  rmSync(cwd, { recursive: true, force: true });
});

function registryOf(
  models: Array<{ provider: string; id: string; input?: string[] }>,
  reply: object = {
    stopReason: 'stop',
    output: [
      { type: 'text', text: 'done' },
      { type: 'image', data: PNG, mimeType: 'image/png' },
    ],
  },
) {
  const generateImages = vi.fn(async (..._args: unknown[]) => reply);
  const registry = {
    getAvailable: () => [],
    getApiKeyAndHeaders: async () => ({ ok: false }),
    findOfType: (type: string, provider: string, id: string) =>
      type === 'image'
        ? models
            .map((model) => ({ input: ['text', 'image'], ...model }))
            .find((model) => model.provider === provider && model.id === id)
        : undefined,
    generateImages,
  };
  return {
    generateImages,
    registry: registry as unknown as ImageModelRegistry,
  };
}
const studio = { provider: 'studio', id: 'vendor/art' };
const router = { provider: 'openrouter', id: 'vendor/art' };

test('a Pi image model serves provider/model-id and the plugin saves its output', async () => {
  const { registry, generateImages } = registryOf([studio]);
  writeFileSync(join(cwd, 'ref.png'), Buffer.from(PNG, 'base64'));
  const fetchImpl = vi.fn();
  for (const chosen of [
    settings,
    { default: { provider: 'studio', model: 'vendor/art' } },
  ] as ImageGenSettings[]) {
    const result = await generateImage(
      { prompt: 'a cat', image: ['ref.png'], size: '2K', aspectRatio: '16:9' },
      { cwd, settings: chosen, modelRegistry: registry, fetchImpl },
    );
    expect(result.provider).toBe('studio (Pi)');
    expect(readFileSync(result.images[0]?.path ?? '').toString('base64')).toBe(
      PNG,
    );
  }
  expect(fetchImpl).not.toHaveBeenCalled();
  expect(generateImages).toHaveBeenCalledTimes(2);
  expect(generateImages.mock.calls[0]).toEqual([
    expect.objectContaining(studio),
    {
      input: [
        { type: 'text', text: 'a cat' },
        { type: 'image', mimeType: 'image/png', data: PNG },
      ],
    },
    { signal: expect.any(AbortSignal), size: '2K', aspectRatio: '16:9' },
  ]);
});

test('explicit plugin configuration wins over the Pi registry', () => {
  const { registry } = registryOf([studio, router]);
  const api = (model: string, value: ImageGenSettings) => {
    const resolved = resolveModel(model, value, registry);
    return 'error' in resolved ? resolved.error : resolved.provider.api;
  };
  expect(api('studio/vendor/art', {})).toBe('pi');
  const custom = { api: 'openai', baseUrl: 'https://studio.example' } as const;
  expect(
    api('studio/vendor/art', { customProviders: { studio: custom } }),
  ).toBe('openai');
  expect(
    api('studio/vendor/art', {
      customProviders: {
        other: { ...custom, models: ['studio/vendor/art'] },
      },
    }),
  ).toBe('openai');
  // A catch-all provider accepts anything, so it is no claim on this model.
  expect(api('studio/vendor/art', { customProviders: { other: custom } })).toBe(
    'pi',
  );
  expect(
    api('studio/vendor/art', { customProviders: { studio: {} as never } }),
  ).not.toBe('pi');

  expect(api('openrouter/vendor/art', {})).toBe('pi');
  expect(
    api('openrouter/vendor/art', {
      providers: { openrouter: { apiKey: 'k' } },
    }),
  ).toBe('openrouter');
  vi.stubEnv('OPENROUTER_API_KEY', 'k');
  expect(api('openrouter/vendor/art', {})).toBe('openrouter');
  expect(api('openrouter/vendor/other', {})).toBe('openrouter');
});

test('hosts without the image API and unknown models resolve as before', () => {
  const { registry } = registryOf([studio]);
  const legacy = {
    getAvailable: () => [],
    findOfType: () => studio,
  } as unknown as ImageModelRegistry;
  for (const host of [undefined, legacy]) {
    expect(resolveModel('studio/vendor/art', {}, host)).toEqual(
      resolveModel('studio/vendor/art', {}),
    );
  }
  for (const model of [
    'studio/other',
    'nano-banana',
    'openrouter/vendor/art',
  ]) {
    expect(resolveModel(model, {}, registry)).toEqual(resolveModel(model, {}));
  }
});

test('a failed Pi request reports a safe error and tries no other provider', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  const secret = 'https://cdn.example/x?token=private';
  const fetchImpl = vi.fn();
  for (const [reply, message] of [
    [
      { stopReason: 'error', errorMessage: `401 from ${secret}`, output: [] },
      /studio.*401/,
    ],
    [
      { stopReason: 'stop', output: [{ type: 'text', text: secret }] },
      /no image/i,
    ],
  ] as const) {
    const { registry, generateImages } = registryOf([studio], reply);
    const error = await generateImage(
      { prompt: 'a cat' },
      {
        cwd,
        settings: {
          ...settings,
          providers: { openai: { apiKey: 'k' } },
          fallback: [{ provider: 'openai-api', model: 'gpt-image-2' }],
        },
        modelRegistry: registry,
        fetchImpl,
      },
    ).catch((thrown: Error) => thrown);
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toMatch(message);
    expect((error as Error).message).not.toContain('private');
    expect(generateImages).toHaveBeenCalledTimes(1);
  }
  expect(fetchImpl).not.toHaveBeenCalled();
});

test('unsupported controls are rejected before a Pi request', async () => {
  const { registry, generateImages } = registryOf([
    { ...studio, input: ['text'] },
  ]);
  writeFileSync(join(cwd, 'ref.png'), Buffer.from(PNG, 'base64'));
  for (const extra of [
    { n: 2 },
    { quality: 'high' },
    { imageSize: '2K' },
    { image: ['ref.png'] },
  ]) {
    await expect(
      generateImage(
        { prompt: 'a cat', ...extra },
        { cwd, settings, modelRegistry: registry },
      ),
    ).rejects.toThrow();
  }
  expect(generateImages).not.toHaveBeenCalled();
});

test('the tool advertises the controls of the Pi image model', async () => {
  const schemaFor = async (input: string[]) => {
    const tools = new Map<string, { parameters: { properties: object } }>();
    let start:
      | ((event: unknown, ctx: ExtensionContext) => Promise<void>)
      | undefined;
    extension({
      registerTool: (tool: never) =>
        tools.set((tool as { name: string }).name, tool),
      registerCommand: vi.fn(),
      on: (name: string, handler: never) => {
        if (name === 'session_start') start = handler;
      },
      getActiveTools: () => [],
      setActiveTools: vi.fn(),
    } as unknown as ExtensionAPI);
    mkdirSync(join(cwd, 'agent'), { recursive: true });
    writeFileSync(
      join(cwd, 'agent', 'settings.json'),
      JSON.stringify({ 'pi-image-gen': settings }),
    );
    await start?.({}, {
      cwd,
      hasUI: false,
      isProjectTrusted: () => false,
      modelRegistry: registryOf([{ ...studio, input }]).registry,
      ui: { notify() {} },
    } as unknown as ExtensionContext);
    return Object.keys(
      tools.get('image_generate')?.parameters.properties ?? {},
    );
  };
  const edit = await schemaFor(['text', 'image']);
  expect(edit).toEqual(
    expect.arrayContaining(['prompt', 'image', 'size', 'aspectRatio']),
  );
  for (const absent of ['n', 'quality', 'imageSize']) {
    expect(edit).not.toContain(absent);
  }
  expect(await schemaFor(['text'])).not.toContain('image');
});
