/** Shared by portable editor contracts, config and harnesses; no host dependencies. */
export const ORCHESTRATOR_NAME = 'orchestrator' as const;
export const SUBAGENT_NAMES = ['oracle', 'worker'] as const;
export const ALL_AGENT_NAMES = [ORCHESTRATOR_NAME, ...SUBAGENT_NAMES] as const;
export type BuiltinAgentName = (typeof ALL_AGENT_NAMES)[number];
