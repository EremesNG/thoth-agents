import type { OverlayFamily } from '../../agents/model-family';
import { type AgentRoleContract, getAgentRole } from '../core/agent-pack';
import { type PiSpecialistRole, piSpecialistName } from '../pi-specialists';

export const PI_MANAGED_OWNER = 'thoth-agents';
export const PI_ROOT_START = '<!-- thoth-agents:pi-root:start -->';
export const PI_ROOT_END = '<!-- thoth-agents:pi-root:end -->';

export interface PiAgentDefinitionInput {
  role: AgentRoleContract & { name: PiSpecialistRole };
  description: string;
  instructions: string;
  model?: string;
  effort?: string;
  skills?: readonly string[];
  /** Optional per-family overlays; capable pi-subagents append the serving one. */
  modelFamilyOverlays?: Partial<Record<OverlayFamily, string>>;
}

const EXPLORER_RESEARCH_TOOLS = [
  'mcp__context7',
  'mcp',
  'web_search',
  'fetch_content',
  'get_search_content',
  'source_check',
] as const;

export function getPiSpecialistDefaultTools(role: PiSpecialistRole): string[] {
  const contract = getAgentRole(role);
  return [
    'read',
    'bash',
    ...(contract.canMutateWorkspace ? ['edit', 'write'] : []),
    'grep',
    'find',
    'ls',
    'thoth_mem__mem_recall',
    'thoth_mem__mem_get',
    ...(role === 'explorer' ? ['codemode', ...EXPLORER_RESEARCH_TOOLS] : []),
  ];
}

function yamlScalar(value: string): string {
  return JSON.stringify(value);
}

export function renderPiAgentDefinition(input: PiAgentDefinitionInput): string {
  const tools = getPiSpecialistDefaultTools(input.role.name).join(', ');
  return [
    '---',
    `name: ${piSpecialistName(input.role.name)}`,
    `description: ${yamlScalar(input.description)}`,
    `tools: ${yamlScalar(tools)}`,
    ...(input.role.name === 'oracle'
      ? ['disallowed_tools: "ask_orchestrator"']
      : []),
    ...(input.model ? [`model: ${yamlScalar(input.model)}`] : []),
    ...(input.effort ? [`effort: ${yamlScalar(input.effort)}`] : []),
    ...(input.skills !== undefined
      ? [`skills: ${JSON.stringify(input.skills)}`]
      : []),
    ...Object.entries(input.modelFamilyOverlays ?? {}).map(
      ([family, overlay]) => `model_family_${family}: ${yamlScalar(overlay)}`,
    ),
    `managed-by: ${PI_MANAGED_OWNER}`,
    '---',
    '',
    input.instructions.trim(),
    '',
  ].join('\n');
}

export function renderPiRootBlock(instructions: string): string {
  return [PI_ROOT_START, instructions.trim(), PI_ROOT_END, ''].join('\n');
}
