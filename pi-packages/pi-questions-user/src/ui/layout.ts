/** Leave most terminal rows available to chat and above-editor widgets. */
const HEIGHT_CAP_FRACTION = 0.45;

export function adaptiveHeight(terminalRows: number, need: number): number {
  const cap = Math.max(12, Math.floor(terminalRows * HEIGHT_CAP_FRACTION));
  return Math.min(terminalRows, need, cap);
}

/** Keep the cursor inside a window of `size` rows, moving `start` as little as possible. */
export function windowStart(
  total: number,
  cursor: number,
  size: number,
  start: number,
): number {
  if (total <= size) return 0;
  const clamped = Math.min(Math.max(start, 0), total - size);
  if (cursor < clamped) return cursor;
  if (cursor >= clamped + size) return cursor - size + 1;
  return clamped;
}

/** Window whole multi-row items; the overflow counter yields to the cursor item. */
export function itemWindow(
  heights: readonly number[],
  cursor: number,
  size: number,
  previous: number,
) {
  const sum = (from: number, to: number) =>
    heights.slice(from, to).reduce((total, height) => total + height, 0);
  const overflow = sum(0, heights.length) > size;
  const counter = overflow && (heights[cursor] ?? 1) < size;
  const body = Math.max(1, size - (counter ? 1 : 0));
  let start = overflow ? Math.min(previous, cursor) : 0;
  let used = sum(start, cursor + 1);
  while (start < cursor && used > body) used -= heights[start++];
  let end = Math.max(start, cursor + 1);
  while (end < heights.length && used + heights[end] <= body)
    used += heights[end++];
  return { start, end, counter, body };
}
