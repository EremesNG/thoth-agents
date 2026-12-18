import fs from 'node:fs';
import path from 'node:path';
import type {
  AgentSession,
  EventBus,
  LoadExtensionsResult,
  SessionManager as PiSessionManager,
  ResolvedPaths,
  ToolDefinition,
} from '@earendil-works/pi-coding-agent';
import {
  DEFAULT_LIFECYCLE_PASSTHROUGH,
  DEFAULT_MCP_DISCOVERY_TIMEOUT_MS,
  OPENAI_FAST_PACKAGE,
} from '../config.js';
import { SubagentStructuredError } from '../error-metadata.js';
import { resolveSubagentsHistoryHome } from '../history.js';
import {
  appendModelFamilyInstructions,
  modelFamilyOverlayFor,
} from '../model-family.js';
import { resolveEffectiveSubagentProfile } from '../profile-resolver.js';
import { budgetPrompt } from '../time-budget.js';
import {
  hasToolGlob,
  matchesToolPattern,
  resolveEffectiveToolSelection,
} from '../tool-patterns.js';
import type {
  EffectiveSubagentProfile,
  ModelRef,
  SubagentDefinition,
  SubagentErrorMetadata,
  SubagentOrchestratorChannel,
  SubagentRunner,
  SubagentsConfig,
  SubagentToolOverlay,
  ThinkingEffort,
} from '../types.js';
import {
  promptWithInactivity,
  structuredMetadataFromError,
} from './event-processing.js';
import { getInteractionSessionRegistry } from './interaction-session-registry.js';
import { childProjectTrusted, leanResources } from './lean-resources.js';
import {
  discoverMcpTools,
  isExcludedSelector,
  isMcpSelector,
  MCP_ADAPTER_PACKAGE,
  mcpToolExclusions,
  probeMcpProtocol,
} from './mcp-discovery.js';
import { excludeOrcaManagedExtensions } from './orca-managed-extensions.js';
import {
  createAskOrchestratorTool,
  createNotifyOrchestratorTool,
} from './orchestrator-tool.js';
import {
  detectPiRuntimeSupport,
  loadPiSdkModule,
  supportsMcpDiscovery,
} from './pi-sdk-module.js';
import { buildPrompt } from './prompt.js';
import {
  type ChildShutdownHandler,
  registerChildAdapterShutdown,
  registerChildBackgroundShutdown,
  teardownSubagentSession,
} from './session-teardown.js';

function modelLabel(model: any): string | undefined {
  if (!model) return undefined;
  return `${model.provider ?? 'unknown'}/${model.id ?? model.name ?? 'unknown'}`;
}

function modelRefLabel(ref: ModelRef | undefined): string | undefined {
  return ref ? `${ref.provider}/${ref.id}` : undefined;
}

function resolveModel(ctx: any, ref?: ModelRef): any | undefined {
  if (!ref) return undefined;
  return (
    ctx?.modelRuntime?.getModel?.(ref.provider, ref.id) ??
    ctx?.modelRegistry?.find?.(ref.provider, ref.id)
  );
}

function namesFromTools(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  return value
    .map((tool: unknown) =>
      typeof tool === 'string' ? tool : (tool as { name?: unknown })?.name,
    )
    .filter(
      (name: unknown): name is string =>
        typeof name === 'string' && name.length > 0,
    );
}

export function readToolNames(
  context: any,
  methodNames: readonly string[],
): string[] | undefined {
  for (const methodName of methodNames) {
    for (const source of [context?.pi, context]) {
      const getter = source?.[methodName];
      if (typeof getter !== 'function') continue;
      try {
        const names = namesFromTools(getter.call(source));
        if (names) return names;
      } catch {}
    }
  }
  return undefined;
}

function resolveConfiguredTools(
  patterns: readonly string[],
  context: any,
  disallowedTools: readonly string[],
  enableAskOrchestrator: boolean,
  enableNotifyOrchestrator: boolean,
  overlay?: SubagentToolOverlay,
  allowEmpty = false,
): string[] {
  const registered = [...patterns, ...(overlay?.add ?? [])].some(hasToolGlob)
    ? readToolNames(context, ['getAllTools'])
    : undefined;

  let permitted: string[];
  try {
    permitted = resolveEffectiveToolSelection(
      patterns,
      registered,
      disallowedTools,
      enableAskOrchestrator,
      enableNotifyOrchestrator,
      overlay,
    );
  } catch (error) {
    throw new NonRetryableSubagentError((error as Error).message);
  }
  if (!allowEmpty) requireTools(permitted);
  return permitted;
}

function requireTools(tools: readonly string[]) {
  if (tools.length === 0) {
    throw new NonRetryableSubagentError(
      'The effective permitted tool selection is empty. Check tools, disallowed_tools and orchestrator tool flags.',
    );
  }
}

