import { afterEach, expect, test, vi } from 'vitest';
import { listProviderRoutes, resolveModel } from '../config.js';
import { discoverOpenRouterCapabilities } from '../openrouter-discovery.js';
import type { ImageGenSettings } from '../types.js';
import { loadProviderModelRows } from './model-rows.js';

const geminiEndpoint =
  'https://generativelanguage.googleapis.com/v1beta/models';
const openRouterEndpoint = 'https://openrouter.ai/api/v1/images/models';

function geminiPage(ids: string[], nextPageToken?: string) {
  return Response.json({
    models: ids.map((id) => ({ name: `models/${id}` })),
    nextPageToken,
  });
}

function rowsFor(
  routeId: 'gemini-api' | 'openrouter-api',
  settings: ImageGenSettings,
  fetchImpl: typeof fetch,
) {
  const route = listProviderRoutes(settings).find(({ id }) => id === routeId);
  if (!route) throw new Error(`Missing ${routeId}`);
  return loadProviderModelRows(route, settings, fetchImpl);
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

test('Gemini reads every page with the key only in the header and merges eligible IDs once', async () => {
  const pageToken = 'next&origin=https://other.invalid';
  const fetchImpl = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(
      geminiPage(
        [
          'gemini-2.5-flash-image',
          'gemini-nano-banana-3',
          'gemini-nano-banana-4',
          'gemini-chat',
        ],
        pageToken,
      ),
    )
    .mockResolvedValueOnce(
      Response.json({
        models: [
          { name: 'models/gemini-nano-banana-4' },
          {
            name: 'models/gemini-example-image',
            supportedGenerationMethods: ['generateContent'],
          },
          {
            name: 'models/imagen-predict-only',
            supportedGenerationMethods: ['predict'],
          },
          { name: 'models/image\nforged-row' },
        ],
      }),
    );
  const settings = {
    providers: {
      gemini: {
        apiKey: 'gemini-list-key',
        headers: {
          host: 'not-google.invalid',
          'x-custom': 'only-for-generation',
        },
      },
    },
  };
  const { rows, diagnostic } = await rowsFor('gemini-api', settings, fetchImpl);
  expect(diagnostic).toBeUndefined();
  expect(rows.filter(({ source }) => source === 'discovered')).toEqual([
    {
      id: 'gemini-nano-banana-4',
      selectionId: 'gemini/gemini-nano-banana-4',
      source: 'discovered',
    },
    {
      id: 'gemini-example-image',
      selectionId: 'gemini/gemini-example-image',
      source: 'discovered',
    },
  ]);
  expect(rows.filter(({ id }) => id === 'gemini-nano-banana-3')).toEqual([
    {
      id: 'gemini-nano-banana-3',
      selectionId: 'gemini-nano-banana-3',
      source: 'catalog',
    },
  ]);
  expect(fetchImpl).toHaveBeenCalledTimes(2);
  const [first, second] = fetchImpl.mock.calls.map(([input, init]) => {
    const url = new URL(String(input));
    expect(url.origin + url.pathname).toBe(geminiEndpoint);
    expect(init).toMatchObject({ method: 'GET', redirect: 'error' });
    expect(Object.fromEntries(new Headers(init?.headers))).toEqual({
      'x-goog-api-key': 'gemini-list-key',
    });
    return url;
  });
  expect(first?.search).toBe('');
  expect(second?.searchParams.get('pageToken')).toBe(pageToken);
  expect(second?.searchParams.has('origin')).toBe(false);
});

test('OpenRouter lists images from the canonical endpoint and reuses the response for legacy capability discovery', async () => {
  const settings = {
    providers: { openrouter: { apiKey: 'openrouter-list-key' } },
  };
  const fetchImpl = vi.fn<typeof fetch>().mockResolvedValueOnce(
    Response.json({
      data: [
        {
          id: 'vendor/new-image:free',
          supported_parameters: ['output_format'],
        },
        { id: 'vendor/new-image:free' },
        { id: 'vendor/\u001b[2J' },
      ],
    }),
  );
  expect(await rowsFor('openrouter-api', settings, fetchImpl)).toEqual({
    rows: [
      {
        id: 'vendor/new-image:free',
        selectionId: 'openrouter/vendor/new-image:free',
        source: 'discovered',
      },
    ],
  });
  const resolved = resolveModel('vendor/new-image:free', {
    ...settings,
    defaultProvider: 'openrouter-api',
  });
  if ('error' in resolved) throw new Error(resolved.error);
  expect(
    await discoverOpenRouterCapabilities(resolved, true, fetchImpl),
  ).toMatchObject({ outputFormats: ['png', 'jpeg', 'webp'] });
  expect(fetchImpl).toHaveBeenCalledExactlyOnceWith(openRouterEndpoint, {
    method: 'GET',
    headers: { authorization: 'Bearer openrouter-list-key' },
    redirect: 'error',
    signal: expect.any(AbortSignal),
  });
});

test('successful results are cached until TTL expiry and isolated by credentials', async () => {
  vi.useFakeTimers();
  const fetchImpl = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(geminiPage(['example-first-image']))
    .mockResolvedValueOnce(geminiPage(['example-second-image']))
    .mockResolvedValueOnce(geminiPage(['example-other-image']));
  const load = (apiKey = 'gemini-cache-key') =>
    rowsFor('gemini-api', { providers: { gemini: { apiKey } } }, fetchImpl);
  const first = await load();
  vi.advanceTimersByTime(599_999);
  expect(await load()).toEqual(first);
  expect(fetchImpl).toHaveBeenCalledTimes(1);
  vi.advanceTimersByTime(1);
  expect((await load()).rows.at(-1)?.id).toBe('example-second-image');
  expect((await load('gemini-cache-other-key')).rows.at(-1)?.id).toBe(
    'example-other-image',
  );
  expect(fetchImpl).toHaveBeenCalledTimes(3);
});

test('the discovery deadline falls back to the catalog even if a fetch ignores abort', async () => {
  vi.useFakeTimers();
  const fetchImpl = vi
    .fn<typeof fetch>()
    .mockImplementation(() => new Promise(() => {}));
  const pending = rowsFor(
    'gemini-api',
    { providers: { gemini: { apiKey: 'gemini-timeout-key' } } },
    fetchImpl,
  );
  await vi.advanceTimersByTimeAsync(5_000);
  const result = await pending;
  expect(result.diagnostic).toMatch(/timed out.*catalog/i);
  expect(result.rows).toContainEqual({
    id: 'gemini-nano-banana-3',
    selectionId: 'gemini-nano-banana-3',
    source: 'catalog',
  });
  expect(fetchImpl.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
});

test('pagination errors discard partial results and redact the failure from diagnostics', async () => {
  const fetchImpl = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(geminiPage(['partial-image'], 'next'))
    .mockRejectedValueOnce(new Error('DO NOT LEAK the API key or peer URLs'));
  const settings = { providers: { gemini: { apiKey: 'gemini-error-key' } } };
  const result = await rowsFor('gemini-api', settings, fetchImpl);
  expect(result.rows.every(({ source }) => source === 'catalog')).toBe(true);
  expect(result.diagnostic).toMatch(/failed.*catalog/i);
  expect(result.diagnostic).not.toContain('DO NOT LEAK');
  fetchImpl.mockResolvedValueOnce(geminiPage(['recovered-image']));
  expect(
    (await rowsFor('gemini-api', settings, fetchImpl)).rows.at(-1)?.id,
  ).toBe('recovered-image');
});

test('missing credentials and disabled discovery fall back without requests', async () => {
  vi.stubEnv('GEMINI_API_KEY', '');
  const fetchImpl = vi.fn<typeof fetch>();
  const missing = await rowsFor('gemini-api', {}, fetchImpl);
  expect(missing.rows.some(({ id }) => id === 'gemini-nano-banana-3')).toBe(
    true,
  );
  expect(missing.diagnostic).toMatch(/no api key.*catalog/i);
  const disabled = await rowsFor(
    'gemini-api',
    { modelDiscovery: false, providers: { gemini: { apiKey: 'unused' } } },
    fetchImpl,
  );
  expect(disabled.rows).toEqual(missing.rows);
  expect(disabled.diagnostic).toMatch(/disabled.*catalog/i);
  expect(fetchImpl).not.toHaveBeenCalled();
});

test.each([
  ['gemini-api', 'gemini', 'https://generativelanguage.googleapis.com/v1'],
  ['gemini-api', 'gemini', 'http://generativelanguage.googleapis.com/v1beta'],
  [
    'gemini-api',
    'gemini',
    'https://generativelanguage.googleapis.com.other.invalid/v1beta',
  ],
  ['openrouter-api', 'openrouter', 'https://openrouter.ai:444/api/v1'],
  [
    'openrouter-api',
    'openrouter',
    'https://openrouter.ai@other.invalid/api/v1',
  ],
] as const)('skips discovery on overridden base URL (%s, %s, %s)', async (routeId, provider, baseUrl) => {
  const fetchImpl = vi.fn<typeof fetch>();
  const settings = {
    providers: { [provider]: { baseUrl, apiKey: 'never-forward-this-key' } },
  };
  expect((await rowsFor(routeId, settings, fetchImpl)).diagnostic).toMatch(
    /base url.*catalog/i,
  );
  if (provider === 'openrouter') {
    const resolved = resolveModel('vendor/whatever', {
      ...settings,
      defaultProvider: routeId,
    });
    if ('error' in resolved) throw new Error(resolved.error);
    expect(
      await discoverOpenRouterCapabilities(resolved, true, fetchImpl),
    ).toBeUndefined();
  }
  expect(fetchImpl).not.toHaveBeenCalled();
});

test.each([
  { routeId: 'gemini-api', provider: 'gemini', endpoint: geminiEndpoint },
  {
    routeId: 'openrouter-api',
    provider: 'openrouter',
    endpoint: openRouterEndpoint,
  },
] as const)('$provider rejects redirects without forwarding a key', async ({
  routeId,
  provider,
  endpoint,
}) => {
  const fetchImpl = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(Response.redirect('https://other.invalid', 307));
  const result = await rowsFor(
    routeId,
    {
      providers: { [provider]: { apiKey: 'never-forward-this-redirect-key' } },
    },
    fetchImpl,
  );
  expect(result.diagnostic).toMatch(/redirect.*catalog/i);
  expect(fetchImpl).toHaveBeenCalledExactlyOnceWith(
    endpoint,
    expect.objectContaining({ redirect: 'error' }),
  );
});
