// Modified by thoth-agents; see NOTICE for upstream provenance.
import { MAX_GENERATED_IMAGES } from './image-input.js';
import { discoverProviderModels } from './thoth/model-discovery.js';
import type { ImageModelCapabilities, ResolvedModel } from './types.js';

/**
 * Best-effort OpenRouter image capability discovery. Failure is deliberately
 * non-fatal: callers keep the static or generic contract.
 */
export async function discoverOpenRouterCapabilities(
  resolved: ResolvedModel,
  enabled = true,
  fetchImpl: typeof fetch = fetch,
): Promise<Partial<ImageModelCapabilities> | undefined> {
  if (!enabled || resolved.provider.api !== 'openrouter') return undefined;
  // Thoth discovery hook: share the canonical, bounded endpoint and catalog cache.
  const result = await discoverProviderModels(resolved.provider, fetchImpl);
  if ('reason' in result) return undefined;
  const row = result.models.find(({ id }) => id === resolved.remoteId)?.metadata;
  return row ? mapParameters(collectSupportedParameters(row)) : undefined;
}

function collectSupportedParameters(row: Record<string, unknown>): Map<string, unknown> {
  const parameters = new Map<string, unknown>();
  const add = (value: unknown) => {
    if (Array.isArray(value)) {
      for (const item of value) if (typeof item === 'string') parameters.set(item, true);
    } else if (isRecord(value)) {
      for (const [name, descriptor] of Object.entries(value)) parameters.set(name, descriptor);
    }
  };
  add(row.supported_parameters);
  // Some proxies inline endpoint records even though OpenRouter's public model
  // catalog normally links to them. Supporting both shapes is harmless.
  if (Array.isArray(row.endpoints)) {
    for (const endpoint of row.endpoints) if (isRecord(endpoint)) add(endpoint.supported_parameters);
  }
  return parameters;
}

function mapParameters(parameters: Map<string, unknown>): Partial<ImageModelCapabilities> {
  const capabilities: Partial<ImageModelCapabilities> = {};
  const enumValues = <T extends string>(name: string, allowed: readonly T[]): T[] | undefined => {
    if (!parameters.has(name)) return undefined;
    const descriptor = parameters.get(name);
    const values = isRecord(descriptor) && Array.isArray(descriptor.values) ? descriptor.values : allowed;
    const clean = values.filter((value): value is T => typeof value === 'string' && allowed.includes(value as T));
    return clean.length > 0 ? [...new Set(clean)] : undefined;
  };
  let formats = enumValues('output_format', ['png', 'jpeg', 'webp'] as const);
  // OpenRouter's normalized image API exposes raster encoding even when an
  // endpoint catalog only lists output_compression. Compression implies a
  // JPEG/WebP-capable encoding choice on that route.
  if (!formats && parameters.has('output_compression')) formats = ['png', 'jpeg', 'webp'];
  if (formats) capabilities.outputFormats = formats;
  const backgrounds = enumValues('background', ['auto', 'transparent', 'opaque'] as const);
  if (backgrounds) capabilities.backgroundValues = backgrounds;
  if (
    parameters.has('output_compression') &&
    formats?.some((format) => format === 'jpeg' || format === 'webp')
  ) {
    capabilities.supportsOutputCompression = true;
  }
  if (parameters.has('seed')) capabilities.supportsSeed = true;
  if (parameters.has('negative_prompt')) capabilities.supportsNegativePrompt = true;
  const nMax = descriptorMaximum(parameters.get('n'));
  if (!parameters.has('n')) {
    // A successful catalog lookup makes omission meaningful: OpenRouter says
    // unsupported parameters are absent, and such image routes are single-output.
    capabilities.nMax = 1;
    capabilities.nMaxSource = 'provider';
  } else if (nMax != null) {
    capabilities.nMax = Math.min(nMax, MAX_GENERATED_IMAGES);
    capabilities.nMaxSource = 'provider';
  } else {
    // The route advertises n but no usable numeric bound. Keep the extension's
    // safety ceiling and label it honestly rather than inventing provider docs.
    capabilities.nMax = MAX_GENERATED_IMAGES;
    capabilities.nMaxSource = 'extension';
  }
  return capabilities;
}

function descriptorMaximum(value: unknown): number | undefined {
  if (!isRecord(value)) return undefined;
  for (const candidate of [value.max, value.maximum, value.maxItems, value.max_items]) {
    if (Number.isInteger(candidate) && (candidate as number) >= 1) return candidate as number;
  }
  if (isRecord(value.range)) return descriptorMaximum(value.range);
  return undefined;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
