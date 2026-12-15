// Adapted from pi-prompt-jump 0.3.1 navigation.ts and host.ts (MIT; see LICENSE).
import { UserMessageComponent } from '@earendil-works/pi-coding-agent';
import {
  type Component,
  replaceControlCharacters,
  stripTerminalSequences,
} from '@earendil-works/pi-tui';

export interface PromptAnchor {
  row: number;
  component: Component;
  text: string;
}
export function firstLine(text: string): string {
  const line = text.trimStart().split(/\r?\n/, 1)[0];
  return (
    replaceControlCharacters(stripTerminalSequences(line)).trim() ||
    '[empty prompt]'
  );
}

export interface ChildLines {
  width: number;
  lines: readonly string[];
  children: Component[];
  parts: (readonly string[])[];
}

// Pi already measured the full chat at the actual column width. Never re-render
// messages (including markdown transformers and images) to estimate offsets.
export function collectPrompts(chat: ChildLines, row: number): PromptAnchor[] {
  const anchors: PromptAnchor[] = [];
  for (const [index, component] of chat.children.entries()) {
    const height = chat.parts[index].length;
    if (
      height &&
      typeof UserMessageComponent === 'function' &&
      component instanceof UserMessageComponent
    ) {
      const text: unknown = Reflect.get(component, 'text');
      if (typeof text !== 'string') return [];
      anchors.push({ row, component, text });
    }
    row += height;
  }
  return anchors;
}
export function precedingPrompt(
  anchors: PromptAnchor[],
  top: number,
): PromptAnchor | undefined {
  let result: PromptAnchor | undefined;
  for (const anchor of anchors) {
    if (anchor.row > top) break;
    result = anchor;
  }
  return result;
}
