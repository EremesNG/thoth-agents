import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  ModelRuntime,
  ProjectTrustStore,
  SettingsManager,
} from '@earendil-works/pi-coding-agent';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { readSubagentsConfig } from '../../src/config.js';
import { processSubagentRunner } from '../../src/process-host/runner.js';
import { sdkSubagentRunner } from '../../src/runner/sdk-runner.js';
import type { SubagentRunner } from '../../src/types.js';
import { fixtureProvider } from './fixtures/provider-fixture.js';

const sdkFixture = vi.hoisted(() => ({
  version: undefined as string | undefined,
  session: undefined as
    | import('@earendil-works/pi-coding-agent').AgentSession
    | undefined,
  loadErrors: [] as unknown[],
  hooksFile: undefined as string | undefined,
  verificationHooks: [] as string[],
  construction: undefined as
    | Pick<
        import('@earendil-works/pi-coding-agent').CreateAgentSessionOptions,
        'tools' | 'excludeTools'
      >
    | undefined,
}));
vi.mock('@earendil-works/pi-coding-agent', async (importOriginal) => {
  const sdk =
    await importOriginal<typeof import('@earendil-works/pi-coding-agent')>();
  return {
    ...sdk,
    get VERSION() {
      return sdkFixture.version ?? sdk.VERSION;
    },
    async createAgentSession(
      options: Parameters<typeof sdk.createAgentSession>[0],
    ) {
      sdkFixture.loadErrors =
        options?.resourceLoader?.getExtensions().errors ?? [];
      sdkFixture.construction = {
        tools: options?.tools,
        excludeTools: options?.excludeTools,
      };
      const created = await sdk.createAgentSession(options);
      sdkFixture.session = created.session;
      const getAllTools = created.session.getAllTools.bind(created.session);
      vi.spyOn(created.session, 'getAllTools').mockImplementation(() => {
        const file = sdkFixture.hooksFile;
        sdkFixture.verificationHooks.push(
          file && fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '',
        );
        return getAllTools();
      });
      return created;
    },
  };
});

const adapter = fileURLToPath(import.meta.resolve('pi-mcp-adapter'));
if (!fs.existsSync(adapter)) {
  throw new Error(
    `Installed pi-mcp-adapter entry point does not exist: ${adapter}`,
  );
}
const fakeServer = fileURLToPath(
  new URL('./fixtures/stdio-mcp.cjs', import.meta.url),
);
let root: string | undefined;
function reset() {
  sdkFixture.version = undefined;
  sdkFixture.session = undefined;
  sdkFixture.verificationHooks = [];
  sdkFixture.hooksFile = undefined;
  sdkFixture.construction = undefined;
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  // Windows can keep a just-terminated server's directory in use for a moment.
  if (root)
    fs.rmSync(root, {
      recursive: true,
      force: true,
      maxRetries: 10,
      retryDelay: 100,
    });
  root = undefined;
}
afterEach(reset);
// The first run transpiles and loads the adapter and its configuration modules.
// Pay for that here so it does not consume a test's discovery deadline.
beforeAll(async () => {
  try {
    const f = await fixture({ deadline: 60_000 });
    f.globalServers({ warm: f.server('warm') });
    await f.run(['read', 'mcp__warm']);
  } finally {
    reset();
  }
}, 120_000);

const write = (file: string, value: unknown) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(value));
};

