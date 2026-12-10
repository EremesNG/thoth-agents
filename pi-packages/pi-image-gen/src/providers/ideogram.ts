import {
  cancelledError,
  describeNetworkError,
  ImageGenError,
  missingKeyError,
  providerLogLabel,
  readBodyText,
  throwHttpError,
} from '../errors.js';
import { classifyImageOutput } from '../image-input.js';
import type {
  GenerateImageParams,
  ImageProviderAdapter,
  ImageProviderRuntime,
  RawGenerationMetadata,
  RawImageResult,
  ResolvedImageInput,
  ResolvedProvider,
} from '../types.js';
import { withDefaultPath } from '../url.js';
import { coreMetadata } from '../core/usage.js';
import { hasProviderAuthentication, setHeaderCaseInsensitive } from './openai-auth.js';

/**
 * Ideogram v2 image API.
 *
 *   POST /v2/image/generate/{model}       multipart, prompt (+ optional images)
 *   POST /v2/image/precise-edit/{model}   multipart, image + optional references/mask
 *   GET  /v2/generations/{generation_id}  poll an async submission
 *
 * Sync responses return `data[].url`; async submissions return a
 * `generation_id`. Both paths converge on the same RawImageResult model, so
 * polling stays behind the adapter just like the BFL task route.
 *
 * https://developer.ideogram.ai/v2/api-reference/images/generate/ideogram-4-6
 * https://developer.ideogram.ai/v2/api-reference/images/precise-edit/ideogram-4-6
 */

const DEFAULT_AUTH_HEADER = 'Api-Key';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function ideogramHeaders(provider: ResolvedProvider): Record<string, string> {
  const headers: Record<string, string> = { ...(provider.headers ?? {}) };
  if (provider.customAuth?.type === 'none') {
    // Explicit keyless route.
  } else if (provider.customAuth?.type === 'header') {
    if (provider.apiKey) {
      setHeaderCaseInsensitive(headers, provider.customAuth.header, provider.apiKey);
    }
  } else if (provider.customAuth?.type === 'bearer' || provider.customAuth == null) {
    if (provider.apiKey) {
      if (provider.customAuth?.type === 'bearer') {
        setHeaderCaseInsensitive(headers, 'authorization', `Bearer ${provider.apiKey}`);
      } else {
        // No explicit auth policy: Ideogram documents `Api-Key`, not bearer.
        setHeaderCaseInsensitive(headers, DEFAULT_AUTH_HEADER, provider.apiKey);
      }
    }
  }
  setHeaderCaseInsensitive(headers, 'accept', 'application/json');
  return headers;
}

function blob(input: ResolvedImageInput, name: string): [string, Blob, string] {
  return [name, new Blob([input.bytes], { type: input.mimeType }), input.mimeType === 'image/png' ? 'image.png' : 'image'];
}

function formForGenerate(
  provider: ResolvedProvider,
  params: GenerateImageParams,
  inputs: ResolvedImageInput[],
): FormData {
  const form = new FormData();
  form.append('prompt', params.prompt);
  if (params.promptEnhance !== undefined) {
    form.append('magic_prompt', params.promptEnhance ? 'on' : 'off');
  }
  if (params.size) form.append('size', params.size);
  if (params.background) form.append('background', params.background);
  if (params.seed != null) form.append('seed', String(params.seed));
  if (params.n != null) form.append('num_images', String(params.n));
  if (inputs.length > 5) {
    throw new ImageGenError(
      'Ideogram generation accepts at most five source images per request.',
      `${providerLogLabel(provider)} too many source images`,
    );
  }
  for (const input of inputs) form.append(...blob(input, 'images'));
  return form;
}

function formForPreciseEdit(
  provider: ResolvedProvider,
  params: GenerateImageParams,
  inputs: ResolvedImageInput[],
  mask: ResolvedImageInput,
): FormData {
  const [target, ...references] = inputs;
  if (!target) {
    throw new ImageGenError(
      'Ideogram precise edit requires an image edit target.',
      `${providerLogLabel(provider)} missing edit target`,
    );
  }
  if (params.size) {
    throw new ImageGenError(
      'Ideogram precise edit with a mask keeps the first image size; omit size.',
      `${providerLogLabel(provider)} size with mask`,
    );
  }
  if (params.background) {
    throw new ImageGenError(
      'Ideogram precise edit does not document a background control; omit background.',
      `${providerLogLabel(provider)} background with mask`,
    );
  }
  if (params.promptEnhance !== undefined) {
    throw new ImageGenError(
      'Ideogram precise edit does not document a prompt-enhancement control; omit promptEnhance.',
      `${providerLogLabel(provider)} promptEnhance with mask`,
    );
  }
  if (references.length > 3) {
    throw new ImageGenError(
      'Ideogram precise edit accepts at most three additional reference images when a mask is supplied.',
      `${providerLogLabel(provider)} too many masked references`,
    );
  }
  const form = new FormData();
  form.append('prompt', params.prompt);
  form.append(...blob(target, 'image'));
  for (const reference of references) form.append(...blob(reference, 'reference_images'));
  form.append(...blob(mask, 'mask'));
  if (params.seed != null) form.append('seed', String(params.seed));
  if (params.n != null) form.append('num_images', String(params.n));
  return form;
}

