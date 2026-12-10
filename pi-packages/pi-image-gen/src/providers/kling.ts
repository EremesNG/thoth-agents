import {
  cancelledError,
  describeNetworkError,
  ImageGenError,
  missingKeyError,
  providerLogLabel,
  readBodyText,
  throwHttpError,
} from '../errors.js';
import { classifyImageOutput, toDataUri } from '../image-input.js';
import type {
  GenerateImageParams,
  ImageProviderAdapter,
  RawGenerationMetadata,
  RawImageResult,
  ResolvedImageInput,
  ResolvedProvider,
} from '../types.js';
import { coreMetadata } from '../core/usage.js';
import { credentialRedirectMode, hasProviderAuthentication, jsonHeaders } from './openai-auth.js';

/**
 * Kling Image 4.0 task API.
 *
 *   POST /image-generation/kling-4.0   JSON `contents` + `settings`
 *   GET  /tasks?task_ids=<id>          poll one task
 *
 * The submit response only carries a task id, so every request polls the
 * documented tasks endpoint. `contents` holds one prompt plus up to ten
 * combined reference images and elements; `settings.result_type` selects
 * independent images (`n`, 1–9) or a related series (`series_amount`, 2–10 or
 * auto). Long images use a separate endpoint with a required `skill` and are
 * deliberately not reachable here.
 *
 * https://kling.ai/document-api/api/image/4-0/image-generation
 * https://kling.ai/document-api/api/get-started/authentication
 */

const KLING_STATUSES = new Set(['submitted', 'processing', 'succeeded', 'failed']);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function apiBase(provider: ResolvedProvider): string {
  return provider.baseUrl.replace(/\/+$/, '');
}

/**
 * Kling accepts a publicly reachable URL or "Base64-encoded data" in the same
 * field. A caller-supplied public URL is forwarded unchanged; local bytes are
 * sent as bare base64 (the literal documented form, without a data-URI prefix).
 */
function referenceValue(input: ResolvedImageInput): string {
  if (input.sourceUrl) return input.sourceUrl;
  const uri = toDataUri(input);
  return uri.slice(uri.indexOf(',') + 1);
}

function requestBody(
  provider: ResolvedProvider,
  params: GenerateImageParams,
  inputs: ResolvedImageInput[],
): Record<string, unknown> {
  const series = params.seriesMaxImages != null;
  if (series && params.n != null && params.n !== 1) {
    throw new ImageGenError(
      `${provider.name} ignores n in series mode. Set either n (independent images) or seriesMaxImages (a related series), not both.`,
      `${providerLogLabel(provider)} n with series`,
    );
  }
  const contents: Array<Record<string, unknown>> = [
    { type: 'prompt', text: params.prompt },
  ];
  inputs.forEach((input, index) => {
    contents.push({
      type: 'refer_image',
      url: referenceValue(input),
      // The id lets the prompt cite `@image_1`; it must be unique per task.
      id: `image_${index + 1}`,
    });
  });
  const settings: Record<string, unknown> = {};
  if (series) {
    settings.result_type = 'series';
    settings.series_amount = params.seriesMaxImages;
  } else if (params.n != null) {
    settings.n = params.n;
  }
  if (params.imageSize) settings.resolution = params.imageSize;
  if (params.aspectRatio) settings.aspect_ratio = params.aspectRatio;
  const body: Record<string, unknown> = { contents };
  if (Object.keys(settings).length > 0) body.settings = settings;
  if (params.watermark !== undefined) {
    body.options = { watermark_info: { enabled: params.watermark } };
  }
  return body;
}