function verifyChildToolSelection(
  session: any,
  selectedToolNames: readonly string[],
  mcpDiscovery = false,
): string[] {
  const registered = readToolNames(session, ['getAllTools']);
  if (!registered)
    throw new NonRetryableSubagentError(
      'The child Pi session cannot verify selected tools. Upgrade the Pi SDK to expose getAllTools(), then retry.',
    );

  const registeredNames = new Set(registered);
  const selectedNames = new Set(selectedToolNames);
  const globs = mcpDiscovery
    ? selectedToolNames.filter(
        (selector) => isMcpSelector(selector) && hasToolGlob(selector),
      )
    : [];
  const missing = selectedToolNames.filter(
    (selector) =>
      !registeredNames.has(selector) &&
      !(
        mcpDiscovery &&
        isMcpSelector(selector) &&
        hasToolGlob(selector) &&
        registered.some((name) => matchesToolPattern(name, selector))
      ),
  );
  const unexpected = registered.filter(
    (name) =>
      !selectedNames.has(name) &&
      !globs.some((selector) => matchesToolPattern(name, selector)),
  );
  if (
    unexpected.length ||
    (!mcpDiscovery &&
      missing.length &&
      missing.length === selectedToolNames.length)
  ) {
    const details = [
      missing.length ? `missing implementation: ${missing.join(', ')}` : '',
      unexpected.length
        ? `unexpectedly registered: ${unexpected.join(', ')}`
        : '',
    ].filter(Boolean);
    throw new NonRetryableSubagentError(
      `Selected tools are unavailable in the child session (${details.join('; ')}). Check that their extensions are installed and loadable by the child session.`,
    );
  }
  return missing;
}

const SUBAGENT_ALLOWED_EXTENSION_EVENTS = new Set([
  'tool_call',
  'tool_result',
  'user_bash',
]);

class NonRetryableSubagentError extends SubagentStructuredError {
  readonly nonRetryable = true;

  constructor(message: string) {
    super({
      version: 1,
      category: 'unknown',
      message,
      retryable: false,
      phase: 'runner_session',
      partial_result_available: false,
    });
  }
}

function isNonRetryableSubagentError(error: unknown): boolean {
  return Boolean(
    error &&
      typeof error === 'object' &&
      (error as { nonRetryable?: unknown }).nonRetryable,
  );
}

const SUBAGENT_OBSERVE_ONLY_EVENTS = new Set([
  'before_agent_start',
  'agent_start',
  'turn_start',
  'context',
  'context_with_system',
  'input',
  'before_provider_request',
  'before_provider_headers',
]);

/** Clone event data, retaining opaque live members (e.g. AbortSignal/functions). */
function cloneEventData(value: any, seen = new Map<object, any>()): any {
  if (value === null || typeof value !== 'object') return value;
  if (seen.has(value)) return seen.get(value);
  if (value instanceof Map) {
    const clone = new Map();
    seen.set(value, clone);
    for (const [key, entry] of value)
      clone.set(cloneEventData(key, seen), cloneEventData(entry, seen));
    return clone;
  }
  if (value instanceof Set) {
    const clone = new Set();
    seen.set(value, clone);
    for (const entry of value) clone.add(cloneEventData(entry, seen));
    return clone;
  }
  const prototype = Object.getPrototypeOf(value);
  if (
    Array.isArray(value) ||
    prototype === Object.prototype ||
    prototype === null
  ) {
    const clone = Array.isArray(value)
      ? new Array(value.length)
      : Object.create(prototype);
    seen.set(value, clone);
    for (const key of Object.keys(value))
      Object.defineProperty(clone, key, {
        value: cloneEventData(value[key], seen),
        enumerable: true,
        configurable: true,
        writable: true,
      });
    return clone;
  }
  if (
    value instanceof Date ||
    value instanceof RegExp ||
    value instanceof ArrayBuffer ||
    ArrayBuffer.isView(value)
  ) {
    const clone = structuredClone(value);
    seen.set(value, clone);
    return clone;
  }
  // structuredClone can silently turn an AbortSignal into {}, not just throw.
  return value;
}

function extensionPackageName(
  resolvedPath: unknown,
  cache: Map<string, string | undefined>,
): string | undefined {
  if (typeof resolvedPath !== 'string') return undefined;
  try {
    // SDK resolvedPath may still be a symlink into another package.
    let dir = path.dirname(fs.realpathSync(resolvedPath));
    const visited: string[] = [];
    let name: string | undefined;
    while (true) {
      if (cache.has(dir)) {
        name = cache.get(dir);
        break;
      }
      visited.push(dir);
      const manifestPath = path.join(dir, 'package.json');
      try {
        // lstat distinguishes an absent entry from a manifest with a broken symlink.
        fs.lstatSync(manifestPath);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') break;
        const parent = path.dirname(dir);
        if (parent === dir) break;
        dir = parent;
        continue;
      }
      try {
        const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
        name = typeof manifest?.name === 'string' ? manifest.name : undefined;
      } catch {
        // An unreadable, disappeared, or invalid nearest manifest fails closed.
      }
      break; // Never inherit the name of an outer package past a manifest.
    }
    for (const directory of visited) cache.set(directory, name);
    return name;
  } catch {
    return undefined;
  }
}