async function fixture({
  trusted = true,
  stock = true,
  deadline = 1500,
  stalledShutdown = false,
  nested = false,
  resources = 'lean' as 'lean' | 'full',
  isolation = 'inline' as 'inline' | 'process',
} = {}) {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'subagents-mcp-'));
  const parentCwd = path.join(root, 'project');
  const cwd = nested ? path.join(parentCwd, 'nested') : parentCwd;
  const agentDir = path.join(root, 'agent');
  const trace = path.join(root, 'hooks');
  const activeToolsFile = path.join(root, 'active-tools.json');
  const providerModule = fileURLToPath(
    new URL('./fixtures/provider-fixture.ts', import.meta.url),
  );
  sdkFixture.hooksFile = trace;
  fs.mkdirSync(cwd, { recursive: true });
  const marker = (name: string) => path.join(cwd, `${name}.pid`);
  const observer = path.join(root, 'observer/index.ts');
  write(path.join(root, 'observer/package.json'), { name: 'mcp-observer' });
  fs.writeFileSync(
    observer,
    `import fs from 'node:fs';
${isolation === 'process' ? `import { fixtureProvider } from ${JSON.stringify(providerModule)};` : ''}
export default (pi) => {
  ${
    isolation === 'process'
      ? `
  pi.registerProvider('mcp-fixture', fixtureProvider('done'));
  pi.on('before_agent_start', () => fs.writeFileSync(${JSON.stringify(activeToolsFile)}, JSON.stringify(pi.getActiveTools())));
  `
      : ''
  }
  const trace = ${JSON.stringify(trace)};
  pi.on('session_start', (_event, ctx) => { fs.appendFileSync(trace, 'startup:' + ctx.hasUI + ':' + performance.now() + '\\n'); });
  pi.on('session_shutdown', () => {
    if (!${stalledShutdown}) return;
    const file = ${JSON.stringify(marker('hanging'))};
    let alive = false;
    try { process.kill(Number(fs.readFileSync(file, 'utf8')), 0); alive = true; } catch {}
    fs.appendFileSync(trace, 'shutdown-alive:' + alive + '\\n');
    return new Promise(() => {});
  });
};`,
  );
  const stubAdapter = path.join(root, 'adapter/index.ts');
  if (!stock) {
    write(path.join(root, 'adapter/package.json'), { name: 'pi-mcp-adapter' });
    fs.writeFileSync(
      stubAdapter,
      `import fs from 'node:fs';
export default (pi) => {
  pi.events.on('pi-mcp-adapter:protocol:v1', () => {
    fs.appendFileSync(${JSON.stringify(trace)}, 'probe\\n');
  });
  pi.on('session_start', () => {});
  pi.on('session_shutdown', () => {});
};`,
    );
  }
  write(path.join(agentDir, 'settings.json'), {
    extensions: [observer, stock ? adapter : stubAdapter, '-builtin:mcp'],
  });
  // Do not launch a fire-and-forget onboarding write during a headless test.
  write(path.join(agentDir, 'mcp-onboarding.json'), {
    version: 1,
    piBuiltinMcpHandledVersion: '7.0.1',
  });
  write(path.join(cwd, '.pi/subagents.json'), {
    mcp_discovery_timeout_ms: deadline,
  });
  vi.stubEnv('HOME', root);
  vi.stubEnv('USERPROFILE', root);
  vi.stubEnv('PI_CODING_AGENT_DIR', agentDir);
  vi.stubEnv('PI_SUBAGENTS_HISTORY_HOME', path.join(root, 'history'));
  vi.stubEnv('MCP_DIRECT_TOOLS', undefined);
  vi.stubEnv('PI_MCP_CONFIG_MODE', undefined);
  const runtime = await ModelRuntime.create({
    modelsPath: null,
    authPath: path.join(agentDir, 'auth.json'),
    allowModelNetwork: false,
  });
  const provider = fixtureProvider('done');
  const streamSimple = provider.streamSimple;
  if (!streamSimple)
    throw new Error('Fixture provider is missing streamSimple');
  const requests: { tools: string[]; registered: string[]; at: number }[] = [];
  runtime.registerProvider('mcp-fixture', {
    ...provider,
    streamSimple(model, context, options) {
      const session = sdkFixture.session;
      if (!session) throw new Error('Fixture has no child session');
      requests.push({
        tools: session.getActiveToolNames(),
        registered: session.getAllTools().map(({ name }) => name),
        at: performance.now(),
      });
      return streamSimple(model, context, options);
    },
  });
  await runtime.refresh({ allowNetwork: false });
  const events: Parameters<
    NonNullable<Parameters<SubagentRunner>[0]['onActivity']>
  >[0][] = [];
  const timeline: { message: string; at: number; hooks: string }[] = [];
  const hooks = () =>
    fs.existsSync(trace) ? fs.readFileSync(trace, 'utf8') : '';
  return {
    cwd,
    parentCwd,
    agentDir,
    requests,
    activeTools: (): string[] =>
      isolation === 'inline'
        ? requests[0].tools
        : JSON.parse(fs.readFileSync(activeToolsFile, 'utf8')),
    events,
    timeline,
    hooks,
    server(name: string, mode = 'normal', extra = {}) {
      return {
        command: process.execPath,
        args: [fakeServer, marker(name), mode],
        lifecycle: 'lazy',
        cacheScope: 'private',
        ...extra,
      };
    },
    marker,
    globalServers(
      mcpServers: Record<string, unknown>,
      projectServers: 'allow' | 'ask' = 'ask',
    ) {
      write(path.join(agentDir, 'mcp-adapter.json'), {
        settings: { projectServers },
        mcpServers,
      });
      write(path.join(agentDir, 'mcp-cache.json'), {
        version: 1,
        servers: Object.fromEntries(
          Object.keys(mcpServers).map((name) => [
            name,
            { cacheScope: 'private' },
          ]),
        ),
      });
    },
    async run(
      tools: string[],
      opts: {
        remove?: string[];
        add?: string[];
        deny?: string[];
        ask?: boolean;
      } = {},
    ) {
      const runner =
        isolation === 'process' ? processSubagentRunner : sdkSubagentRunner;
      return runner({
        definition: {
          name: 'worker',
          description: 'test',
          filePath: '',
          instructions: 'Reply done',
          tools,
          model: { provider: 'mcp-fixture', id: 'fixture' },
          disallowed_tools: opts.deny,
          toolOverlay: { add: opts.add ?? [], remove: opts.remove ?? [] },
        },
        cwd,
        ctx: {
          cwd: parentCwd,
          settingsManager: SettingsManager.create(parentCwd, agentDir, {
            projectTrusted: trusted,
          }),
          modelRuntime: runtime,
          getAllTools: () => [{ name: 'read' }],
        },
        task: 'Reply done',
        config: {
          ...readSubagentsConfig(cwd),
          session_resources: resources,
          lean_skills: false,
          lifecycle_passthrough: ['mcp-observer'],
          enable_ask_orchestrator: opts.ask ?? false,
          enable_notify_orchestrator: false,
        },
        signal: new AbortController().signal,
        onActivity(event) {
          events.push(event);
          timeline.push({
            message: event.message,
            at: performance.now(),
            hooks: hooks(),
          });
        },
      });
    },
  };
}

