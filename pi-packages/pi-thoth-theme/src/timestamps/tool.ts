import { type ThemeConfig, timestampsEnabled } from '../shared/config.ts';
import type { TimestampSource } from './index.ts';

// Renderers share the theme's config object, including those resolved before
// session_start. The source is per extension, never global across sessions.
const sources = new WeakMap<ThemeConfig, TimestampSource>();

export function bindToolTimestamps(
  config: ThemeConfig,
  source: TimestampSource,
): void {
  sources.set(config, source);
}

export function toolTimestamp(
  config: ThemeConfig,
  context: object | undefined,
): string | undefined {
  if (!timestampsEnabled(config) || !context || !('toolCallId' in context))
    return;
  const id = context.toolCallId;
  return typeof id === 'string' && id
    ? sources.get(config)?.tool(id)
    : undefined;
}