function isolateSubagentExtensions(
  base: any,
  packages: readonly string[],
  backgroundShutdown: ChildShutdownHandler[],
  adapterPath?: string,
): any {
  const listedPackages = new Set(packages);
  const packageNames = new Map<string, string | undefined>();
  // Capture ownership before SDK binding consumes and clears the load-time queues.
  const providerOwners = new Set(
    (base?.runtime?.pendingProviderRegistrations ?? []).map(
      (registration: { extensionPath: string }) => registration.extensionPath,
    ),
  );
  return {
    ...base,
    extensions: (base?.extensions ?? []).map((extension: any) => {
      if (adapterPath !== undefined && extension.resolvedPath === adapterPath) {
        // This adapter already has only its guarded session_start handler.
        return {
          ...extension,
          commands: new Map(),
          flags: new Map(),
          shortcuts: new Map(),
        };
      }
      const name = extensionPackageName(extension.resolvedPath, packageNames);
      // Never permit the adaptive-root injector, even with a programmatic config.
      const passthrough =
        name !== undefined &&
        name !== 'thoth-agents' &&
        listedPackages.has(name);
      const handlers = new Map<string, unknown[]>();
      for (const [event, callbacks] of (extension.handlers as Map<
        string,
        any[]
      >) ?? new Map()) {
        if (
          passthrough &&
          name === '@thoth-agents/pi-background-tasks' &&
          event === 'session_shutdown'
        ) {
          // Run these once, before generic emission can stall on another package.
          backgroundShutdown.push(...callbacks);
        } else if (passthrough && event === 'before_provider_request') {
          // The one mutable observe-only event: a returned payload replaces the request payload.
          handlers.set(
            event,
            callbacks.map(
              (handler) => (event: any, ctx: any) =>
                handler(cloneEventData(event), ctx),
            ),
          );
        } else if (passthrough && SUBAGENT_OBSERVE_ONLY_EVENTS.has(event)) {
          handlers.set(
            event,
            callbacks.map((handler) => async (event: any, ctx: any) => {
              // Defense in depth only: trusted handlers still have live session/API access.
              await handler(cloneEventData(event), ctx);
            }),
          );
        } else if (
          passthrough ||
          SUBAGENT_ALLOWED_EXTENSION_EVENTS.has(event) ||
          (event === 'session_shutdown' && providerOwners.has(extension.path))
        ) {
          handlers.set(event, callbacks);
        }
      }
      return {
        ...extension,
        handlers,
        commands: new Map(),
        flags: new Map(),
        shortcuts: new Map(),
      };
    }),
  };
}

type SubagentInteractionSessionMetadata = {
  origin: 'subagent';
  requester: { subagentName: string; description?: string; taskId?: string };
  parent?: { piSessionId?: string };
};

function childSessionId(
  session:
    | { sessionManager?: { getSessionId?: () => unknown }; sessionId?: unknown }
    | null
    | undefined,
): string | undefined {
  const id = session?.sessionManager?.getSessionId?.() ?? session?.sessionId;
  return typeof id === 'string' && id.length > 0 ? id : undefined;
}

function registerInteractionSubagentSession(
  session: any,
  definition: SubagentDefinition,
  taskId?: string,
  parentPiSessionId?: string,
): () => void {
  const sessionId = childSessionId(session);
  if (!sessionId) return () => undefined;
  const registry = getInteractionSessionRegistry() as Map<
    string,
    SubagentInteractionSessionMetadata
  >;
  const previous = registry.get(sessionId);
  registry.set(sessionId, {
    origin: 'subagent',
    requester: {
      subagentName: definition.name,
      description: definition.description,
      taskId,
    },
    parent: parentPiSessionId ? { piSessionId: parentPiSessionId } : undefined,
  });
  return () => {
    if (previous) registry.set(sessionId, previous);
    else registry.delete(sessionId);
  };
}

function resolveNestedSessionsHome(): string {
  const home = path.join(resolveSubagentsHistoryHome(), 'sessions');
  fs.mkdirSync(home, { recursive: true, mode: 0o700 });
  try {
    fs.chmodSync(home, 0o700);
  } catch {}
  return home;
}

function sessionPathFromManager(
  sessionManager: any,
  fallback?: string,
): string | undefined {
  const direct =
    sessionManager?.getSessionFile?.() ??
    sessionManager?.path ??
    sessionManager?.sessionPath ??
    fallback;
  return typeof direct === 'string' && direct.length > 0 ? direct : undefined;
}

function secureSessionPath(sessionPath: string | undefined): void {
  if (!sessionPath) return;
  try {
    fs.mkdirSync(path.dirname(sessionPath), { recursive: true, mode: 0o700 });
    fs.chmodSync(path.dirname(sessionPath), 0o700);
  } catch {}
  try {
    fs.chmodSync(sessionPath, 0o600);
  } catch {}
}

async function secureSessionPathWhenReady(
  sessionPath: string | undefined,
  attempts = 10,
  delayMs = 10,
): Promise<void> {
  if (!sessionPath) return;
  secureSessionPath(sessionPath);
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    try {
      if (fs.existsSync(sessionPath)) {
        fs.chmodSync(sessionPath, 0o600);
        return;
      }
    } catch {}
    if (attempt < attempts - 1)
      await new Promise((resolve) => setTimeout(resolve, delayMs));
  }
}

function versionFromPiSdk(piSdk: any): unknown {
  try {
    return piSdk?.VERSION;
  } catch {
    return undefined;
  }
}

