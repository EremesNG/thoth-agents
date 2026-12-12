import * as tui from '@earendil-works/pi-tui';

const BLOCK_START = /(?:^|\n) {0,3}(?:`{3,}|~{3,}|<!--)/;
const FENCE = /^ {0,3}(`{3,}|~{3,})/;
const lexer = typeof tui.Marked === 'function' ? new tui.Marked() : undefined;

/** Keep the appended display line out of a truncated fence or HTML comment. */
export function endMarkdownBlock(markdown: string): string {
  if (!lexer || !BLOCK_START.test(markdown)) return markdown;
  const token = lexer
    .lexer(markdown)
    .filter(({ type }) => type !== 'space')
    .at(-1);
  if (!token) return markdown;
  if (
    token.type === 'html' &&
    token.raw.trimStart().startsWith('<!--') &&
    !token.raw.includes('-->')
  ) {
    return `${markdown}-->`;
  }
  if (token.type !== 'code') return markdown;
  const fence = FENCE.exec(token.raw)?.[1];
  if (!fence) return markdown;
  const last = token.raw.trimEnd().split('\n').at(-1)?.trim() ?? '';
  if (last && last === fence[0].repeat(last.length)) {
    const hasBodyLine = token.raw.trimEnd().includes('\n');
    if (hasBodyLine && last.length >= fence.length) return markdown;
    if (hasBodyLine && markdown.endsWith(last))
      return markdown + fence.slice(last.length);
  }
  return `${markdown}\n${fence}`;
}