describe('stock pi-mcp-adapter with the real SDK', () => {
  it('registers a private child-only match before the provider and keeps a cold sibling closed', async () => {
    const f = await fixture({ deadline: 10_000 });
    f.globalServers({
      'private-docs': f.server('docs'),
      cold: f.server('cold'),
    });
    const result = await f.run(['read', 'mcp__private*']);
    const diagnostics = JSON.stringify({
      timeline: f.timeline,
      loadErrors: sdkFixture.loadErrors,
      docConnected: fs.existsSync(f.marker('docs')),
    });
    expect(result.result, diagnostics).toBe('done');
    expect(f.requests[0].tools, diagnostics).toEqual(
      expect.arrayContaining(['read', 'mcp__private_docs']),
    );
    expect(sdkFixture.construction?.tools).toEqual(['read', 'mcp__private*']);
    expect(sdkFixture.verificationHooks[0]).toMatch(/^startup:false:/m);
    expect(result.dropped_tools).toEqual([]);
    expect(fs.existsSync(f.marker('docs'))).toBe(true);
    expect(fs.existsSync(f.marker('cold'))).toBe(false);
  }, 25_000);

  it('leaves adapter discovery alone for read-only children', async () => {
    const f = await fixture();
    f.globalServers({ cold: f.server('cold') });
    const result = await f.run(['read']);
    expect(result.result).toBe('done');
    expect(f.requests[0].tools).toEqual(['read']);
    expect(result.dropped_tools).toEqual([]);
    expect(fs.existsSync(f.marker('cold'))).toBe(false);
    expect(
      f.events.some(
        (event) => event.diagnostic && event.message.includes('MCP discovery'),
      ),
    ).toBe(false);
  });

  it('filters late MCP siblings from the registry without applying ask* to the injected control', async () => {
    const f = await fixture();
    f.globalServers({
      family_safe: f.server('safe'),
      family_denied: f.server('denied'),
      family_overlay: f.server('overlay'),
    });
    const result = await f.run(['read', 'mcp__family*'], {
      remove: ['ask*', '*_overlay*'],
      deny: ['mcp__family_denied', 'mcp__family_denied__lookup'],
      ask: true,
    });
    expect(result.result).toBe('done');
    expect(f.requests[0].tools.sort()).toEqual([
      'ask_orchestrator',
      'mcp__family_safe',
      'read',
    ]);
    expect(f.requests[0].registered.sort()).toEqual([
      'ask_orchestrator',
      'mcp__family_safe',
      'mcp__family_safe__lookup',
      'read',
    ]);
    expect(result.dropped_tools).toEqual([]);
  });

  it('exposes the configured direct name without granting the gateway or proxy', async () => {
    const f = await fixture();
    f.globalServers({
      'direct-docs': f.server('direct', 'normal', {
        directTools: true,
        toolPrefix: 'mcp',
      }),
    });
    const result = await f.run(['read', 'mcp__direct-docs_lookup']);
    expect(result.result).toBe('done');
    expect(f.requests[0].tools.sort()).toEqual([
      'mcp__direct-docs_lookup',
      'read',
    ]);
    expect(result.dropped_tools).toEqual([]);
  });

  it('hands off after hung discovery without waiting again and closes the pending transport before a stalled shutdown hook', async () => {
    const deadline = 350;
    const f = await fixture({ deadline, stalledShutdown: true });
    f.globalServers({ hanging: f.server('hanging', 'hang') });
    const result = await f.run(['read', 'mcp__hanging']);
    expect(result.result).toBe('done');
    const [ready] = f.timeline.filter(
      (event) => event.message === 'nested session ready',
    );
    const startedAt = Number(/^startup:false:(.+)$/m.exec(ready.hooks)?.[1]);
    expect(ready.at - startedAt).toBeGreaterThanOrEqual(deadline - 35);
    expect(ready.at - startedAt).toBeLessThan(deadline + 300);
    expect(f.requests[0].at - ready.at).toBeLessThan(750); // ordinary Pi preflight allowed
    expect(result.dropped_tools).toEqual(['mcp__hanging']);
    expect(
      f.events.find((event) => event.message.includes('Dropped tool'))?.message,
    ).toMatch(/hanging: timed out/);
    expect(fs.existsSync(f.marker('hanging'))).toBe(true);
    expect(f.hooks()).toContain('shutdown-alive:false');
    expect(() =>
      process.kill(Number(fs.readFileSync(f.marker('hanging'), 'utf8')), 0),
    ).toThrow();
  }, 12_000);

  it('reports colliding adapter namespaces without choosing a server', async () => {
    const f = await fixture();
    f.globalServers({
      'same-name': f.server('first'),
      same_name: f.server('second'),
    });
    const result = await f.run(['read', 'mcp__same_name']);
    expect(result.result).toBe('done');
    expect(result.dropped_tools).toEqual(['mcp__same_name']);
    expect(
      f.events.find((event) =>
        event.message.includes('ambiguous server matches'),
      )?.message,
    ).toMatch(/same-name, same_name/);
    expect(fs.existsSync(f.marker('first'))).toBe(false);
    expect(fs.existsSync(f.marker('second'))).toBe(false);
  });

  it('reports a failed server only for the still-missing tool', async () => {
    const f = await fixture();
    f.globalServers({
      successful: f.server('successful'),
      broken: f.server('broken', 'fail'),
    });
    const result = await f.run(['read', 'mcp__successful', 'mcp__broken']);
    expect(f.requests[0].tools).toContain('mcp__successful');
    expect(result.dropped_tools).toEqual(['mcp__broken']);
    expect(
      f.events
        .filter((event) => event.message.includes('Dropped tool'))
        .map(({ message }) => message),
    ).toEqual(['Dropped tool mcp__broken (broken: failed).']);
  });

  it.each([
    {
      resources: 'lean',
      nested: true,
      persisted: false,
      trusted: true,
      admitted: false,
    },
    {
      resources: 'full',
      nested: true,
      persisted: false,
      trusted: true,
      admitted: false,
    },
    {
      resources: 'lean',
      nested: true,
      persisted: true,
      trusted: true,
      admitted: true,
    },
    {
      resources: 'lean',
      nested: false,
      persisted: true,
      trusted: true,
      admitted: true,
    },
    {
      resources: 'lean',
      nested: false,
      persisted: false,
      trusted: true,
      admitted: false,
    },
    {
      resources: 'lean',
      nested: false,
      persisted: true,
      trusted: false,
      admitted: false,
    },
  ] as const)('honors cwd trust under allow ($resources, nested=$nested, persisted=$persisted, live=$trusted)', async ({
    resources,
    nested,
    persisted,
    trusted,
    admitted,
  }) => {
    const f = await fixture({ resources, nested, trusted });
    const store = new ProjectTrustStore(f.agentDir);
    store.set(f.parentCwd, true);
    store.set(f.cwd, persisted);
    f.globalServers({}, 'allow');
    write(path.join(f.cwd, '.mcp.json'), {
      mcpServers: { 'project-studio': f.server('project') },
    });
    const tool = 'mcp__project_studio';
    const result = await f.run(['read', tool]);
    expect(result.result).toBe('done');
    expect(fs.existsSync(f.marker('project'))).toBe(admitted);
    expect(f.requests[0].tools.includes(tool)).toBe(admitted);
    expect(result.dropped_tools).toEqual(admitted ? [] : [tool]);
    if (!admitted) {
      expect(
        f.events.find((event) => event.message.includes('Dropped tool'))
          ?.message,
      ).toContain('blocked by project trust');
    }
  });

  it('blocks untrusted project extension loading for a non-MCP full child', async () => {
    const f = await fixture({ resources: 'full', nested: true });
    new ProjectTrustStore(f.agentDir).set(f.cwd, false);
    const marker = f.marker('extension');
    const extension = path.join(f.cwd, '.pi/extensions/blocked.ts');
    fs.mkdirSync(path.dirname(extension), { recursive: true });
    fs.writeFileSync(
      extension,
      `import fs from 'node:fs'; export default () => fs.writeFileSync(${JSON.stringify(marker)}, 'loaded');`,
    );
    const result = await f.run(['read']);
    expect(result.result).toBe('done');
    expect(fs.existsSync(marker)).toBe(false);
  });

  it.each([
    {
      isolation: 'inline',
      policy: 'ask',
      trusted: true,
      approval: true,
      admitted: true,
    },
    {
      isolation: 'process',
      policy: 'ask',
      trusted: true,
      approval: true,
      admitted: true,
    },
    {
      isolation: 'inline',
      policy: 'ask',
      trusted: true,
      approval: false,
      admitted: false,
    },
    {
      isolation: 'inline',
      policy: 'allow',
      trusted: true,
      approval: false,
      admitted: true,
    },
    {
      isolation: 'inline',
      policy: 'allow',
      trusted: false,
      approval: true,
      admitted: false,
    },
    {
      isolation: 'process',
      policy: 'allow',
      trusted: false,
      approval: true,
      admitted: false,
    },
  ] as const)('honors $isolation headless project policy $policy (trusted=$trusted, approval=$approval)', async ({
    isolation,
    policy,
    trusted,
    approval,
    admitted,
  }) => {
    const f = await fixture({ trusted, isolation, deadline: 10_000 });
    if (!trusted) new ProjectTrustStore(f.agentDir).set(f.cwd, true);
    const serverName = 'project-studio';
    const tool = 'mcp__project_studio';
    const definition = f.server('project');
    f.globalServers({}, policy);
    write(path.join(f.cwd, '.mcp.json'), {
      mcpServers: { [serverName]: definition },
    });
    if (approval) {
      const canonical = Object.fromEntries(
        Object.entries(definition).sort(([left], [right]) =>
          left.localeCompare(right),
        ),
      );
      const definitionHash = createHash('sha256')
        .update(JSON.stringify(canonical))
        .digest('hex');
      write(path.join(f.agentDir, 'mcp-project-approvals.json'), {
        version: 1,
        approvals: [
          {
            projectRoot: fs.realpathSync.native(f.cwd),
            serverName,
            definitionHash,
            approvedAt: '2026-01-01T00:00:00.000Z',
          },
        ],
      });
    }
    const result = await f.run(['read'], { add: [tool] });
    expect(result.result).toBe('done');
    expect(f.hooks()).toMatch(/^startup:false:/m);
    expect(fs.existsSync(f.marker('project'))).toBe(admitted);
    expect(f.activeTools().includes(tool)).toBe(admitted);
    expect(result.dropped_tools).toEqual(admitted ? [] : [tool]);
    if (!admitted) {
      expect(
        f.events.find((event) => event.message.includes('Dropped tool'))
          ?.message,
      ).toContain(
        trusted
          ? 'project server approval required'
          : 'blocked by project trust',
      );
    }
  }, 30_000);
});