async function emitChildSessionStart(
  session: any,
  onActivity?: Parameters<SubagentRunner>[0]['onActivity'],
): Promise<void> {
  const errors: any[] = [];
  let unsubscribe: (() => void) | undefined;
  try {
    const runner = session.extensionRunner;
    if (!runner) throw new Error('Child Pi session has no extension runner.');
    // The SDK catches handler failures and reports them via onError().
    unsubscribe = runner.onError((error: unknown) => errors.push(error));
    // createAgentSession already binds the headless context. bindExtensions()
    // would also discover resources outside the lean set.
    await runner.emit({ type: 'session_start', reason: 'startup' });
  } catch (error) {
    errors.push(error);
  } finally {
    unsubscribe?.();
  }
  for (const error of errors) {
    onActivity?.({
      diagnostic: true,
      message: `session_start handler error${error?.extensionPath ? ` (${error.extensionPath})` : ''}: ${error?.error ?? error?.message ?? String(error)}`,
    });
  }
}

function selectedBuiltinExtensionFactories(
  piSdk: Awaited<ReturnType<typeof loadPiSdkModule>>,
  tools: readonly string[],
) {
  return [
    ...(tools.includes('codemode')
      ? [piSdk.createCodemodeExtension({ mode: 'on' })]
      : []),
    ...(tools.includes('tool_search')
      ? [piSdk.createToolSearchExtension()]
      : []),
  ];
}

function applyModelFamilyInstructions(
  session: AgentSession,
  body: string,
  overlays: NonNullable<SubagentDefinition['modelFamilyInstructions']>,
  lean: boolean,
) {
  const { model, resourceLoader } = session;
  if (!model || model.api === 'pi-virtual') return;
  if (lean) {
    const instructions = appendModelFamilyInstructions(
      body,
      overlays,
      model.id,
    );
    if (instructions === body) return;
    resourceLoader.getSystemPrompt = () => instructions;
  } else {
    // Full sessions retain Pi's own prompt and resource addenda.
    const overlay = modelFamilyOverlayFor(overlays, model.id);
    if (overlay === undefined) return;
    const append = resourceLoader.getAppendSystemPrompt();
    resourceLoader.getAppendSystemPrompt = () => [...append, overlay];
  }
  // Pi caches the prompt before session_start. Rebuild it through the public
  // tool API without reloading extensions or changing the loadout.
  session.setActiveToolsByName(session.getActiveToolNames());
}

