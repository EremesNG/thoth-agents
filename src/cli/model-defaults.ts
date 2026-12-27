import {
  ALL_AGENT_NAMES,
  getDefaultOpenCodeModel,
  getDefaultOpenCodeVariant,
  PI_OPENAI_SPECIALIST_PRESET,
  SHARED_SUBAGENT_NAMES,
} from '../config';
import {
  CLAUDE_CODE_SUBAGENT_DEFAULT_EFFORTS,
  CLAUDE_CODE_SUBAGENT_DEFAULT_MODELS,
} from '../harness/adapters/claude-code';
import { PI_SPECIALIST_ROLES } from '../harness/pi-specialists';
import type { HarnessId } from '../harness/types';
import type { ModelRoleInput } from './operations/types';

/** Shipped recommendations, independent of installed configuration. */
export function getShippedModelRoles(harness: HarnessId): ModelRoleInput[] {
  if (harness === 'codex') return [];
  if (harness === 'opencode') {
    return ALL_AGENT_NAMES.map((role) => ({
      role,
      model: getDefaultOpenCodeModel(role),
      effort: { kind: 'effort', value: getDefaultOpenCodeVariant(role) },
    }));
  }

  if (harness === 'claude') {
    return SHARED_SUBAGENT_NAMES.map((role) => ({
      role,
      model: CLAUDE_CODE_SUBAGENT_DEFAULT_MODELS[role],
      effort: {
        kind: 'effort',
        value: CLAUDE_CODE_SUBAGENT_DEFAULT_EFFORTS[role],
      },
    }));
  }

  // Pi also ships the read-only Explorer.
  return PI_SPECIALIST_ROLES.map((role) => {
    const preset = PI_OPENAI_SPECIALIST_PRESET[role];
    return {
      role,
      model: `openai-codex/${preset.model}`,
      effort: { kind: 'effort', value: preset.effort },
    };
  });
}
