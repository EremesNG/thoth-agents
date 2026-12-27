import type { AgentDefinition } from './orchestrator';
import { OPENCODE_PROMPT_DIALECT } from './prompt-dialects';
import {
  createWriteCapableSpecialistPromptSections,
  renderRolePrompt,
} from './prompt-sections';
import { composeAgentPrompt } from './prompt-utils';

const DESIGNER_PROMPT = renderRolePrompt(
  createWriteCapableSpecialistPromptSections('designer'),
  OPENCODE_PROMPT_DIALECT,
);

export function createDesignerAgent(
  model: string,
  customPrompt?: string,
  customAppendPrompt?: string,
): AgentDefinition {
  const prompt = composeAgentPrompt({
    basePrompt: DESIGNER_PROMPT,
    customPrompt,
    customAppendPrompt,
  });

  return {
    name: 'designer',
    description:
      'Owns bounded visual and creative implementation and verification.',
    config: {
      model,
      prompt,
      color: 'accent',
    },
  };
}