// The opt-in standalone host shares this construction path, but owns no history.
export async function createSession(
  model: any,
  cwd: string,
  tools: string[],
  effort: ThinkingEffort | undefined,
  config: Pick<
    SubagentsConfig,
    | 'session_resources'
    | 'lean_skills'
    | 'lifecycle_passthrough'
    | 'mcp_discovery_timeout_ms'
  >,
  ctx: any,
  systemPrompt: string,
  nestedSessionPath?: string,
  onActivity?: Parameters<SubagentRunner>[0]['onActivity'],
  orchestratorChannel?: SubagentOrchestratorChannel,
  skillFilter?: string[],
  mcpSelection?: { tools: string[]; exclusions: string[] },
  standalone?: { extensionPaths: string[]; customTools: ToolDefinition[] },
  deferredModel?: { ref: ModelRef; virtual?: boolean },
  overlays?: SubagentDefinition['modelFamilyInstructions'],
) {
  const piSdk = await loadPiSdkModule();
  const { createAgentSession, SessionManager } = piSdk;
  let sessionManager: PiSessionManager;
  if (standalone) {
    sessionManager = SessionManager.inMemory(cwd);
  } else {
    const sessionDir = resolveNestedSessionsHome();
    sessionManager = nestedSessionPath
      ? await SessionManager.open(nestedSessionPath, sessionDir, cwd)
      : typeof SessionManager.create === 'function'
        ? await SessionManager.create(cwd, sessionDir, { cwd })
        : SessionManager.inMemory(cwd);
  }
  const resolvedSessionPath = sessionPathFromManager(
    sessionManager,
    nestedSessionPath,
  );
  await secureSessionPathWhenReady(resolvedSessionPath);
  const options: Record<string, unknown> = {
    cwd,
    model,
    thinkingLevel: effort,
    tools,
    customTools: [
      ...(tools.includes('ask_orchestrator')
        ? [createAskOrchestratorTool(orchestratorChannel)]
        : []),
      ...(tools.includes('notify_orchestrator')
        ? [createNotifyOrchestratorTool(orchestratorChannel)]
        : []),
      ...(standalone?.customTools ?? []),
    ],
    sessionManager,
  };
  const modelRuntime =
    ctx?.modelRuntime ??
    (await piSdk.ModelRuntime.create({ allowModelNetwork: false }));
  options.modelRuntime = modelRuntime;
  if (ctx?.settingsManager) options.settingsManager = ctx.settingsManager;
  const backgroundShutdown: ChildShutdownHandler[] = [];
  const diagnostic = (message: string) =>
    onActivity?.({ diagnostic: true, message });
  const mcpSupported =
    mcpSelection && supportsMcpDiscovery(versionFromPiSdk(piSdk));
  const events: EventBus | undefined = mcpSupported
    ? piSdk.createEventBus?.()
    : undefined;
  let adapter:
    | {
        path: string;
        events: EventBus;
        protocol: NonNullable<ReturnType<typeof probeMcpProtocol>>;
        shutdown: ChildShutdownHandler;
      }
    | undefined;
  let startAdapter = true;
  const prepareExtensions = (
    base: LoadExtensionsResult,
  ): LoadExtensionsResult => {
    if (!events) return base;
    const packageNames = new Map<string, string | undefined>();
    const candidates = base.extensions.filter(
      (extension) =>
        extensionPackageName(extension.resolvedPath, packageNames) ===
        MCP_ADAPTER_PACKAGE,
    );
    if (candidates.length !== 1) return base;
    const extension = candidates[0];
    const startup = extension.handlers.get('session_start') ?? [];
    const shutdown = extension.handlers.get('session_shutdown') ?? [];
    if (startup.length === 0 || shutdown.length === 0) return base;
    const protocol = probeMcpProtocol(events);
    if (!protocol) return base;
    adapter = {
      path: extension.resolvedPath,
      events,
      protocol,
      async shutdown(event, context) {
        startAdapter = false;
        try {
          await Promise.all(
            shutdown.map(async (handler) => handler(event, context)),
          );
        } finally {
          protocol.dispose();
        }
      },
    };
    return {
      ...base,
      extensions: base.extensions.map((entry) =>
        entry !== extension
          ? entry
          : {
              ...extension,
              handlers: new Map([
                [
                  'session_start',
                  startup.map(
                    (handler): typeof handler =>
                      async (event, context) =>
                        startAdapter ? handler(event, context) : undefined,
                  ),
                ],
              ]),
            },
      ),
    };
  };
  const DefaultResourceLoader = piSdk.DefaultResourceLoader;
  const agentDir =
    typeof piSdk.getAgentDir === 'function' ? piSdk.getAgentDir() : undefined;
  if (config.session_resources === 'lean') {
    if (typeof DefaultResourceLoader !== 'function')
      throw new Error(
        'Subagent lean session resources require DefaultResourceLoader from Pi SDK.',
      );
    const resources = await leanResources(
      piSdk,
      cwd,
      agentDir,
      ctx,
      config.lean_skills !== false,
      skillFilter,
      diagnostic,
    );
    options.settingsManager = resources.settingsManager;
    // Skip fast-variant registration for physical children. Extension-driven
    // switching to fast variants is unsupported in their own runtimes;
    // runner-selected virtual models (including inherited root selections) work.
    const lifecyclePassthrough = (
      config.lifecycle_passthrough ?? DEFAULT_LIFECYCLE_PASSTHROUGH
    ).filter(
      (name) =>
        model?.api === 'pi-virtual' ||
        deferredModel?.virtual ||
        name !== OPENAI_FAST_PACKAGE,
    );
    const resourceLoader = new DefaultResourceLoader({
      cwd,
      agentDir,
      settingsManager: resources.loaderSettings,
      noExtensions: true,
      extensionFactories: selectedBuiltinExtensionFactories(piSdk, tools),
      additionalExtensionPaths:
        standalone?.extensionPaths ?? resources.additionalExtensionPaths,
      additionalSkillPaths: resources.additionalSkillPaths,
      skillsOverride: resources.skillsOverride,
      noSkills: true,
      noPromptTemplates: true,
      noThemes: true,
      noContextFiles: true,
      systemPromptOverride: () => systemPrompt,
      appendSystemPromptOverride: () => [],
      ...(events ? { eventBus: events } : {}),
      extensionsOverride: (base: LoadExtensionsResult) => {
        const prepared = prepareExtensions(base);
        return isolateSubagentExtensions(
          prepared,
          lifecyclePassthrough,
          backgroundShutdown,
          adapter?.path,
        );
      },
    });
    await resourceLoader.reload();
    for (const entry of resourceLoader.getSkills?.().diagnostics ?? [])
      diagnostic(
        `Skill discovery: ${entry.message}${entry.path ? ` (${entry.path})` : ''}`,
      );
    options.agentDir = agentDir;
    options.resourceLoader = resourceLoader;
  } else {
    // Resolve trust before full resource discovery, not just before startup.
    const trusted = childProjectTrusted(piSdk, cwd, agentDir, ctx, diagnostic);
    const parentSettings = ctx?.settingsManager;
    const settingsManager =
      parentSettings?.isProjectTrusted?.() === trusted
        ? parentSettings
        : piSdk.SettingsManager.create(cwd, agentDir, {
            projectTrusted: trusted,
          });
    await settingsManager.reload();
    const packages = new piSdk.DefaultPackageManager({
      cwd,
      agentDir,
      settingsManager,
    });
    const resolved: ResolvedPaths = await packages.resolve();
    // Pi's noExtensions bypasses auto-discovered factories, but still loads
    // additionalExtensionPaths. Keep full discovery for all other resources.
    const resourceLoader = new DefaultResourceLoader({
      cwd,
      agentDir,
      settingsManager,
      noExtensions: true,
      extensionFactories: selectedBuiltinExtensionFactories(piSdk, tools),
      ...(events
        ? { eventBus: events, extensionsOverride: prepareExtensions }
        : {}),
      additionalExtensionPaths: excludeOrcaManagedExtensions(
        resolved.extensions
          .filter((entry) => entry.enabled)
          .map((entry) => entry.path),
        cwd,
      ),
    });
    await resourceLoader.reload();
    options.settingsManager = settingsManager;
    options.agentDir = agentDir;
    options.resourceLoader = resourceLoader;
  }
  if (mcpSelection && adapter) {
    options.tools = mcpSelection.tools;
    options.excludeTools = mcpSelection.exclusions;
  } else if (mcpSelection) {
    diagnostic(
      `MCP discovery unavailable (${mcpSupported ? 'no compatible pi-mcp-adapter protocol' : 'requires Pi SDK >= 1.8.0'}); using legacy tool selection.`,
    );
    requireTools(tools);
  }
  let created: Awaited<ReturnType<typeof createAgentSession>>;
  try {
    created = await createAgentSession(options);
  } catch (error) {
    try {
      adapter?.protocol.dispose();
    } catch {}
    throw error;
  }
  registerChildBackgroundShutdown(created.session, backgroundShutdown);
  if (adapter) registerChildAdapterShutdown(created.session, adapter.shutdown);
  let droppedTools: string[];
  try {
    if (!ctx?.modelRuntime) {
      // SDK binding has flushed the child's queued registrations into this runtime.
      // Replay only missing IDs so child-owned providers keep their own closures.
      const childProviders = new Set(modelRuntime.getRegisteredProviderIds());
      for (const providerId of ctx?.modelRegistry?.getRegisteredProviderIds?.() ??
        []) {
        if (childProviders.has(providerId)) continue;
        const providerConfig =
          ctx.modelRegistry.getRegisteredProviderConfig(providerId);
        const nativeProvider =
          ctx.modelRegistry.getRegisteredNativeProvider(providerId);
        if (providerConfig)
          modelRuntime.registerProvider(providerId, providerConfig);
        else if (nativeProvider)
          modelRuntime.registerNativeProvider(nativeProvider);
        else
          throw new NonRetryableSubagentError(
            `Cannot replay parent provider ${providerId} through public registry APIs.`,
          );
      }
      await modelRuntime.refresh({ allowNetwork: false });
    }
    if (mcpSelection && adapter) {
      const outcome = await discoverMcpTools({
        events: adapter.events,
        protocol: adapter.protocol,
        adapterPath: adapter.path,
        cwd,
        selectors: mcpSelection.tools.filter(isMcpSelector),
        timeoutMs:
          config.mcp_discovery_timeout_ms ?? DEFAULT_MCP_DISCOVERY_TIMEOUT_MS,
        start: () => emitChildSessionStart(created.session, onActivity),
        expire: () => {
          startAdapter = false;
        },
        diagnostic,
      });
      droppedTools = verifyChildToolSelection(
        created.session,
        mcpSelection.tools,
        true,
      );
      for (const name of droppedTools) {
        const details = outcome(name);
        if (details) diagnostic(`Dropped tool ${name} (${details}).`);
      }
    } else {
      droppedTools = verifyChildToolSelection(created.session, tools);
      await emitChildSessionStart(created.session, onActivity);
    }
    if (deferredModel) {
      // A fresh host has neither the parent's registered model objects nor its
      // provider closures. Load-time and session_start registrations are now
      // available in the runtime that actually owns this session.
      const { ref } = deferredModel;
      await modelRuntime.refresh({ allowNetwork: false });
      const selected = modelRuntime.getModel(ref.provider, ref.id);
      if (!selected) {
        throw new SubagentStructuredError({
          version: 1,
          category: 'provider_api_error',
          message: `Subagent host could not resolve ${modelRefLabel(ref)} from child-local providers.`,
          phase: 'runner_session',
          source: { provider: ref.provider, model: modelRefLabel(ref) },
          retryable: true,
          partial_result_available: false,
        });
      }
      await created.session.setModel(selected);
      if (effort) created.session.setThinkingLevel(effort);
    }
    if (overlays)
      applyModelFamilyInstructions(
        created.session,
        systemPrompt,
        overlays,
        config.session_resources === 'lean',
      );
  } catch (error) {
    await teardownSubagentSession(created.session);
    throw error;
  }
  return {
    ...created,
    dropped_tools: droppedTools,
    nested_session_path: resolvedSessionPath,
    pi_version: versionFromPiSdk(piSdk),
  };
}

