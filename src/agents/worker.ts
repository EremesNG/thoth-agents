import type { AgentDefinition } from './orchestrator';
import { OPENCODE_PROMPT_DIALECT } from './prompt-dialects';
import {
  createWriteCapableSpecialistPromptSections,
  renderRolePrompt,
} from './prompt-sections';
import { composeAgentPrompt } from './prompt-utils';

const WORKER_PROMPT = renderRolePrompt(
  createWriteCapableSpecialistPromptSections('worker'),
  OPENCODE_PROMPT_DIALECT,
);

export function createWorkerAgent(
  model: string,
  customPrompt?: string,
  customAppendPrompt?: string,
): AgentDefinition {
  const prompt = composeAgentPrompt({
    basePrompt: WORKER_PROMPT,
    customPrompt,
    customAppendPrompt,
  });

  return {
    name: 'worker',
    description:
      'Handles bounded discovery, research, design, implementation, tests and visual QA.',
    config: {
      model,
      temperature: 0.1,
      prompt,
      color: 'secondary',
      // steps: 80,
    },
  };
}
