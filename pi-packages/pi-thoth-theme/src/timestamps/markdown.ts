import type { MarkdownTransformer } from '@earendil-works/pi-coding-agent';
import { visibleWidth } from '@earendil-works/pi-tui';
import { type ThemeConfig, timestampsEnabled } from '../shared/config.ts';
import { icon } from '../shared/icons.ts';
import type { TimestampSource } from './index.ts';
import { endMarkdownBlock } from './markdown-end.ts';

const USER_BOX =
  /^╭── [\uF007●@] user ─+(?: (?:\d{4}-\d{2}-\d{2} )?\d{2}:\d{2}:\d{2} ─)?╮\r?\n\r?\n[\s\S]*\r?\n\r?\n╰─+╯$/;

export function chatTimestampTransformer(
  config: ThemeConfig,
  source: TimestampSource,
): MarkdownTransformer {
  return (markdown, context) => {
    const { messageType, availableWidth: width } = context;
    if (!markdown.trim() || !Number.isInteger(width) || width <= 0)
      return markdown;
    const enabled = timestampsEnabled(config);
    if (messageType === 'user') {
      if (USER_BOX.test(markdown)) return markdown;
      const title = `╭── ${icon('user', config.icons)} user `;
      const fill = width - visibleWidth(title) - 1;
      if (fill < 1) return markdown;
      const stamp = enabled
        ? ` ${source.message(messageType, markdown, context)} ─`
        : '';
      const suffix = stamp.length < fill ? stamp : '';
      // Pi supplies the content width after horizontal padding.
      return `${title}${'─'.repeat(fill - suffix.length)}${suffix}╮\n\n${markdown}\n\n╰${'─'.repeat(width - 2)}╯`;
    }
    if (
      !enabled ||
      context.isStreaming ||
      (messageType !== 'assistant' &&
        messageType !== 'custom' &&
        messageType !== 'summary')
    ) {
      return markdown;
    }
    const stamp = source.message(messageType, markdown, context);
    if (stamp.length > width) return markdown;
    // Ordinary spaces are collapsed or treated as code indentation by Markdown.
    return `${endMarkdownBlock(markdown)}\n\n${'\u00a0'.repeat(width - stamp.length)}${source.dim(stamp)}`;
  };
}