function createSessionAbortBridge(session: any, signal: AbortSignal) {
  let abortPromise: Promise<void> | undefined;
  const abortSession = async (): Promise<void> => {
    if (!abortPromise) {
      abortPromise = Promise.resolve(session?.abort?.()).then(
        () => undefined,
        () => undefined,
      );
    }
    await abortPromise;
  };
  const onAbort = () => {
    void abortSession();
  };
  signal.addEventListener('abort', onAbort, { once: true });
  return {
    abortSession,
    dispose() {
      signal.removeEventListener('abort', onAbort);
    },
  };
}

function selectedModel(input: {
  ctx: any;
  definition: SubagentDefinition;
  profile: EffectiveSubagentProfile;
}): any | undefined {
  const ref = input.profile.model.value;
  if (!ref) return input.ctx?.model;
  if (input.profile.model.source === 'orchestrator')
    return input.ctx?.model ?? resolveModel(input.ctx, ref);
  const resolved = resolveModel(input.ctx, ref);
  if (!resolved)
    throw new Error(
      `Subagent ${input.definition.name} could not resolve selected model ${modelRefLabel(ref)} (${input.profile.model.source}).`,
    );
  return resolved;
}

function providerFromModel(model: any): string | undefined {
  return typeof model?.provider === 'string' ? model.provider : undefined;
}