function wait(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(cancelledError('Ideogram task polling'));
      return;
    }
    const onAbort = () => {
      clearTimeout(timer);
      reject(cancelledError('Ideogram task polling'));
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

async function readJson(
  res: Response,
  provider: ResolvedProvider,
): Promise<Record<string, unknown>> {
  const text = await readBodyText(res, provider);
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    throw new ImageGenError(
      `${provider.name} returned invalid JSON.`,
      `${providerLogLabel(provider)} returned invalid JSON`,
    );
  }
  if (!isRecord(json)) {
    throw new ImageGenError(
      `${provider.name} returned an invalid response.`,
      `${providerLogLabel(provider)} returned an invalid response`,
    );
  }
  return json;
}

function imagesFromData(
  provider: ResolvedProvider,
  data: unknown,
  metadata: RawGenerationMetadata,
): RawImageResult[] {
  if (!Array.isArray(data)) {
    throw new ImageGenError(
      `${provider.name} returned no image data.`,
      `${providerLogLabel(provider)} returned no image data`,
    );
  }
  const results: RawImageResult[] = [];
  for (const item of data) {
    if (!isRecord(item) || item.is_image_safe === false) continue;
    const url = typeof item.url === 'string' ? item.url : undefined;
    const classified = classifyImageOutput(url);
    if (!classified) continue;
    const revisedPrompt = typeof item.prompt === 'string' ? item.prompt : undefined;
    results.push({
      data: classified,
      ...(revisedPrompt ? { revisedPrompt } : {}),
      ...(Object.keys(metadata).length > 0 ? { metadata } : {}),
    });
  }
  if (results.length === 0) {
    throw new ImageGenError(
      `${provider.name} filtered or returned no usable images. Rephrase the prompt and try again.`,
      `${providerLogLabel(provider)} no usable images`,
    );
  }
  return results;
}

async function pollGeneration(
  provider: ResolvedProvider,
  base: string,
  generationId: string,
  headers: Record<string, string>,
  fetchImpl: typeof fetch,
  signal?: AbortSignal,
): Promise<unknown> {
  for (;;) {
    await wait(1000, signal);
    let res: Response;
    try {
      res = await fetchImpl(`${base}/generations/${encodeURIComponent(generationId)}`, {
        method: 'GET',
        headers,
        signal: signal ?? null,
        redirect: 'error',
      });
    } catch (error) {
      throw describeNetworkError(error, provider);
    }
    if (res.status === 429) {
      const retryAfter = Number(res.headers.get('retry-after') ?? '1');
      const seconds = Number.isFinite(retryAfter) ? Math.min(Math.max(retryAfter, 1), 10) : 1;
      await wait(seconds * 1000, signal);
      continue;
    }
    if (!res.ok) await throwHttpError(res, provider);
    const json = await readJson(res, provider);
    const status = typeof json.status === 'string' ? json.status : undefined;
    if (status === 'completed') return json.data;
    if (status === 'failed') {
      const reason = typeof json.failure_reason === 'string' ? json.failure_reason : 'failed';
      throw new ImageGenError(
        `${provider.name} generation failed (${reason}).`,
        `${providerLogLabel(provider)} generation failed`,
      );
    }
    if (status !== 'pending') {
      throw new ImageGenError(
        `${provider.name} returned an invalid generation status.`,
        `${providerLogLabel(provider)} invalid generation status`,
      );
    }
  }
}

export const ideogramAdapter: ImageProviderAdapter = {
  async generate(
    provider: ResolvedProvider,
    remoteModelId: string,
    params: GenerateImageParams,
    fetchImpl: typeof fetch,
    signal?: AbortSignal,
    inputs?: ResolvedImageInput[],
    runtime?: ImageProviderRuntime,
  ): Promise<RawImageResult[]> {
    if (!hasProviderAuthentication(provider)) throw missingKeyError(provider);
    const headers = ideogramHeaders(provider);
    const base = withDefaultPath(provider.baseUrl, '/v2');
    const references = inputs ?? [];
    const mask = runtime?.mask;
    const precise = mask !== undefined;
    const form = mask
      ? formForPreciseEdit(provider, params, references, mask)
      : formForGenerate(provider, params, references);
    if (params.asyncMode === true) form.append('async', 'true');

    const url = precise
      ? `${base}/image/precise-edit/${encodeURIComponent(remoteModelId)}`
      : `${base}/image/generate/${encodeURIComponent(remoteModelId)}`;
    let res: Response;
    try {
      res = await fetchImpl(url, {
        method: 'POST',
        headers,
        body: form,
        signal: signal ?? null,
        redirect: 'error',
      });
    } catch (error) {
      throw describeNetworkError(error, provider);
    }
    if (!res.ok) await throwHttpError(res, provider);
    const json = await readJson(res, provider);
    const generationId = typeof json.generation_id === 'string' ? json.generation_id : undefined;
    const metadata = coreMetadata(generationId ? { requestId: generationId } : {});
    const data = params.asyncMode === true && generationId
      ? await pollGeneration(provider, base, generationId, headers, fetchImpl, signal)
      : json.data;
    return imagesFromData(provider, data, metadata);
  },
};
