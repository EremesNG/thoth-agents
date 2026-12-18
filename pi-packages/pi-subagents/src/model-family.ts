type ModelFamily = 'openai' | 'claude' | 'gemini' | 'generic';
type OverlayFamily = Exclude<ModelFamily, 'generic'>;

export type ModelFamilyInstructions = Partial<Record<OverlayFamily, string>>;

export const OVERLAY_FAMILIES = [
  'openai',
  'claude',
  'gemini',
] as const satisfies readonly OverlayFamily[];

export function detectModelFamily(modelId: string | undefined): ModelFamily {
  const id = modelId?.trim().toLowerCase().split('/').pop() ?? '';
  if (!id) return 'generic';
  if (/claude/.test(id)) return 'claude';
  if (/gemini/.test(id)) return 'gemini';
  if (
    /(?:^|[^a-z0-9])gpt-\d/.test(id) ||
    /^o\d+(?:$|[-.])/.test(id) ||
    /(?:^|[^a-z])codex(?:$|[^a-z])/.test(id)
  )
    return 'openai';
  return 'generic';
}

export function modelFamilyOverlayFor(
  overlays: ModelFamilyInstructions,
  modelId: string | undefined,
): string | undefined {
  const family = detectModelFamily(modelId);
  return family === 'generic' ? undefined : overlays[family];
}

export function appendModelFamilyInstructions(
  instructions: string,
  overlays: ModelFamilyInstructions,
  modelId: string | undefined,
): string {
  const overlay = modelFamilyOverlayFor(overlays, modelId);
  return overlay === undefined ? instructions : `${instructions}\n\n${overlay}`;
}
