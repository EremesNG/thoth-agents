/** Mirrors OpenCode 2.2.5 wildcard.ts at 9bbb8ce18c80f099e0e448775f59d965ead40a21. */
export function matchAction(
  input: string,
  pattern: string,
  platform: string = typeof process === 'undefined' ? '' : process.platform,
): boolean {
  const normalized = input.replaceAll('\\', '/');
  let escaped = pattern
    .replaceAll('\\', '/')
    .replace(/[.+^${}()|[\]\\]/g, '\\$&')
    .replace(/\*/g, '.*')
    .replace(/\?/g, '.');
  if (escaped.endsWith(' .*')) escaped = `${escaped.slice(0, -3)}( .*)?`;
  return new RegExp(`^${escaped}$`, platform === 'win32' ? 'si' : 's').test(
    normalized,
  );
}

export function countActionMatches(
  pattern: string,
  actions: readonly string[],
  platform: string = process.platform,
): number {
  return actions.filter((action) => matchAction(action, pattern, platform))
    .length;
}

/** Non-Unicode RegExp ignoreCase canonicalization, operating on UTF-16 code units. */
function normalizedPattern(pattern: string, platform: string): string {
  const normalized = pattern.replaceAll('\\', '/');
  if (platform !== 'win32') return normalized;
  return normalized
    .split('')
    .map((unit) => {
      const upper = unit.toUpperCase();
      return upper.length !== 1 ||
        (unit.charCodeAt(0) >= 128 && upper.charCodeAt(0) < 128)
        ? unit
        : upper;
    })
    .join('');
}

export function sameActionPattern(
  left: string,
  right: string,
  platform = process.platform,
): boolean {
  return (
    normalizedPattern(left, platform) === normalizedPattern(right, platform)
  );
}

/** Exact intersection of the action languages, independent of the tool inventory. */
export function actionPatternsOverlap(
  left: string,
  right: string,
  platform = process.platform,
): boolean {
  const forms = (pattern: string) => {
    const normalized = normalizedPattern(pattern, platform);
    // OpenCode makes a terminal space + star an optional suffix.
    return normalized.endsWith(' *')
      ? [normalized, normalized.slice(0, -2)]
      : [normalized];
  };
  return forms(left).some((a) => forms(right).some((b) => intersects(a, b)));
}

function intersects(left: string, right: string): boolean {
  const width = right.length + 1;
  const pending = [0];
  const visited = new Set<number>();
  // Product of the two glob automata. Each step skips a star (epsilon) or
  // consumes one character accepted by both current tokens.
  while (pending.length) {
    const position = pending.pop() as number;
    if (visited.has(position)) continue;
    visited.add(position);
    const i = Math.floor(position / width);
    const j = position % width;
    const a = left[i];
    const b = right[j];
    if (a === undefined && b === undefined) return true;
    if (a === '*') pending.push(position + width);
    if (b === '*') pending.push(position + 1);
    if (a === undefined || b === undefined) continue;
    if (a === b || a === '*' || b === '*' || a === '?' || b === '?') {
      const next = position + (a === '*' ? 0 : width) + (b === '*' ? 0 : 1);
      if (next !== position) pending.push(next);
    }
  }
  return false;
}
