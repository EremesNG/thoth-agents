import type { SettingsManager } from '@earendil-works/pi-coding-agent';
import type { ProviderLimitEntry } from '@thoth-agents/pi-core';
import type { SubagentInteractionResponse } from '../interaction-channel.js';
import type {
  LiveSteeringBridge,
  ModelRef,
  SubagentActivity,
  SubagentErrorMetadata,
  SubagentNotifyKind,
  SubagentRunner,
  SubagentRuntimeMetrics,
  ThinkingEffort,
  UsageStats,
} from '../types.js';

// Shared by the native host and extensions loaded by Pi's separate loader.
export const PROCESS_HOST_SCOPE = Symbol.for('pi.subagents.processHost');

export type RunResult = Awaited<ReturnType<SubagentRunner>>;
export type RunInput = Pick<
  Parameters<SubagentRunner>[0],
  | 'definition'
  | 'task'
  | 'taskId'
  | 'parentPiSessionId'
  | 'context'
  | 'cwd'
  | 'config'
  | 'timeBudget'
  | 'nested_session_path'
  | 'continuation'
> & {
  effectiveProfile: NonNullable<
    Parameters<SubagentRunner>[0]['effectiveProfile']
  >;
  parentCwd?: string;
  parentProjectTrusted?: boolean;
  parentGlobalSettings?: ReturnType<SettingsManager['getGlobalSettings']>;
  registeredToolNames?: string[];
  virtualModel?: boolean;
  hasOrchestratorChannel: boolean;
  interactionResponse?: SubagentInteractionResponse;
};

// Spike-only input, kept while the original bench script is still in use.

export interface StartInput {
  cwd: string;
  agent: { name: string; instructions: string };
  model: ModelRef;
  effort?: ThinkingEffort;
  tools: string[];
  /** Explicit locally installed extension entrypoints, trusted by the caller. */
  extensions: string[];
  prompt: string;
  busyMs?: number;
}

export interface HostResult {
  text: string;
  usage?: UsageStats;
  runtime_metrics: SubagentRuntimeMetrics;
}

export type HostEvent =
  | { kind: 'session'; model: ModelRef }
  | { kind: 'assistant-start' | 'settled' }
  | { kind: 'text'; delta: string }
  | {
      kind: 'tool';
      phase: 'start' | 'end';
      name: string;
      toolCallId: string;
      isError?: boolean;
    }
  | ({ kind: 'metrics' } & Omit<HostResult, 'text'>)
  | { kind: 'diagnostic'; message: string };

export type Request =
  | { op: 'probe'; input: StartInput }
  | { op: 'start'; input: RunInput }
  | { op: 'steer'; text: string }
  | { op: 'abort' };

export type Command =
  | (Request & { id: number })
  | { op: 'answer'; questionId: number; text: string; error?: boolean }
  | { op: 'pending-questions'; count: number }
  | { op: 'launch-deadline'; id: number; deadlineAt: number };

// Version-agnostic handshake: ready or a startup fatal is always the first
// stdout frame, sent as one `pi-host-v1\t` JSON line, never as parts or
// snapshot records. Preserve these shapes so older clients can fall back.
export type Ready = {
  type: 'ready';
  pid: number;
  buildId: string;
  descendant?: number;
};
export type Frame =
  | Ready
  | { type: 'event'; runId: number; event: HostEvent }
  | { type: 'activity'; runId: number; activity: SubagentActivity }
  | { type: 'provider-limit'; runId: number; entry: ProviderLimitEntry }
  | {
      type: 'bridge';
      runId: number;
      bridge?: Omit<LiveSteeringBridge, 'steer'>;
      requestLaunchDeadline?: true;
    }
  | { type: 'queue-consumed'; runId: number }
  | { type: 'ask'; runId: number; questionId: number; message: string }
  | { type: 'cancel-question'; runId: number; questionId: number }
  | { type: 'close-questions'; runId: number; reason: string }
  | {
      type: 'notify';
      runId: number;
      message: string;
      kind?: SubagentNotifyKind;
    }
  | { type: 'reply'; id: number; result?: Reply }
  | {
      type: 'reply';
      id: number;
      error: string;
      metadata?: SubagentErrorMetadata;
    }
  | {
      type: 'fatal';
      error: string;
      buildMismatch?: true;
      metadata?: SubagentErrorMetadata;
    };

export type Reply = HostResult | RunResult | 'queued' | 'handled';
