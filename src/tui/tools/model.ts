/** Pure view-model for the `/subagents-tools` panel: no dialogs, no RPC. */
import { lockedActions } from '../../opencode/tool-overrides/evaluator';
import { matchAction } from '../../opencode/tool-overrides/wildcard';
import type { ToolState } from '../../opencode/tool-rpc';

export { matchAction };

export type ToolRole = ToolState['specialists'][number];
export type RoleState = ToolState['roles'][number];
export type Scope = 'global' | 'project';
export type Effect = 'allow' | 'ask' | 'deny';
export interface Override {
  action: string;
  effect: Effect;
}

export const LOCKED_ACTION = 'subagent';
export const lockedMessage = (action: string) =>
  action !== LOCKED_ACTION
    ? `${action} is locked: Oracle is read-only.`
    : 'subagent is locked: specialists can never delegate, so it cannot be changed.';

/** Inherit removes every exact entry, leaving broader patterns intact. */
export const removeOverride = (
  overrides: readonly Override[],
  action: string,
): Override[] =>
  overrides.filter((entry) => entry.action !== action).map((e) => ({ ...e }));

/** Explicit choices go last so broader patterns cannot supersede the edit. */
export const setOverride = (
  overrides: readonly Override[],
  value: Override,
): Override[] => [...removeOverride(overrides, value.action), { ...value }];

export const hasWildcard = (pattern: string): boolean => /[*?]/.test(pattern);

export const roleOf = (state: ToolState, role: ToolRole): RoleState => {
  const found = state.roles.find((item) => item.role === role);
  if (!found) throw new Error(`Unknown role ${role}`);
  return found;
};

const stripCounts = (
  entries: readonly (Override & { matchCount?: number })[],
): Override[] => entries.map(({ action, effect }) => ({ action, effect }));

export interface ToolDraft {
  role: ToolRole;
  scope: Scope;
  /** Overrides as last saved/loaded, for dirty detection. */
  base: Override[];
  overrides: Override[];
  revision: string;
}

/** Overrides of the given scope; used when opening a draft. */
export function openDraft(
  state: ToolState,
  role: ToolRole,
  scope: Scope,
): ToolDraft {
  const view = roleOf(state, role)[scope];
  const overrides = stripCounts(view.overrides);
  return {
    role,
    scope,
    base: structuredClone(overrides),
    overrides: structuredClone(overrides),
    revision: view.revision,
  };
}

export const isDirty = (draft: ToolDraft): boolean =>
  JSON.stringify(draft.base) !== JSON.stringify(draft.overrides);

export function applyOverrides(draft: ToolDraft, next: Override[]): void {
  draft.overrides = next;
}

/** Status line for the role view title. */
export function scopeStatus(state: ToolState, draft: ToolDraft): string {
  if (draft.scope === 'project')
    return draft.overrides.length
      ? 'project rules apply after global'
      : 'empty project list inherits global';
  return roleOf(state, draft.role).project.overrides.length
    ? 'effective after save · matching project rules apply last'
    : 'effective after save';
}

/** Scope to preselect: the role's effective scope, else global. */
export const defaultScope = (role: RoleState): Scope =>
  role.effectiveScope === 'default' ? 'global' : role.effectiveScope;

const plural = (count: number, word: string) =>
  `${count} ${word}${count === 1 ? '' : 's'}`;

/** `2 denied, 1 ask` over the overrides in force for a role. */
export function roleSummary(role: RoleState): string {
  const entries = [...role.global.overrides, ...role.project.overrides];
  if (!entries.length) return 'defaults';
  const parts: string[] = [];
  const count = (effect: Effect) =>
    entries.filter((entry) => entry.effect === effect).length;
  if (count('deny')) parts.push(`${count('deny')} denied`);
  if (count('ask')) parts.push(`${count('ask')} ask`);
  if (count('allow')) parts.push(`${count('allow')} allowed`);
  return parts.join(', ');
}

function scopeMarker(role: RoleState): string {
  if (role.global.overrides.length && role.project.overrides.length)
    return 'G+P';
  return role.effectiveScope === 'default'
    ? ' '
    : role.effectiveScope === 'global'
      ? 'G'
      : 'P';
}

export function overviewTitle(role: RoleState): string {
  const count = role.global.overrides.length + role.project.overrides.length;
  return `${scopeMarker(role)} ${role.role.padEnd(10)} ${plural(count, 'override')}`;
}

export const OVERVIEW_LEGEND =
  'G global · P project · project rules apply after global';

