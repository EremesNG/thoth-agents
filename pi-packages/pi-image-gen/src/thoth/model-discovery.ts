import { createHash } from 'node:crypto';
import { readResponseBytes } from '../core/response.js';
import type { ResolvedProvider } from '../types.js';

export type DiscoveryProviderId = 'gemini' | 'openrouter';
type RemoteModel = { id: string; metadata?: Record<string, unknown> };
type DiscoveryResult =
  | { models: RemoteModel[] }
  | {
      reason:
        | 'no API key'
        | 'overridden base URL'
        | 'timed out'
        | 'redirect rejected'
        | 'request failed';
    };

type CacheEntry = {
  identity: string;
  expiresAt: number;
  result: Promise<DiscoveryResult>;
};

const DISCOVERY_TIMEOUT_MS = 5_000;
const CACHE_TTL_MS = 10 * 60_000;
const MAX_RESPONSE_BYTES = 4 * 1024 * 1024;
const DISCOVERY_BASE_URLS = {
  gemini: 'https://generativelanguage.googleapis.com/v1beta',
  openrouter: 'https://openrouter.ai/api/v1',
};
// One entry per provider/client, including an in-flight refresh. Never store a raw key.
const cache = new WeakMap<typeof fetch, Map<DiscoveryProviderId, CacheEntry>>();

export async function discoverProviderModels(
  provider: ResolvedProvider,
  fetchImpl: typeof fetch,
): Promise<DiscoveryResult> {
  const { id } = provider;
  // Never derive the request URL from route config. A custom route or any
  // change to the effective default URL opts out, even on the same hostname.
  if (
    !provider.builtIn ||
    (id !== 'gemini' && id !== 'openrouter') ||
    provider.baseUrl !== DISCOVERY_BASE_URLS[id]
  ) {
    return { reason: 'overridden base URL' };
  }
  if (!provider.apiKey) return { reason: 'no API key' };
  const header = id === 'gemini' ? 'x-goog-api-key' : 'authorization';
  // Honor legacy auth header overrides without forwarding unrelated settings
  // (e.g. Host, other credentials, or proxy headers) to the discovery endpoint.
  const credential =
    Object.entries(provider.headers ?? {})
      .filter(([name]) => name.toLowerCase() === header)
      .at(-1)?.[1] ??
    (id === 'gemini' ? provider.apiKey : `Bearer ${provider.apiKey}`);
  const identity = createHash('sha256').update(credential).digest('hex');
  let entries = cache.get(fetchImpl);
  if (!entries) {
    entries = new Map();
    cache.set(fetchImpl, entries);
  }
  const hit = entries.get(id);
  if (hit?.identity === identity && hit.expiresAt > Date.now())
    return hit.result;

  const entry: CacheEntry = {
    identity,
    expiresAt: Infinity,
    result: requestModels(id, { [header]: credential }, fetchImpl),
  };
  entries.set(id, entry);
  const result = await entry.result;
  if ('models' in result) entry.expiresAt = Date.now() + CACHE_TTL_MS;
  else if (entries.get(id) === entry) entries.delete(id);
  return result;
}

class DiscoveryRedirect extends Error {}

async function requestModels(
  id: DiscoveryProviderId,
  headers: Record<string, string>,
  fetchImpl: typeof fetch,
): Promise<DiscoveryResult> {
  const controller = new AbortController();
  const { signal } = controller;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<DiscoveryResult>((resolve) => {
    timer = setTimeout(() => {
      resolve({ reason: 'timed out' });
      controller.abort();
    }, DISCOVERY_TIMEOUT_MS);
  });
  const get = async (url: string): Promise<unknown> => {
    signal.throwIfAborted();
    const response = await fetchImpl(url, {
      method: 'GET',
      headers,
      signal,
      redirect: 'error',
    });
    const redirected =
      response.redirected || (response.status >= 300 && response.status < 400);
    if (signal.aborted || redirected || !response.ok) {
      void response.body?.cancel().catch(() => {});
      signal.throwIfAborted();
      if (redirected) throw new DiscoveryRedirect();
      throw new Error('Model discovery HTTP failure');
    }
    const bytes = await readResponseBytes(response, MAX_RESPONSE_BYTES);
    return JSON.parse(new TextDecoder().decode(bytes)) as unknown;
  };
  try {
    const lookup =
      id === 'gemini' ? listGeminiModels(get) : listOpenRouterModels(get);
    return await Promise.race([timeout, lookup.then((models) => ({ models }))]);
  } catch (error) {
    return {
      reason:
        error instanceof DiscoveryRedirect
          ? 'redirect rejected'
          : 'request failed',
    };
  } finally {
    clearTimeout(timer);
  }
}

async function listGeminiModels(
  get: (url: string) => Promise<unknown>,
): Promise<RemoteModel[]> {
  const models: RemoteModel[] = [];
  const seenTokens = new Set<string>();
  const url = new URL(`${DISCOVERY_BASE_URLS.gemini}/models`);
  for (;;) {
    const page = await get(url.href);
    if (!isRecord(page) || !Array.isArray(page.models))
      throw new Error('Invalid Gemini model list');
    for (const model of page.models) {
      if (
        !isRecord(model) ||
        typeof model.name !== 'string' ||
        !model.name.startsWith('models/')
      )
        continue;
      const id = model.name.slice('models/'.length);
      if (!/^[a-z0-9][a-z0-9._-]*$/i.test(id) || !/image|nano-banana/i.test(id))
        continue;
      // models.list has no output modality. Keep name matches, except when the
      // API explicitly reports no generateContent support (e.g. Imagen/predict).
      const methods = model.supportedGenerationMethods;
      if (Array.isArray(methods) && !methods.includes('generateContent'))
        continue;
      models.push({ id });
    }
    const token = page.nextPageToken;
    if (token === undefined || token === '') return models;
    if (typeof token !== 'string' || seenTokens.has(token))
      throw new Error('Invalid Gemini page token');
    seenTokens.add(token);
    url.searchParams.set('pageToken', token);
  }
}

async function listOpenRouterModels(
  get: (url: string) => Promise<unknown>,
): Promise<RemoteModel[]> {
  const page = await get(`${DISCOVERY_BASE_URLS.openrouter}/images/models`);
  if (!isRecord(page) || !Array.isArray(page.data))
    throw new Error('Invalid OpenRouter model list');
  return page.data.flatMap((model) =>
    isRecord(model) &&
    typeof model.id === 'string' &&
    /^[a-z0-9][a-z0-9._:@-]*(?:\/[a-z0-9][a-z0-9._:@-]*)*$/i.test(model.id)
      ? [{ id: model.id, metadata: model }]
      : [],
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
