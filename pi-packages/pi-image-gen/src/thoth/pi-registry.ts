import { ImageGenError } from '../errors.js';
import { MAX_IMAGE_BYTES, MAX_REFERENCE_IMAGE_INPUTS } from '../image-input.js';
import type {
  ImageModelRegistry,
  ImageProviderAdapter,
  RawImageResult,
  ResolvedModel,
  ResolvedProvider,
} from '../types.js';

type RegistryImageModel = NonNullable<
  ReturnType<NonNullable<ImageModelRegistry['findOfType']>>
>;

/** Exact lookup in Pi's image registry; undefined on hosts without that API. */
function findImageModel(
  registry: ImageModelRegistry | undefined,
  provider: string,
  id: string,
): RegistryImageModel | undefined {
  return typeof registry?.generateImages === 'function'
    ? registry.findOfType?.('image', provider, id)
    : undefined;
}

export function resolvePiRegistryModel(
  registry: ImageModelRegistry | undefined,
  provider: string,
  remoteId: string,
  requestedId: string,
): ResolvedModel | undefined {
  const model = findImageModel(registry, provider, remoteId);
  if (!model) return undefined;
  return {
    provider: {
      id: provider,
      name: provider,
      api: 'pi',
      baseUrl: model.baseUrl ?? '',
      builtIn: false,
    },
    remoteId,
    requestedId,
    capabilities: {
      freeformAspectRatio: true,
      nMax: 1,
      nMaxSource: 'extension',
      maxReferenceImages: model.input?.includes('image')
        ? MAX_REFERENCE_IMAGE_INPUTS
        : 0,
      inputFormats: ['PNG', 'JPEG', 'GIF', 'WEBP'],
      inputMaxBytes: MAX_IMAGE_BYTES,
      referenceLimitsSource: 'extension',
    },
    // The contract above is complete: nothing generic may widen it.
    capabilitiesIncludeRegistry: true,
  };
}

/** Provider part of the `provider/model` route shown to users. */
export function routeProviderLabel(provider: ResolvedProvider): string {
  if (provider.api === 'pi') return `${provider.id} (Pi)`;
  return provider.builtIn ? provider.id : `${provider.id} (custom)`;
}

/** Pi owns the endpoint, credentials and wire format of its image models. */
export const piRegistryAdapter: ImageProviderAdapter = {
  async generate(provider, remoteId, params, _fetch, signal, inputs, runtime) {
    const registry = runtime?.modelRegistry;
    const model = findImageModel(registry, provider.id, remoteId);
    if (!model || !registry?.generateImages) {
      throw new ImageGenError(
        `Pi no longer lists the image model ${provider.id}/${remoteId}. Check models.json, then run /image-gen reload.`,
        'Pi image model missing',
      );
    }
    if (params.quality !== undefined) {
      throw new ImageGenError(
        'Pi image models do not accept quality.',
        'quality unsupported by Pi image model',
      );
    }
    if (inputs?.length && !model.input?.includes('image')) {
      throw new ImageGenError(
        `${provider.id}/${remoteId} does not accept reference images.`,
        'reference images unsupported by Pi image model',
      );
    }
    const result = await registry.generateImages(
      model,
      {
        input: [
          { type: 'text', text: params.prompt },
          ...(inputs ?? []).map(({ bytes, mimeType }) => ({
            type: 'image' as const,
            mimeType,
            data: Buffer.from(bytes).toString('base64'),
          })),
        ],
      },
      {
        ...(signal ? { signal } : {}),
        ...(params.size ? { size: params.size } : {}),
        ...(params.aspectRatio ? { aspectRatio: params.aspectRatio } : {}),
      },
    );
    // No fallbackReason: a request Pi already sent is never repeated elsewhere.
    if (result.stopReason !== 'stop') {
      // The provider text can hold signed URLs, so only its status code is shown.
      const status = /\b[45]\d\d\b/.exec(result.errorMessage ?? '')?.[0];
      throw new ImageGenError(
        `Pi image provider ${provider.id} failed${status ? ` (status ${status})` : ''}. Check its login or API key in Pi and the requested size and aspect ratio.`,
        `Pi image request ${result.stopReason}${status ? ` ${status}` : ''}`,
      );
    }
    const images = result.output.flatMap((block): RawImageResult[] =>
      block.type === 'image'
        ? [{ data: { kind: 'base64', bytes: block.data } }]
        : [],
    );
    if (!images.length) {
      throw new ImageGenError(
        `Pi image provider ${provider.id} returned no image.`,
        'Pi image response empty',
      );
    }
    return images;
  },
};