export interface ActionRow {
  action: string;
  tools: string[];
  locked: boolean;
  effect: Effect;
  /** `default` for untouched values, `entry` for exact entries, `pattern` for wildcard matches. */
  source: 'default' | 'entry' | 'pattern';
  via?: string;
  /** Scope that supplies the shown effect after save. */
  origin: 'default' | Scope;
  /** Scope being edited. */
  editScope: Scope;
  /** True when the value differs from what state reports as saved. */
  changed: boolean;
}

/** Preview the effective layer after save, over shipped effects, last-match-wins. */
export function previewRows(state: ToolState, draft: ToolDraft): ActionRow[] {
  const role = roleOf(state, draft.role);
  const project =
    draft.scope === 'project' ? draft.overrides : role.project.overrides;
  const global =
    draft.scope === 'global' ? draft.overrides : role.global.overrides;
  const dirty = isDirty(draft);
  return state.inventory.map((item) => {
    const current = role.actions.find((a) => a.action === item.action);
    const locked = item.locked || current?.locked === true;
    if (locked)
      return {
        action: item.action,
        tools: item.tools,
        locked: true,
        effect: current?.effect ?? 'deny',
        source: 'default',
        origin: 'default',
        editScope: draft.scope,
        changed: false,
      };
    const projectMatch = project.findLast(({ action }) =>
      matchAction(item.action, action),
    );
    const match =
      projectMatch ??
      global.findLast(({ action }) => matchAction(item.action, action));
    const base = current?.baseEffect ?? 'ask';
    const effect = match?.effect ?? base;
    const source: ActionRow['source'] = !match
      ? 'default'
      : match.action === item.action
        ? 'entry'
        : 'pattern';
    return {
      action: item.action,
      tools: item.tools,
      locked: false,
      effect,
      source,
      via: source === 'pattern' ? match?.action : undefined,
      origin: projectMatch ? 'project' : match ? 'global' : 'default',
      editScope: draft.scope,
      changed: dirty && effect !== current?.effect,
    };
  });
}

export function rowTitle(row: ActionRow): string {
  const mark = row.locked
    ? '🔒'
    : row.source === 'default'
      ? '·'
      : row.source === 'entry'
        ? '●'
        : '○';
  return `${mark} ${row.effect.padEnd(5)} ${row.action}${row.changed ? ' *' : ''}`;
}

export function rowDescription(row: ActionRow): string {
  const origin = row.locked
    ? 'locked'
    : row.source === 'default'
      ? 'default (inherited)'
      : row.source === 'entry'
        ? 'override'
        : `via ${row.via}`;
  const tools = row.tools.length ? row.tools.join(', ') : 'no tools';
  const from =
    row.origin !== 'default' && row.origin !== row.editScope
      ? `${row.origin} `
      : '';
  return `${from}${origin} · ${tools}`;
}

export const ROLE_LEGEND = '● override · ○ via pattern · · default · 🔒 locked';

export interface ManualEntry extends Override {
  matchCount: number;
}

/** Number of inventory actions an entry matches. */
export const countMatches = (state: ToolState, pattern: string): number => {
  const platform = typeof process === 'undefined' ? '' : process.platform;
  return state.inventory.filter((item) =>
    matchAction(item.action, pattern, platform),
  ).length;
};

/** Entries that are wildcards or name no registered action (e.g. disconnected MCP servers). */
export function manualEntries(
  state: ToolState,
  draft: ToolDraft,
): ManualEntry[] {
  const known = new Set(state.inventory.map((item) => item.action));
  const saved = roleOf(state, draft.role)[draft.scope].overrides;
  return draft.overrides
    .filter((entry) => hasWildcard(entry.action) || !known.has(entry.action))
    .map((entry) => ({
      ...entry,
      // Saved patterns use host matching semantics; only new patterns need a local estimate.
      matchCount:
        saved.find((item) => item.action === entry.action)?.matchCount ??
        countMatches(state, entry.action),
    }));
}

export const entryDescription = (entry: ManualEntry): string =>
  `matches ${plural(entry.matchCount, 'action')}${
    entry.matchCount === 0 ? ' (no registered tool)' : ''
  }`;

export function validatePattern(
  raw: string,
  role: ToolRole = 'worker',
): string | undefined {
  const pattern = raw.trim();
  if (!pattern) return 'Enter a tool action or a wildcard pattern.';
  if (lockedActions(role).includes(pattern)) return lockedMessage(pattern);
  return undefined;
}

/** Case-insensitive search over title and description. */
export function searchOptions<
  T extends { title: string; description?: string; value: unknown },
>(query: string, options: readonly T[]): T[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  return options.filter((option) => {
    const text = `${option.title} ${option.description ?? ''}`.toLowerCase();
    return words.every((word) => text.includes(word));
  });
}
