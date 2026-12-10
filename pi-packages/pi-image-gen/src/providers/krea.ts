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
 * Krea image API.
 *
 *   POST /generate/image/{vendor}/{model}   -> { job_id }
 *   GET  /jobs/{job_id}                     -> { status, result: { urls } }
 *
 * Every image endpoint is a job: submit, then poll the job until `completed`.
 * Krea 3 accepts one prompt, up to eight references (an asset URL, an external
 * URL, or a base64 data URI), a 1K/2K/4K resolution tier, an aspect ratio, the
 * fast/high/ultra thinking modes, a seed and a negative prompt.
 *
 * https://www.krea.ai/docs/developers/krea-3/overview
 * https://www.krea.ai/docs/developers/job-lifecycle
 */

const PENDING_STATUSES = new Set([
  'queued',
  'backlogged',
  'scheduled',
  'processing',
  'sampling',
  'intermediate-complete',
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function apiBase(provider: ResolvedProvider): string {
  return provider.baseUrl.replace(/\/+$/, '');
}

/** Krea documents its model path as `/generate/image/<vendor>/<model>`. */
function generatePath(remoteModelId: string): string {
  return remoteModelId
    .split('/')
    .filter((segment) => segment.length > 0)
    .map((segment) => encodeURIComponent(segment))
    .join('/');
}

function requestBody(
  provider: ResolvedProvider,
  params: GenerateImageParams,
  inputs: ResolvedImageInput[],
): Record<string, unknown> {
  const ultra = params.thinkingMode === 'ultra';
  if (ultra) {
    // Krea's documented ultra constraints; the provider rejects them with a 422,
    // but a local error avoids a paid round trip.
    if (params.imageSize && params.imageSize !== '2K') {
      throw new ImageGenError(
        `${provider.name} ultra thinking always returns 2K; set imageSize to "2K" or omit it.`,
        `${providerLogLabel(provider)} ultra requires 2K`,
      );
    }
    if (params.negativePrompt) {
      throw new ImageGenError(
        `${provider.name} ultra thinking does not support negativePrompt.`,
        `${providerLogLabel(provider)} ultra negative prompt`,
      );
    }
  }
  const body: Record<string, unknown> = { prompt: params.prompt };
  if (params.imageSize) body.resolution = params.imageSize;
  if (params.aspectRatio) body.aspect_ratio = params.aspectRatio;
  if (params.thinkingMode) body.thinking_mode = params.thinkingMode;
  if (params.seed != null) body.seed = params.seed;
  if (params.negativePrompt) body.negative_prompt = params.negativePrompt;
  if (inputs.length > 0) {
    // Both public URLs and base64 data URIs are documented reference forms, so
    // local files need no separate upload step.
    body.image_urls = inputs.map((input) => input.sourceUrl ?? toDataUri(input));
  }
  return body;
}

function wait(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(cancelledError('Krea job polling'));
      return;
    }
    const onAbort = () => {
      clearTimeout(timer);
      reject(cancelledError('Krea job polling'));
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

function resultsFromJob(
  provider: ResolvedProvider,
  job: Record<string, unknown>,
  metadata: RawGenerationMetadata,
): RawImageResult[] {
  const result = isRecord(job.result) ? job.result : undefined;
  const urls = Array.isArray(result?.urls) ? result.urls : [];
  const results: RawImageResult[] = [];
  for (const url of urls) {
    const classified = classifyImageOutput(typeof url === 'string' ? url : undefined);
    if (!classified) continue;
    results.push({
      data: classified,
      ...(Object.keys(metadata).length > 0 ? { metadata } : {}),
    });
  }
  if (results.length === 0) {
    throw new ImageGenError(
      `${provider.name} completed without an image URL.`,
      `${providerLogLabel(provider)} returned no image URL`,
    );
  }
  return results;
}

async function pollJob(
  provider: ResolvedProvider,
  base: string,
  jobId: string,
  headers: Record<string, string>,
  fetchImpl: typeof fetch,
  signal?: AbortSignal,
): Promise<RawImageResult[]> {
  for (;;) {
    await wait(2000, signal);
    let res: Response;
    try {
      res = await fetchImpl(`${base}/jobs/${encodeURIComponent(jobId)}`, {
        method: 'GET',
        headers,
        signal: signal ?? null,
        redirect: 'error',
      });
    } catch (error) {
      throw describeNetworkError(error, provider);
    }
    if (res.status === 429) {
      const retryAfter = Number(res.headers.get('retry-after') ?? '2');
      const seconds = Number.isFinite(retryAfter) ? Math.min(Math.max(retryAfter, 1), 10) : 2;
      await wait(seconds * 1000, signal);
      continue;
    }
    if (!res.ok) await throwHttpError(res, provider);
    const job = await readJson(res, provider);
    const status = typeof job.status === 'string' ? job.status : undefined;
    const metadata = coreMetadata({ requestId: jobId });
    if (status === 'completed') return resultsFromJob(provider, job, metadata);
    if (status === 'failed' || status === 'cancelled') {
      if (status === 'cancelled') {
        throw new ImageGenError(
          `${provider.name} cancelled the job. Submit a new request if you still need the image.`,
          `${providerLogLabel(provider)} job cancelled`,
        );
      }
      // `error.code`/`error.message` are response-body values (upstream
      // diagnostics, and moderation text that can quote the prompt). Only the
      // one category Krea documents by name maps to fixed local text; nothing
      // from the body is echoed.
      const code = isRecord(job.error) && typeof job.error.code === 'string'
        ? job.error.code : undefined;
      throw new ImageGenError(
        code === 'content_policy'
          ? `${provider.name} refused the request under its content policy. Rephrase the prompt and try again.`
          : `${provider.name} image generation failed. Check the prompt and parameters, then try again.`,
        `${providerLogLabel(provider)} job failed`,
      );
    }
    if (!status || !PENDING_STATUSES.has(status)) {
      throw new ImageGenError(
        `${provider.name} returned an invalid job status.`,
        `${providerLogLabel(provider)} invalid job status`,
      );
    }
  }
}

export const kreaAdapter: ImageProviderAdapter = {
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
      res = await fetchImpl(`${base}/generate/image/${generatePath(remoteModelId)}`, {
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
    const jobId = typeof submitted.job_id === 'string' ? submitted.job_id : undefined;
    if (!jobId) {
      throw new ImageGenError(
        `${provider.name} submit response did not include a job id.`,
        `${providerLogLabel(provider)} missing job id`,
      );
    }
    return pollJob(provider, base, jobId, headers, fetchImpl, signal);
  },
};
