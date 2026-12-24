import {
  type Component,
  isViewportTUI,
  type ScrollView,
  type TUI,
} from '@earendil-works/pi-tui';
import { collectPrompts, precedingPrompt } from './navigation.js';

// Private Pi fullscreen seams. Use the incoming layout, not currentLayout,
// which still describes the previous frame during highlighting.
interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}
interface Box {
  component: Component;
  children: Box[];
  rect: Rect;
  clip: Rect;
  scrollView?: ScrollView;
  scrollContentLines?: readonly string[];
}
export interface Frame {
  root: Box;
  width: number;
  height: number;
  primaryScrollView?: ScrollView;
}
export interface Renderer extends TUI {
  currentLayout?: Frame;
  activeSearch?: unknown;
  applySearchHighlights(screen: string[], layout: Frame): string[];
}

// Extension proxies bind every method read anew; recover the receiver once
// so ownership checks remain meaningful even if another extension patches it.
export function renderer(tui: TUI): Renderer | undefined {
  if (!isViewportTUI(tui) || tui.mode !== 'fullscreen') return;
  const key = Symbol('sticky-prompt-receiver');
  const ref = tui as TUI & { [key]?: () => Renderer };
  try {
    ref[key] = function (this: Renderer) {
      Reflect.deleteProperty(this, key);
      return this;
    };
    const host = ref[key]();
    if (
      typeof host.applySearchHighlights === 'function' &&
      typeof host.hasOverlay === 'function'
    )
      return host;
  } finally {
    Reflect.deleteProperty(ref, key);
  }
}

function findBox(box: Box, view: ScrollView): Box | undefined {
  if (box.scrollView === view) return box;
  for (const child of box.children) {
    const found = findBox(child, view);
    if (found) return found;
  }
}

// Pi 1.9 keeps each child's lines in `parts` and their join in `lines`.
// Pi 1.11 keeps `entries`, where a nested container holds its own cache, and
// joins lines on demand.
interface ChildCache {
  width: number;
  children: Component[];
  lines?: readonly string[];
  parts?: (readonly string[])[];
  height?: number;
  entries?: (
    | { kind: 'lines'; lines: readonly string[] }
    | { kind: 'nested'; childLines: ChildCache }
  )[];
  joinLines?(): readonly string[];
}
type Output = readonly string[] | ChildCache;

function outputHeight(output: Output) {
  return 'children' in output ? output.height : output.length;
}

/** The node's rendered children, when its cache produced exactly `output`. */
function childRows(node: Component, width: number, output?: Output) {
  const { childLines: cache, children } = node as Component & {
    childLines?: ChildCache;
    children?: Component[];
  };
  if (!cache || !output || cache.width !== width) return;
  const outputs: Output[] | undefined = cache.entries
    ? cache.entries.map((entry) =>
        entry.kind === 'nested' ? entry.childLines : entry.lines,
      )
    : cache.parts;
  if (
    !outputs ||
    (cache !== output && (cache.lines ?? cache.joinLines?.()) !== output) ||
    outputs.length !== cache.children.length ||
    children?.length !== cache.children.length ||
    !children.every((child, i) => child === cache.children[i])
  )
    return;
  const heights = outputs.map(outputHeight);
  if (heights.every((height) => typeof height === 'number'))
    return { children, heights: heights as number[], outputs };
}

export function locate(frame: Frame) {
  try {
    return readSnapshot(frame);
  } catch {
    // Private frame data may be unavailable during reflow or session changes.
    return undefined;
  }
}

function readSnapshot(frame: Frame) {
  const view = frame.primaryScrollView;
  if (!view || view.isFollowingEnd || typeof view.scrollTo !== 'function')
    return;
  const box = findBox(frame.root, view);
  const doc = box?.children[0]?.component;
  if (
    !box ||
    !doc?.handleMouse ||
    !box.scrollContentLines ||
    view.scrollTop + view.viewportHeight >= box.scrollContentLines.length
  )
    return;
  const { x, y, height } = box.clip;
  const contentWidth = view.getContentWidth(box.rect.width);
  const width = Math.min(
    box.clip.width,
    contentWidth,
    box.rect.width - (view.scrollbar === 'hidden' ? 0 : 1),
  );
  if (
    width < 5 ||
    height < 1 ||
    x !== box.rect.x ||
    x < 0 ||
    y < 0 ||
    x + width > frame.width ||
    y >= frame.height
  )
    return;
  const d = childRows(doc, contentWidth, box.scrollContentLines);
  if (!d?.children[2]) return;
  const chat = childRows(d.children[2], contentWidth, d.outputs[2]);
  if (!chat) return;
  const top = view.scrollTop + y - box.rect.y;
  const anchor = precedingPrompt(
    collectPrompts(chat, d.heights[0] + d.heights[1]),
    top,
  );
  if (!anchor || anchor.row >= top) return;
  return { doc, view, anchor, x, y, width, frame, scrollTop: view.scrollTop };
}
export type Snapshot = NonNullable<ReturnType<typeof locate>>;