function wait(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(cancelledError('Kling task polling'));
      return;
    }
    const onAbort = () => {
      clearTimeout(timer);
      reject(cancelledError('Kling task polling'));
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

/**
 * Kling reports `code: 0` on success; any other code is a request-level error.
 * The provider's own `message` is response-body text (it can echo the prompt, a
 * signed URL or upstream diagnostics), so only a fixed stage sentence leaves
 * this adapter. Kling's numeric code table is not verified in this package, so
 * no code is mapped to local text either.
 */
function assertOk(json: Record<string, unknown>, provider: ResolvedProvider, stage: string): void {
  const code = json.code;
  if (code === 0 || code === '0' || code === undefined) return;
  const subject = stage === 'submit' ? 'generation request' : 'task query';
  throw new ImageGenError(
    `${provider.name} rejected the ${subject}. Check the prompt, parameters and API key, then try again.`,
    `${providerLogLabel(provider)} ${stage} failed`,
  );
}

function imagesFromOutputs(
  provider: ResolvedProvider,
  task: Record<string, unknown>,
  metadata: RawGenerationMetadata,
): RawImageResult[] {
  const outputs = Array.isArray(task.outputs) ? task.outputs : [];
  const results: RawImageResult[] = [];
  for (const output of outputs) {
    if (!isRecord(output) || output.type !== 'image') continue;
    const url = typeof output.url === 'string' ? output.url : undefined;
    const classified = classifyImageOutput(url);
    if (!classified) continue;
    results.push({
      data: classified,
      ...(Object.keys(metadata).length > 0 ? { metadata } : {}),
    });
  }
  if (results.length === 0) {
    throw new ImageGenError(
      `${provider.name} reported success without an image URL.`,
      `${providerLogLabel(provider)} returned no image URL`,
    );
  }
  return results;
}

async function pollTask(
  provider: ResolvedProvider,
  base: string,
  taskId: string,
  headers: Record<string, string>,
  fetchImpl: typeof fetch,
  signal?: AbortSignal,
): Promise<RawImageResult[]> {
  for (;;) {
    await wait(1000, signal);
    let res: Response;
    try {
      res = await fetchImpl(`${base}/tasks?task_ids=${encodeURIComponent(taskId)}`, {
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
    assertOk(json, provider, 'task query');
    const data = Array.isArray(json.data) ? json.data : [];
    const task = data.find((item) => isRecord(item) && item.id === taskId)
      ?? (data.length === 1 && isRecord(data[0]) ? data[0] : undefined);
    if (!task) {
      throw new ImageGenError(
        `${provider.name} did not return the requested task.`,
        `${providerLogLabel(provider)} task missing`,
      );
    }
    const status = typeof task.status === 'string' ? task.status : undefined;
    if (!status || !KLING_STATUSES.has(status)) {
      throw new ImageGenError(
        `${provider.name} returned an invalid task status.`,
        `${providerLogLabel(provider)} invalid task status`,
      );
    }
    const metadata = coreMetadata({ requestId: taskId });
    if (status === 'succeeded') return imagesFromOutputs(provider, task, metadata);
    if (status === 'failed') {
      // `task.message` is provider response text (risk-control reasons can quote
      // the prompt), so it is deliberately not interpolated.
      throw new ImageGenError(
        `${provider.name} image generation failed. Rephrase the prompt or adjust the request, then try again.`,
        `${providerLogLabel(provider)} task failed`,
      );
    }
  }
}

export const klingAdapter: ImageProviderAdapter = {
  async generate(
    provider: ResolvedProvider,
    remoteModelId: string,
    params: GenerateImageParams,
    fetchImpl: typeof fetch,
    signal?: AbortSignal,
    inputs?: ResolvedImageInput[],
  ): Promise<RawImageResult[]> {
    if (!hasProviderAuthentication(provider)) throw missingKeyError(provider);
    const headers = jsonHeaders(provider);
    const base = apiBase(provider);
    const body = requestBody(provider, params, inputs ?? []);
    let res: Response;
    try {
      res = await fetchImpl(`${base}/image-generation/${encodeURIComponent(remoteModelId)}`, {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
        signal: signal ?? null,
        redirect: credentialRedirectMode(provider),
      });
    } catch (error) {
      throw describeNetworkError(error, provider);
    }
    if (!res.ok) await throwHttpError(res, provider);
    const submitted = await readJson(res, provider);
    assertOk(submitted, provider, 'submit');
    const data = isRecord(submitted.data) ? submitted.data : undefined;
    const taskId = typeof data?.id === 'string' ? data.id : undefined;
    if (!taskId) {
      throw new ImageGenError(
        `${provider.name} submit response did not include a task id.`,
        `${providerLogLabel(provider)} missing task id`,
      );
    }
    return pollTask(provider, base, taskId, headers, fetchImpl, signal);
  },
};
