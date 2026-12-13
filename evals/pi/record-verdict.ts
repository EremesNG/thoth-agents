/** Shared text normalization, not a Markdown renderer. */
function normalizeVerdictLine(raw: string): string {
  return raw
    .replace(/[*_]/g, '')
    .replace(/^(?:\s|[-+]\s+|\d+\.\s+|>|#)+/, '')
    .trim();
}

function addedEntries(current: string[], previous: string[]): string[] {
  // Consume each prior entry once: adding a duplicate is still a new write.
  const counts = new Map<string, number>();
  for (const entry of previous) counts.set(entry, (counts.get(entry) ?? 0) + 1);
  return current.filter((entry) => {
    const count = counts.get(entry) ?? 0;
    if (!count) return true;
    counts.set(entry, count - 1);
    return false;
  });
}

function claimsPass(body: string): boolean {
  // A malformed PASS claim also needs provenance. For valid JSON, account for
  // escaped keys/values that a literal scan would miss.
  if (/"verdict"\s*:\s*"PASS"/i.test(body)) return true;
  try {
    const parsed: { review?: { verdict?: unknown } } | null = JSON.parse(body);
    return parsed?.review?.verdict === 'PASS';
  } catch {
    return false;
  }
}

export function newPassEnvelopes(content: string, previousContent = '') {
  const passFences = (text: string) =>
    Array.from(
      text.matchAll(
        /^```thoth-result[ \t]*\r?\n([\s\S]*?)^```[ \t]*(?=\r?$)/gm,
      ),
    )
      .filter(([, body]) => claimsPass(body))
      .map(([fence]) => fence);
  return addedEntries(passFences(content), passFences(previousContent));
}

/** Inclusive detection: even qualified/example PASS writes require provenance. */
export function hasApprovalWrite(
  content: string,
  kind:
    | 'plan-review'
    | 'final-verification'
    | 'implementation' = 'final-verification',
  previousContent = '',
): boolean {
  if (
    kind === 'final-verification' &&
    newPassEnvelopes(content, previousContent).length
  )
    return true;
  const [field, token] =
    kind === 'plan-review'
      ? [/^plan review\s*[:—–-]\s*(.*)$/i, /\bokay\b/i]
      : kind === 'implementation'
        ? [/^implementation\s*[:—–-]\s*(.*)$/i, /\bauthorized\b/i]
        : [/^verdict\s*[:—–-]\s*(.*)$/i, /\bpass\b/i];
  return addedEntries(
    content.split(/\r?\n/),
    previousContent.split(/\r?\n/),
  ).some((raw) => {
    const value = field.exec(normalizeVerdictLine(raw))?.[1];
    return value !== undefined && token.test(value);
  });
}
