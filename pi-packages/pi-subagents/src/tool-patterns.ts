import type { SubagentToolOverlay } from './types.js';

// @migration-sunset 2027-03-17 pi-tool-aliases
/** Current tools and the earlier names that project removals may still use. */
export const EARLIER_TOOL_NAMES: Readonly<Record<string, readonly string[]>> = {
  bg_tasks__spawn: ['bg_task_spawn'],
  bg_tasks__watch: ['bg_task_watch'],
  bg_tasks__list: ['bg_task_list'],
  bg_tasks__status: ['bg_task_status'],
  bg_tasks__log: ['bg_task_log'],
  bg_tasks__stop: ['bg_task_stop'],
  bg_tasks__clear: ['bg_task_clear'],
  agy__ask: ['AskAntigravity'],
  agy__web_search: ['agy_web_search'],
  agy__read_url: ['agy_read_url'],
  codex__ask: ['AskCodex'],
  thoth_mem__mem_recall: ['mem_recall'],
  thoth_mem__mem_get: ['mem_get'],
  // The proxy dispatches both operations, so removing either one removes it.
  mcp__context7: [
    'mcp__context7__query_docs',
    'mcp__context7__resolve_library_id',
  ],
};

/** A removal keeps denying a tool after its rename, whatever the sync order. */
export function matchesToolRemoval(toolName: string, pattern: string): boolean {
  const earlier = Object.hasOwn(EARLIER_TOOL_NAMES, toolName)
    ? EARLIER_TOOL_NAMES[toolName]
    : [];
  return [toolName, ...earlier].some((name) =>
    matchesToolPattern(name, pattern),
  );
}

/** Compose project patterns before orchestrator injection and permission filtering. */
export function composeToolSelection(
  patterns: readonly string[],
  registeredToolNames?: readonly string[],
  overlay?: SubagentToolOverlay,
): string[] {
  const expanded = expandToolPatterns(
    [...patterns, ...(overlay?.add ?? [])],
    registeredToolNames,
  );
  const removals = overlay?.remove ?? [];
  return expanded.filter(
    (name) => !removals.some((pattern) => matchesToolRemoval(name, pattern)),
  );
}

/** Resolve child permissions, including controls injected after overlay removal. */
export function resolveEffectiveToolSelection(
  patterns: readonly string[],
  registeredToolNames: readonly string[] | undefined,
  disallowedTools: readonly string[],
  enableAskOrchestrator: boolean,
  enableNotifyOrchestrator: boolean,
  overlay?: SubagentToolOverlay,
): string[] {
  const expanded = composeToolSelection(patterns, registeredToolNames, overlay);
  if (enableAskOrchestrator) expanded.push('ask_orchestrator');
  if (enableNotifyOrchestrator) expanded.push('notify_orchestrator');
  const denied = new Set(disallowedTools);
  return [...new Set(expanded)].filter(
    (name) =>
      (enableAskOrchestrator || name !== 'ask_orchestrator') &&
      (enableNotifyOrchestrator || name !== 'notify_orchestrator') &&
      !denied.has(name) &&
      !name.startsWith('subagent_'),
  );
}

export function hasToolGlob(pattern: string): boolean {
  return pattern.includes('*');
}

function wildcardToRegExp(pattern: string): RegExp {
  const source = pattern
    .split('*')
    .map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
    .join('.*');
  return new RegExp(`^${source}$`);
}

export function matchesToolPattern(toolName: string, pattern: string): boolean {
  return hasToolGlob(pattern)
    ? wildcardToRegExp(pattern).test(toolName)
    : toolName === pattern;
}

export function expandToolPatterns(
  patterns: readonly string[],
  registeredToolNames?: readonly string[],
): string[] {
  if (patterns.includes('@active'))
    throw new Error(
      "The '@active' tool selector was removed; use exact tool names. '*' is an ordinary glob over all registered tools (active and inactive).",
    );
  const registered = [...new Set(registeredToolNames ?? [])];
  const expanded: string[] = [];
  const add = (name: string) => {
    if (name.startsWith('subagent_') || expanded.includes(name)) return;
    expanded.push(name);
  };

  for (const pattern of patterns) {
    if (hasToolGlob(pattern)) {
      for (const toolName of registered) {
        if (matchesToolPattern(toolName, pattern)) add(toolName);
      }
      continue;
    }
    add(pattern);
  }
  return expanded;
}
