import { Value } from 'typebox/value';
import { expect, test } from 'vitest';
import { validateGenerateParams } from '../capabilities.js';
import { listProviderRoutes, resolveModel } from '../config.js';
import {
  buildImageToolParameters,
  resolveImageToolCapabilities,
} from '../extension.js';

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

test('Nano Banana 3 exposes 8K, but not options the Gemini adapter cannot send', () => {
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
  expect(schema.properties).not.toHaveProperty('background');
  expect(model?.imageSizes).toEqual(['1K', '2K', '4K', '8K']);
  expect(model?.backgroundValues).toBeUndefined();
  if (!model) throw new Error('Expected Nano Banana 3 capabilities');
  expect(() =>
    validateGenerateParams(
      { prompt: 'Example', imageSize: '8K' },
      model,
      modelId,
    ),
  ).not.toThrow();
  expect(() =>
    validateGenerateParams(
      { prompt: 'Example', background: 'transparent' },
      model,
      modelId,
    ),
  ).toThrow(/background/);
});
