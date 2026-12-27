/** Shared by portable editor contracts, config and harnesses; no host dependencies. */
export const ORCHESTRATOR_NAME = 'orchestrator' as const;
export const SHARED_SUBAGENT_NAMES = ['oracle', 'worker'] as const;
export const SUBAGENT_NAMES = ['designer', ...SHARED_SUBAGENT_NAMES] as const;
export const ALL_AGENT_NAMES = [ORCHESTRATOR_NAME, ...SUBAGENT_NAMES] as const;
export type BuiltinAgentName = (typeof ALL_AGENT_NAMES)[number];
/** Read-only Explorer ships only on Pi; other harnesses use a native explorer. */
export const EXPLORER_NAME = 'explorer' as const;
