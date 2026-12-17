import { describe, expect, it } from 'vitest';
import { makeToolState } from './fixtures';
import {
  applyOverrides,
  countMatches,
  defaultScope,
  isDirty,
  manualEntries,
  matchAction,
  openDraft,
  overviewTitle,
  previewRows,
  removeOverride,
  roleOf,
  roleSummary,
  rowDescription,
  rowTitle,
  scopeStatus,
  setOverride,
  validatePattern,
} from './model';

describe('tool permission model', () => {
  const state = makeToolState();

  it('summarises overrides and scope markers', () => {
    const oracle = roleOf(state, 'oracle');
    expect(roleSummary(oracle)).toBe('2 denied, 1 ask');
    expect(overviewTitle(oracle)).toContain('G oracle');
    expect(overviewTitle(roleOf(state, 'worker'))).toContain('P worker');
    expect(
      roleSummary({ ...roleOf(state, 'worker'), project: oracle.project }),
    ).toBe('defaults');
    expect(defaultScope(roleOf(state, 'worker'))).toBe('project');
    expect(defaultScope(oracle)).toBe('global');
  });

  it('matches wildcards like OpenCode', () => {
    expect(matchAction('github_search', 'github*', 'linux')).toBe(true);
    expect(matchAction('Bash', 'bash', 'linux')).toBe(false);
    expect(matchAction('Bash', 'bash', 'win32')).toBe(true);
    expect(matchAction('a/b', 'a?b', 'linux')).toBe(true);
    expect(countMatches(state, '*')).toBe(4);
  });

  it('mirrors inherit and explicit-choice semantics', () => {
    const start = [
      { action: 'a', effect: 'deny' as const },
      { action: '*', effect: 'ask' as const },
      { action: 'a', effect: 'allow' as const },
    ];
    expect(removeOverride(start, 'a')).toEqual([
      { action: '*', effect: 'ask' },
    ]);
    expect(setOverride(start, { action: 'a', effect: 'ask' })).toEqual([
      { action: '*', effect: 'ask' },
      { action: 'a', effect: 'ask' },
    ]);
  });

  it('previews draft effects with origin markers', () => {
    const draft = openDraft(state, 'oracle', 'global');
    expect(isDirty(draft)).toBe(false);
    const rows = previewRows(state, draft);
    const by = (a: string) => rows.find((r) => r.action === a);
    expect(by('bash')).toMatchObject({ effect: 'allow', source: 'default' });
    expect(rowTitle(by('bash') as never)).toContain('· allow');
    expect(rowDescription(by('bash') as never)).toContain('inherited');
    expect(by('webfetch')).toMatchObject({ effect: 'deny', source: 'entry' });
    expect(by('github')).toMatchObject({
      effect: 'ask',
      source: 'pattern',
      via: 'github*',
    });
    expect(rowDescription(by('github') as never)).toContain(
      'github_search, github_issue',
    );
    expect(by('subagent')).toMatchObject({ locked: true, effect: 'deny' });

    draft.overrides = setOverride(draft.overrides, {
      action: 'bash',
      effect: 'deny',
    });
    draft.overrides = removeOverride(draft.overrides, 'webfetch');
    const next = previewRows(state, draft);
    expect(next.find((r) => r.action === 'bash')).toMatchObject({
      effect: 'deny',
      changed: true,
    });
    expect(next.find((r) => r.action === 'webfetch')).toMatchObject({
      effect: 'allow',
      source: 'default',
      changed: true,
    });
  });

  it('restores the shipped custom deny immediately when its draft override is removed', () => {
    const state = makeToolState();
    state.inventory.push({
      action: 'custom',
      tools: ['custom'],
      locked: false,
    });
    const oracle = roleOf(state, 'oracle');
    oracle.global.overrides.push({
      action: 'custom',
      effect: 'allow',
      matchCount: 1,
    });
    oracle.actions.push({
      action: 'custom',
      baseEffect: 'deny',
      effect: 'allow',
      origin: 'global',
      locked: false,
    });
    const draft = openDraft(state, 'oracle', 'global');
    draft.overrides = removeOverride(draft.overrides, 'custom');
    const row = previewRows(state, draft).find(
      (row) => row.action === 'custom',
    );
    expect(row).toMatchObject({
      effect: 'deny',
      source: 'default',
      changed: true,
    });
    expect(rowDescription(row as never)).toContain('default (inherited)');
  });

  it('keeps broader draft patterns in force after removing an exact override', () => {
    const draft = openDraft(state, 'oracle', 'global');
    draft.overrides = [
      { action: '*', effect: 'ask' },
      { action: 'webfetch', effect: 'deny' },
    ];
    expect(
      previewRows(state, draft).find((row) => row.action === 'webfetch'),
    ).toMatchObject({
      effect: 'deny',
      source: 'entry',
    });
    draft.overrides = removeOverride(draft.overrides, 'webfetch');
    expect(
      previewRows(state, draft).find((row) => row.action === 'webfetch'),
    ).toMatchObject({
      effect: 'ask',
      source: 'pattern',
      via: '*',
    });
    expect(
      previewRows(state, draft).find((row) => row.action === 'subagent'),
    ).toMatchObject({
      effect: 'deny',
      locked: true,
    });
  });

  it('lists wildcard and unmatched entries with match counts', () => {
    const draft = openDraft(state, 'oracle', 'global');
    expect(manualEntries(state, draft)).toEqual([
      { action: 'github*', effect: 'ask', matchCount: 1 },
      { action: 'mcp_gone_*', effect: 'deny', matchCount: 0 },
    ]);
  });

  it('uses server match counts for saved patterns and local counts only for new draft patterns', () => {
    const state = makeToolState();
    const saved = roleOf(state, 'oracle').global.overrides;
    const pattern = saved.find((entry) => entry.action === 'github*');
    if (!pattern) throw new Error('Missing saved pattern');
    // Server and TUI may use different platform matching rules.
    pattern.matchCount = 2;
    const draft = openDraft(state, 'oracle', 'global');
    draft.overrides = setOverride(draft.overrides, {
      action: 'github*',
      effect: 'deny',
    });
    draft.overrides.push({ action: 'web*', effect: 'ask' });
    expect(manualEntries(state, draft)).toEqual([
      { action: 'mcp_gone_*', effect: 'deny', matchCount: 0 },
      { action: 'github*', effect: 'deny', matchCount: 2 },
      { action: 'web*', effect: 'ask', matchCount: 1 },
    ]);
  });

  it('validates patterns', () => {
    expect(validatePattern('  ')).toMatch(/Enter/);
    expect(validatePattern('subagent')).toMatch(/locked/);
    expect(validatePattern(' edit ', 'oracle')).toMatch(/edit is locked/);
    expect(validatePattern('edit', 'worker')).toBeUndefined();
    expect(validatePattern('github_*')).toBeUndefined();
  });

  describe('cross-scope effective layering', () => {
    const rowOf = (rows: ReturnType<typeof previewRows>, a: string) =>
      rows.find((r) => r.action === a);

    it('shows global effects when opening an absent project scope', () => {
      const draft = openDraft(state, 'oracle', 'project');
      const row = rowOf(previewRows(state, draft), 'webfetch');
      expect(row).toMatchObject({ effect: 'deny', origin: 'global' });
      expect(rowDescription(row as never)).toContain('global override');
      expect(isDirty(draft)).toBe(false);
    });

    it('uses the edited scope instead of its saved rules, plus the other scope', () => {
      const mixed = makeToolState();
      const oracle = roleOf(mixed, 'oracle');
      oracle.project = {
        present: true,
        revision: 'p9',
        overrides: [{ action: 'bash', effect: 'deny', matchCount: 1 }],
      };
      oracle.effectiveScope = 'project';
      expect(roleSummary(oracle)).toBe('3 denied, 1 ask');
      expect(overviewTitle(oracle)).toContain('4 overrides');

      const global = openDraft(mixed, 'oracle', 'global');
      applyOverrides(global, [{ action: 'github*', effect: 'allow' }]);
      const globalRows = previewRows(mixed, global);
      expect(rowOf(globalRows, 'webfetch')).toMatchObject({
        effect: 'allow',
        origin: 'default',
      });
      expect(rowOf(globalRows, 'bash')).toMatchObject({
        effect: 'deny',
        origin: 'project',
      });
      expect(rowOf(globalRows, 'github')).toMatchObject({
        effect: 'allow',
        origin: 'global',
      });

      const project = openDraft(mixed, 'oracle', 'project');
      applyOverrides(project, [{ action: 'webfetch', effect: 'ask' }]);
      const projectRows = previewRows(mixed, project);
      expect(rowOf(projectRows, 'webfetch')).toMatchObject({
        effect: 'ask',
        origin: 'project',
      });
      expect(rowOf(projectRows, 'bash')).toMatchObject({
        effect: 'allow',
        origin: 'default',
      });
      expect(rowOf(projectRows, 'github')).toMatchObject({
        effect: 'ask',
        origin: 'global',
      });
    });

    it('inherits global even with a saved empty project list', () => {
      const mixed = makeToolState();
      roleOf(mixed, 'oracle').project = {
        present: true,
        revision: 'p9',
        overrides: [],
      };
      const draft = openDraft(mixed, 'oracle', 'project');
      expect(scopeStatus(mixed, draft)).toContain('inherits global');
      expect(rowOf(previewRows(mixed, draft), 'webfetch')).toMatchObject({
        effect: 'deny',
        origin: 'global',
        changed: false,
      });
      expect(isDirty(draft)).toBe(false);
    });
  });
});
