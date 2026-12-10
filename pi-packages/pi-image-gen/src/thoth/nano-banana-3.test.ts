import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { Value } from 'typebox/value';
import { expect, onTestFinished, test, vi } from 'vitest';
import { validateGenerateParams } from '../capabilities.js';
import { listProviderRoutes, resolveModel } from '../config.js';
import {
  buildImageToolParameters,
  resolveImageToolCapabilities,
} from '../extension.js';
import { generateImage } from '../generate.js';

const modelId = 'gemini-nano-banana-3';

test('Nano Banana 3 is available offline through Gemini by bare or qualified id', () => {
  expect(
    listProviderRoutes({}).find(({ id }) => id === 'gemini-api')?.modelIds,
  ).toContain(modelId);
  for (const model of [modelId, `gemini/${modelId}`]) {
    expect(resolveModel(model, {})).toMatchObject({
      provider: { id: 'gemini' },
      remoteId: modelId,
    });
    expect(
      resolveModel(model, { defaultProvider: 'gemini-api' }),
    ).toMatchObject({
      provider: { id: 'gemini' },
      remoteId: modelId,
    });
  }
});

test('Nano Banana 3 exposes 8K and native background modes', () => {
  const capabilities = resolveImageToolCapabilities({
    defaultProvider: 'gemini-api',
    defaultModel: modelId,
  });
  const schema = buildImageToolParameters(capabilities);
  const { model } = capabilities;
  expect(Value.Check(schema, { prompt: 'Example', imageSize: '8K' })).toBe(
    true,
  );
  expect(Value.Check(schema, { prompt: 'Example', imageSize: '16K' })).toBe(
    false,
  );
  expect(schema.properties).toHaveProperty('background');
  for (const background of ['auto', 'transparent', 'opaque']) {
    expect(Value.Check(schema, { prompt: 'Example', background })).toBe(true);
  }
  expect(model?.imageSizes).toEqual(['1K', '2K', '4K', '8K']);
  if (!model) throw new Error('Expected Nano Banana 3 capabilities');
  expect(() =>
    validateGenerateParams(
      { prompt: 'Example', imageSize: '8K' },
      model,
      modelId,
    ),
  ).not.toThrow();
});

function generationOptions(
  cwd: string,
  fetchImpl: typeof fetch,
  model = modelId,
) {
  return {
    cwd,
    fetchImpl,
    settings: {
      defaultProvider: 'gemini-api',
      defaultModel: model,
      providers: { gemini: { apiKey: 'test-key' } },
    },
  };
}

async function transparentPng() {
  return sharp({
    create: {
      width: 1,
      height: 1,
      channels: 4,
      background: { r: 0, g: 0, b: 0, alpha: 0 },
    },
  })
    .png()
    .toBuffer();
}

function geminiImageResponse(png: Buffer) {
  return Response.json({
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
  });
}

test('transparent generation sends the Gemini background enum and saves the original RGBA PNG', async ({
  onTestFinished,
}) => {
  const cwd = mkdtempSync(join(tmpdir(), 'nano-banana-3-'));
  onTestFinished(() => rmSync(cwd, { recursive: true, force: true }));
  const png = await transparentPng();
  const fetchImpl = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(geminiImageResponse(png));
  const result = await generateImage(
    { prompt: 'Example', background: 'transparent', imageSize: '1K' },
    generationOptions(cwd, fetchImpl),
  );
  const [url, init] = fetchImpl.mock.calls[0] ?? [];
  expect(String(url)).toMatch(/\/gemini-nano-banana-3:generateContent$/);
  expect(JSON.parse(String(init?.body))).toMatchObject({
    generationConfig: {
      imageConfig: { background: 'TRANSPARENT', imageSize: '1K' },
    },
  });
  expect(result.images).toHaveLength(1);
  const [image] = result.images;
  if (!image) throw new Error('Expected a generated image');
  expect(image.mimeType).toBe('image/png');
  expect(readFileSync(image.path)).toEqual(png);
});

test.each([
  ['opaque', { background: 'OPAQUE' }],
  ['auto', undefined],
  [undefined, undefined],
] as const)('Gemini uses the expected wire config for background %s', async (background, imageConfig) => {
  const cwd = mkdtempSync(join(tmpdir(), 'nano-banana-3-'));
  onTestFinished(() => rmSync(cwd, { recursive: true, force: true }));
  const fetchImpl = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(geminiImageResponse(await transparentPng()));
  await generateImage(
    { prompt: 'Example', ...(background ? { background } : {}) },
    generationOptions(cwd, fetchImpl),
  );
  const init = fetchImpl.mock.calls[0]?.[1];
  expect(JSON.parse(String(init?.body)).generationConfig.imageConfig).toEqual(
    imageConfig,
  );
});

test.each([
  'gemini-nano-banana-2.1',
  'gemini/gemini-future-image',
])('%s rejects a transparent background without calling Gemini', async (model) => {
  const fetchImpl = vi.fn<typeof fetch>();
  const options = generationOptions(tmpdir(), fetchImpl, model);
  const schema = buildImageToolParameters(
    resolveImageToolCapabilities(options.settings),
  );
  expect(schema.properties).not.toHaveProperty('background');
  await expect(
    generateImage({ prompt: 'Example', background: 'transparent' }, options),
  ).rejects.toThrow('does not support background');
  expect(fetchImpl).not.toHaveBeenCalled();
});

test('Nano Banana 3 rejects an explicit JPEG override for transparent output', async () => {
  const fetchImpl = vi.fn<typeof fetch>();
  await expect(
    generateImage(
      { prompt: 'Example', background: 'transparent', outputFormat: 'jpeg' },
      generationOptions(tmpdir(), fetchImpl),
    ),
  ).rejects.toThrow('does not support outputFormat');
  expect(fetchImpl).not.toHaveBeenCalled();
});
