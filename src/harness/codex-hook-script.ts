/** Canonical CommonJS runtime emitted into the Codex-only plugin hook directory. */
export function renderCodexHookScript(): string {
  return `const { readFileSync } = require('node:fs');
const { join } = require('node:path');

function rootContext() {
  try {
    const root = readFileSync(join(__dirname, 'payloads', 'root.md'), 'utf8');
    if (root.trim()) return root + '\\nPlugin root: ' + JSON.stringify(join(__dirname, '..'));
  } catch {
    // Report missing resources without preventing session startup.
  }
  return 'Thoth root instructions unavailable. Report the gap and block dispatch until restored.';
}

try {
  const input = JSON.parse(readFileSync(0, 'utf8'));
  if (input?.hook_event_name === 'SessionStart') {
    process.stdout.write(JSON.stringify({ hookSpecificOutput: {
      hookEventName: input.hook_event_name,
      additionalContext: rootContext(),
    } }));
  }
} catch {
  // Invalid input must never prevent a Codex session from starting.
}
`;
}