function createLiveSteeringBridge(session: any, piVersion: unknown) {
  const runtime = detectPiRuntimeSupport(piVersion);
  const canSteer = typeof session?.steer === 'function';
  return {
    detected_pi_version: runtime.detected_pi_version,
    supported: runtime.supported && canSteer,
    async steer(message: string): Promise<'queued' | 'handled'> {
      if (!canSteer)
        throw new Error(
          'Live steering is unavailable for this nested session.',
        );
      return await session.steer(message);
    },
  };
}

export const sdkSubagentRunner: SubagentRunner = (input) =>
  runSdkSubagent(input);

export async function runSdkSubagent(
  input: Parameters<SubagentRunner>[0],
  host?: {
    virtualModel?: boolean;
    refreshTimeBudget?: () => Promise<
      Parameters<SubagentRunner>[0]['timeBudget']
    >;
    waitForEventCapacity?: () => Promise<void> | undefined;
  },
): ReturnType<SubagentRunner> {
  const {
    definition,
    task,
    taskId,
    parentPiSessionId,
    context,
    cwd,
    ctx,
    config,
    signal,
    effectiveProfile,
    nested_session_path,
    continuation,
    registerLiveBridge,
    clearLiveBridge,
    onQueuedMessageStart,
    orchestratorChannel,
  } = input;
  let { onActivity } = input;
  // Event processing emits cumulative transcript snapshots. Keep diagnostics in
  // each snapshot so later execution updates cannot overwrite their evidence.
  if (config.session_resources === 'lean') {
    const diagnostics: string[] = [];
    const reportActivity = onActivity;
    onActivity = (activity) => {
      if (activity.diagnostic) diagnostics.push(activity.message);
      const transcript =
        diagnostics.length && (activity.transcript || activity.diagnostic)
          ? `# child resource diagnostics\n\n${diagnostics.join('\n')}\n\n${activity.transcript ?? ''}`
          : activity.transcript;
      reportActivity?.({ ...activity, transcript });
    };
  }
  const profile =
    effectiveProfile ??
    resolveEffectiveSubagentProfile({
      agentName: definition.name,
      definition,
      config,
      ctx: { ...ctx, cwd },
    });
  for (const warning of profile.warnings ?? [])
    onActivity?.({ message: warning, diagnostic: true });
  const ref = profile.model.value;
  const preferred =
    host && ref
      ? resolveModel(ctx, ref)
      : selectedModel({ ctx, definition, profile });
  const deferredModel =
    host && ref && !preferred ? { ref, virtual: host.virtualModel } : undefined;
  const effort = profile.effort.value;
  const configuredTools = definition.tools?.length
    ? definition.tools
    : config.default_tools;
  const disallowed = definition.disallowed_tools ?? [];
  const ask = config.enable_ask_orchestrator !== false;
  const notify = config.enable_notify_orchestrator !== false;
  const overlay = definition.toolOverlay;
  const exclusions = [
    ...new Set([
      ...disallowed,
      'subagent_*',
      ...(!ask ? ['ask_orchestrator'] : []),
      ...(!notify ? ['notify_orchestrator'] : []),
      ...mcpToolExclusions(overlay?.remove ?? []),
    ]),
  ];
  const rawMcp = [...configuredTools, ...(overlay?.add ?? [])].filter(
    (selector) =>
      isMcpSelector(selector) && !isExcludedSelector(selector, exclusions),
  );
  const tools = resolveConfiguredTools(
    configuredTools,
    ctx,
    disallowed,
    ask,
    notify,
    overlay,
    rawMcp.length > 0,
  );
  const mcpTools = [
    ...new Set([
      ...tools.filter(
        (name) =>
          !isMcpSelector(name) ||
          !rawMcp.some((selector) => matchesToolPattern(name, selector)),
      ),
      ...rawMcp,
    ]),
  ].filter(
    (selector) =>
      !exclusions.some(
        (pattern) =>
          pattern === selector ||
          (!hasToolGlob(selector) && matchesToolPattern(selector, pattern)),
      ),
  );
  const mcpSelection = mcpTools.some(isMcpSelector)
    ? { tools: mcpTools, exclusions }
    : undefined;
  const { instructions, modelFamilyInstructions } = definition;
  const basePrompt =
    continuation?.prompt ?? buildPrompt(definition, task, context, tools);
  function reportPrompt(systemPrompt: string) {
    onActivity?.({
      persist: true,
      message: continuation
        ? 'continuation prompt prepared'
        : 'orchestrator prompt prepared',
      prompt: basePrompt,
      system_prompt: systemPrompt,
      transcript: `# system prompt\n\n${systemPrompt}\n\n# ${continuation ? 'continuation prompt' : 'delegated prompt'}\n\n${basePrompt}\n`,
      effort,
    });
  }
  // Without family overlays the prompt is known before any attempt starts.
  if (!modelFamilyInstructions) reportPrompt(instructions);

  async function attempt(model: any) {
    onActivity?.({
      persist: true,
      notify_orchestrator_available: false,
      message: `starting ${definition.name} with model ${modelLabel(model) ?? modelRefLabel(deferredModel?.ref) ?? 'unknown'}${effort ? ` effort ${effort}` : ''}`,
      prompt: basePrompt,
      ...(!modelFamilyInstructions ? { system_prompt: instructions } : {}),
      effort,
    });
    const {
      session,
      nested_session_path: resolvedNestedSessionPath,
      pi_version: piVersion,
      dropped_tools,
    } = await createSession(
      model,
      cwd,
      tools,
      effort,
      config,
      ctx,
      instructions,
      nested_session_path,
      onActivity,
      orchestratorChannel,
      definition.skills,
      mcpSelection,
      undefined,
      deferredModel,
      modelFamilyInstructions,
    );
    const abortBridge = createSessionAbortBridge(session, signal);
    let unregisterInteractionSession = () => {};
    try {
      registerLiveBridge?.(createLiveSteeringBridge(session, piVersion));
      onActivity?.({
        persist: true,
        message: 'nested session ready',
        notify_orchestrator_available:
          tools.includes('notify_orchestrator') &&
          !dropped_tools.includes('notify_orchestrator'),
        dropped_tools,
        nested_session_path: resolvedNestedSessionPath,
      });
      unregisterInteractionSession = registerInteractionSubagentSession(
        session,
        definition,
        taskId,
        parentPiSessionId ?? ctx?.sessionManager?.getSessionId?.(),
      );
      if (signal.aborted) {
        await abortBridge.abortSession();
        throw new Error('Subagent was aborted');
      }
      const effectiveSystemPrompt =
        typeof session.systemPrompt === 'string'
          ? session.systemPrompt
          : instructions;
      if (modelFamilyInstructions) reportPrompt(effectiveSystemPrompt);
      // Read at the point of use, after child session startup. Inline uses a
      // live getter; process hosts refresh their initial snapshot over IPC.
      const refreshed =
        host?.refreshTimeBudget && (await host.refreshTimeBudget());
      if (signal.aborted) throw new Error('Subagent was aborted');
      const budget = budgetPrompt(refreshed ?? input.timeBudget);
      const prompt = budget ? `${basePrompt}\n\n${budget}` : basePrompt;
      const {
        result,
        usage,
        runtime_metrics,
        thread_snapshot,
        interaction_request,
      } = await promptWithInactivity(
        session,
        prompt,
        config.stall_timeout_ms,
        signal,
        onActivity,
        context,
        cwd,
        effectiveSystemPrompt,
        taskId,
        continuation ? 'continuation' : 'delegated_task',
        continuation?.prompt ?? task,
        continuation?.attempt ?? 1,
        onQueuedMessageStart,
        continuation?.previous_snapshot,
        orchestratorChannel?.onPendingChange,
        config.stall_suspend_max_ms,
        config.tool_stall_timeout_ms,
        config.max_total_timeout_ms,
        childSessionId(session),
        host?.waitForEventCapacity,
      );
      if (signal.aborted) {
        await abortBridge.abortSession();
        throw new Error('Subagent was aborted');
      }
      await secureSessionPathWhenReady(resolvedNestedSessionPath);
      return {
        result,
        dropped_tools,
        usage,
        runtime_metrics,
        thread_snapshot,
        interaction_request,
        system_prompt: effectiveSystemPrompt,
        nested_session_path: resolvedNestedSessionPath,
      };
    } catch (error) {
      if (signal.aborted) await abortBridge.abortSession();
      await secureSessionPathWhenReady(resolvedNestedSessionPath);
      throw error instanceof SubagentStructuredError
        ? error
        : new SubagentStructuredError(
            structuredMetadataFromError(error, {
              phase: 'runner_invoke',
              provider: providerFromModel(model) ?? deferredModel?.ref.provider,
              model: modelLabel(model) ?? modelRefLabel(deferredModel?.ref),
              operation: 'session.prompt',
            }),
          );
    } finally {
      try {
        orchestratorChannel?.close('child session shutdown');
        clearLiveBridge?.();
        abortBridge.dispose();
        unregisterInteractionSession();
      } finally {
        await teardownSubagentSession(session);
      }
    }
  }

  try {
    const {
      result,
      dropped_tools,
      usage,
      runtime_metrics,
      thread_snapshot,
      interaction_request,
      system_prompt,
      nested_session_path: resolvedNestedSessionPath,
    } = await attempt(preferred);
    return {
      result,
      dropped_tools,
      usage,
      runtime_metrics,
      thread_snapshot,
      interaction_request,
      system_prompt,
      nested_session_path: resolvedNestedSessionPath,
      model: modelLabel(preferred) ?? modelRefLabel(profile.model.value),
      effort,
      fallback_used: profile.model.source === 'fallback',
    };
  } catch (error) {
    if (signal.aborted) throw new Error('Subagent was aborted');
    const preferredLabel =
      modelLabel(preferred) ?? modelRefLabel(profile.model.value) ?? 'unknown';
    const primaryFailure = structuredMetadataFromError(error, {
      phase: isNonRetryableSubagentError(error)
        ? 'runner_session'
        : 'runner_invoke',
      provider: providerFromModel(preferred) ?? deferredModel?.ref.provider,
      model: preferredLabel,
      operation: 'session.prompt',
    });
    throw new SubagentStructuredError(primaryFailure);
  }
}
