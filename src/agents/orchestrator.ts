import type { AgentConfig } from './agent-config';
import { OPENCODE_PROMPT_DIALECT } from './prompt-dialects';
import {
  createOrchestratorPromptSections,
  renderRolePrompt,
} from './prompt-sections';
import {
  appendPromptSections,
  composeAgentPrompt,
  getModelFamilyPromptSection,
} from './prompt-utils';

export interface AgentDefinition {
  name: string;
  description?: string;
  config: AgentConfig;
  /** Priority-ordered model entries for runtime fallback resolution. */
  _modelArray?: Array<{ id: string; variant?: string }>;
}

const ORCHESTRATOR_PROMPT = renderRolePrompt(
  createOrchestratorPromptSections(),
  OPENCODE_PROMPT_DIALECT,
);

export function createOrchestratorAgent(
  model?: string | Array<string | { id: string; variant?: string }>,
  customPrompt?: string,
  customAppendPrompt?: string,
): AgentDefinition {
  const prompt = composeAgentPrompt({
    basePrompt: ORCHESTRATOR_PROMPT,
    customPrompt,
    customAppendPrompt: appendPromptSections(
      getModelFamilyPromptSection('orchestrator', model),
      customAppendPrompt,
    ),
  });

  const definition: AgentDefinition = {
    name: 'orchestrator',
    description:
      'Root owns intent, decisions, acceptance and synthesis; works directly by default and delegates when worthwhile.',
    config: {
      temperature: 0.1,
      prompt,
      color: 'primary',
      // steps: 100,
    },
  };

  if (Array.isArray(model)) {
    definition._modelArray = model.map((entry) =>
      typeof entry === 'string' ? { id: entry } : entry,
    );
  } else if (typeof model === 'string' && model) {
    definition.config.model = model;
  }

  return definition;
}
