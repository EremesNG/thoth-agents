import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Plugin } from '@opencode/plugin';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { loadOpenCodeDependencies } from './context';
import { isProjectScopedSession } from './project-scope';

let root: string;
let globalDir: string;
let project: string;
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'thoth-project-scope-'));
  globalDir = path.join(root, 'global');
  project = path.join(root, 'project');
  fs.mkdirSync(globalDir, { recursive: true });
  fs.mkdirSync(project, { recursive: true });
  vi.stubEnv('OPENCODE_CONFIG_DIR', globalDir);
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  fs.rmSync(root, { recursive: true, force: true });
});

const write = (file: string, content: string) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
};
const legacy = JSON.stringify({
  version: 1,
  roles: { librarian: { overrides: [{ action: 'read', effect: 'allow' }] } },
});

describe('isProjectScopedSession', () => {
  it('is false without a project opencode config', () => {
    expect(isProjectScopedSession(project)).toBe(false);
  });

  it.each([
    ['opencode.json', '{"plugins":["thoth-agents@1.2.3"]}'],
    ['opencode.json', '{"plugin":["thoth-agents"]}'],
    ['opencode.jsonc', '{\n// pinned\n"plugins":["thoth-agents@1.2.3",],}'],
  ])('detects the plugin declared in %s', (name, content) => {
    write(path.join(project, name), content);
    expect(isProjectScopedSession(project)).toBe(true);
  });

  it('ignores configs that do not declare thoth-agents', () => {
    write(path.join(project, 'opencode.json'), '{"plugins":["other@1.0.0"]}');
    write(path.join(project, 'opencode.jsonc'), '{"plugins":[]}');
    expect(isProjectScopedSession(project)).toBe(false);
  });
});

describe('project-scoped runtime never touches global Thoth files', () => {
  const ctx = () =>
    ({ location: { directory: project } }) as unknown as Plugin.Context;

  it.each([
    ['without a project ledger', false],
    ['with a project completion ledger', true],
  ])('leaves a global tools.json byte-identical %s', (_name, ledger) => {
    const globalTools = path.join(globalDir, 'thoth', 'tools.json');
    const projectTools = path.join(project, '.opencode', 'thoth', 'tools.json');
    write(globalTools, legacy);
    write(projectTools, legacy);
    write(
      path.join(project, 'opencode.json'),
      '{"plugins":["thoth-agents@1.2.3"]}',
    );
    if (ledger)
      write(
        path.join(project, '.thoth-agents', 'install-state.json'),
        '{"version":1}',
      );
    const before = fs.readFileSync(globalTools);

    const deps = loadOpenCodeDependencies(ctx());
    deps.toolState.refresh();

    expect(fs.readFileSync(globalTools).equals(before)).toBe(true);
    expect(fs.readdirSync(path.dirname(globalTools))).toEqual(['tools.json']);
    const migrated = JSON.parse(fs.readFileSync(projectTools, 'utf8'));
    expect(migrated.roles.librarian).toBeUndefined();
    expect(migrated.roles.explorer.overrides).toEqual([
      { action: 'read', effect: 'allow' },
    ]);
    // Overlays still read global then project.
    expect(deps.toolState.state.effective.explorer?.origin).toBe('project');
  });

  const thothConfig = '{"plugins":["thoth-agents@1.2.3"]}';
  const unrelatedConfig = '{"plugins":["other@1.0.0"]}';

  it.each([
    ['Thoth declared in JSON', thothConfig, unrelatedConfig],
    ['Thoth declared in JSONC', unrelatedConfig, thothConfig],
    ['Thoth declared in JSON with malformed JSONC', thothConfig, '{ not json'],
    ['malformed JSON with no known declaration', '{ not json', unrelatedConfig],
  ])('leaves global tools.json byte-identical at startup and refresh: %s', (_name, json, jsonc) => {
    write(path.join(project, 'opencode.json'), json);
    write(path.join(project, 'opencode.jsonc'), jsonc);
    const globalTools = path.join(globalDir, 'thoth', 'tools.json');
    write(globalTools, legacy);
    const before = fs.readFileSync(globalTools);

    const deps = loadOpenCodeDependencies(ctx());
    expect(fs.readFileSync(globalTools)).toEqual(before);

    deps.toolState.refresh();
    expect(fs.readFileSync(globalTools)).toEqual(before);
    expect(fs.readdirSync(path.dirname(globalTools))).toEqual(['tools.json']);
  });

  it('does not create global files when only the project exists', () => {
    write(
      path.join(project, 'opencode.json'),
      '{"plugins":["thoth-agents@1.2.3"]}',
    );
    const deps = loadOpenCodeDependencies(ctx());
    deps.toolState.refresh();
    expect(fs.readdirSync(globalDir)).toEqual([]);
  });

  it('keeps migrating the global file in user scope', () => {
    const globalTools = path.join(globalDir, 'thoth', 'tools.json');
    write(globalTools, legacy);
    const deps = loadOpenCodeDependencies(ctx());
    deps.toolState.refresh();
    const migrated = JSON.parse(fs.readFileSync(globalTools, 'utf8'));
    expect(migrated.roles.librarian).toBeUndefined();
    expect(migrated.roles.explorer.overrides).toHaveLength(1);
  });
});
