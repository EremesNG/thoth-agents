import type { Theme } from '@earendil-works/pi-coding-agent';
import {
  type RenderCardOptions,
  registerRenderKit,
  type ThothRenderKit,
  withdrawRenderKit,
} from '@thoth-agents/pi-core';
import { afterEach, expect, it, vi } from 'vitest';
import { createImageToolRenderers } from './render.js';
import { createCommandStyle } from './ui.js';

const theme = {
  fg: (_role: string, text: string) => text,
  bold: (text: string) => text,
  bg: (_role: string, text: string) => text,
} as unknown as Theme;
const registrations: ReturnType<typeof registerRenderKit>[] = [];
const cards: RenderCardOptions[] = [];

function installKit(): ThothRenderKit {
  const kit: ThothRenderKit = {
    version: 1,
    card: (_theme, options, width) => {
      cards.push(options);
      return [
        `kit:${width}:${options.status}:${options.isError ? 'error' : 'ok'}`,
        ...(options.body as string[]),
      ];
    },
    collapse: (_theme, rows) => [...rows],
    cachedComponent: (render) => ({ render, invalidate() {} }),
    indicator: () => ({ glyph: '*', elapsed: '', text: 'running' }),
    statusGlyph: () => '*',
    widgetHeading: () => '',
    treeRow: () => '',
    fg: (_theme, _role, text) => text,
  };
  registrations.push(registerRenderKit(kit, {}));
  return kit;
}
afterEach(() => {
  for (const token of registrations.splice(0)) withdrawRenderKit(token);
  cards.length = 0;
});

const image = {
  path: '/out/cat.png',
  mimeType: 'image/png',
  dimensions: { width: 1024, height: 768 },
};
const result = {
  content: [
    { type: 'text', text: 'Generated 1 image(s)' },
    { type: 'image', data: 'AAAA', mimeType: 'image/png' },
  ],
  details: {
    provider: 'gemini',
    model: 'nano',
    images: [image],
    metadata: { durationMs: 2500, usage: { total_tokens: 42 } },
  },
};
const renderers = () =>
  createImageToolRenderers({ title: 'ImageGen', route: () => 'gemini/nano' });
const args = { prompt: 'a cat   on a\nmat' };

it('renders call and result through the kit as one card and leaves the result untouched', () => {
  installKit();
  const before = structuredClone(result);
  const r = renderers();
  expect(r.renderShell).toBe('self');
  const state = {};
  const call = r.renderCall(args, theme, { state, isPartial: true } as never);
  expect(call.render(80).join('\n')).toContain('a cat on a mat');
  expect(call.render(80).join('\n')).toContain('route: gemini/nano');
  const done = r.renderResult(result, { expanded: false }, theme, {
    state,
    args,
    isPartial: false,
  } as never);
  const text = done.render(80).join('\n');
  expect(text).toContain('kit:80:completed:ok');
  expect(text).toContain('cat.png');
  expect(text).toContain('1024×768');
  expect(cards.at(-1)).toMatchObject({
    surface: 'tool',
    expanded: false,
    part: 'full',
  });
  expect(cards.at(-1)?.row?.summary).toBe(
    '/out/cat.png · 1024×768 · gemini/nano',
  );
  // The theme already prepends elapsed time; no duplicate in the row.
  expect(cards.at(-1)?.row?.tail ?? []).toEqual([]);
  // The call yields to the result card, so one card is drawn per call.
  expect(call.render(80)).toEqual([]);
  const expanded = r
    .renderResult(result, { expanded: true }, theme, {
      state: {},
      args,
    } as never)
    .render(80)
    .join('\n');
  expect(expanded).toContain('/out/cat.png (1024×768)');
  expect(expanded).toContain('usage: total_tokens 42');
  expect(expanded).toContain('duration: 2.5s');
  expect(result).toEqual(before);
});

it('shows a themed failure with the failed status and error border', () => {
  installKit();
  const done = renderers().renderResult(
    { content: [{ type: 'text', text: 'image_generate failed: no key' }] },
    {},
    theme,
    { state: {}, args, isError: true } as never,
  );
  expect(done.render(60).join('\n')).toContain('kit:60:failed:error');
  expect(done.render(60).join('\n')).toContain('image_generate failed: no key');
});

it('summarizes a sprite result', () => {
  installKit();
  const done = createImageToolRenderers({
    title: 'SpriteGen',
    route: () => undefined,
  }).renderResult(
    {
      content: [],
      details: {
        runDirectory: '/out/run',
        frames: [{}, {}, {}],
        animation: {
          format: 'apng',
          path: '/out/run/a.png',
          frameDurationMs: 80,
        },
        validation: { accepted: true, issues: [] },
      },
    },
    { expanded: false },
    theme,
    { state: {}, args: { action: 'walk' } } as never,
  );
  const text = done.render(80).join('\n');
  expect(text).toContain('3 frames');
  expect(text).toContain('APNG /out/run/a.png');
  expect(text).toContain('QC accepted');
});

