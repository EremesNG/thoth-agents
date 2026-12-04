import type { Theme } from '@earendil-works/pi-coding-agent';
import {
  truncateToWidth,
  visibleWidth,
  wrapTextWithAnsi,
} from '@earendil-works/pi-tui';
import type { QuestionAnswer } from '../answers.js';
import { CONTROLS as L } from '../controls.js';
import type { Question } from '../schema.js';

/** User text in fixed-row chrome must be flattened before measuring or clipping. */
export function singleLine(text: string): string {
  return text.replace(/\s+/g, ' ');
}

/** Wrap caller text without letting tabs or carriage returns break the frame. */
export function wrap(text: string, width: number): string[] {
  return wrapTextWithAnsi(
    text.replace(/\r\n?/g, '\n').replace(/\t/g, '  '),
    Math.max(1, width),
  );
}

export function hasFreeText(question: Question): boolean {
  return question.allowCustom !== false;
}

/** Options plus the free-text row. */
export function rowCount(question: Question): number {
  return (question.options?.length ?? 0) + (hasFreeText(question) ? 1 : 0);
}

/** One selectable row: its label lines, then description and note beneath. */
export interface OptionItem {
  head: string[];
  extra: string[];
}

export function optionItem(
  theme: Theme,
  question: Question,
  answer: QuestionAnswer,
  index: number,
  focused: boolean,
  width: number,
  compact = false,
): OptionItem {
  const option = question.options?.[index];
  const checked = option
    ? answer.selected.includes(index)
    : Boolean(answer.customText);
  const digits = String(rowCount(question)).length + 1;
  const box = question.multiple ? (checked ? '[✓] ' : '[ ] ') : '';
  const prefix = `${focused ? '›' : ' '} ${`${index + 1}.`.padStart(digits)} ${box}`;
  const indent = ' '.repeat(visibleWidth(prefix));
  const room = Math.max(1, width - indent.length);
  const paint = (text: string) =>
    focused ? theme.fg('accent', theme.bold(text)) : text;
  const labels = wrap(option?.label ?? L.typeOwn, room);
  const head = labels.map(
    (line, row) => `${row ? indent : paint(prefix)}${paint(line)}`,
  );
  let used = visibleWidth(labels[labels.length - 1] ?? '');
  const badges: { text: string; gap: string; short?: string }[] = [
    ...(checked && !question.multiple ? [{ text: '✓', gap: ' ' }] : []),
    ...(option?.recommended
      ? [{ text: `★ ${L.recommended}`, gap: '  ', short: '★' }]
      : []),
  ];
  for (const full of badges) {
    const fits = used + full.gap.length + visibleWidth(full.text) <= room;
    const badge =
      compact && !fits && full.short ? { text: full.short, gap: ' ' } : full;
    const size = badge.gap.length + visibleWidth(badge.text);
    if (used + size <= room) {
      head[head.length - 1] += badge.gap + theme.fg('success', badge.text);
      used += size;
    } else {
      head.push(
        indent + theme.fg('success', truncateToWidth(badge.text, room)),
      );
      used = visibleWidth(badge.text);
    }
  }
  const extra: string[] = [];
  const beneath = (text: string, role: 'muted' | 'accent') => {
    extra.push(
      ...wrap(text, room).map((line) => indent + theme.fg(role, line)),
    );
  };
  if (option?.description?.trim()) beneath(option.description, 'muted');
  if (!option && answer.customText) beneath(answer.customText, 'accent');
  const note = option ? answer.optionNotes?.[index] : undefined;
  if (note)
    beneath(
      `✎ ${note}${checked ? '' : ` (${L.notSent})`}`,
      checked ? 'accent' : 'muted',
    );
  return { head, extra };
}

/** Header tabs; when they cannot fit, a "Question N of M" / "Review" locator. */
export function tabLine(
  theme: Theme,
  tabs: readonly { label: string; answered: boolean }[],
  active: number,
  width: number,
): string {
  const paint = (text: string) => theme.fg('accent', theme.bold(text));
  const labels = [
    ...tabs.map(
      ({ label, answered }) => `${answered ? '✓ ' : ''}${singleLine(label)}`,
    ),
    L.submit,
  ];
  const full = labels
    .map((label, index) =>
      index === active
        ? theme.bg('selectedBg', paint(` ${label} `))
        : theme.fg('muted', ` ${label} `),
    )
    .join('');
  if (visibleWidth(full) <= width) return full;
  const tab = tabs[active];
  const where = tab
    ? `${L.question} ${active + 1} ${L.of} ${tabs.length}`
    : L.review;
  const header = tab ? theme.fg('muted', ` · ${labels[active]}`) : '';
  return truncateToWidth(
    `${theme.fg('muted', '‹ ')}${paint(where)}${header}${theme.fg('muted', ' ›')}`,
    width,
  );
}

export interface Hint {
  key: string;
  label: string;
  /** Lower survives longer when the footer runs out of room. */
  priority: number;
}

/** Universally understood keys go bare on narrow panels. */
function hintText(key: string, label: string): string {
  return label ? `${key} ${label}` : key;
}

/** Whole hints only: pack in display order, dropping the least important first. */
export function footerLines(
  theme: Theme,
  hints: readonly Hint[],
  width: number,
  rows: number,
): string[] {
  const pack = (kept: readonly Hint[]) => {
    const lines: Hint[][] = [];
    let used = 0;
    for (const hint of kept) {
      const size = visibleWidth(hintText(hint.key, hint.label));
      if (lines.length && used + 2 + size <= width) {
        lines[lines.length - 1].push(hint);
        used += 2 + size;
      } else {
        lines.push([hint]);
        used = size;
      }
    }
    return lines;
  };
  let kept: readonly Hint[] = hints;
  let lines = pack(kept);
  while (lines.length > rows && kept.length > 1) {
    const worst = Math.max(...kept.map((hint) => hint.priority));
    kept = kept.filter((hint) => hint.priority !== worst);
    lines = pack(kept);
  }
  return Array.from({ length: rows }, (_, row) =>
    truncateToWidth(
      (lines[row] ?? [])
        .map(({ key, label }) =>
          hintText(theme.fg('text', key), label && theme.fg('dim', label)),
        )
        .join('  '),
      width,
    ),
  );
}
