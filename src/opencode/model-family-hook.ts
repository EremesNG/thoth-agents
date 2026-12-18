import { modelFamilyOverlayFor } from '../agents/model-family';

const OVERLAY_PREFIX = '<model-profile family="';

interface FamilyRequest {
  agent?: string;
  model?: { id?: string };
  system: Array<{ type?: string; text?: string }>;
}

/**
 * Appends one deterministic model-family system part for Thoth agents, after
 * the host parts, from the model serving this request (fallbacks included).
 * Host parts, tools and history stay untouched.
 */
export function createModelFamilyHook(agentNames: ReadonlySet<string>) {
  return (request: FamilyRequest): void => {
    if (!request.agent || !agentNames.has(request.agent)) return;
    const system = request.system.filter(
      (part) => !part.text?.startsWith(OVERLAY_PREFIX),
    );
    const overlay = modelFamilyOverlayFor(request.model?.id);
    if (overlay) system.push({ type: 'text', text: overlay });
    request.system.splice(0, request.system.length, ...system);
  };
}
