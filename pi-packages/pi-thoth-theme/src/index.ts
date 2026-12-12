import type { ExtensionAPI } from '@earendil-works/pi-coding-agent';
import {
  getRenderKit,
  type RenderKitToken,
  registerRenderKit,
  withdrawRenderKit,
} from '@thoth-agents/pi-core';
import { registerAnimation } from './animation.ts';
import { createRenderKit } from './render-kit/index.ts';
import { registerThemeSettings } from './settings/index.ts';
import { loadConfig } from './shared/config.ts';
import { bindLiveSettings } from './shared/live-settings.ts';
import { registerStatusLine } from './status-line/index.ts';
import { registerTimestamps, timestampSurfaces } from './timestamps/index.ts';
import { chatTimestampTransformer } from './timestamps/markdown.ts';
import { bindToolTimestamps } from './timestamps/tool.ts';
import { createToolRendererResolver, registerTools } from './tools/index.ts';
import { registerWelcome } from './welcome/index.ts';

export { applyLiveSettings } from './shared/live-settings.ts';

export default function thothTheme(pi: ExtensionAPI): void {
  const config = loadConfig();
  const statusLineEnabled = config.statusLine.enabled;
  const inputBoxEnabled = config.inputBox?.enabled !== false;
  const welcomeEnabled = config.welcome.enabled;
  registerAnimation(pi, config);
  registerThemeSettings(pi, config);
  const timestamps = registerTimestamps(pi);
  bindToolTimestamps(config, timestamps);
  pi.registerMarkdownTransformer(chatTimestampTransformer(config, timestamps), {
    messageTypes: timestampSurfaces,
  });
  const owner = {};
  const cwd = process.cwd();
  const resolveToolRenderers = config.tools.enabled
    ? createToolRendererResolver(pi, config, cwd)
    : undefined;
  let kitToken: RenderKitToken | undefined;
  const toolsEnabled = config.tools.enabled;
  let publishedKit: ReturnType<typeof createRenderKit> | undefined;
  const publishKit = () => {
    publishedKit = createRenderKit(owner, resolveToolRenderers, config);
    kitToken = registerRenderKit(publishedKit, owner);
  };
  bindLiveSettings(config, () => {
    if (kitToken === undefined || getRenderKit() !== publishedKit) return;
    withdrawRenderKit(kitToken);
    publishKit();
  });
  if (resolveToolRenderers) {
    registerTools(pi, config, cwd, owner, resolveToolRenderers);
  }

  pi.on('session_shutdown', (_event, ctx) => {
    if (!ctx.hasUI || kitToken === undefined) return;
    withdrawRenderKit(kitToken);
    kitToken = undefined;
    publishedKit = undefined;
  });

  pi.on('session_start', (_event, ctx) => {
    if (!ctx.hasUI) return;
    if (toolsEnabled) publishKit();
    if (!ctx.ui) return;
    if (statusLineEnabled) {
      registerStatusLine(pi, ctx, config, inputBoxEnabled);
    }
    if (welcomeEnabled) registerWelcome(pi, ctx, config);
  });
}
