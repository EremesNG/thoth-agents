import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { SettingsManager } from '@earendil-works/pi-coding-agent';
import { describe, expect, it, vi } from 'vitest';
import {
  classifyFallbackFailure,
  classifyThrownError,
  deriveErrorString,
  normalizeErrorMetadata,
  SubagentStructuredError,
} from '../../src/error-metadata.js';
import type {
  SubagentDefinition,
  SubagentErrorMetadata,
  SubagentsConfig,
} from '../../src/types.js';
import { ModelRuntimeFixture } from '../helpers/model-runtime-fixture.js';
import { emptyFullResourceSdk } from './fixtures/resource-loader-fixture.js';

describe('subagent runner interaction-required bridge', () => {
  it('uses a lean isolated resource loader with modelRuntime and systemPromptOverride', async () => {
    vi.resetModules();
    let delegatedPrompt = '';
    const session = {
      getAllTools: () => [
        { name: 'read' },
        { name: 'ask_orchestrator' },
        { name: 'notify_orchestrator' },
      ],
      systemPrompt: '# Analyst\nSYSTEM_SENTINEL',
      subscribe: vi.fn(() => vi.fn()),
      prompt: vi.fn(async (prompt: string) => {
        delegatedPrompt = prompt;
      }),
      messages: [{ role: 'assistant', content: 'lean done' }],
      dispose: vi.fn(async () => undefined),
    };
    const createAgentSession = vi.fn(() => ({ session }));
    const inMemory = vi.fn(() => ({ kind: 'memory-session' }));
    const loaderInstances: any[] = [];
    class DefaultResourceLoader {
      options: any;
      reload = vi.fn(async () => undefined);
      constructor(options: any) {
        this.options = options;
        loaderInstances.push(this);
      }
    }
    vi.doMock('@earendil-works/pi-coding-agent', () => ({
      ...emptyFullResourceSdk,
      SettingsManager,
      DefaultPackageManager: undefined,
      ProjectTrustStore: undefined,
      ModelRuntime: ModelRuntimeFixture,
      DefaultResourceLoader,
      getAgentDir: () => '/agent-dir',
      SessionManager: { inMemory },
      createAgentSession,
    }));

    const { sdkSubagentRunner } = await import('../../src/runner.js');
    const definition: SubagentDefinition = {
      name: 'analyst',
      description: 'analysis',
      filePath: '/tmp/analyst.md',
      instructions: '# Analyst\nSYSTEM_SENTINEL',
      tools: ['read'],
    };
    const config: SubagentsConfig = {
      timeout_ms: 10_000,
      stall_timeout_ms: 10_000,
      max_concurrency: 1,
      default_tools: ['read'],
      session_resources: 'lean',
    };
    const activities: any[] = [];
    const modelRuntime = { getModel: vi.fn() };

    const result = await sdkSubagentRunner({
      definition,
      task: 'lean startup',
      cwd: '/workspace',
      ctx: { model: { provider: 'test', id: 'model' }, modelRuntime },
      config,
      signal: new AbortController().signal,
      onActivity: (activity) => activities.push(activity),
    });

    expect(activities).toContainEqual(
      expect.objectContaining({
        diagnostic: true,
        message:
          'DefaultPackageManager unavailable; child skill catalog omitted.',
        transcript: expect.stringContaining('child skill catalog omitted'),
      }),
    );
    expect(result.result).toBe('lean done');
    expect(loaderInstances).toHaveLength(1);
    expect(loaderInstances[0].reload).toHaveBeenCalledTimes(1);
    expect(loaderInstances[0].options).toMatchObject({
      cwd: '/workspace',
      agentDir: '/agent-dir',
      noSkills: true,
      additionalSkillPaths: [],
      noExtensions: true,
      noPromptTemplates: true,
      noThemes: true,
      noContextFiles: true,
    });
    expect(loaderInstances[0].options.systemPrompt).toBeUndefined();
    expect(typeof loaderInstances[0].options.systemPromptOverride).toBe(
      'function',
    );
    expect(loaderInstances[0].options.systemPromptOverride()).toBe(
      '# Analyst\nSYSTEM_SENTINEL',
    );
    expect(typeof loaderInstances[0].options.extensionsOverride).toBe(
      'function',
    );
    expect(inMemory).toHaveBeenCalledWith('/workspace');
    expect(createAgentSession).toHaveBeenCalledWith(
      expect.objectContaining({
        resourceLoader: loaderInstances[0],
        cwd: '/workspace',
        tools: ['read', 'ask_orchestrator', 'notify_orchestrator'],
        modelRuntime,
      }),
    );
    expect(createAgentSession).not.toHaveBeenCalledWith(
      expect.objectContaining({ authStorage: expect.anything() }),
    );
    expect(delegatedPrompt).toBe('## delegated task\nlean startup');
    expect(delegatedPrompt).not.toContain('SYSTEM_SENTINEL');
    expect(
      activities.some(
        (activity) => activity.system_prompt === '# Analyst\nSYSTEM_SENTINEL',
      ),
    ).toBe(true);
  });

  it('resolves configured models through modelRuntime.getModel before falling back to modelRegistry', async () => {
    vi.resetModules();
    const resolvedModel = { provider: 'runtime', id: 'resolved-model' };
    const session = {
      getAllTools: () => [{ name: 'read' }],
      subscribe: vi.fn(() => vi.fn()),
      prompt: vi.fn(async () => undefined),
      messages: [{ role: 'assistant', content: 'runtime done' }],
      dispose: vi.fn(async () => undefined),
    };
    const createAgentSession = vi.fn(() => ({ session }));
    vi.doMock('@earendil-works/pi-coding-agent', () => ({
      ...emptyFullResourceSdk,
      ModelRuntime: ModelRuntimeFixture,
      SessionManager: { inMemory: () => ({}) },
      createAgentSession,
    }));

    const { sdkSubagentRunner } = await import('../../src/runner.js');
    const modelRuntime = { getModel: vi.fn(() => resolvedModel) };
    const modelRegistry = {
      find: vi.fn(() => ({ provider: 'registry', id: 'old-path' })),
    };

    await sdkSubagentRunner({
      definition: {
        name: 'analyst',
        description: 'analysis',
        filePath: '/tmp/analyst.md',
        instructions: 'system',
        tools: ['read'],
        model: { provider: 'openai', id: 'gpt-5.5' },
      },
      task: 'use configured model',
      cwd: '/workspace',
      ctx: { modelRuntime, modelRegistry },
      config: {
        timeout_ms: 10_000,
        stall_timeout_ms: 10_000,
        max_concurrency: 1,
        default_tools: ['read'],
      },
      signal: new AbortController().signal,
    } as any);

    expect(modelRuntime.getModel).toHaveBeenCalledWith('openai', 'gpt-5.5');
    expect(modelRegistry.find).not.toHaveBeenCalled();
    expect(createAgentSession).toHaveBeenCalledWith(
      expect.objectContaining({ model: resolvedModel }),
    );
  });

  it('filters subagent extension hooks to tools and tool-safety events only', async () => {
    vi.resetModules();
    const loaderInstances: any[] = [];
    class DefaultResourceLoader {
      options: any;
      reload = vi.fn(async () => undefined);
      constructor(options: any) {
        this.options = options;
        loaderInstances.push(this);
      }
    }
    const session = {
      getAllTools: () => [{ name: 'read' }],
      systemPrompt: 'system',
      subscribe: vi.fn(() => vi.fn()),
      prompt: vi.fn(async () => undefined),
      messages: [{ role: 'assistant', content: 'ok' }],
      dispose: vi.fn(async () => undefined),
    };
    vi.doMock('@earendil-works/pi-coding-agent', () => ({
      ...emptyFullResourceSdk,
      SettingsManager,
      DefaultPackageManager: undefined,
      ProjectTrustStore: undefined,
      ModelRuntime: ModelRuntimeFixture,
      DefaultResourceLoader,
      getAgentDir: () => '/agent-dir',
      SessionManager: { inMemory: () => ({}) },
      createAgentSession: vi.fn(() => ({ session })),
    }));

    const { sdkSubagentRunner } = await import('../../src/runner.js');
    await sdkSubagentRunner({
      definition: {
        name: 'analyst',
        description: 'analysis',
        filePath: '/tmp/analyst.md',
        instructions: 'system',
        tools: ['read'],
      },
      task: 'ping',
      cwd: '/workspace',
      ctx: { model: { provider: 'test', id: 'model' } },
      config: {
        timeout_ms: 10_000,
        stall_timeout_ms: 10_000,
        max_concurrency: 1,
        default_tools: ['read'],
        session_resources: 'lean',
      },
      signal: new AbortController().signal,
    });

    const beforeAgentStart = vi.fn();
    const toolCall = vi.fn();
    const tool = { name: 'memory_search' };
    const filtered = loaderInstances[0].options.extensionsOverride({
      runtime: { keep: true },
      errors: [],
      extensions: [
        {
          path: 'memory',
          resolvedPath: 'memory',
          sourceInfo: {},
          handlers: new Map<string, any[]>([
            ['before_agent_start', [beforeAgentStart]],
            ['context', [vi.fn()]],
            ['tool_call', [toolCall]],
            ['user_bash', [vi.fn()]],
            ['message_update', [vi.fn()]],
          ]),
          tools: new Map([['memory_search', tool]]),
          messageRenderers: new Map([['memory-context', vi.fn()]]),
          commands: new Map([['memory', vi.fn()]]),
          flags: new Map([['flag', {}]]),
          shortcuts: new Map([['ctrl+x', {}]]),
        },
      ],
    });

    const extension = filtered.extensions[0];
    expect(extension.tools.get('memory_search')).toBe(tool);
    expect(extension.handlers.has('before_agent_start')).toBe(false);
    expect(extension.handlers.has('context')).toBe(false);
    expect(extension.handlers.has('message_update')).toBe(false);
    expect(extension.handlers.get('tool_call')).toEqual([toolCall]);
    expect(extension.handlers.has('user_bash')).toBe(true);
    expect(extension.commands.size).toBe(0);
    expect(extension.flags.size).toBe(0);
    expect(extension.shortcuts.size).toBe(0);
  });

  it('preserves structured interaction requests from nested tool failures while keeping result surfaces marker-free', async () => {
    vi.resetModules();
    const payload = {
      type: 'interaction_required',
      requestId: 'req-subagent-read',
      tool: 'read',
      action: 'read',
      origin: 'subagent',
      requester: { subagentName: 'sdd-apply', taskId: '2.10' },
      reason: 'Outside-workspace read requires approval.',
      reasonCode: 'outside_workspace_read_approval_required',
      riskLevel: 'medium',
      prompt: {
        title: 'Interaction required for read',
        message: 'Outside-workspace read requires approval.',
        choices: [
          'Allow once',
          'Allow for session',
          'Allow for project',
          'Deny',
        ],
        safeTarget: '/tmp/outside.txt',
      },
    };
    const structuredToolResult = {
      block: true,
      reason: 'Interaction response must be collected by the main thread.',
      details: {
        interactionRequest: {
          handle: 'perm_test_handle',
          payload,
          createdAt: new Date().toISOString(),
        },
      },
    };
    let subscriber: ((event: unknown) => void) | undefined;
    const session = {
      getAllTools: () => [{ name: 'read' }],
      subscribe: vi.fn((callback: (event: unknown) => void) => {
        subscriber = callback;
        return vi.fn();
      }),
      prompt: vi.fn(async () => {
        subscriber?.({
          type: 'tool_execution_start',
          toolName: 'read',
          args: { path: '../outside.txt' },
        });
        subscriber?.({
          type: 'tool_execution_end',
          toolName: 'read',
          isError: true,
          result: structuredToolResult,
        });
      }),
      messages: [
        { role: 'assistant', content: 'I could not complete the read.' },
      ],
      dispose: vi.fn(async () => undefined),
    };

    vi.doMock('@earendil-works/pi-coding-agent', () => ({
      ...emptyFullResourceSdk,
      ModelRuntime: ModelRuntimeFixture,
      SessionManager: { inMemory: () => ({}) },
      createAgentSession: vi.fn(() => ({ session })),
    }));

    const { sdkSubagentRunner } = await import('../../src/runner.js');
    const definition: SubagentDefinition = {
      name: 'sdd-apply',
      description: 'implementation executor',
      filePath: '/tmp/sdd-apply.md',
      instructions: 'return a concise result',
      tools: ['read'],
    };
    const config: SubagentsConfig = {
      timeout_ms: 10_000,
      stall_timeout_ms: 10_000,
      max_concurrency: 1,
      default_tools: ['read'],
    };
    const activities: Array<{
      transcript?: string;
      output?: string;
      message: string;
    }> = [];
    const cwd = fs.mkdtempSync(
      path.join(os.tmpdir(), 'pi-subagent-runner-interaction-'),
    );
    try {
      const result = await sdkSubagentRunner({
        definition,
        task: 'read outside workspace',
        cwd,
        ctx: { model: { provider: 'test', id: 'model' } },
        config,
        signal: new AbortController().signal,
        onActivity: (activity) => activities.push(activity),
      });

      expect(result.result).not.toContain('interaction_required:');
      expect(result.interaction_request).toEqual(
        expect.objectContaining({
          requestId: 'req-subagent-read',
          tool: 'read',
        }),
      );
      expect(
        activities
          .map((activity) => activity.transcript ?? activity.output ?? '')
          .join('\n'),
      ).not.toContain('interaction_required:');
      expect(session.prompt).toHaveBeenCalledOnce();
    } finally {
      fs.rmSync(cwd, { recursive: true, force: true });
    }
  });

  it('extracts interaction requests from nested Pi tool result details', async () => {
    vi.resetModules();
    const payload = {
      type: 'interaction_required',
      requestId: 'req-nested-details',
      tool: 'read',
      action: 'read',
      origin: 'subagent',
      reasonCode: 'outside_workspace_read_requires_approval',
      prompt: {
        title: 'Interaction required',
        message: 'Outside-workspace read requires approval.',
      },
    };
    let subscriber: ((event: unknown) => void) | undefined;
    const session = {
      getAllTools: () => [{ name: 'read' }],
      subscribe: vi.fn((callback: (event: unknown) => void) => {
        subscriber = callback;
        return vi.fn();
      }),
      prompt: vi.fn(async () => {
        subscriber?.({
          type: 'tool_execution_end',
          toolName: 'read',
          isError: true,
          result: {
            content: [
              {
                type: 'text',
                text: 'Interaction response must be collected by the main thread.',
              },
            ],
            details: {
              block: true,
              reason:
                'Interaction response must be collected by the main thread.',
              details: {
                interactionRequest: {
                  handle: 'perm_nested_details',
                  payload,
                  createdAt: new Date().toISOString(),
                },
              },
            },
          },
        });
      }),
      messages: [{ role: 'assistant', content: 'blocked' }],
      dispose: vi.fn(async () => undefined),
    };

    vi.doMock('@earendil-works/pi-coding-agent', () => ({
      ...emptyFullResourceSdk,
      ModelRuntime: ModelRuntimeFixture,
      SessionManager: { inMemory: () => ({}) },
      createAgentSession: vi.fn(() => ({ session })),
    }));

    const { sdkSubagentRunner } = await import('../../src/runner.js');
    const result = await sdkSubagentRunner({
      definition: {
        name: 'discovery',
        description: 'discovery',
        filePath: '/tmp/discovery.md',
        instructions: 'try read',
        tools: ['read'],
      },
      task: 'read outside workspace',
      cwd: fs.mkdtempSync(
        path.join(os.tmpdir(), 'pi-subagent-nested-interaction-'),
      ),
      ctx: { model: { provider: 'test', id: 'model' } },
      config: {
        timeout_ms: 10_000,
        stall_timeout_ms: 10_000,
        max_concurrency: 1,
        default_tools: ['read'],
      },
      signal: new AbortController().signal,
    });

    expect(result.interaction_request).toEqual(
      expect.objectContaining({ requestId: 'req-nested-details' }),
    );
    expect(result.result).not.toContain('interaction_required:');
  });

  it('recovers stripped interaction payloads from the shared channel when Pi drops tool result details', async () => {
    vi.resetModules();
    const payload = {
      type: 'interaction_required',
      requestId: 'req-channel-fallback',
      tool: 'read',
      action: 'read',
      origin: 'subagent',
      reasonCode: 'outside_workspace_read_requires_approval',
      prompt: {
        title: 'Interaction required',
        message: 'Outside-workspace read requires approval.',
      },
    };
    let subscriber: ((event: unknown) => void) | undefined;
    const session = {
      getAllTools: () => [{ name: 'read' }],
      subscribe: vi.fn((callback: (event: unknown) => void) => {
        subscriber = callback;
        return vi.fn();
      }),
      prompt: vi.fn(async () => {
        const { publishInteractionRequest } = await import(
          '../../src/interaction-channel.js'
        );
        publishInteractionRequest(payload as any);
        subscriber?.({
          type: 'tool_execution_end',
          toolName: 'read',
          isError: true,
          result: {
            content: [
              {
                type: 'text',
                text: 'Interaction response must be collected by the main thread.',
              },
            ],
            details: {},
          },
        });
      }),
      messages: [{ role: 'assistant', content: 'blocked' }],
      dispose: vi.fn(async () => undefined),
    };

    vi.doMock('@earendil-works/pi-coding-agent', () => ({
      ...emptyFullResourceSdk,
      ModelRuntime: ModelRuntimeFixture,
      SessionManager: { inMemory: () => ({}) },
      createAgentSession: vi.fn(() => ({ session })),
    }));

    const { sdkSubagentRunner } = await import('../../src/runner.js');
    const result = await sdkSubagentRunner({
      definition: {
        name: 'discovery',
        description: 'discovery',
        filePath: '/tmp/discovery.md',
        instructions: 'try read',
        tools: ['read'],
      },
      task: 'read outside workspace',
      cwd: fs.mkdtempSync(
        path.join(os.tmpdir(), 'pi-subagent-channel-fallback-'),
      ),
      ctx: { model: { provider: 'test', id: 'model' } },
      config: {
        timeout_ms: 10_000,
        stall_timeout_ms: 10_000,
        max_concurrency: 1,
        default_tools: ['read'],
      },
      signal: new AbortController().signal,
    });

    expect(result.interaction_request).toEqual(
      expect.objectContaining({ requestId: 'req-channel-fallback' }),
    );
    expect(result.result).not.toContain('interaction_required:');
  });

  it('passes profile model and effort to nested SDK sessions and reports them', async () => {
    vi.resetModules();
    const session = {
      getAllTools: () => [{ name: 'read' }],
      subscribe: vi.fn(() => vi.fn()),
      prompt: vi.fn(async () => undefined),
      messages: [{ role: 'assistant', content: 'done' }],
      dispose: vi.fn(async () => undefined),
    };
    const createAgentSession = vi.fn(() => ({ session }));

    vi.doMock('@earendil-works/pi-coding-agent', () => ({
      ...emptyFullResourceSdk,
      ModelRuntime: ModelRuntimeFixture,
      SessionManager: { inMemory: () => ({}) },
      createAgentSession,
    }));

    const { sdkSubagentRunner } = await import('../../src/runner.js');
    const definition: SubagentDefinition = {
      name: 'sdd-apply',
      description: 'apply executor',
      filePath: '/tmp/sdd-apply.md',
      instructions: 'return a concise result',
      tools: ['read'],
    };
    const config: SubagentsConfig = {
      timeout_ms: 10_000,
      stall_timeout_ms: 10_000,
      max_concurrency: 1,
      default_tools: ['read'],
    };
    const profileModel = { provider: 'profile', id: 'model' };

    const result = await sdkSubagentRunner({
      definition,
      task: 'apply work',
      cwd: '/workspace',
      ctx: {
        ...{
          model: { provider: 'orchestrator', id: 'model' },
          modelRegistry: {
            find: vi.fn((provider: string, id: string) =>
              provider === 'profile' && id === 'model'
                ? profileModel
                : undefined,
            ),
          },
          pi: { getThinkingLevel: () => 'low' },
        },
        modelProfile: {
          name: 'test',
          profile: {
            agents: {
              'sdd-apply': {
                model: { provider: 'profile', id: 'model' },
                effort: 'xhigh',
              },
            },
          },
          warnings: [],
        },
      },
      config,
      signal: new AbortController().signal,
    });

    expect(createAgentSession).toHaveBeenCalledWith(
      expect.objectContaining({ model: profileModel, thinkingLevel: 'xhigh' }),
    );
    expect(result).toMatchObject({
      model: 'profile/model',
      effort: 'xhigh',
      fallback_used: false,
    });
  });

  it('inherits missing profile fields from the remaining fallback chain', async () => {
    vi.resetModules();
    const session = {
      getAllTools: () => [{ name: 'read' }],
      subscribe: vi.fn(() => vi.fn()),
      prompt: vi.fn(async () => undefined),
      messages: [{ role: 'assistant', content: 'done' }],
      dispose: vi.fn(async () => undefined),
    };
    const createAgentSession = vi.fn(() => ({ session }));

    vi.doMock('@earendil-works/pi-coding-agent', () => ({
      ...emptyFullResourceSdk,
      ModelRuntime: ModelRuntimeFixture,
      SessionManager: { inMemory: () => ({}) },
      createAgentSession,
    }));

    const { sdkSubagentRunner } = await import('../../src/runner.js');
    const definition: SubagentDefinition = {
      name: 'sdd-design',
      description: 'design executor',
      filePath: '/tmp/sdd-design.md',
      instructions: 'return a concise result',
      model: { provider: 'frontmatter', id: 'model' },
      tools: ['read'],
    };
    const config: SubagentsConfig = {
      timeout_ms: 10_000,
      stall_timeout_ms: 10_000,
      max_concurrency: 1,
      default_tools: ['read'],
    };
    const frontmatterModel = { provider: 'frontmatter', id: 'model' };

    await sdkSubagentRunner({
      definition,
      task: 'design work',
      cwd: '/workspace',
      ctx: {
        ...{
          modelRegistry: { find: vi.fn(() => frontmatterModel) },
          model: { provider: 'orchestrator', id: 'model' },
          thinkingLevel: 'low',
        },
        modelProfile: {
          name: 'test',
          profile: { agents: { 'sdd-design': { effort: 'high' } } },
          warnings: [],
        },
      },
      config,
      signal: new AbortController().signal,
    });

    expect(createAgentSession).toHaveBeenCalledWith(
      expect.objectContaining({
        model: frontmatterModel,
        thinkingLevel: 'high',
      }),
    );
  });

  it('keeps no-profile default-config and orchestrator-inherited behavior unchanged', async () => {
    vi.resetModules();
    const session = {
      getAllTools: () => [{ name: 'read' }],
      subscribe: vi.fn(() => vi.fn()),
      prompt: vi.fn(async () => undefined),
      messages: [{ role: 'assistant', content: 'done' }],
      dispose: vi.fn(async () => undefined),
    };
    const createAgentSession = vi.fn(() => ({ session }));

    vi.doMock('@earendil-works/pi-coding-agent', () => ({
      ...emptyFullResourceSdk,
      ModelRuntime: ModelRuntimeFixture,
      SessionManager: { inMemory: () => ({}) },
      createAgentSession,
    }));

    const { sdkSubagentRunner } = await import('../../src/runner.js');
    const definition: SubagentDefinition = {
      name: 'reviewer',
      description: 'reviewer executor',
      filePath: '/tmp/reviewer.md',
      instructions: 'return a concise result',
      tools: ['read'],
    };
    const defaultModel = { provider: 'default', id: 'model' };
    const config: SubagentsConfig = {
      default_model: { provider: 'default', id: 'model' },
      default_effort: 'medium',
      timeout_ms: 10_000,
      stall_timeout_ms: 10_000,
      max_concurrency: 1,
      default_tools: ['read'],
    };

    await sdkSubagentRunner({
      definition,
      task: 'review work',
      cwd: '/workspace',
      ctx: {
        modelRegistry: { find: vi.fn(() => defaultModel) },
        model: { provider: 'orchestrator', id: 'model' },
        thinkingLevel: 'low',
      },
      config,
      signal: new AbortController().signal,
    });

    expect(createAgentSession).toHaveBeenLastCalledWith(
      expect.objectContaining({ model: defaultModel, thinkingLevel: 'medium' }),
    );

    createAgentSession.mockClear();
    await sdkSubagentRunner({
      definition,
      task: 'review work',
      cwd: '/workspace',
      ctx: {
        model: { provider: 'orchestrator', id: 'model' },
        thinkingLevel: 'low',
      },
      config: {
        ...config,
        default_model: undefined,
        default_effort: undefined,
      },
      signal: new AbortController().signal,
    });

    expect(createAgentSession).toHaveBeenLastCalledWith(
      expect.objectContaining({
        model: { provider: 'orchestrator', id: 'model' },
        thinkingLevel: 'low',
      }),
    );
  });

  it.each([
    'virtual',
    'unresolved',
  ] as const)('does not infer a family from %s child model references', async (kind) => {
    vi.resetModules();
    const ref = { provider: 'test', id: 'gpt-5' };
    const session = {
      model: kind === 'virtual' ? { ...ref, api: 'pi-virtual' } : undefined,
      getAllTools: () => [{ name: 'read' }],
      subscribe: () => () => {},
      prompt: vi.fn(async () => undefined),
      messages: [{ role: 'assistant', content: 'done' }],
      dispose: async () => undefined,
    };
    vi.doMock('@earendil-works/pi-coding-agent', () => ({
      ...emptyFullResourceSdk,
      SessionManager: { inMemory: () => ({}) },
      createAgentSession: () => ({ session }),
    }));
    const { runSdkSubagent } = await import('../../src/runner/sdk-runner.js');
    const activities: string[] = [];
    const run = runSdkSubagent(
      {
        definition: {
          name: 'worker',
          description: 'worker',
          filePath: '/tmp/worker.md',
          instructions: 'Body',
          modelFamilyInstructions: { openai: 'Not applicable' },
          tools: ['read'],
          model: ref,
        },
        task: 'work',
        cwd: '/workspace',
        ctx: {
          modelRuntime: {
            getModel: () => session.model,
            refresh: async () => {},
          },
        },
        config: {
          timeout_ms: 10000,
          stall_timeout_ms: 10000,
          max_concurrency: 1,
          default_tools: ['read'],
        },
        signal: new AbortController().signal,
        onActivity: (activity) => {
          if (activity.system_prompt) activities.push(activity.system_prompt);
        },
      },
      {},
    );
    if (kind === 'unresolved') {
      await expect(run).rejects.toMatchObject({
        error_metadata: {
          category: 'provider_api_error',
          source: { model: 'test/gpt-5' },
        },
      });
      expect(session.prompt).not.toHaveBeenCalled();
    } else {
      expect((await run).system_prompt).toBe('Body');
    }
    expect(activities.join('')).not.toContain('Not applicable');
  });

  it('reports unresolved profile models with the subagent name and selected model', async () => {
    vi.resetModules();
    vi.doMock('@earendil-works/pi-coding-agent', () => ({
      ...emptyFullResourceSdk,
      ModelRuntime: ModelRuntimeFixture,
      SessionManager: { inMemory: () => ({}) },
      createAgentSession: vi.fn(),
    }));

    const { sdkSubagentRunner } = await import('../../src/runner.js');
    await expect(
      sdkSubagentRunner({
        definition: {
          name: 'sdd-apply',
          description: 'apply executor',
          filePath: '/tmp/sdd-apply.md',
          instructions: 'return a concise result',
          tools: ['read'],
        },
        task: 'apply work',
        cwd: '/workspace',
        ctx: {
          ...{
            modelRegistry: { find: vi.fn(() => undefined) },
            model: { provider: 'orchestrator', id: 'model' },
          },
          modelProfile: {
            name: 'test',
            profile: {
              agents: {
                'sdd-apply': { model: { provider: 'missing', id: 'model' } },
              },
            },
            warnings: [],
          },
        },
        config: {
          timeout_ms: 10_000,
          stall_timeout_ms: 10_000,
          max_concurrency: 1,
          default_tools: ['read'],
        },
        signal: new AbortController().signal,
      }),
    ).rejects.toThrow(
      'Subagent sdd-apply could not resolve selected model missing/model',
    );
  });

  it('passes the resolved thinking effort to nested SDK sessions and reports it', async () => {
    vi.resetModules();
    const session = {
      getAllTools: () => [{ name: 'read' }],
      subscribe: vi.fn(() => vi.fn()),
      prompt: vi.fn(async () => undefined),
      messages: [{ role: 'assistant', content: 'done' }],
      dispose: vi.fn(async () => undefined),
    };
    const createAgentSession = vi.fn(() => ({ session }));

    vi.doMock('@earendil-works/pi-coding-agent', () => ({
      ...emptyFullResourceSdk,
      ModelRuntime: ModelRuntimeFixture,
      SessionManager: { inMemory: () => ({}) },
      createAgentSession,
    }));

    const { sdkSubagentRunner } = await import('../../src/runner.js');
    const definition: SubagentDefinition = {
      name: 'sdd-design',
      description: 'design executor',
      filePath: '/tmp/sdd-design.md',
      instructions: 'return a concise result',
      effort: 'high',
      tools: ['read'],
    };
    const config: SubagentsConfig = {
      timeout_ms: 10_000,
      stall_timeout_ms: 10_000,
      max_concurrency: 1,
      default_tools: ['read'],
    };

    const result = await sdkSubagentRunner({
      definition,
      task: 'design work',
      cwd: '/workspace',
      ctx: {
        model: { provider: 'test', id: 'model' },
        pi: { getThinkingLevel: () => 'low' },
      },
      config,
      signal: new AbortController().signal,
    });

    expect(createAgentSession).toHaveBeenCalledWith(
      expect.objectContaining({ thinkingLevel: 'high' }),
    );
    expect(result.effort).toBe('high');
  });

  it('expands wildcard tool patterns from all registered parent-session tools', async () => {
    vi.resetModules();
    const session = {
      subscribe: vi.fn(() => vi.fn()),
      prompt: vi.fn(async () => undefined),
      messages: [{ role: 'assistant', content: 'done' }],
      dispose: vi.fn(async () => undefined),
      getAllTools: vi.fn(() =>
        ['tool_lookup', 'tool_write', 'tool_hidden', 'read'].map((name) => ({
          name,
        })),
      ),
      getActiveToolNames: vi.fn(() => ['tool_lookup', 'tool_write', 'read']),
    };
    const createAgentSession = vi.fn(() => ({ session }));
    const getTools = vi.fn(() => [
      { name: 'read' },
      { name: 'tool_lookup' },
      { name: 'tool_write' },
    ]);
    const getAllTools = vi.fn(() => [
      { name: 'read' },
      { name: 'tool_lookup' },
      { name: 'tool_write' },
      { name: 'tool_hidden' },
    ]);

    vi.doMock('@earendil-works/pi-coding-agent', () => ({
      ...emptyFullResourceSdk,
      ModelRuntime: ModelRuntimeFixture,
      SessionManager: { inMemory: () => ({}) },
      createAgentSession,
    }));

    const { sdkSubagentRunner } = await import('../../src/runner.js');
    await sdkSubagentRunner({
      definition: {
        name: 'tool-user',
        description: 'tool user',
        filePath: '/tmp/tool-user.md',
        instructions: 'return a concise result',
        tools: ['tool_*', 'read'],
      },
      task: 'use tools',
      cwd: '/workspace',
      ctx: {
        model: { provider: 'test', id: 'model' },
        pi: { getTools, getAllTools },
      },
      config: {
        timeout_ms: 10_000,
        stall_timeout_ms: 10_000,
        max_concurrency: 1,
        default_tools: ['read'],
      },
      signal: new AbortController().signal,
    } as any);

    expect(createAgentSession).toHaveBeenCalledWith(
      expect.objectContaining({
        tools: [
          'tool_lookup',
          'tool_write',
          'tool_hidden',
          'read',
          'ask_orchestrator',
          'notify_orchestrator',
        ],
      }),
    );
  });

  it('expands wildcard patterns from default_tools using registered parent-session tools', async () => {
    vi.resetModules();
    const session = {
      subscribe: vi.fn(() => vi.fn()),
      prompt: vi.fn(async () => undefined),
      messages: [{ role: 'assistant', content: 'done' }],
      dispose: vi.fn(async () => undefined),
      getAllTools: vi.fn(() =>
        ['tool_lookup', 'read'].map((name) => ({ name })),
      ),
      getActiveToolNames: vi.fn(() => ['tool_lookup', 'read']),
    };
    const createAgentSession = vi.fn(() => ({ session }));
    const getAllTools = vi.fn(() => ['read', 'tool_lookup']);

    vi.doMock('@earendil-works/pi-coding-agent', () => ({
      ...emptyFullResourceSdk,
      ModelRuntime: ModelRuntimeFixture,
      SessionManager: { inMemory: () => ({}) },
      createAgentSession,
    }));

    const { sdkSubagentRunner } = await import('../../src/runner.js');
    await sdkSubagentRunner({
      definition: {
        name: 'tool-user',
        description: 'tool user',
        filePath: '/tmp/tool-user.md',
        instructions: 'return a concise result',
        tools: [],
      },
      task: 'use tools',
      cwd: '/workspace',
      ctx: { model: { provider: 'test', id: 'model' }, pi: { getAllTools } },
      config: {
        timeout_ms: 10_000,
        stall_timeout_ms: 10_000,
        max_concurrency: 1,
        default_tools: ['tool_*', 'read'],
      },
      signal: new AbortController().signal,
    } as any);

    expect(createAgentSession).toHaveBeenCalledWith(
      expect.objectContaining({
        tools: [
          'tool_lookup',
          'read',
          'ask_orchestrator',
          'notify_orchestrator',
        ],
      }),
    );
  });

  it('resolves * from the fresh registered inventory regardless of root activation', async () => {
    vi.resetModules();
    let childTools: string[] = [];
    const session = {
      subscribe: vi.fn(() => vi.fn()),
      prompt: vi.fn(async () => undefined),
      messages: [{ role: 'assistant', content: 'done' }],
      dispose: vi.fn(async () => undefined),
      getAllTools: vi.fn(() => childTools.map((name) => ({ name }))),
      getActiveToolNames: vi.fn(() => childTools),
    };
    const createAgentSession = vi.fn((options: any) => {
      childTools = options.tools;
      return { session };
    });
    const registeredTools = [
      { name: 'read' },
      { name: 'inactive_extension_tool' },
      { name: 'ask_user_question' },
      { name: 'todo' },
      { name: 'subagent_run' },
    ];
    const getAllTools = vi.fn(() => registeredTools);
    const getActiveTools = vi.fn(() => [
      { name: 'read' },
      { name: 'AskClaude' },
      { name: 'AskAntigravity' },
      { name: 'ask_user_question' },
      { name: 'todo' },
      { name: 'subagent_run' },
    ]);
    const getTools = vi.fn(() => [{ name: 'read' }]);

    vi.doMock('@earendil-works/pi-coding-agent', () => ({
      ...emptyFullResourceSdk,
      ModelRuntime: ModelRuntimeFixture,
      SessionManager: { inMemory: () => ({}) },
      createAgentSession,
    }));

    const { sdkSubagentRunner } = await import('../../src/runner.js');
    const definition: SubagentDefinition = {
      name: 'tool-user',
      description: 'tool user',
      filePath: '/tmp/tool-user.md',
      instructions: 'return a concise result',
      tools: ['*'],
    };
    const config: SubagentsConfig = {
      timeout_ms: 10_000,
      stall_timeout_ms: 10_000,
      max_concurrency: 1,
      default_tools: ['read'],
    };
    const input = {
      definition,
      task: 'use every registered tool',
      cwd: '/workspace',
      ctx: {
        model: { provider: 'test', id: 'model' },
        pi: { getActiveTools, getAllTools, getTools },
      },
      config,
      signal: new AbortController().signal,
    } as any;

    await sdkSubagentRunner(input);
    registeredTools.push({ name: 'future_extension_tool' });
    await sdkSubagentRunner(input);
    expect(
      createAgentSession.mock.calls.map(([options]) => options.tools),
    ).toEqual([
      [
        'read',
        'inactive_extension_tool',
        'ask_user_question',
        'todo',
        'ask_orchestrator',
        'notify_orchestrator',
      ],
      [
        'read',
        'inactive_extension_tool',
        'ask_user_question',
        'todo',
        'future_extension_tool',
        'ask_orchestrator',
        'notify_orchestrator',
      ],
    ]);
  });

  it('keeps only the injected tool with an empty registered inventory', async () => {
    vi.resetModules();
    let childTools: string[] = [];
    const session = {
      subscribe: vi.fn(() => vi.fn()),
      prompt: vi.fn(async () => undefined),
      messages: [{ role: 'assistant', content: 'done' }],
      dispose: vi.fn(async () => undefined),
      getAllTools: vi.fn(() => childTools.map((name) => ({ name }))),
      getActiveToolNames: vi.fn(() => childTools),
    };
    const createAgentSession = vi.fn((options: any) => {
      childTools = options.tools;
      return { session };
    });
    const getActiveTools = vi.fn(() => ['read']);
    const getAllTools = vi.fn(() => []);
    const getTools = vi.fn(() => [{ name: 'read' }]);

    vi.doMock('@earendil-works/pi-coding-agent', () => ({
      ...emptyFullResourceSdk,
      ModelRuntime: ModelRuntimeFixture,
      SessionManager: { inMemory: () => ({}) },
      createAgentSession,
    }));

    const { sdkSubagentRunner } = await import('../../src/runner.js');
    await sdkSubagentRunner({
      definition: {
        name: 'tool-user',
        description: 'tool user',
        filePath: '/tmp/tool-user.md',
        instructions: 'return a concise result',
        tools: ['*'],
      },
      task: 'use registered tools',
      cwd: '/workspace',
      ctx: {
        model: { provider: 'test', id: 'model' },
        pi: { getActiveTools, getAllTools, getTools },
      },
      config: {
        timeout_ms: 10_000,
        stall_timeout_ms: 10_000,
        max_concurrency: 1,
        default_tools: ['read'],
      },
      signal: new AbortController().signal,
    } as any);

    expect(createAgentSession).toHaveBeenCalledWith(
      expect.objectContaining({
        tools: ['ask_orchestrator', 'notify_orchestrator'],
      }),
    );
  });

  it('does not substitute legacy active tools when the registered inventory is unavailable', async () => {
    vi.resetModules();
    let childTools: string[] = [];
    const session = {
      subscribe: vi.fn(() => vi.fn()),
      prompt: vi.fn(async () => undefined),
      messages: [{ role: 'assistant', content: 'done' }],
      dispose: vi.fn(async () => undefined),
      getAllTools: vi.fn(() => childTools.map((name) => ({ name }))),
      getActiveToolNames: vi.fn(() => childTools),
    };
    const createAgentSession = vi.fn((options: any) => {
      childTools = options.tools;
      return { session };
    });
    const getTools = vi.fn(() => [
      { name: 'read' },
      { name: 'legacy_extension_tool' },
    ]);

    vi.doMock('@earendil-works/pi-coding-agent', () => ({
      ...emptyFullResourceSdk,
      ModelRuntime: ModelRuntimeFixture,
      SessionManager: { inMemory: () => ({}) },
      createAgentSession,
    }));

    const { sdkSubagentRunner } = await import('../../src/runner.js');
    const config: SubagentsConfig = {
      timeout_ms: 10_000,
      stall_timeout_ms: 10_000,
      max_concurrency: 1,
      default_tools: ['read'],
    };
    const run = (selector: string) =>
      sdkSubagentRunner({
        definition: {
          name: 'tool-user',
          description: 'tool user',
          filePath: '/tmp/tool-user.md',
          instructions: 'return a concise result',
          tools: [selector],
        },
        task: 'use selected tools',
        cwd: '/workspace',
        ctx: { model: { provider: 'test', id: 'model' }, pi: { getTools } },
        config,
        signal: new AbortController().signal,
      } as any);

    await run('*');
    await expect(run('@active')).rejects.toThrow(/@active.*removed.*\*/);

    expect(
      createAgentSession.mock.calls.map(([options]) => options.tools),
    ).toEqual([['ask_orchestrator', 'notify_orchestrator']]);
  });

  it('reports all-missing explicit implementations while permitting root-inactive registered tools', async () => {
    vi.resetModules();
    const missingSession = {
      subscribe: vi.fn(() => vi.fn()),
      prompt: vi.fn(async () => undefined),
      messages: [{ role: 'assistant', content: 'done' }],
      dispose: vi.fn(async () => undefined),
      getAllTools: vi.fn(() => []),
      getActiveToolNames: vi.fn(() => []),
    };
    const inactiveSession = {
      subscribe: vi.fn(() => vi.fn()),
      prompt: vi.fn(async () => undefined),
      messages: [{ role: 'assistant', content: 'done' }],
      dispose: vi.fn(async () => undefined),
      getAllTools: vi.fn(() => [{ name: 'inactive_extension_tool' }]),
      getActiveToolNames: vi.fn(() => []),
    };
    let session: typeof missingSession | typeof inactiveSession =
      missingSession;
    const createAgentSession = vi.fn(() => ({ session }));

    vi.doMock('@earendil-works/pi-coding-agent', () => ({
      ...emptyFullResourceSdk,
      ModelRuntime: ModelRuntimeFixture,
      SessionManager: { inMemory: () => ({}) },
      createAgentSession,
    }));

    const { sdkSubagentRunner } = await import('../../src/runner.js');
    const run = () =>
      sdkSubagentRunner({
        definition: {
          name: 'tool-user',
          description: 'tool user',
          filePath: '/tmp/tool-user.md',
          instructions: 'return a concise result',
          tools: ['inactive_extension_tool'],
          disallowed_tools: ['ask_orchestrator', 'notify_orchestrator'],
        },
        task: 'use explicitly selected inactive tool',
        cwd: '/workspace',
        ctx: {
          model: { provider: 'test', id: 'model' },
          pi: { getActiveTools: () => [] },
        },
        config: {
          timeout_ms: 10_000,
          stall_timeout_ms: 10_000,
          max_concurrency: 1,
          default_tools: ['read'],
        },
        signal: new AbortController().signal,
      } as any);

    await expect(run()).rejects.toThrow('inactive_extension_tool');
    session = inactiveSession;
    await expect(run()).resolves.toMatchObject({ result: 'done' });

    expect(missingSession.prompt).not.toHaveBeenCalled();
    expect(inactiveSession.prompt).toHaveBeenCalledOnce();
    expect(missingSession.dispose).toHaveBeenCalledOnce();
    expect(inactiveSession.dispose).toHaveBeenCalledOnce();
  });

  it('drops missing explicit tools but rejects all-missing and unexpected registrations before prompting', async () => {
    vi.resetModules();
    let registered: string[] = [];
    const session = {
      subscribe: vi.fn(() => vi.fn()),
      prompt: vi.fn(async () => undefined),
      messages: [{ role: 'assistant', content: 'done' }],
      dispose: vi.fn(async () => undefined),
      getAllTools: () => registered.map((name) => ({ name })),
      getActiveToolNames: () => ['read'],
    };
    vi.doMock('@earendil-works/pi-coding-agent', () => ({
      ...emptyFullResourceSdk,
      ModelRuntime: ModelRuntimeFixture,
      SessionManager: { inMemory: () => ({}) },
      createAgentSession: () => ({ session: { ...session } }),
    }));
    const { sdkSubagentRunner } = await import('../../src/runner.js');
    const run = (tools: string[]) =>
      sdkSubagentRunner({
        definition: {
          name: 'reader',
          description: 'reader',
          filePath: '/tmp/reader.md',
          instructions: 'read only',
          tools,
          disallowed_tools: [
            'ask_orchestrator',
            'notify_orchestrator',
            'ask_user_question',
            'todo',
          ],
        },
        task: 'read a file',
        cwd: '/workspace',
        ctx: { model: { provider: 'test', id: 'model' } },
        config: {
          timeout_ms: 10_000,
          stall_timeout_ms: 10_000,
          max_concurrency: 1,
          default_tools: ['read'],
        },
        signal: new AbortController().signal,
      });
    await expect(run(['read'])).rejects.toThrow('missing implementation: read');
    registered = ['read', 'subagent_run'];
    await expect(run(['read', 'missing_fixture_tool'])).rejects.toThrow(
      'unexpectedly registered: subagent_run',
    );
    expect(session.prompt).not.toHaveBeenCalled();
    expect(session.dispose).toHaveBeenCalledTimes(2);
    registered = ['read'];
    await expect(
      run([
        'read',
        'missing_fixture_tool',
        'subagent_run',
        'ask_user_question',
        'todo',
      ]),
    ).resolves.toMatchObject({
      result: 'done',
      dropped_tools: ['missing_fixture_tool'],
    });
  });

  it.each([
    ['1.4.0', false],
    ['1.4.9', false],
    ['1.5.0', true],
    ['1.6.0', true],
    [undefined, false],
  ])('detects Pi %s runtime support as %s from the loaded SDK version export', async (version, supported) => {
    const { detectPiRuntimeSupport } = await import(
      '../../src/runner/pi-sdk-module.js'
    );

    const runtime = detectPiRuntimeSupport(version);
    expect(runtime.supported).toBe(supported);
    expect(runtime).toEqual({
      supported,
      detected_pi_version: version ?? 'unknown',
      required_pi_version: '>=1.5.0',
    });
  });

  it('registers the nested SDK live steering bridge and clears it after settlement', async () => {
    vi.resetModules();
    const steer = vi.fn(async () => 'queued');
    const session = {
      getAllTools: () => [{ name: 'read' }],
      steer,
      subscribe: vi.fn(() => vi.fn()),
      prompt: vi.fn(async () => undefined),
      messages: [{ role: 'assistant', content: 'done' }],
      dispose: vi.fn(async () => undefined),
    };
    const createAgentSession = vi.fn(() => ({ session }));
    vi.doMock('@earendil-works/pi-coding-agent', () => ({
      ...emptyFullResourceSdk,
      ModelRuntime: ModelRuntimeFixture,
      VERSION: '1.5.0',
      SessionManager: { inMemory: () => ({}) },
      createAgentSession,
    }));

    try {
      const { sdkSubagentRunner } = await import('../../src/runner.js');
      const bridges: any[] = [];
      let cleared = 0;
      await sdkSubagentRunner({
        definition: {
          name: 'sdd-apply',
          description: 'implementation executor',
          filePath: '/tmp/sdd-apply.md',
          instructions: 'return a concise result',
          tools: ['read'],
        },
        task: 'implement work',
        cwd: '/workspace',
        ctx: { model: { provider: 'test', id: 'model' } },
        config: {
          timeout_ms: 10_000,
          stall_timeout_ms: 10_000,
          max_concurrency: 1,
          default_tools: ['read'],
        },
        signal: new AbortController().signal,
        registerLiveBridge: (bridge) => bridges.push(bridge),
        clearLiveBridge: () => {
          cleared += 1;
        },
      });

      expect(createAgentSession).toHaveBeenCalledOnce();
      expect(bridges).toHaveLength(1);
      expect(bridges[0]).toMatchObject({
        supported: true,
        detected_pi_version: '1.5.0',
      });
      await expect(bridges[0].steer('steer this nested session')).resolves.toBe(
        'queued',
      );
      steer.mockResolvedValueOnce('handled');
      await expect(bridges[0].steer('extension input')).resolves.toBe(
        'handled',
      );
      steer.mockRejectedValueOnce(new Error('steering failed'));
      await expect(bridges[0].steer('rejected input')).rejects.toThrow(
        'steering failed',
      );
      expect(steer).toHaveBeenCalledWith('steer this nested session');
      expect(cleared).toBe(1);
    } finally {
      vi.doUnmock('../../src/runner/pi-sdk-module.js');
    }
  });

  it('registers nested SDK sessions as subagent interaction requesters while the prompt runs', async () => {
    vi.resetModules();
    const registryKey = Symbol.for('pi.subagents.interactionSessions');
    const holder = globalThis as Record<symbol, unknown>;
    const previousRegistry = holder[registryKey];
    let metadataDuringPrompt: unknown;
    const session = {
      getAllTools: () => [{ name: 'read' }],
      sessionManager: { getSessionId: () => 'nested-session-1' },
      subscribe: vi.fn(() => vi.fn()),
      prompt: vi.fn(async () => {
        const registry = holder[registryKey] as
          | Map<string, unknown>
          | undefined;
        metadataDuringPrompt = registry?.get('nested-session-1');
      }),
      messages: [{ role: 'assistant', content: 'done' }],
      dispose: vi.fn(async () => undefined),
    };

    vi.doMock('@earendil-works/pi-coding-agent', () => ({
      ...emptyFullResourceSdk,
      ModelRuntime: ModelRuntimeFixture,
      SessionManager: { inMemory: () => ({}) },
      createAgentSession: vi.fn(() => ({ session })),
    }));

    try {
      const { sdkSubagentRunner } = await import('../../src/runner.js');
      const definition: SubagentDefinition = {
        name: 'sdd-verify',
        description: 'verification executor',
        filePath: '/tmp/sdd-verify.md',
        instructions: 'return a concise result',
        tools: ['read'],
      };
      const config: SubagentsConfig = {
        timeout_ms: 10_000,
        stall_timeout_ms: 10_000,
        max_concurrency: 1,
        default_tools: ['read'],
      };

      await sdkSubagentRunner({
        definition,
        task: 'read /etc/hosts',
        taskId: 'task_sdd-verify_123',
        cwd: '/workspace',
        ctx: {
          model: { provider: 'test', id: 'model' },
          sessionManager: { getSessionId: () => 'parent-pi-session' },
        },
        config,
        signal: new AbortController().signal,
      });

      expect(metadataDuringPrompt).toEqual({
        origin: 'subagent',
        requester: {
          subagentName: 'sdd-verify',
          description: 'verification executor',
          taskId: 'task_sdd-verify_123',
        },
        parent: { piSessionId: 'parent-pi-session' },
      });
      expect(
        (holder[registryKey] as Map<string, unknown> | undefined)?.has(
          'nested-session-1',
        ),
      ).toBe(false);
    } finally {
      if (previousRegistry === undefined) delete holder[registryKey];
      else holder[registryKey] = previousRegistry;
    }
  });

  it('consumes one queued message only after post-initial user-message safe boundaries', async () => {
    let subscriber: ((event: unknown) => void) | undefined;
    const consumed: string[] = [];
    const session = {
      subscribe: vi.fn((callback: (event: unknown) => void) => {
        subscriber = callback;
        return vi.fn();
      }),
      prompt: vi.fn(async () => {
        subscriber?.({ type: 'message_start', message: { role: 'user' } });
        subscriber?.({ type: 'message_start', message: { role: 'assistant' } });
        subscriber?.({ type: 'message_start', message: { role: 'user' } });
        subscriber?.({ type: 'message_start', message: { role: 'user' } });
      }),
      messages: [{ role: 'assistant', content: 'done' }],
      dispose: vi.fn(async () => undefined),
    };

    const { promptWithInactivity } = await import(
      '../../src/runner/event-processing.js'
    );
    await promptWithInactivity(
      session,
      'delegate',
      10_000,
      new AbortController().signal,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      'delegated_task',
      'delegate',
      1,
      () => consumed.push(`consume-${consumed.length + 1}`),
    );

    expect(consumed).toEqual(['consume-1', 'consume-2']);
  });

  it('aborts the created AgentSession and waits for prompt settlement on in-flight cancellation', async () => {
    vi.resetModules();
    let settlePrompt: (() => void) | undefined;
    let promptEntered: (() => void) | undefined;
    const promptStarted = new Promise<void>((resolve) => {
      promptEntered = resolve;
    });
    const session = {
      getAllTools: () => [{ name: 'read' }],
      subscribe: vi.fn(() => vi.fn()),
      prompt: vi.fn(async (_prompt: string, options?: unknown) => {
        expect(options).toBeUndefined();
        promptEntered?.();
        await new Promise<void>((resolve) => {
          settlePrompt = resolve;
        });
      }),
      abort: vi.fn(async () => {
        settlePrompt?.();
      }),
      messages: [{ role: 'assistant', content: 'aborted after cleanup' }],
      dispose: vi.fn(async () => undefined),
    };

    vi.doMock('@earendil-works/pi-coding-agent', () => ({
      ...emptyFullResourceSdk,
      ModelRuntime: ModelRuntimeFixture,
      SessionManager: { inMemory: () => ({}) },
      createAgentSession: vi.fn(() => ({ session })),
    }));

    const { sdkSubagentRunner } = await import('../../src/runner.js');
    const controller = new AbortController();
    const runPromise = sdkSubagentRunner({
      definition: {
        name: 'sdd-apply',
        description: 'apply executor',
        filePath: '/tmp/sdd-apply.md',
        instructions: 'return a concise result',
        tools: ['read'],
      },
      task: 'cancel in flight',
      cwd: '/workspace',
      ctx: { model: { provider: 'test', id: 'model' } },
      config: {
        timeout_ms: 10_000,
        stall_timeout_ms: 10_000,
        max_concurrency: 1,
        default_tools: ['read'],
      },
      signal: controller.signal,
    });

    await promptStarted;
    controller.abort();

    await expect(runPromise).rejects.toThrow('Subagent was aborted');
    expect(session.prompt).toHaveBeenCalledOnce();
    expect(session.abort).toHaveBeenCalledOnce();
  });

  it('aborts a pre-aborted AgentSession before prompting', async () => {
    vi.resetModules();
    const session = {
      getAllTools: () => [{ name: 'read' }],
      subscribe: vi.fn(() => vi.fn()),
      prompt: vi.fn(async () => undefined),
      abort: vi.fn(async () => undefined),
      messages: [{ role: 'assistant', content: 'should not be returned' }],
      dispose: vi.fn(async () => undefined),
    };

    vi.doMock('@earendil-works/pi-coding-agent', () => ({
      ...emptyFullResourceSdk,
      ModelRuntime: ModelRuntimeFixture,
      SessionManager: { inMemory: () => ({}) },
      createAgentSession: vi.fn(() => ({ session })),
    }));

    const { sdkSubagentRunner } = await import('../../src/runner.js');
    const controller = new AbortController();
    controller.abort();

    await expect(
      sdkSubagentRunner({
        definition: {
          name: 'sdd-apply',
          description: 'apply executor',
          filePath: '/tmp/sdd-apply.md',
          instructions: 'return a concise result',
          tools: ['read'],
        },
        task: 'cancel before prompt',
        cwd: '/workspace',
        ctx: { model: { provider: 'test', id: 'model' } },
        config: {
          timeout_ms: 10_000,
          stall_timeout_ms: 10_000,
          max_concurrency: 1,
          default_tools: ['read'],
        },
        signal: controller.signal,
      }),
    ).rejects.toThrow('Subagent was aborted');

    expect(session.abort).toHaveBeenCalledOnce();
    expect(session.prompt).not.toHaveBeenCalled();
  });
});

