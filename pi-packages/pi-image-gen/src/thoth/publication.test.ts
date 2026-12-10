import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type {
  ExtensionAPI,
  ExtensionContext,
} from '@earendil-works/pi-coding-agent';
import { getPublishedToolDefinition } from '@thoth-agents/pi-core';
import { afterEach, expect, it, vi } from 'vitest';
import extension from '../extension.js';

type Handler = (event: unknown, ctx: ExtensionContext) => unknown;

function host(cwd: string, hasUI: boolean, ui: Record<string, unknown> = {}) {
  const handlers = new Map<string, Handler[]>();
  const commands = new Map<
    string,
    { handler: (args: string, ctx: ExtensionContext) => Promise<void> }
  >();
  const registered: string[] = [];
  const ctx = {
    cwd,
    hasUI,
    isProjectTrusted: () => true,
    modelRegistry: { getAvailable: () => [] },
    ui: { notify: vi.fn(), select: vi.fn(), ...ui },
  } as unknown as ExtensionContext;
  extension({
    registerTool: (tool: { name: string }) => registered.push(tool.name),
    registerCommand: (name: string, command: never) =>
      commands.set(name, command),
    on: (name: string, handler: Handler) =>
      handlers.set(name, [...(handlers.get(name) ?? []), handler]),
    getActiveTools: () => [],
    setActiveTools: vi.fn(),
  } as unknown as ExtensionAPI);
  const emit = async (name: string) => {
    for (const handler of handlers.get(name) ?? []) await handler({}, ctx);
  };
  return {
    ctx,
    registered,
    emit,
    run: (args: string) => commands.get('image-gen')?.handler(args, ctx),
  };
}

it('registers both tools with renderers at load, before session_start', () => {
  const tools: Array<{
    name: string;
    renderCall?: unknown;
    renderResult?: unknown;
  }> = [];
  extension({
    registerTool: (tool: never) => tools.push(tool),
    registerCommand: vi.fn(),
    on: vi.fn(),
    getActiveTools: () => [],
    setActiveTools: vi.fn(),
  } as unknown as ExtensionAPI);
  for (const name of ['image_generate', 'sprite_generate']) {
    const tool = tools.find((candidate) => candidate.name === name);
    expect(typeof tool?.renderCall).toBe('function');
    expect(typeof tool?.renderResult).toBe('function');
  }
});

const dirs: string[] = [];
afterEach(() => {
  vi.unstubAllEnvs();
  for (const dir of dirs.splice(0))
    rmSync(dir, { recursive: true, force: true });
});
function isolated() {
  const cwd = mkdtempSync(join(tmpdir(), 'image-gen-pub-'));
  dirs.push(cwd);
  vi.stubEnv('HOME', cwd);
  vi.stubEnv('USERPROFILE', cwd);
  vi.stubEnv('PI_CODING_AGENT_DIR', join(cwd, 'agent'));
  return cwd;
}

it('publishes both tools UI-only, refreshes on re-registration and withdraws on shutdown', async () => {
  const h = host(isolated(), true);
  await h.emit('session_start');
  const image = getPublishedToolDefinition('image_generate');
  const sprite = getPublishedToolDefinition('sprite_generate');
  expect(image).toMatchObject({ renderShell: 'self' });
  expect(typeof image?.renderCall).toBe('function');
  expect(typeof image?.renderResult).toBe('function');
  expect(sprite).toMatchObject({ renderShell: 'self' });

  await h.run('reload');
  expect(getPublishedToolDefinition('image_generate')).toBeDefined();
  expect(getPublishedToolDefinition('image_generate')).not.toBe(image);
  expect(getPublishedToolDefinition('sprite_generate')).not.toBe(sprite);

  await h.emit('session_shutdown');
  expect(getPublishedToolDefinition('image_generate')).toBeUndefined();
  expect(getPublishedToolDefinition('sprite_generate')).toBeUndefined();
});

it('registers without publishing in headless sessions and tolerates shutdown', async () => {
  const h = host(isolated(), false);
  await h.emit('session_start');
  expect(h.registered).toEqual(
    expect.arrayContaining(['image_generate', 'sprite_generate']),
  );
  expect(getPublishedToolDefinition('image_generate')).toBeUndefined();
  await h.emit('session_shutdown');
});

it('themes list and doctor output with the host theme and stays plain without one', async () => {
  const theme = {
    fg: (role: string, text: string) => `<${role}>${text}</>`,
    bold: (t: string) => t,
  };
  const themed = host(isolated(), true, { theme });
  await themed.emit('session_start');
  await themed.run('list');
  const listed = String(
    (themed.ctx.ui.notify as ReturnType<typeof vi.fn>).mock.calls.at(-1)?.[0],
  );
  expect(listed).toContain('<accent>Available providers and models:</>');
  expect(listed).toContain('catalog');
  await themed.run('doctor');
  expect(
    String(
      (themed.ctx.ui.notify as ReturnType<typeof vi.fn>).mock.calls.at(-1)?.[0],
    ),
  ).toContain('<success>OK:</>');

  const plain = host(isolated(), true);
  await plain.emit('session_start');
  await plain.run('list');
  const text = String(
    (plain.ctx.ui.notify as ReturnType<typeof vi.fn>).mock.calls.at(-1)?.[0],
  );
  expect(text).toContain('Available providers and models:');
  expect(text).not.toContain('<accent>');
});

it('shows themed catalog and discovered rows in the setup picker', async () => {
  vi.stubEnv('GEMINI_API_KEY', 'picker-key');
  vi.stubGlobal(
    'fetch',
    vi.fn<typeof fetch>().mockResolvedValue(
      Response.json({
        models: [
          {
            name: 'models/gemini-live-image',
            supportedGenerationMethods: ['generateContent'],
          },
        ],
      }),
    ),
  );
  const theme = {
    fg: (role: string, text: string) => `<${role}>${text}</>`,
    bold: (t: string) => t,
  };
  const labels: string[][] = [];
  const select = vi.fn(async (_title: string, choices: string[]) => {
    labels.push(choices);
    return labels.length === 1
      ? choices.find((c) => c.includes('gemini-api'))
      : undefined;
  });
  const h = host(isolated(), true, { theme, select });
  await h.emit('session_start');
  await h.run('setup');
  expect(
    labels[0]?.some((label) => label.startsWith('<accent>gemini-api</> — ')),
  ).toBe(true);
  const models = labels[1] ?? [];
  expect(
    models.some(
      (label) =>
        label.startsWith('gemini-live-image ') &&
        label.includes('<success>') &&
        label.includes('discovered'),
    ),
  ).toBe(true);
  expect(models.some((label) => label.endsWith('<dim>catalog</>'))).toBe(true);
  vi.unstubAllGlobals();
});