it('falls back to native Pi tool colors without a kit', () => {
  const bg = vi.fn((role: string, text: string) => `[${role}]${text}`);
  const native = { ...theme, bg } as unknown as Theme;
  const r = renderers();
  const state = {};
  const running = r
    .renderCall(args, native, { state, isPartial: true } as never)
    .render(60);
  expect(running.join('\n')).toContain('toolPendingBg');
  expect(running.join('\n')).toContain('ImageGen');
  const done = r
    .renderResult(result, { expanded: true }, native, { state, args } as never)
    .render(60);
  expect(done.join('\n')).toContain('toolSuccessBg');
  expect(done.join('\n')).toContain('/out/cat.png (1024×768)');
  const failed = r
    .renderResult({ content: [{ type: 'text', text: 'boom' }] }, {}, native, {
      state: {},
      args,
      isError: true,
    } as never)
    .render(60);
  expect(failed.join('\n')).toContain('toolErrorBg');
  expect(failed.join('\n')).toContain('boom');
});

it('re-renders with the new kit when it changes while the card is cached', () => {
  const r = renderers();
  const done = r.renderResult(result, { expanded: false }, theme, {
    state: {},
    args,
  } as never);
  expect(done.render(80).join('\n')).not.toContain('kit:');
  installKit();
  expect(done.render(80).join('\n')).toContain('kit:80:completed');
});

it('marks discovered models distinctly and degrades to plain text', () => {
  const themed = createCommandStyle({
    fg: (role, text) => `<${role}>${text}</>`,
    bold: (text) => `*${text}*`,
  });
  const plain = createCommandStyle(undefined);
  const discovered = {
    id: 'm1',
    selectionId: 'gemini/m1',
    source: 'discovered' as const,
  };
  const catalog = { id: 'm2', selectionId: 'm2', source: 'catalog' as const };
  expect(themed.modelRow(discovered)).toContain('<success>');
  expect(themed.modelRow(discovered)).toContain('discovered');
  expect(themed.modelRow(catalog)).toContain('catalog');
  expect(plain.modelRow(discovered)).toBe('m1 (discovered)');
  expect(plain.modelRow(catalog)).toBe('m2');
  expect(themed.doctorLine('ERROR: nope', 1)).toBe('<error>ERROR:</> nope');
  expect(plain.doctorLine('ERROR: nope', 1)).toBe('ERROR: nope');
  expect(themed.diagnostic('x')).toContain('<warning>');
});

function rowSummary(
  details: unknown,
  cwd: string | undefined,
  extra: Partial<{ expanded: boolean }> = {},
) {
  installKit();
  const done = createImageToolRenderers({
    title: 'ImageGen',
    route: () => 'x/y',
    cwd: () => cwd,
  }).renderResult(
    { content: [], details },
    { expanded: Boolean(extra.expanded) },
    theme,
    { state: {}, args } as never,
  );
  const text = done.render(100).join('\n');
  return { text, summary: cards.at(-1)?.row?.summary };
}
const det = (...paths: string[]) => ({
  provider: 'gemini',
  model: 'nano',
  images: paths.map((path) => ({
    path,
    mimeType: 'image/png',
    dimensions: { width: 2, height: 3 },
  })),
});

it('shows paths relative inside cwd and absolute outside', () => {
  const cwd = process.platform === 'win32' ? 'C:\\work\\app' : '/work/app';
  const abs = (p: string) =>
    process.platform === 'win32'
      ? `C:\\work\\app\\${p.replace(/\//g, '\\')}`
      : `/work/app/${p}`;
  expect(rowSummary(det(abs('cat.png')), cwd).summary).toBe(
    'cat.png · 2×3 · gemini/nano',
  );
  expect(rowSummary(det(abs('out/img/cat.png')), cwd).summary).toBe(
    'out/img/cat.png · 2×3 · gemini/nano',
  );
  const outside =
    process.platform === 'win32' ? 'C:\\other\\cat.png' : '/other/cat.png';
  expect(rowSummary(det(outside), cwd).summary).toBe(
    `${outside} · 2×3 · gemini/nano`,
  );
  expect(rowSummary(det(abs('my art/cat.png')), cwd).summary).toBe(
    '"my art/cat.png" · 2×3 · gemini/nano',
  );
});

it('shows +N more for several images and lists every path expanded', () => {
  const r = rowSummary(det('/o/a.png', '/o/b.png', '/o/c.png'), undefined);
  expect(r.summary).toBe('/o/a.png +2 more · 2×3 · gemini/nano');
  const e = rowSummary(det('/o/a.png', '/o/b.png'), undefined, {
    expanded: true,
  });
  expect(e.text).toContain('/o/a.png (2×3)');
  expect(e.text).toContain('/o/b.png (2×3)');
});

it('puts the failure text in the row body instead of the placeholder source', () => {
  installKit();
  renderers()
    .renderResult(
      { content: [{ type: 'text', text: 'image_generate failed: no key' }] },
      {},
      theme,
      { state: {}, args, isError: true } as never,
    )
    .render(80);
  expect(cards.at(-1)?.row).toMatchObject({
    summary: 'a cat on a mat',
    body: ['image_generate failed: no key'],
  });
});
