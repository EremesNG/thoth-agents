import { buildBuiltInProvider, type ProviderRoute } from '../config.js';
import { findBuiltInModel, modelsForProvider } from '../models.js';
import type { ImageGenSettings } from '../types.js';
import {
  type DiscoveryProviderId,
  discoverProviderModels,
} from './model-discovery.js';

export type ImageModelRow = {
  id: string;
  selectionId: string;
  source: 'catalog' | 'discovered';
  lifecycle?: string;
};

export type ProviderModelRows = { rows: ImageModelRow[]; diagnostic?: string };

export function supportsLiveModelDiscovery(
  route: ProviderRoute,
): route is ProviderRoute & { providerId: DiscoveryProviderId } {
  return (
    (route.providerId === 'gemini' && route.id === 'gemini-api') ||
    (route.providerId === 'openrouter' && route.id === 'openrouter-api')
  );
}

/** The common picker/list row model; catalog labels and settings remain synchronous elsewhere. */
export async function loadProviderModelRows(
  route: ProviderRoute,
  settings: ImageGenSettings,
  fetchImpl: typeof fetch = fetch,
): Promise<ProviderModelRows> {
  const rows = route.modelIds.map((id): ImageModelRow => {
    const lifecycle = route.modelLifecycle?.[id];
    return {
      id,
      selectionId: id,
      source: 'catalog',
      ...(lifecycle ? { lifecycle } : {}),
    };
  });
  if (!supportsLiveModelDiscovery(route)) return { rows };

  const fallback = (reason: string): ProviderModelRows => ({
    rows,
    diagnostic: `${route.label} live discovery: ${reason}; using the catalog.`,
  });
  const providerId = route.providerId;
  if (
    settings.modelDiscovery === false ||
    (providerId === 'openrouter' && settings.openRouterDiscovery === false)
  ) {
    return fallback('disabled');
  }
  const provider = buildBuiltInProvider(providerId, settings);
  if (!provider) return fallback('route unavailable');
  const result = await discoverProviderModels(provider, fetchImpl);
  if ('reason' in result) return fallback(result.reason);

  const seen = new Set(route.modelIds);
  for (const model of modelsForProvider(providerId)) {
    if (model.remoteId) seen.add(model.remoteId);
    for (const alias of model.aliases ?? []) seen.add(alias);
  }
  for (const { id } of result.models) {
    // Gemini's existing resolver refuses to pass through a known foreign model.
    if (seen.has(id) || (providerId === 'gemini' && findBuiltInModel(id)))
      continue;
    seen.add(id);
    rows.push({ id, selectionId: `${providerId}/${id}`, source: 'discovered' });
  }
  return { rows };
}

export function plainModelRowLabel(row: ImageModelRow): string {
  return row.source === 'discovered' ? `${row.id} (discovered)` : row.id;
}
