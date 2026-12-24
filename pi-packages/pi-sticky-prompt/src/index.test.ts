import {
  type ExtensionAPI,
  initTheme,
  UserMessageComponent,
} from '@earendil-works/pi-coding-agent';
import {
  Container,
  HStack,
  ScrollView,
  stripTerminalSequences,
  type Terminal,
  TuiAltScreen,
  VStack,
  visibleWidth,
} from '@earendil-works/pi-tui';
import { expect, it, vi } from 'vitest';
import sticky from './index.js';
import { firstLine } from './navigation.js';

initTheme('dark', false);
const rows = (count: number, value = 'reply') => ({
  render: () => Array<string>(count).fill(value),
  invalidate() {},
});
/** Pi 1.9 container: caches each child's lines and their join. */
class LegacyContainer extends Container {
  override render(width: number) {
    const parts = this.children.map((child) => child.render(width));
    const cache = this as unknown as {
      childLines?: { width: number; lines: string[] };
    };
    const lines = parts.flat();
    const previous = cache.childLines;
    const same =
      previous?.width === width &&
      previous.lines.length === lines.length &&
      previous.lines.every((line, i) => line === lines[i]);
    if (!same)
      Object.assign(this, {
        childLines: { width, lines, parts, children: [...this.children] },
      });
    return same ? previous.lines : lines;
  }
}
function fixture(Box = Container) {
  const terminal = {
    columns: 104,
    rows: 16,
    write: vi.fn(),
    hideCursor: vi.fn(),
    showCursor: vi.fn(),
  };
  const tui = new TuiAltScreen(terminal as unknown as Terminal);
  // Drive real fullscreen layout/paint and SGR mouse dispatch without a live terminal or timers.
  const host = Object.assign(
    tui as unknown as {
      doRender(): void;
      previousScreen: string[];
      handleViewportInput(data: string): void;
      applySearchHighlights: unknown;
      focusedComponent: unknown;
      layoutRoot: unknown;
    },
    {
      altScreenActive: true,
      stopped: false,
      requestRender: vi.fn(),
      requestViewRender: vi.fn(),
    },
  );
  const chat = new Box();
  const first = new UserMessageComponent(`First ${'界'.repeat(90)}\nsecret`);
  chat.addChild(first);
  chat.addChild(rows(3));
  chat.addChild(new UserMessageComponent('Later'));
  chat.addChild(rows(45));
  const doc = new Box();
  doc.addChild(rows(2));
  doc.addChild(rows(1));
  doc.addChild(chat);
  const view = new ScrollView(doc, {
    primary: true,
    follow: 'end',
    scrollbar: 'always',
  });
  const root = new VStack();
  root.addChild(rows(1, 'header'));
  root.addChild(view, { basis: 0, grow: 1 });
  root.addChild(rows(1, 'editor'));
  tui.setLayoutRoot(root);
  const split = new HStack();
  split.addChild(root, { basis: 0, grow: 1 });
  split.addChild(rows(16, 'sidebar'), { basis: 30 });
  const hooks: Record<string, (...args: unknown[]) => Promise<void>> = {};
  sticky({
    on: (key: string, fn: (typeof hooks)[string]) => {
      hooks[key] = fn;
    },
  } as unknown as ExtensionAPI);
  const proxy = new Proxy(tui, {
    get(target, key) {
      const v = Reflect.get(target, key);
      return typeof v === 'function' ? v.bind(target) : v;
    },
  });
  const custom = vi.fn(async (factory: (...args: unknown[]) => unknown) => {
    const done = vi.fn();
    factory(
      proxy,
      { fg: (_: string, s: string) => s, bg: (_: string, s: string) => s },
      null,
      done,
    );
    expect(done).toHaveBeenCalledWith(undefined);
  });
  const start = (mode = 'tui') =>
    hooks.session_start({}, { mode, hasUI: true, ui: { custom } });
  const render = () => {
    host.doRender();
    return stripTerminalSequences(host.previousScreen[1]);
  };
  const mouse = (button = 0, release = false, x = 3) =>
    host.handleViewportInput(
      `\x1b[<${button};${x + 1};2${release ? 'm' : 'M'}`,
    );
  return {
    start,
    custom,
    stop: () => hooks.session_shutdown({}),
    host,
    doc,
    view,
    tui,
    split,
    root,
    terminal,
    render,
    mouse,
    first,
  };
}
it('tracks rendered starts, including a partial prompt and a later visible turn', async () => {
  const f = fixture();
  await f.start();
  expect(f.render()).not.toContain('↥');
  f.view.scrollTo(3);
  expect(f.render()).not.toContain('↥');
  f.view.scrollTo(4);
  expect(f.render()).toContain('↥ First');
  expect(f.host.previousScreen.join('')).toContain('Later');
  const later = 3 + f.first.render(103).length + 3;
  f.view.scrollTo(later);
  expect(f.render()).not.toContain('↥');
  f.view.scrollTo(later + 1);
  expect(f.render()).toContain('↥ Later');
  f.view.scrollToEnd();
  expect(f.render()).not.toContain('↥');
  await f.stop();
});
it('reads the child-line layout of Pi 1.9', async () => {
  const f = fixture(LegacyContainer);
  await f.start();
  f.render();
  f.view.scrollTo(4);
  expect(f.render()).toContain('↥ First');
  f.mouse();
  f.mouse(0, true);
  expect(f.view.scrollTop).toBe(3);
  await f.stop();
});
it('reflows with sidebar and resize, jumps on click without replacing the root', async () => {
  const f = fixture();
  await f.start();
  f.render();
  f.view.scrollTo(5);
  f.tui.setLayoutRoot(f.split);
  const editor = rows(1);
  f.tui.setFocus(editor);
  for (const width of [104, 94]) {
    f.terminal.columns = width;
    const line = f.render();
    expect(line).toContain('↥ First');
    expect(line).toContain('…');
    expect(line).not.toContain('secret');
    expect(line).toContain('sidebar');
    expect(visibleWidth(line)).toBeLessThanOrEqual(width);
  }
  f.mouse();
  expect(f.view.scrollTop).toBe(5);
  f.mouse(0, true);
  expect(f.view.scrollTop).toBe(3);
  expect(f.host.focusedComponent).toBe(editor);
  expect(f.host.layoutRoot).toBe(f.split);
  expect(f.render()).not.toContain('↥');
  f.tui.setLayoutRoot(f.root);
  f.view.scrollTo(6);
  expect(f.render()).toContain('↥ First');
  await f.stop();
});
it('delegates wheel and rejects stale and dragged clicks; restores only owned hooks', async () => {
  const f = fixture();
  const original = f.host.applySearchHighlights;
  const handle = f.doc.handleMouse;
  await f.start('rpc');
  expect(f.custom).not.toHaveBeenCalled();
  await f.start();
  f.render();
  f.view.scrollTo(5);
  f.render();
  expect(f.doc.handleMouse).not.toBe(handle);
  f.mouse();
  f.mouse(32, false, 4);
  f.mouse(0, true);
  expect(f.view.scrollTop).toBe(5);
  f.mouse();
  f.view.scrollTo(6);
  f.mouse(0, true);
  expect(f.view.scrollTop).toBe(6);
  f.render();
  f.mouse(65);
  expect(f.view.scrollTop).toBeGreaterThan(6);
  f.view.scrollTo(6);
  f.render();
  f.mouse();
  await f.stop();
  f.mouse(0, true);
  expect(f.view.scrollTop).toBe(6);
  expect(f.doc.handleMouse).toBe(handle);
  expect(f.host.applySearchHighlights).toBe(original);
  await f.start();
  f.render();
  const foreign = vi.fn();
  f.host.applySearchHighlights = foreign;
  await f.stop();
  expect(f.host.applySearchHighlights).toBe(foreign);
});

