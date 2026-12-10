import {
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
import { withDefaultPath } from '../url.js';
import { coreMetadata } from '../core/usage.js';
import { credentialRedirectMode, hasProviderAuthentication, jsonHeaders } from './openai-auth.js';

/**
 * MiniMax H3-Image direct API.
 *
 *   POST /v1/images/generations  JSON, text-to-image
 *   POST /v1/images/edits        JSON, one to sixteen reference images
 *
 * Both routes are synchronous; `stream` is deliberately not used, and the
 * documented per-image `error` entries are skipped rather than treated as a
 * whole-request failure. Masked edits and transparent backgrounds are not in
 * the documented contract.
 *
 * https://platform.minimax.io/docs/api-reference/image-generation-h3-generations
 * https://platform.minimax.io/docs/api-reference/image-generation-h3-edits
 */

const OUTPUT_MIME: Record<string, string> = {
  png: 'image/png',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function requestBody(
  remoteModelId: string,
  params: GenerateImageParams,
  inputs: ResolvedImageInput[],
): Record<string, unknown> {
  const body: Record<string, unknown> = {
    model: remoteModelId,
    prompt: params.prompt,
    response_format: 'url',
  };
  if (params.n != null) body.n = params.n;
  if (params.size) body.size = params.size;
  if (params.aspectRatio) body.aspect_ratio = params.aspectRatio;
  if (params.imageSize) body.area = params.imageSize;
  if (params.outputFormat) body.output_format = params.outputFormat;
  if (inputs.length > 0) {
    body.images = inputs.map((input) => ({ image_url: toDataUri(input) }));
  }
  return body;
}

function parseResponse(
  provider: ResolvedProvider,
  json: Record<string, unknown>,
): RawImageResult[] {
  const requestId = typeof json.request_id === 'string' ? json.request_id : undefined;
  const usage = isRecord(json.usage) ? json.usage : undefined;
  const metadata: RawGenerationMetadata = coreMetadata({
    ...(requestId ? { requestId } : {}),
    ...(usage ? { reportedUsage: usage } : {}),
  });
  const format = typeof json.output_format === 'string' ? json.output_format : 'jpeg';
  const mimeType = OUTPUT_MIME[format] ?? OUTPUT_MIME.jpeg!;
  const data = Array.isArray(json.data) ? json.data : [];
  const results: RawImageResult[] = [];
  for (const item of data) {
    if (!isRecord(item) || isRecord(item.error)) continue;
    const output = typeof item.b64_json === 'string'
      ? `data:${mimeType};base64,${item.b64_json}`
      : typeof item.url === 'string'
        ? item.url
        : undefined;
    const classified = classifyImageOutput(output);
    if (!classified) continue;
    const revisedPrompt = typeof item.revised_prompt === 'string' ? item.revised_prompt : undefined;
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

export const minimaxAdapter: ImageProviderAdapter = {
  async generate(
    provider: ResolvedProvider,
    remoteModelId: string,
    params: GenerateImageParams,
    fetchImpl: typeof fetch,
    signal?: AbortSignal,
    inputs?: ResolvedImageInput[],
  ): Promise<RawImageResult[]> {
    if (!hasProviderAuthentication(provider)) throw missingKeyError(provider);
    const references = inputs ?? [];
    const base = withDefaultPath(provider.baseUrl, '/v1');
    const endpoint = references.length > 0 ? 'edits' : 'generations';
    let res: Response;
    try {
      res = await fetchImpl(`${base}/images/${endpoint}`, {
        method: 'POST',
        headers: jsonHeaders(provider),
        body: JSON.stringify(requestBody(remoteModelId, params, references)),
        signal: signal ?? null,
        redirect: credentialRedirectMode(provider),
      });
    } catch (error) {
      throw describeNetworkError(error, provider);
    }
    if (!res.ok) await throwHttpError(res, provider);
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
    return parseResponse(provider, json);
  },
};