it.each([
  {
    selection: 'implemented',
    registered: ['read', 'notify_orchestrator'],
    denied: [],
    enabled: true,
    available: true,
  },
  {
    selection: 'dropped',
    registered: ['read'],
    denied: [],
    enabled: true,
    available: false,
  },
  {
    selection: 'denied',
    registered: ['read'],
    denied: ['notify_orchestrator'],
    enabled: true,
    available: false,
  },
  {
    selection: 'disabled',
    registered: ['read'],
    denied: [],
    enabled: false,
    available: false,
  },
])('reports notify availability only from the verified child selection: $selection', async ({
  registered,
  denied,
  enabled,
  available,
}) => {
  vi.resetModules();
  const activities: any[] = [];
  vi.doMock('@earendil-works/pi-coding-agent', () => ({
    ...emptyFullResourceSdk,
    ModelRuntime: ModelRuntimeFixture,
    SessionManager: { inMemory: () => ({}) },
    createAgentSession: () => ({
      session: {
        getAllTools: () => registered.map((name) => ({ name })),
        subscribe: () => () => {},
        prompt: async () => {},
        messages: [{ role: 'assistant', content: 'done' }],
        dispose: async () => {},
      },
    }),
  }));
  const { sdkSubagentRunner } = await import('../../src/runner.js');
  const result = await sdkSubagentRunner({
    definition: {
      name: 'reader',
      description: 'reader',
      filePath: '/reader.md',
      instructions: 'read',
      tools: ['read'],
      disallowed_tools: denied,
    },
    task: 'read',
    cwd: '/workspace',
    ctx: { model: { provider: 'test', id: 'model' } },
    config: {
      timeout_ms: 10000,
      stall_timeout_ms: 10000,
      max_concurrency: 1,
      default_tools: [],
      enable_ask_orchestrator: false,
      enable_notify_orchestrator: enabled,
    },
    signal: new AbortController().signal,
    onActivity: (activity) => activities.push(activity),
  });
  expect(
    activities.find((activity) => activity.message === 'nested session ready'),
  ).toMatchObject({ notify_orchestrator_available: available });
  expect(result.dropped_tools).toEqual(
    enabled && !denied.length && !available ? ['notify_orchestrator'] : [],
  );
});