it('leaves unsupported layouts, overlays, and modified presses alone', async () => {
  const f = fixture();
  await f.start();
  f.render();
  f.view.scrollTo(5);
  expect(f.render()).toContain('↥');
  f.mouse(4);
  f.mouse(4, true);
  expect(f.view.scrollTop).toBe(5);
  const overlay = vi.spyOn(f.tui, 'hasOverlay').mockReturnValue(true);
  expect(f.render()).not.toContain('↥');
  overlay.mockRestore();
  expect(f.render()).toContain('↥');
  f.doc.clear();
  expect(f.render()).not.toContain('↥');
  f.mouse();
  f.mouse(0, true);
  expect(f.view.scrollTop).toBe(5);
  await f.stop();
});
it('never executes terminal sequences or includes a second prompt line', () => {
  expect(
    firstLine(
      '\n \x1b]52;c;bGVhaw==\x07\x1b[31mHello\x1b[0m\x00world\r\nsecret',
    ),
  ).toBe('Hello world');
  expect(firstLine(' \n\t')).toBe('[empty prompt]');
});
it('ignores a release after the document has been replaced before paint', async () => {
  const f = fixture();
  await f.start();
  f.render();
  f.view.scrollTo(5);
  f.render();
  f.mouse();
  f.doc.clear();
  f.mouse(0, true);
  expect(f.view.scrollTop).toBe(5);
  await f.stop();
});
