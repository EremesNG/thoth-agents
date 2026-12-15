import type { ExtensionAPI } from '@earendil-works/pi-coding-agent';
import { installStrip } from './controller.js';

export default function stickyPrompt(pi: ExtensionAPI) {
  let dispose: (() => void) | undefined;
  function stop() {
    dispose?.();
    dispose = undefined;
  }
  pi.on('session_shutdown', stop);
  pi.on('session_start', async (_, ctx) => {
    stop();
    if (ctx.mode !== 'tui' || !ctx.hasUI) return;
    // Complete synchronously: obtain the renderer without mounting an overlay.
    await ctx.ui.custom<void>(
      (tui, theme, _keys, done) => {
        dispose = installStrip(tui, theme);
        done(undefined);
        return { render: () => [], invalidate() {} };
      },
      { overlay: true, overlayOptions: { nonCapturing: true } },
    );
  });
}
