import { z } from 'zod';
import { omitRetiredRoles } from './retired-role';

import { ALL_AGENT_NAMES, type BuiltinAgentName } from './role-names';

const ProviderModelIdSchema = z
  .string()
  .regex(
    /^[^/\s]+\/[^\s]+$/,
    'Expected provider/model format (provider/.../model)',
  );

export const ManualAgentPlanSchema = z
  .object({
    primary: ProviderModelIdSchema,
    fallback1: ProviderModelIdSchema,
    fallback2: ProviderModelIdSchema,
    fallback3: ProviderModelIdSchema,
  })
  .superRefine((value, ctx) => {
    const unique = new Set([
      value.primary,
      value.fallback1,
      value.fallback2,
      value.fallback3,
    ]);
    if (unique.size !== 4) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'primary and fallbacks must be unique per agent',
      });
    }
  });

export const ManualPlanSchema = z.preprocess(
  omitRetiredRoles,
  z.strictObject({
    orchestrator: ManualAgentPlanSchema,
    designer: ManualAgentPlanSchema.optional(),
    oracle: ManualAgentPlanSchema,
    worker: ManualAgentPlanSchema,
  }),
);

export type ManualAgentName = BuiltinAgentName;
export type ManualAgentPlan = z.infer<typeof ManualAgentPlanSchema>;
export type ManualPlan = z.infer<typeof ManualPlanSchema>;

const AgentModelChainSchema = z.array(z.string()).min(1);
const SupportedAgentRecordKeySchema = z
  .string()
  .regex(/^(?!quick$|deep$).+$/, 'Unsupported removed agent role');

const FallbackChainsSchema = z.preprocess(
  omitRetiredRoles,
  z.record(SupportedAgentRecordKeySchema, AgentModelChainSchema),
);

export type FallbackAgentName = BuiltinAgentName;

// Agent override configuration (distinct from SDK's AgentConfig)
export const AgentOverrideConfigSchema = z.object({
  model: z
    .union([
      z.string(),
      z.array(
        z.union([
          z.string(),
          z.object({
            id: z.string(),
            variant: z.string().optional(),
          }),
        ]),
      ),
    ])
    .optional(),
  /** Pi specialist catalog filter; omitted discovers all, [] discovers none. */
  skills: z.array(z.string().trim().min(1)).optional(),
  temperature: z.number().min(0).max(2).optional(),
  steps: z.number().int().min(1).optional(),
  variant: z.string().optional().catch(undefined),
});

export type AgentOverrideConfig = z.infer<typeof AgentOverrideConfigSchema>;

/** Normalized model entry with optional per-model variant. */
export type ModelEntry = { id: string; variant?: string };

// MCP names
export const AgentNameSchema = z.enum(ALL_AGENT_NAMES);
export const McpNameSchema = z.enum(['exa', 'context7', 'grep_app']);
export type McpName = string;

export const CodexGenerationConfigSchema = z.object({
  enabled: z.boolean().default(false),
  outputRoot: z.string().optional(),
  dryRun: z.boolean().default(true),
});

export type CodexGenerationConfig = z.infer<typeof CodexGenerationConfigSchema>;

export const ClaudeCodeGenerationConfigSchema = z.object({
  enabled: z.boolean().default(false),
  outputRoot: z.string().optional(),
  dryRun: z.boolean().default(true),
});

export type ClaudeCodeGenerationConfig = z.infer<
  typeof ClaudeCodeGenerationConfigSchema
>;

export const FailoverConfigSchema = z.object({
  enabled: z.boolean().default(true),
  timeoutMs: z.number().min(0).default(15000),
  retryDelayMs: z.number().min(0).default(500),
  chains: FallbackChainsSchema.default({}),
});

export type FailoverConfig = z.infer<typeof FailoverConfigSchema>;

// Main plugin config
export const PluginConfigSchema = z.object({
  $schema: z.string().optional(),
  setDefaultAgent: z.boolean().optional(),
  scoringEngineVersion: z.enum(['v1', 'v2-shadow', 'v2']).optional(),
  balanceProviderUsage: z.boolean().optional(),
  manualPlan: ManualPlanSchema.optional(),
  agents: z
    .preprocess(
      omitRetiredRoles,
      z.record(SupportedAgentRecordKeySchema, AgentOverrideConfigSchema),
    )
    .optional(),
  disabled_mcps: z.array(z.string()).optional(),
  fallback: FailoverConfigSchema.optional(),
  codex: CodexGenerationConfigSchema.optional(),
  claudeCode: ClaudeCodeGenerationConfigSchema.optional(),
});

export type PluginConfig = z.infer<typeof PluginConfigSchema>;

// Agent names - re-exported from constants for convenience
export type { AgentName } from './constants';
