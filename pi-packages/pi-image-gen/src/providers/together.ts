import {
  describeNetworkError,
  ImageGenError,
  missingKeyError,
  providerLogLabel,
} from '../errors.js';
import type {
  GenerateImageParams,
  ImageProviderAdapter,
  RawImageResult,
  ResolvedImageInput,
  ResolvedProvider,
} from '../types.js';
import { withDefaultPath } from '../url.js';
import { credentialRedirectMode, hasProviderAuthentication, jsonHeaders, parseImagesResponse } from './openai.js';

/**
 * Together AI image API.
 *
 *   POST /v1/images/generations   JSON, Bearer auth
 *
 * Together is OpenAI-*shaped* but not OpenAI-compatible: pixel dimensions are
 * `height`/`width` (not `size`), `response_format` is `base64`/`url` (not
 * `b64_json`), image inputs are the JSON fields `image_url` and
 * `reference_images`, and there is no multipart edits endpoint. This adapter
 * maps the package's controls onto those documented fields instead of sending
 * an undocumented `size`.
 *
 * https://docs.together.ai/reference/post-images-generations
 */

const OUTPUT_FORMATS = new Set(['jpeg', 'png']);

function pixelSize(size: string, provider: ResolvedProvider): { width: number; height: number } {
  const match = /^(\d{2,5})\s*[x*]\s*(\d{2,5})$/i.exec(size.trim());
  if (!match) {
    throw new ImageGenError(
      `${provider.name} accepts size as "<width>x<height>" (for example "1024x1024").`,
      `${providerLogLabel(provider)} invalid size`,
    );
  }
  return { width: Number(match[1]), height: Number(match[2]) };
}

function requestBody(
  provider: ResolvedProvider,
  remoteModelId: string,
  params: GenerateImageParams,
  inputs: ResolvedImageInput[],
): Record<string, unknown> {
  const body: Record<string, unknown> = {
    model: remoteModelId,
    prompt: params.prompt,
  };
  if (params.n != null) body.n = params.n;
  if (params.size) {
    const { width, height } = pixelSize(params.size, provider);
    body.width = width;
    body.height = height;
  }
  if (params.seed != null) body.seed = params.seed;
  if (params.negativePrompt) body.negative_prompt = params.negativePrompt;
  if (params.outputFormat) {
    if (!OUTPUT_FORMATS.has(params.outputFormat)) {
      throw new ImageGenError(
        `${provider.name} returns jpeg or png output; ${params.outputFormat} is not documented.`,
        `${providerLogLabel(provider)} unsupported output format`,
      );
    }
    body.output_format = params.outputFormat;
  }
  if (params.responseFormat) {
    body.response_format = params.responseFormat === 'b64_json' ? 'base64' : 'url';
  }
  if (inputs.length > 0) {
    // Together documents URL references only; there is no upload endpoint in
    // the verified contract.
    const urls = inputs.map((input) => {
      if (!input.sourceUrl) {
        throw new ImageGenError(
          `${provider.name} image inputs must be public image URLs. Pass an http(s) reference instead of a local file.`,
          `${providerLogLabel(provider)} requires URL input`,
        );
      }
      return input.sourceUrl;
    });
    if (urls.length === 1) body.image_url = urls[0];
    else body.reference_images = urls;
  }
  return body;
}

export const togetherAdapter: ImageProviderAdapter = {
  async generate(
    provider: ResolvedProvider,
    remoteModelId: string,
    params: GenerateImageParams,
    fetchImpl: typeof fetch,
    signal?: AbortSignal,
    inputs?: ResolvedImageInput[],
  ): Promise<RawImageResult[]> {
    if (!hasProviderAuthentication(provider)) throw missingKeyError(provider);
    const base = withDefaultPath(provider.baseUrl, '/v1');
    const url = `${base}/images/generations`;
    const body = requestBody(provider, remoteModelId, params, inputs ?? []);
    let res: Response;
    try {
      res = await fetchImpl(url, {
        method: 'POST',
        headers: jsonHeaders(provider),
        body: JSON.stringify(body),
        signal: signal ?? null,
        redirect: credentialRedirectMode(provider),
      });
    } catch (error) {
      throw describeNetworkError(error, provider);
    }
    return parseImagesResponse(res, url, provider);
  },
};
