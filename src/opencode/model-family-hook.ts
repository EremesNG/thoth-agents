import {
  modelFamilyOverlayFor,
  OVERLAY_FAMILIES,
  renderModelFamilyOverlay,
} from '../agents/model-family';

// Only parts byte-identical to a Thoth overlay are Thoth-owned; host parts
// that merely look similar are never removed.
const THOTH_OVERLAYS: ReadonlySet<string> = new Set(
  OVERLAY_FAMILIES.map(renderModelFamilyOverlay),
);

interface FamilyRequest {
  agent?: string;
  model?: { id?: string };
  system: Array<{ type?: string; text?: string }>;
}

/**
 * Appends one deterministic model-family system part for Thoth agents, after
 * the host parts, from the model serving this request (fallbacks included).
 * Host parts, tools and history stay untouched; the request receives a new
 * system projection and the host's array is never mutated.
 */
export function createModelFamilyHook(agentNames: ReadonlySet<string>) {
  return (request: FamilyRequest): void => {
    if (!request.agent || !agentNames.has(request.agent)) return;
    const host = request.system.filter(
      (part) => part.text === undefined || !THOTH_OVERLAYS.has(part.text),
    );
    const overlay = modelFamilyOverlayFor(request.model?.id);
    const system = overlay ? [...host, { type: 'text', text: overlay }] : host;
    if (
      system.length === request.system.length &&
      system.every((part, index) => part === request.system[index])
    )
      return;
    request.system = system;
  };
}
