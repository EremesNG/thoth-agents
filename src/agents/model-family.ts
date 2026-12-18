/**
 * Model-family overlays for Pi and OpenCode prompts.
 *
 * Detection uses model-id evidence only: provider or API names do not identify
 * the family reliably (Google serves Gemma, Copilot serves several vendors).
 * pi-subagents carries an equivalent detector; both run
 * `model-family-cases.json`.
 */
export type ModelFamily = 'openai' | 'claude' | 'gemini' | 'generic';
export type OverlayFamily = Exclude<ModelFamily, 'generic'>;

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

// Paraphrased vendor guidance (sources in .thoth change prompt-audit-model-family).
// Each overlay must not repeat or contradict shared prompt rules.
const OVERLAY_GUIDANCE: Record<OverlayFamily, readonly string[]> = {
  openai: [
    'Parallelize discovery and stop as soon as you can act.',
    'When an approach fails within scope, change approach and continue; finish what you can and explain what you could not complete and why.',
    'Do not reread files before every edit or write out step-by-step reasoning; skip routine updates when nothing changed.',
  ],
  claude: [
    'Make all independent tool calls in parallel; never use placeholders or guess parameters.',
    'Avoid over-engineering: make only changes that are requested or clearly necessary.',
    'In progress notes, say what you just found and what you are doing next.',
  ],
  gemini: [
    'Prefer calling a tool with the information available over asking for low-risk optional details.',
    'Beyond plans your instructions require, keep reasoning steps out of replies; return results.',
  ],
};

export function renderModelFamilyOverlay(family: OverlayFamily): string {
  return [
    `<model-profile family="${family}">`,
    ...OVERLAY_GUIDANCE[family].map((line) => `- ${line}`),
    '</model-profile>',
  ].join('\n');
}

/** Overlay for the serving model, or undefined for the generic family. */
export function modelFamilyOverlayFor(
  modelId: string | undefined,
): string | undefined {
  const family = detectModelFamily(modelId);
  return family === 'generic' ? undefined : renderModelFamilyOverlay(family);
}