it.each([
  { version: '1.7.9', diagnostic: 'requires Pi SDK', probe: false },
  {
    version: undefined,
    diagnostic: 'no compatible pi-mcp-adapter protocol',
    probe: true,
  },
])('falls back before startup with one diagnostic: $diagnostic', async ({
  version,
  diagnostic,
  probe,
}) => {
  sdkFixture.version = version;
  const f = await fixture({ stock: false });
  const result = await f.run(['read', 'mcp__unavailable', 'mcp__child*']);
  expect(result.result).toBe('done');
  expect(f.requests[0].tools).toEqual(['read']);
  expect(result.dropped_tools).toEqual(['mcp__unavailable']);
  const [fallback] = f.timeline.filter((event) =>
    event.message.startsWith('MCP discovery unavailable'),
  );
  expect(
    f.events.filter(
      (event) =>
        event.diagnostic &&
        event.message.startsWith('MCP discovery unavailable'),
    ),
  ).toHaveLength(1);
  expect(fallback.message).toContain(diagnostic);
  expect(fallback.hooks).toBe(probe ? 'probe\n' : '');
  expect(sdkFixture.construction).toEqual({
    tools: ['read', 'mcp__unavailable'],
    excludeTools: undefined,
  });
  expect(sdkFixture.verificationHooks[0]).toBe(fallback.hooks);
  expect(f.hooks()).toMatch(/^startup:false:/m);
});
