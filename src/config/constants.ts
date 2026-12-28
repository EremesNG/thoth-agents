import {
  type BuiltinAgentName,
  type EXPLORER_NAME,
  ORCHESTRATOR_NAME,
  SUBAGENT_NAMES,
} from './role-names';

type PresetRole = BuiltinAgentName | typeof EXPLORER_NAME;

export {
  ALL_AGENT_NAMES,
  ORCHESTRATOR_NAME,
  SHARED_SUBAGENT_NAMES,
  SUBAGENT_NAMES,
} from './role-names';

export type AgentName = BuiltinAgentName | (string & {});

// Subagent delegation rules: which agents can spawn which subagents
// orchestrator: can spawn all subagents (full delegation)
export const SUBAGENT_DELEGATION_RULES: Record<AgentName, readonly string[]> = {
  orchestrator: SUBAGENT_NAMES,
  designer: [],
  oracle: [],
  worker: [],
};

// @migration-sunset 2027-03-17 openai-pairs
/** Previous shipped defaults, retained only for upgrade comparison. */
export const LEGACY_OPENAI_PRESET = {
  designer: { model: 'gpt-6-sol', effort: 'medium' },
  explorer: { model: 'gpt-6-luna', effort: 'low' },
  oracle: { model: 'gpt-6-astra', effort: 'medium' },
  worker: { model: 'gpt-6-luna', effort: 'max' },
  orchestrator: { model: 'gpt-6-sol', effort: 'xhigh' },
} as const satisfies Record<PresetRole, { model: string; effort: string }>;

/** Later shipped pairs that current defaults have replaced. */
const PREVIOUS_OPENAI_PAIRS: Partial<
  Record<PresetRole, readonly { model: string; effort: string }[]>
> = {
  designer: [{ model: 'gpt-6-luna', effort: 'max' }],
  explorer: [{ model: 'gpt-6-luna', effort: 'max' }],
  oracle: [
    { model: 'gpt-6.1-sol', effort: 'xhigh' },
    { model: 'gpt-6.2-sol', effort: 'xhigh' },
  ],
  orchestrator: [{ model: 'gpt-6.1-sol', effort: 'high' }],
};

export function previousOpenAIPresets(role: PresetRole) {
  return [LEGACY_OPENAI_PRESET[role], ...(PREVIOUS_OPENAI_PAIRS[role] ?? [])];
}

export const CONFIRMED_OPENAI_SUBAGENT_PRESET = {
  designer: { model: 'gpt-6.3-astra', effort: 'medium' },
  oracle: { model: 'gpt-6.3-astra', effort: 'high' },
  worker: { model: 'gpt-6.3-astra', effort: 'low' },
} as const satisfies Record<
  Exclude<BuiltinAgentName, 'orchestrator'>,
  { model: string; effort: string }
>;

/** Pi also ships the read-only Explorer. */
export const PI_OPENAI_SPECIALIST_PRESET = {
  explorer: { model: 'gpt-6.2-sol', effort: 'low' },
  ...CONFIRMED_OPENAI_SUBAGENT_PRESET,
} as const;

/** Advice only. Names carry no provider because each account differs. */
export const RECOMMENDED_MODELS: Readonly<Record<string, readonly string[]>> = {
  designer: ['claude-opus-5-6', 'claude-sonnet-5-6', 'gemini-4-neon'],
  explorer: ['gpt-6.2-sol', 'claude-sonnet-5-6', 'gemini-helium'],
  oracle: ['gpt-6.3-astra', 'claude-opus-5-6'],
  worker: ['gpt-6.3-astra', 'claude-sonnet-5-6'],
};

/** Reviewers tend to be lenient with output from their own model family. */
export const ORACLE_FAMILY_ADVICE =
  'Use a different model family from the orchestrator.';

export const OPENCODE_OPENAI_ORCHESTRATOR_PRESET = {
  model: 'gpt-6.2-sol',
  effort: 'high',
} as const;

// Default models for each agent. OpenCode requires provider-qualified IDs,
// while the confirmed preset remains providerless for Codex.
// orchestrator is undefined so its model is fully resolved at runtime via priority fallback
function buildDefaultModels(): Record<AgentName, string | undefined> {
  const defaults: Record<AgentName, string | undefined> = {
    orchestrator: undefined,
    designer: undefined,
    oracle: undefined,
    worker: undefined,
  };

  for (const [name, { model }] of Object.entries(
    CONFIRMED_OPENAI_SUBAGENT_PRESET,
  )) {
    defaults[name] = `openai/${model}`;
  }

  return defaults;
}

export const DEFAULT_MODELS = buildDefaultModels();

export function getDefaultOpenCodeModel(name: BuiltinAgentName): string {
  const subagentModel = DEFAULT_MODELS[name];
  if (subagentModel !== undefined) {
    return subagentModel;
  }

  return `openai/${OPENCODE_OPENAI_ORCHESTRATOR_PRESET.model}`;
}

export function getDefaultOpenCodeVariant(name: BuiltinAgentName): string {
  if (name === ORCHESTRATOR_NAME) {
    return OPENCODE_OPENAI_ORCHESTRATOR_PRESET.effort;
  }

  return CONFIRMED_OPENAI_SUBAGENT_PRESET[name].effort;
}

// Polling configuration
export const POLL_INTERVAL_MS = 500;
export const POLL_INTERVAL_SLOW_MS = 1000;
export const POLL_INTERVAL_BACKGROUND_MS = 2000;

// Timeouts
export const DEFAULT_TIMEOUT_MS = 2 * 60 * 1000; // 2 minutes
export const MAX_POLL_TIME_MS = 5 * 60 * 1000; // 5 minutes
export const FALLBACK_FAILOVER_TIMEOUT_MS = 15_000;

// Polling stability
export const STABLE_POLLS_THRESHOLD = 3;
