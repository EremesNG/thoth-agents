// Strip rendering and click-to-jump adapted from pi-prompt-jump 0.3.1 controller.ts (MIT).
import type { Theme } from '@earendil-works/pi-coding-agent';
import {
  type Component,
  compositeTuiLine,
  type TUI,
  type TuiMouseEvent,
  truncateToWidth,
  visibleWidth,
} from '@earendil-works/pi-tui';
import { firstLine } from './navigation.js';
import { locate, type Renderer, renderer, type Snapshot } from './viewport.js';

function label(theme: Theme, hit: Snapshot) {
  const line = truncateToWidth(
    ` ↥ ${firstLine(hit.anchor.text)}`,
    hit.width,
    '…',
  );
  return theme.bg(
    'userMessageBg',
    theme.fg('accent', line) +
      ' '.repeat(Math.max(0, hit.width - visibleWidth(line))),
  );
}

function plainLeft(event: TuiMouseEvent) {
  return event.button === 'left' && !event.shift && !event.alt && !event.ctrl;
}

function attach(host: Renderer, theme: Theme) {
  let disposed = false;
  let latest: Snapshot | undefined;
  let document: Component | undefined;
  let releaseMouse: (() => void) | undefined;
  const available = () => !disposed && !host.activeSearch && !host.hasOverlay();
  function current(hit: Snapshot) {
    return (
      available() &&
      host.currentLayout === hit.frame &&
      hit.scrollTop === hit.view.scrollTop &&
      host.terminal.columns === hit.frame.width &&
      host.terminal.rows === hit.frame.height
    );
  }
  function target(pressed: Snapshot): Component {
    return {
      render: () => [],
      invalidate() {},
      handleMouse(event) {
        if (event.type !== 'click' || !plainLeft(event)) return;
        if (!latest || !current(latest)) return;
        // A session switch can clear the document between press and paint.
        const hit = locate(latest.frame);
        if (
          !hit ||
          hit.view !== pressed.view ||
          hit.doc !== pressed.doc ||
          hit.anchor.component !== pressed.anchor.component ||
          hit.anchor.row !== pressed.anchor.row ||
          hit.scrollTop !== pressed.scrollTop ||
          hit.width !== pressed.width ||
          hit.x !== pressed.x ||
          hit.y !== pressed.y
        )
          return;
        hit.view.scrollTo(hit.anchor.row, { disableFollow: true });
        host.requestRender();
        return { handled: true }; // No focus request: retain the editor's keyboard focus.
      },
    };
  }
  function bind(doc: Component) {
    if (document === doc) return;
    releaseMouse?.();
    const original = doc.handleMouse;
    const own = Object.hasOwn(doc, 'handleMouse');
    function handleMouse(this: Component, event: TuiMouseEvent) {
      const hit = latest;
      if (
        event.type === 'press' &&
        plainLeft(event) &&
        hit?.doc === doc &&
        current(hit) &&
        event.screenY === hit.y &&
        event.screenX >= hit.x &&
        event.screenX < hit.x + hit.width
      ) {
        return {
          handled: true,
          render: false,
          target: {
            component: target(hit),
            originX: hit.x,
            originY: hit.y,
            width: hit.width,
            height: 1,
          },
        };
      }
      return original?.call(this, event);
    }
    doc.handleMouse = handleMouse;
    document = doc;
    releaseMouse = () => {
      if (doc.handleMouse === handleMouse) {
        if (own) doc.handleMouse = original;
        else Reflect.deleteProperty(doc, 'handleMouse');
      }
    };
  }
  const original = host.applySearchHighlights;
  const own = Object.hasOwn(host, 'applySearchHighlights');
  const paint: Renderer['applySearchHighlights'] = (screen, frame) => {
    latest = undefined;
    const output = original.call(host, screen, frame);
    try {
      if (!available()) return output;
      const hit = locate(frame);
      if (!hit) return output;
      const line = output[hit.y];
      if (
        typeof line !== 'string' ||
        line.includes('\x1b_G') ||
        line.includes('\x1b]1337;File=')
      )
        return output;
      const result = output.slice();
      result[hit.y] = compositeTuiLine(
        line,
        label(theme, hit),
        hit.x,
        hit.width,
        frame.width,
      );
      bind(hit.doc);
      latest = hit;
      return result;
    } catch {
      // Unknown private frame: leave Pi's output and mouse routing alone.
      return output;
    }
  };
  host.applySearchHighlights = paint;
  return () => {
    disposed = true;
    latest = undefined;
    releaseMouse?.();
    if (host.applySearchHighlights === paint) {
      if (own) host.applySearchHighlights = original;
      else Reflect.deleteProperty(host, 'applySearchHighlights');
    }
    host.requestRender();
  };
}
export function installStrip(tui: TUI, theme: Theme) {
  try {
    const host = renderer(tui);
    if (host) return attach(host, theme);
  } catch {
    /* Unsupported or read-only renderer. */
  }
}
